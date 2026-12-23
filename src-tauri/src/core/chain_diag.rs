use anyhow::{Context as _, Result, bail};
use chrono::Local;
use clash_verge_config_render::{FixedIpConfig, HopEndpoint, HopProxyType};
use serde::Serialize;
use std::net::IpAddr;
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};
use tokio::net::TcpStream;
use tokio::time::timeout;

const PROBE_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum StageStatus {
    Ok,
    Warning,
    Failed,
    Skipped,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct HopDiagnosticStage {
    pub id: String,
    pub title: String,
    pub status: StageStatus,
    pub latency_ms: Option<u32>,
    pub detail: String,
    pub hint: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum PurityGrade {
    ResidentialClean,
    DatacenterWarning,
    Mismatch,
    Unknown,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ExitIpIntelligence {
    pub exit_ip: String,
    pub expected_ip: String,
    pub ip_matched: bool,
    pub confirmed: bool,
    pub sampled_entry: Option<String>,
    pub country: Option<String>,
    pub city: Option<String>,
    pub timezone: Option<String>,
    pub local_timezone_offset: String,
    pub timezone_mismatch: bool,
    pub asn: Option<String>,
    pub org: Option<String>,
    pub asn_type: Option<String>,
    pub company_type: Option<String>,
    pub is_datacenter: Option<bool>,
    pub is_proxy: Option<bool>,
    pub is_vpn: Option<bool>,
    pub is_tor: Option<bool>,
    pub is_abuser: Option<bool>,
    pub is_dual_isp: Option<bool>,
    pub purity_score: u8,
    pub purity_letter: String,
    pub purity_grade: PurityGrade,
    pub latency_ms: u32,
    pub provider: String,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FixedIpChainReport {
    pub stages: Vec<HopDiagnosticStage>,
    pub exit_intel: Option<ExitIpIntelligence>,
    pub overall_ok: bool,
    pub summary: String,
}

fn elapsed_ms(start: Instant) -> u32 {
    u32::try_from(start.elapsed().as_millis()).unwrap_or(u32::MAX)
}

fn format_host_port(host: &str, port: u16) -> String {
    if host.contains(':') && !host.starts_with('[') {
        format!("[{host}]:{port}")
    } else {
        format!("{host}:{port}")
    }
}

async fn verify_socks5_handshake(stream: &mut TcpStream, endpoint: &HopEndpoint) -> Result<()> {
    let user = endpoint.username.as_deref().map_or_default(str::trim);
    let pass = endpoint.password.as_deref().unwrap_or_default();
    let has_creds = !user.is_empty() || !pass.is_empty();

    let greeting: &[u8] = if has_creds {
        &[0x05, 0x02, 0x00, 0x02]
    } else {
        &[0x05, 0x01, 0x00]
    };
    timeout(PROBE_TIMEOUT, stream.write_all(greeting))
        .await
        .context("SOCKS5 握手发送超时")?
        .context("SOCKS5 握手发送失败")?;

    let mut reply = [0u8; 2];
    timeout(PROBE_TIMEOUT, stream.read_exact(&mut reply))
        .await
        .context("等待 VPS SOCKS5 握手响应超时")?
        .context("读取 VPS SOCKS5 握手响应失败")?;

    if reply[0] != 0x05 {
        bail!("VPS 端口返回的不是 SOCKS5 协议（版本字节 0x{:02x}）", reply[0]);
    }
    match reply[1] {
        0x00 => Ok(()),
        0x02 => {
            if !has_creds {
                bail!("VPS SOCKS5 要求用户名密码认证，但当前未填写凭据");
            }
            let u_bytes = user.as_bytes();
            let p_bytes = pass.as_bytes();
            if u_bytes.len() > 255 || p_bytes.len() > 255 {
                bail!("SOCKS5 用户名或密码长度超出 255 字节");
            }
            let mut auth = Vec::with_capacity(3 + u_bytes.len() + p_bytes.len());
            auth.push(0x01);
            auth.push(u_bytes.len() as u8);
            auth.extend_from_slice(u_bytes);
            auth.push(p_bytes.len() as u8);
            auth.extend_from_slice(p_bytes);
            timeout(PROBE_TIMEOUT, stream.write_all(&auth))
                .await
                .context("发送 SOCKS5 鉴权超时")?
                .context("发送 SOCKS5 鉴权失败")?;

            let mut auth_reply = [0u8; 2];
            timeout(PROBE_TIMEOUT, stream.read_exact(&mut auth_reply))
                .await
                .context("等待 SOCKS5 鉴权结果超时")?
                .context("读取 SOCKS5 鉴权结果失败")?;
            if auth_reply[1] != 0x00 {
                bail!("VPS SOCKS5 用户名或密码认证被拒绝，请检查跳板凭据");
            }
            Ok(())
        }
        0xFF => bail!("VPS SOCKS5 拒绝了当前认证方式"),
        other => bail!("VPS SOCKS5 返回未知认证方式 0x{other:02x}"),
    }
}

async fn probe_local_proxy(mixed_port: u16) -> HopDiagnosticStage {
    let start = Instant::now();
    match timeout(
        Duration::from_secs(3),
        TcpStream::connect(format!("127.0.0.1:{mixed_port}")),
    )
    .await
    {
        Ok(Ok(_)) => HopDiagnosticStage {
            id: "local_proxy".to_owned(),
            title: "① 本地 Mihomo 代理端口".to_owned(),
            status: StageStatus::Ok,
            latency_ms: Some(elapsed_ms(start)),
            detail: format!("127.0.0.1:{mixed_port} 正常监听"),
            hint: None,
        },
        Ok(Err(err)) => HopDiagnosticStage {
            id: "local_proxy".to_owned(),
            title: "① 本地 Mihomo 代理端口".to_owned(),
            status: StageStatus::Failed,
            latency_ms: None,
            detail: format!("无法连接 127.0.0.1:{mixed_port}（{err}）"),
            hint: Some("请确认 AnchorIP 内核已启动，并检查本地代理端口是否被占用。".to_owned()),
        },
        Err(_) => HopDiagnosticStage {
            id: "local_proxy".to_owned(),
            title: "① 本地 Mihomo 代理端口".to_owned(),
            status: StageStatus::Failed,
            latency_ms: None,
            detail: format!("连接 127.0.0.1:{mixed_port} 超时"),
            hint: Some("请检查本地防火墙或端口占用。".to_owned()),
        },
    }
}

async fn probe_vps_jump(config: &FixedIpConfig) -> HopDiagnosticStage {
    // A separate CONNECT on the default port can bypass the subscription's dialer.
    if config.use_three_hop {
        return HopDiagnosticStage {
            id: "vps_jump".to_owned(),
            title: "② 订阅节点 → 跳板 VPS".to_owned(),
            status: StageStatus::Skipped,
            latency_ms: None,
            detail: "随整条专线验证，未单独直连跳板。".to_owned(),
            hint: None,
        };
    }

    let title = "② 跳板 VPS · 两跳配置";
    let start = Instant::now();
    let host = config.vps.server.trim();
    let port = config.vps.port;

    let stream_res = timeout(PROBE_TIMEOUT, TcpStream::connect(format_host_port(host, port)))
        .await
        .context("直连 VPS 超时")
        .and_then(|res| res.context("直连 VPS 端口失败"));

    let mut stream = match stream_res {
        Ok(s) => s,
        Err(err) => {
            let hint = "请检查跳板代理服务、VPS 防火墙和安全组。无法直连时，可尝试经机场中转。";
            return HopDiagnosticStage {
                id: "vps_jump".to_owned(),
                title: title.to_owned(),
                status: StageStatus::Failed,
                latency_ms: None,
                detail: format!("{host}:{port} 连接失败：{err:#}"),
                hint: Some(hint.to_owned()),
            };
        }
    };

    if config.vps.proxy_type == HopProxyType::Socks5
        && let Err(err) = verify_socks5_handshake(&mut stream, &config.vps).await
    {
        return HopDiagnosticStage {
            id: "vps_jump".to_owned(),
            title: title.to_owned(),
            status: StageStatus::Failed,
            latency_ms: Some(elapsed_ms(start)),
            detail: format!("{host}:{port} 协议握手失败：{err:#}"),
            hint: Some("TCP 端口可达，但 SOCKS5 协议或用户名密码未通过。请核对跳板协议和凭据。".to_owned()),
        };
    }

    HopDiagnosticStage {
        id: "vps_jump".to_owned(),
        title: title.to_owned(),
        status: StageStatus::Ok,
        latency_ms: Some(elapsed_ms(start)),
        detail: format!(
            "{host}:{port}（{} · 直连模式）端口可达",
            config.vps.proxy_type.as_str().to_uppercase()
        ),
        hint: None,
    }
}

fn detect_timezone_mismatch(exit_tz: Option<&str>, local_offset: &str) -> bool {
    let Some(tz) = exit_tz else {
        return false;
    };
    let is_china_local = local_offset == "+08:00";
    let is_asia_shanghai = tz.eq_ignore_ascii_case("Asia/Shanghai")
        || tz.eq_ignore_ascii_case("Asia/Chongqing")
        || tz.eq_ignore_ascii_case("Asia/Hong_Kong");
    is_china_local && !is_asia_shanghai
}

fn exit_address(json: &serde_json::Value, expected_ip: &str) -> Option<(String, bool)> {
    let ip = super::exit_check::public_ip(json.get("ip")?.as_str()?)?;
    Some((ip.to_string(), super::exit_check::public_ip(expected_ip) == Some(ip)))
}

fn classify_purity(
    ip_matched: bool,
    expected_ip: &str,
    is_datacenter: Option<bool>,
    is_abuser: Option<bool>,
) -> PurityGrade {
    // Only compare numeric IP literals; domain-based residential endpoints resolve to gateway IPs
    // rather than the final exit IP and must not be falsely flagged as mismatched.
    if expected_ip.parse::<IpAddr>().is_ok() && !ip_matched {
        return PurityGrade::Mismatch;
    }
    if is_datacenter == Some(true) || is_abuser == Some(true) {
        return PurityGrade::DatacenterWarning;
    }
    if is_datacenter == Some(false) {
        return PurityGrade::ResidentialClean;
    }
    PurityGrade::Unknown
}

#[allow(clippy::too_many_arguments)]
fn compute_purity_score(
    purity_grade: PurityGrade,
    asn_type: Option<&str>,
    company_type: Option<&str>,
    is_datacenter: Option<bool>,
    is_proxy: Option<bool>,
    is_vpn: Option<bool>,
    is_tor: Option<bool>,
    is_abuser: Option<bool>,
) -> (u8, String, Option<bool>) {
    let is_isp_type = |v: Option<&str>| v.is_some_and(|t| t.eq_ignore_ascii_case("isp"));
    let is_dual_isp = match (asn_type, company_type) {
        (Some(a), Some(c)) => Some(a.eq_ignore_ascii_case("isp") && c.eq_ignore_ascii_case("isp")),
        _ => None,
    };
    if matches!(purity_grade, PurityGrade::Mismatch) {
        return (20, "F".to_owned(), is_dual_isp);
    }
    let mut score: i32 = match is_datacenter {
        Some(false) => 92,
        Some(true) => 45,
        None => 72,
    };
    if is_dual_isp == Some(true) {
        score += 8;
    } else if is_isp_type(asn_type) || is_isp_type(company_type) {
        score += 4;
    } else if asn_type.is_some_and(|t| t.eq_ignore_ascii_case("hosting"))
        || company_type.is_some_and(|t| t.eq_ignore_ascii_case("hosting"))
    {
        score -= 18;
    }
    if is_proxy == Some(true) {
        score -= 18;
    }
    if is_vpn == Some(true) {
        score -= 15;
    }
    if is_tor == Some(true) {
        score -= 35;
    }
    if is_abuser == Some(true) {
        score -= 30;
    }
    let clamped = u8::try_from(score.clamp(0, 100)).unwrap_or(0);
    let letter = match clamped {
        95..=100 => "A+",
        85..=94 => "A",
        72..=84 => "B",
        55..=71 => "C",
        _ => "F",
    };
    (clamped, letter.to_owned(), is_dual_isp)
}

async fn query_exit_intelligence(
    proxy: reqwest::Proxy,
    witness: Option<reqwest::Proxy>,
    expected_ip: &str,
) -> Result<ExitIpIntelligence> {
    let has_dedicated_witness = witness.is_some();
    let client = super::exit_check::client(proxy)?;
    let alternate = witness.map(super::exit_check::client).transpose()?;
    let (intel, witness_reading) = tokio::join!(
        fetch_intelligence(&client, expected_ip),
        super::exit_check::witness(alternate.as_ref().unwrap_or(&client))
    );
    let mut intel = intel?;
    if has_dedicated_witness && witness_reading.is_none() {
        bail!("无法通过认证路由核实独立端口，请检查本地端口是否被其他程序占用");
    }
    intel.confirmed = super::exit_check::agree(intel.exit_ip.parse()?, witness_reading.map(|value| value.ip))?;
    Ok(intel)
}

fn parse_ipapi_asn_org(json: &serde_json::Value) -> (Option<String>, Option<String>) {
    let nested_asn = json
        .pointer("/asn/asn")
        .and_then(serde_json::Value::as_u64)
        .map(|n| format!("AS{n}"));
    let nested_org = json
        .pointer("/asn/org")
        .or_else(|| json.pointer("/company/name"))
        .and_then(serde_json::Value::as_str)
        .map(str::to_owned);
    if nested_asn.is_some() || nested_org.is_some() {
        return (nested_asn, nested_org);
    }
    // Keyless api.ipapi.is free tier flattens `asn` to `"AS15169 Google LLC"` and `company` to `"Google LLC"`.
    let flat_asn_raw = json.get("asn").and_then(serde_json::Value::as_str).map(str::trim);
    let (flat_asn, flat_asn_org) = match flat_asn_raw {
        Some(s) if s.starts_with("AS") => {
            let mut parts = s.splitn(2, char::is_whitespace);
            let code = parts.next().map(str::to_owned);
            let rest = parts.next().map(str::trim).filter(|v| !v.is_empty()).map(str::to_owned);
            (code, rest)
        }
        _ => (None, None),
    };
    let flat_company = json
        .get("company")
        .and_then(serde_json::Value::as_str)
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .map(str::to_owned);
    (flat_asn, flat_asn_org.or(flat_company))
}

fn apply_anchor_ip_intel(intel: &mut ExitIpIntelligence, json: &serde_json::Value) -> bool {
    if json.get("ok").and_then(serde_json::Value::as_bool) == Some(false) {
        return false;
    }
    let str_field = |k: &str| {
        json.get(k)
            .and_then(serde_json::Value::as_str)
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .map(str::to_owned)
    };
    let bool_field = |k: &str| json.get(k).and_then(serde_json::Value::as_bool);

    let is_datacenter = bool_field("isDatacenter");
    let is_proxy = bool_field("isProxy");
    let is_vpn = bool_field("isVpn");
    let is_tor = bool_field("isTor");
    let is_abuser = bool_field("isAbuser");

    // Only apply when the control-plane response carries real risk flags or missing geo metadata.
    let has_risk_flags = is_datacenter.is_some()
        || is_proxy.is_some()
        || is_vpn.is_some()
        || is_tor.is_some()
        || is_abuser.is_some();
    if !has_risk_flags && intel.country.is_some() && intel.timezone.is_some() && intel.asn.is_some() {
        return false;
    }

    if let Some(v) = str_field("country") {
        intel.country = Some(v);
    }
    if let Some(v) = str_field("city") {
        intel.city = Some(v);
    }
    if let Some(v) = str_field("timezone") {
        intel.timezone = Some(v);
    }
    if let Some(v) = str_field("asn") {
        intel.asn = Some(v);
    }
    if let Some(v) = str_field("org") {
        intel.org = Some(v);
    }
    if let Some(v) = str_field("asnType") {
        intel.asn_type = Some(v);
    }
    if let Some(v) = str_field("companyType") {
        intel.company_type = Some(v);
    }
    if is_datacenter.is_some() {
        intel.is_datacenter = is_datacenter;
    }
    if is_proxy.is_some() {
        intel.is_proxy = is_proxy;
    }
    if is_vpn.is_some() {
        intel.is_vpn = is_vpn;
    }
    if is_tor.is_some() {
        intel.is_tor = is_tor;
    }
    if is_abuser.is_some() {
        intel.is_abuser = is_abuser;
    }

    intel.purity_grade = classify_purity(intel.ip_matched, &intel.expected_ip, intel.is_datacenter, intel.is_abuser);
    let (score, letter, dual_isp) = compute_purity_score(
        intel.purity_grade,
        intel.asn_type.as_deref(),
        intel.company_type.as_deref(),
        intel.is_datacenter,
        intel.is_proxy,
        intel.is_vpn,
        intel.is_tor,
        intel.is_abuser,
    );
    intel.purity_score = score;
    intel.purity_letter = letter;
    intel.is_dual_isp = dual_isp;
    intel.timezone_mismatch = detect_timezone_mismatch(intel.timezone.as_deref(), &intel.local_timezone_offset);
    if has_risk_flags {
        intel.provider = str_field("provider").unwrap_or_else(|| "api.ipapi.is".to_owned());
    }
    true
}

async fn enrich_with_anchor_ip_intel(intel: &mut ExitIpIntelligence, proxy_client: &reqwest::Client) {
    if intel.is_datacenter.is_some() {
        return;
    }
    let Some(base) = super::telemetry::control_plane_base_url() else {
        return;
    };
    let url = format!("{base}/api/v1/ip-intel?ip={}", intel.exit_ip);
    let direct_client = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(6))
        .user_agent("AnchorIP/2.4")
        .build()
        .ok();

    if let Some(direct) = direct_client
        && let Ok(resp) = direct.get(&url).send().await
        && resp.status().is_success()
        && let Ok(json) = resp.json::<serde_json::Value>().await
        && apply_anchor_ip_intel(intel, &json)
    {
        return;
    }
    if let Ok(resp) = proxy_client.get(&url).send().await
        && resp.status().is_success()
        && let Ok(json) = resp.json::<serde_json::Value>().await
    {
        let _ = apply_anchor_ip_intel(intel, &json);
    }
}

async fn fetch_intelligence(client: &reqwest::Client, expected_ip: &str) -> Result<ExitIpIntelligence> {
    let local_offset = Local::now().format("%:z").to_string();

    // Primary proxy-side probe: ipwho.is (keyless, structured geo/timezone/ASN/ISP).
    let start = Instant::now();
    if let Ok(resp) = client.get("https://ipwho.is/").send().await
        && resp.status().is_success()
        && let Ok(json) = resp.json::<serde_json::Value>().await
        && json.get("success").and_then(serde_json::Value::as_bool) != Some(false)
        && let Some((exit_ip, ip_matched)) = exit_address(&json, expected_ip)
    {
        let country = json
            .get("country")
            .and_then(serde_json::Value::as_str)
            .map(str::to_owned);
        let city = json.get("city").and_then(serde_json::Value::as_str).map(str::to_owned);
        let timezone = json
            .pointer("/timezone/id")
            .and_then(serde_json::Value::as_str)
            .map(str::to_owned);
        let asn = json
            .pointer("/connection/asn")
            .and_then(serde_json::Value::as_u64)
            .map(|n| format!("AS{n}"));
        let org = json
            .pointer("/connection/isp")
            .or_else(|| json.pointer("/connection/org"))
            .and_then(serde_json::Value::as_str)
            .map(str::to_owned);
        let asn_type = json
            .pointer("/connection/type")
            .and_then(serde_json::Value::as_str)
            .map(str::to_owned);
        let purity_grade = classify_purity(ip_matched, expected_ip, None, None);
        let (purity_score, purity_letter, is_dual_isp) =
            compute_purity_score(purity_grade, asn_type.as_deref(), None, None, None, None, None, None);
        let timezone_mismatch = detect_timezone_mismatch(timezone.as_deref(), &local_offset);

        let mut intel = ExitIpIntelligence {
            confirmed: false,
            sampled_entry: None,
            exit_ip,
            expected_ip: expected_ip.to_owned(),
            ip_matched,
            country,
            city,
            timezone,
            local_timezone_offset: local_offset,
            timezone_mismatch,
            asn,
            org,
            asn_type,
            company_type: None,
            is_datacenter: None,
            is_proxy: None,
            is_vpn: None,
            is_tor: None,
            is_abuser: None,
            is_dual_isp,
            purity_score,
            purity_letter,
            purity_grade,
            latency_ms: elapsed_ms(start),
            provider: "ipwho.is".to_owned(),
        };
        enrich_with_anchor_ip_intel(&mut intel, client).await;
        return Ok(intel);
    }

    // Secondary proxy-side probe: api.ipapi.is (supports both nested authenticated and flat keyless schemas).
    let start = Instant::now();
    if let Ok(resp) = client.get("https://api.ipapi.is/").send().await
        && resp.status().is_success()
        && let Ok(json) = resp.json::<serde_json::Value>().await
        && let Some((exit_ip, ip_matched)) = exit_address(&json, expected_ip)
    {
        let country = json
            .pointer("/location/country")
            .or_else(|| json.get("country"))
            .and_then(serde_json::Value::as_str)
            .map(str::to_owned);
        let city = json
            .pointer("/location/city")
            .or_else(|| json.get("city"))
            .and_then(serde_json::Value::as_str)
            .map(str::to_owned);
        let timezone = json
            .pointer("/location/timezone")
            .or_else(|| json.get("timezone"))
            .and_then(serde_json::Value::as_str)
            .map(str::to_owned);
        let (asn, org) = parse_ipapi_asn_org(&json);
        let asn_type = json
            .pointer("/asn/type")
            .and_then(serde_json::Value::as_str)
            .map(str::to_owned);
        let company_type = json
            .pointer("/company/type")
            .and_then(serde_json::Value::as_str)
            .map(str::to_owned);
        let is_datacenter = json.get("is_datacenter").and_then(serde_json::Value::as_bool);
        let is_proxy = json.get("is_proxy").and_then(serde_json::Value::as_bool);
        let is_vpn = json.get("is_vpn").and_then(serde_json::Value::as_bool);
        let is_tor = json.get("is_tor").and_then(serde_json::Value::as_bool);
        let is_abuser = json.get("is_abuser").and_then(serde_json::Value::as_bool);
        let purity_grade = classify_purity(ip_matched, expected_ip, is_datacenter, is_abuser);
        let (purity_score, purity_letter, is_dual_isp) = compute_purity_score(
            purity_grade,
            asn_type.as_deref(),
            company_type.as_deref(),
            is_datacenter,
            is_proxy,
            is_vpn,
            is_tor,
            is_abuser,
        );
        let timezone_mismatch = detect_timezone_mismatch(timezone.as_deref(), &local_offset);

        let mut intel = ExitIpIntelligence {
            confirmed: false,
            sampled_entry: None,
            exit_ip,
            expected_ip: expected_ip.to_owned(),
            ip_matched,
            country,
            city,
            timezone,
            local_timezone_offset: local_offset,
            timezone_mismatch,
            asn,
            org,
            asn_type,
            company_type,
            is_datacenter,
            is_proxy,
            is_vpn,
            is_tor,
            is_abuser,
            is_dual_isp,
            purity_score,
            purity_letter,
            purity_grade,
            latency_ms: elapsed_ms(start),
            provider: "api.ipapi.is".to_owned(),
        };
        enrich_with_anchor_ip_intel(&mut intel, client).await;
        return Ok(intel);
    }

    // Final fallback: ipinfo.io/json
    let start = Instant::now();
    let resp = client
        .get("https://ipinfo.io/json")
        .send()
        .await
        .context("出口 IP 检测接口全部超时或被阻断")?
        .error_for_status()
        .context("出口 IP 检测接口返回错误")?;
    let json: serde_json::Value = resp.json().await.context("解析 ipinfo.io 响应失败")?;
    let (exit_ip, ip_matched) = exit_address(&json, expected_ip).context("未返回有效出口 IP")?;
    let timezone = json
        .get("timezone")
        .and_then(serde_json::Value::as_str)
        .map(str::to_owned);
    let purity_grade = classify_purity(ip_matched, expected_ip, None, None);
    let (purity_score, purity_letter, is_dual_isp) =
        compute_purity_score(purity_grade, None, None, None, None, None, None, None);
    let timezone_mismatch = detect_timezone_mismatch(timezone.as_deref(), &local_offset);

    let mut intel = ExitIpIntelligence {
        confirmed: false,
        sampled_entry: None,
        exit_ip,
        expected_ip: expected_ip.to_owned(),
        ip_matched,
        country: json
            .get("country")
            .and_then(serde_json::Value::as_str)
            .map(str::to_owned),
        city: json.get("city").and_then(serde_json::Value::as_str).map(str::to_owned),
        timezone,
        local_timezone_offset: local_offset,
        timezone_mismatch,
        asn: None,
        org: json.get("org").and_then(serde_json::Value::as_str).map(str::to_owned),
        asn_type: None,
        company_type: None,
        is_datacenter: None,
        is_proxy: None,
        is_vpn: None,
        is_tor: None,
        is_abuser: None,
        is_dual_isp,
        purity_score,
        purity_letter,
        purity_grade,
        latency_ms: elapsed_ms(start),
        provider: "ipinfo.io".to_owned(),
    };
    enrich_with_anchor_ip_intel(&mut intel, client).await;
    Ok(intel)
}

pub async fn diagnose_fixed_ip_chain(
    config: &FixedIpConfig,
    mixed_port: u16,
    probe: Option<(reqwest::Proxy, Option<reqwest::Proxy>)>,
) -> FixedIpChainReport {
    let Some((proxy, witness)) = probe.filter(|_| config.is_ready()) else {
        return FixedIpChainReport {
            stages: Vec::new(),
            exit_intel: None,
            overall_ok: false,
            summary: if config.is_ready() {
                "所选专线检测入口不可用，未发起出口检测。".to_owned()
            } else {
                "请先补全跳板和住宅代理，并启用所选专线。未发起出口检测。".to_owned()
            },
        };
    };

    let stage1 = probe_local_proxy(mixed_port).await;
    if stage1.status == StageStatus::Failed {
        return FixedIpChainReport {
            stages: vec![stage1],
            exit_intel: None,
            overall_ok: false,
            summary: "本地 Mihomo 代理端口未就绪，已中止后续跳点诊断。".to_owned(),
        };
    }

    let entry_stage = if config.use_three_hop {
        let entry_target = config
            .first_hop_region
            .as_deref()
            .filter(|v| !v.trim().is_empty())
            .or_else(|| {
                let target = config.first_hop_target.trim();
                (!target.is_empty()).then_some(target)
            });
        HopDiagnosticStage {
            id: "entry_hop".to_owned(),
            title: "② 订阅中转节点".to_owned(),
            status: StageStatus::Ok,
            latency_ms: None,
            detail: match entry_target {
                Some(label) => format!("当前按订阅中转规则经「{label}」转发至后续代理。"),
                None => "当前通过订阅中转池自动选择可用前置节点。".to_owned(),
            },
            hint: None,
        }
    } else {
        HopDiagnosticStage {
            id: "entry_hop".to_owned(),
            title: "② 订阅中转节点".to_owned(),
            status: StageStatus::Skipped,
            latency_ms: None,
            detail: "当前为无订阅中转模式，本机直接连接后续代理。".to_owned(),
            hint: None,
        }
    };

    let stage2 = if config.skip_vps_hop {
        HopDiagnosticStage {
            id: "vps_jump".to_owned(),
            title: "③ 跳板 VPS 连通性".to_owned(),
            status: StageStatus::Skipped,
            latency_ms: None,
            detail: "当前为免 VPS 极简模式，无需独立跳板机。".to_owned(),
            hint: None,
        }
    } else {
        let mut s = probe_vps_jump(config).await;
        s.title = "③ 跳板 VPS 连通性".to_owned();
        s
    };
    let expected_ip = config.residential.server.trim();
    let exit_scope = if config.skip_vps_hop {
        if config.use_three_hop {
            "免 VPS 极简两跳专线"
        } else {
            "免 VPS 直连住宅专线"
        }
    } else if config.use_three_hop {
        "三跳专线"
    } else {
        "直连跳板两跳专线"
    };
    let (stage3, exit_intel) = match query_exit_intelligence(proxy, witness, expected_ip).await {
        Ok(intel) => {
            let (status, hint) = if !intel.confirmed {
                (
                    StageStatus::Warning,
                    Some("仅一家服务返回公网 IP，暂未交叉验证，请稍后重试。".to_owned()),
                )
            } else {
                match intel.purity_grade {
                    PurityGrade::ResidentialClean => (StageStatus::Ok, None),
                    PurityGrade::DatacenterWarning => (
                        StageStatus::Warning,
                        Some("检测服务将本次出口标记为机房或高风险 IP，请核对出口信息。".to_owned()),
                    ),
                    PurityGrade::Mismatch => (
                        StageStatus::Warning,
                        Some("固定专线出口与配置的住宅 IP 不同，请核对服务商提供的实际出口。".to_owned()),
                    ),
                    PurityGrade::Unknown => (StageStatus::Ok, None),
                }
            };
            let location = [intel.country.as_deref(), intel.city.as_deref()]
                .into_iter()
                .flatten()
                .collect::<Vec<_>>()
                .join(" · ");
            let org_info = intel.org.as_deref().unwrap_or("未知 ISP");
            let detail = format!("出口 {}（{} / {}）", intel.exit_ip, location, org_info);
            (
                HopDiagnosticStage {
                    id: "exit_purity".to_owned(),
                    title: format!("④ {exit_scope} · 出口 IP 检测"),
                    status,
                    latency_ms: Some(intel.latency_ms),
                    detail,
                    hint,
                },
                Some(intel),
            )
        }
        Err(err) => {
            let hint = failure_hint_for_topology(config, stage2.status);
            (
                HopDiagnosticStage {
                    id: "exit_purity".to_owned(),
                    title: format!("④ {exit_scope} · 出口 IP 检测"),
                    status: StageStatus::Failed,
                    latency_ms: None,
                    detail: format!("无法通过{exit_scope}获取出口 IP：{err:#}"),
                    hint: Some(hint.to_owned()),
                },
                None,
            )
        }
    };

    let overall_ok = stage1.status != StageStatus::Failed
        && entry_stage.status != StageStatus::Failed
        && stage2.status != StageStatus::Failed
        && stage3.status == StageStatus::Ok;
    let summary = if overall_ok {
        format!("已通过{exit_scope}测得出口 IP。")
    } else if !config.skip_vps_hop && stage2.status == StageStatus::Failed {
        "跳板 VPS 检测失败，请按下方提示排查。".to_owned()
    } else if stage3.status == StageStatus::Failed {
        stage3.detail.clone()
    } else {
        format!("{exit_scope}出口有待核对，请查看下方提示。")
    };

    FixedIpChainReport {
        stages: vec![stage1, entry_stage, stage2, stage3],
        exit_intel,
        overall_ok,
        summary,
    }
}

fn failure_hint_for_topology(config: &FixedIpConfig, vps_status: StageStatus) -> &'static str {
    if config.skip_vps_hop {
        if config.use_three_hop {
            "未定位到具体失败段（可能为订阅中转节点、住宅代理或检测接口异常）。请先核对中转节点与住宅代理参数，再重新检测。"
        } else {
            "当前为免 VPS 直连住宅模式，未定位到具体原因。请核对本机到住宅代理的连通性、端口协议与检测接口，再重新检测。"
        }
    } else if config.use_three_hop {
        "未定位到具体失败段（可能为订阅中转、跳板 VPS、住宅代理或检测接口异常）。请按链路顺序核对后重新检测。"
    } else if vps_status == StageStatus::Failed {
        "跳板 VPS 检测失败，请先核对跳板连通性再重新检测专线出口。"
    } else {
        "跳板 VPS 可达，但未能完成出口探测。请核对住宅代理配置与检测接口连通性后重新检测。"
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn three_hop_diagnostics_do_not_probe_the_vps_or_use_the_default_route() {
        let mut config = FixedIpConfig {
            enabled: true,
            use_three_hop: true,
            ..Default::default()
        };
        config.vps.server = "127.0.0.1".to_owned();
        config.vps.port = 1;
        config.residential = config.vps.clone();
        assert!(config.is_ready());
        assert_eq!(probe_vps_jump(&config).await.status, StageStatus::Skipped);
        for port in [None, Some(17897), Some(17901)] {
            config.local_port = port;
            let report = diagnose_fixed_ip_chain(&config, 17897, None).await;
            assert!(!report.overall_ok && report.stages.is_empty() && report.exit_intel.is_none());
        }
        config.local_port = Some(17901);
        config.enabled = false;
        let paused = diagnose_fixed_ip_chain(&config, 17897, None).await;
        assert!(!paused.overall_ok && paused.stages.is_empty() && paused.exit_intel.is_none());
    }

    #[test]
    fn exit_address_rejects_invalid_responses_and_compares_ip_literals() {
        assert!(exit_address(&serde_json::json!({ "ip": "unknown" }), "").is_none());
        assert!(exit_address(&serde_json::json!({ "ip": "10.0.0.1" }), "").is_none());
        let json = serde_json::json!({ "ip": "2606:4700:4700:0::1111" });
        assert_eq!(
            exit_address(&json, "2606:4700:4700::1111"),
            Some(("2606:4700:4700::1111".to_owned(), true))
        );
        assert_eq!(classify_purity(true, "2001:db8::1", None, None), PurityGrade::Unknown);
    }

    #[test]
    fn classify_purity_detects_mismatch_datacenter_and_clean_residential() {
        assert_eq!(
            classify_purity(false, "1.2.3.4", Some(false), Some(false)),
            PurityGrade::Mismatch
        );
        assert_eq!(
            classify_purity(true, "1.2.3.4", Some(true), Some(false)),
            PurityGrade::DatacenterWarning
        );
        assert_eq!(
            classify_purity(true, "1.2.3.4", Some(false), Some(false)),
            PurityGrade::ResidentialClean
        );
        // Domain-based residential proxy endpoints must not trigger IP literal mismatch warnings.
        assert_eq!(
            classify_purity(false, "us-isp.cliproxy.com", Some(false), Some(false)),
            PurityGrade::ResidentialClean
        );
    }

    #[test]
    fn failure_hints_respect_topology_and_skip_vps_never_blames_vps_or_credentials() {
        let mut no_vps_two_hop = FixedIpConfig::default();
        no_vps_two_hop.skip_vps_hop = true;
        no_vps_two_hop.use_three_hop = true;
        let hint_a = failure_hint_for_topology(&no_vps_two_hop, StageStatus::Skipped);
        assert!(!hint_a.contains("VPS"));
        assert!(!hint_a.contains("跳板"));
        assert!(!hint_a.contains("余额"));

        let mut no_vps_direct = FixedIpConfig::default();
        no_vps_direct.skip_vps_hop = true;
        no_vps_direct.use_three_hop = false;
        let hint_b = failure_hint_for_topology(&no_vps_direct, StageStatus::Skipped);
        assert!(!hint_b.contains("跳板"));
        assert!(!hint_b.contains("白名单"));

        let mut with_vps_direct = FixedIpConfig::default();
        with_vps_direct.skip_vps_hop = false;
        with_vps_direct.use_three_hop = false;
        let hint_c = failure_hint_for_topology(&with_vps_direct, StageStatus::Failed);
        assert!(hint_c.contains("跳板 VPS"));
    }

    #[test]
    fn timezone_mismatch_flags_china_host_with_us_exit() {
        assert!(detect_timezone_mismatch(Some("America/Los_Angeles"), "+08:00"));
        assert!(!detect_timezone_mismatch(Some("Asia/Shanghai"), "+08:00"));
        assert!(!detect_timezone_mismatch(Some("America/New_York"), "-05:00"));
    }

    #[test]
    fn parses_flat_keyless_ipapi_and_enriches_with_anchor_ip_intel() {
        let flat = serde_json::json!({
            "ip": "38.248.199.184",
            "company": "Cogent Communications, LLC",
            "asn": "AS214483 FiberPower LLC",
            "country": "United States",
            "city": "Los Angeles",
            "timezone": "America/Los_Angeles"
        });
        assert_eq!(
            parse_ipapi_asn_org(&flat),
            (Some("AS214483".to_owned()), Some("FiberPower LLC".to_owned()))
        );

        let mut intel = ExitIpIntelligence {
            confirmed: true,
            sampled_entry: None,
            exit_ip: "38.248.199.184".to_owned(),
            expected_ip: "38.248.199.184".to_owned(),
            ip_matched: true,
            country: None,
            city: None,
            timezone: None,
            local_timezone_offset: "+08:00".to_owned(),
            timezone_mismatch: false,
            asn: None,
            org: None,
            asn_type: None,
            company_type: None,
            is_datacenter: None,
            is_proxy: None,
            is_vpn: None,
            is_tor: None,
            is_abuser: None,
            is_dual_isp: None,
            purity_score: 72,
            purity_letter: "B".to_owned(),
            purity_grade: PurityGrade::Unknown,
            latency_ms: 150,
            provider: "ipwho.is".to_owned(),
        };
        let enriched = serde_json::json!({
            "ok": true,
            "provider": "api.ipapi.is",
            "ip": "38.248.199.184",
            "country": "United States",
            "city": "Los Angeles",
            "timezone": "America/Los_Angeles",
            "asn": "AS214483",
            "org": "FiberPower LLC",
            "asnType": "isp",
            "companyType": "isp",
            "isDatacenter": false,
            "isProxy": false,
            "isVpn": false,
            "isTor": false,
            "isAbuser": false
        });
        assert!(apply_anchor_ip_intel(&mut intel, &enriched));
        assert_eq!(intel.purity_score, 100);
        assert_eq!(intel.purity_letter, "A+");
        assert_eq!(intel.is_dual_isp, Some(true));
        assert_eq!(intel.purity_grade, PurityGrade::ResidentialClean);
        assert!(intel.timezone_mismatch);
        assert_eq!(intel.latency_ms, 150);
    }
}
