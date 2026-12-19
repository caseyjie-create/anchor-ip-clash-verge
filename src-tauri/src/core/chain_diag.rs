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
    pub country: Option<String>,
    pub city: Option<String>,
    pub timezone: Option<String>,
    pub local_timezone_offset: String,
    pub timezone_mismatch: bool,
    pub asn: Option<String>,
    pub org: Option<String>,
    pub is_datacenter: Option<bool>,
    pub is_proxy: Option<bool>,
    pub is_abuser: Option<bool>,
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

async fn connect_via_http_connect(proxy_port: u16, target_host: &str, target_port: u16) -> Result<TcpStream> {
    let mut stream = timeout(PROBE_TIMEOUT, TcpStream::connect(format!("127.0.0.1:{proxy_port}")))
        .await
        .context("连接本地代理超时")?
        .context("无法连接本地 Mihomo 代理端口")?;

    let authority = format_host_port(target_host, target_port);
    let req = format!("CONNECT {authority} HTTP/1.1\r\nHost: {authority}\r\n\r\n");
    timeout(PROBE_TIMEOUT, stream.write_all(req.as_bytes()))
        .await
        .context("发送本地代理 CONNECT 请求超时")?
        .context("发送 CONNECT 请求失败")?;

    let mut response = Vec::with_capacity(256);
    let mut byte = [0u8; 1];
    timeout(PROBE_TIMEOUT, async {
        while !response.ends_with(b"\r\n\r\n") {
            let n = stream.read(&mut byte).await?;
            if n == 0 {
                bail!("本地代理在 CONNECT 握手期间断开连接");
            }
            response.push(byte[0]);
            if response.len() > 4096 {
                bail!("本地代理响应过长");
            }
        }
        Ok::<(), anyhow::Error>(())
    })
    .await
    .context("等待本地代理连接 VPS 超时")??;

    let status_line = std::str::from_utf8(&response)
        .unwrap_or_default()
        .lines()
        .next()
        .unwrap_or_default();
    if !status_line.contains(" 200 ") && !status_line.ends_with(" 200") {
        bail!("本地代理连接 VPS 失败：{status_line}");
    }
    Ok(stream)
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

async fn probe_vps_jump(config: &FixedIpConfig, mixed_port: u16) -> HopDiagnosticStage {
    let title = if config.use_three_hop {
        "② 跳板 VPS · 三跳配置"
    } else {
        "② 跳板 VPS · 两跳配置"
    };
    if !config.vps.is_configured() {
        return HopDiagnosticStage {
            id: "vps_jump".to_owned(),
            title: title.to_owned(),
            status: StageStatus::Skipped,
            latency_ms: None,
            detail: "未填写 VPS 地址或端口".to_owned(),
            hint: Some("请先填写跳板地址和端口，或使用「一键部署 VPS」。".to_owned()),
        };
    }

    let start = Instant::now();
    let host = config.vps.server.trim();
    let port = config.vps.port;

    let stream_res = if config.use_three_hop {
        connect_via_http_connect(mixed_port, host, port).await
    } else {
        timeout(PROBE_TIMEOUT, TcpStream::connect(format_host_port(host, port)))
            .await
            .context("直连 VPS 超时")
            .and_then(|res| res.context("直连 VPS 端口失败"))
    };

    let mut stream = match stream_res {
        Ok(s) => s,
        Err(err) => {
            let hint = if config.use_three_hop {
                "请检查机场节点是否可用、跳板代理服务是否运行，以及 VPS 防火墙是否放行端口。"
            } else {
                "请检查跳板代理服务、VPS 防火墙和安全组。无法直连时，可尝试经机场中转。"
            };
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
            "{host}:{port}（{} · {}）端口可达",
            config.vps.proxy_type.as_str().to_uppercase(),
            if config.use_three_hop {
                "通过本地代理检测"
            } else {
                "直连模式"
            }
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
    let ip = json.get("ip")?.as_str()?.trim().parse::<IpAddr>().ok()?;
    Some((ip.to_string(), expected_ip.parse::<IpAddr>() == Ok(ip)))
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

async fn query_exit_intelligence(mixed_port: u16, expected_ip: &str) -> Result<ExitIpIntelligence> {
    let proxy = reqwest::Proxy::all(format!("http://127.0.0.1:{mixed_port}"))?;
    let client = reqwest::Client::builder()
        .proxy(proxy)
        .timeout(Duration::from_secs(12))
        .user_agent(concat!("AnchorIP/", env!("CARGO_PKG_VERSION")))
        .build()?;

    let local_offset = Local::now().format("%:z").to_string();

    // Primary: api.ipapi.is (returns is_datacenter, is_proxy, is_abuser, asn, location, timezone).
    let start = Instant::now();
    if let Ok(resp) = client.get("https://api.ipapi.is/").send().await
        && resp.status().is_success()
        && let Ok(json) = resp.json::<serde_json::Value>().await
        && let Some((exit_ip, ip_matched)) = exit_address(&json, expected_ip)
    {
        let country = json
            .pointer("/location/country")
            .and_then(serde_json::Value::as_str)
            .map(str::to_owned);
        let city = json
            .pointer("/location/city")
            .and_then(serde_json::Value::as_str)
            .map(str::to_owned);
        let timezone = json
            .pointer("/location/timezone")
            .and_then(serde_json::Value::as_str)
            .map(str::to_owned);
        let asn = json
            .pointer("/asn/asn")
            .and_then(serde_json::Value::as_u64)
            .map(|n| format!("AS{n}"));
        let org = json
            .pointer("/asn/org")
            .or_else(|| json.pointer("/company/name"))
            .and_then(serde_json::Value::as_str)
            .map(str::to_owned);
        let is_datacenter = json.get("is_datacenter").and_then(serde_json::Value::as_bool);
        let is_proxy = json.get("is_proxy").and_then(serde_json::Value::as_bool);
        let is_abuser = json.get("is_abuser").and_then(serde_json::Value::as_bool);
        let purity_grade = classify_purity(ip_matched, expected_ip, is_datacenter, is_abuser);
        let timezone_mismatch = detect_timezone_mismatch(timezone.as_deref(), &local_offset);

        return Ok(ExitIpIntelligence {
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
            is_datacenter,
            is_proxy,
            is_abuser,
            purity_grade,
            latency_ms: elapsed_ms(start),
            provider: "api.ipapi.is".to_owned(),
        });
    }

    // Fallback: ipwho.is
    let start = Instant::now();
    if let Ok(resp) = client.get("https://ipwho.is/").send().await
        && resp.status().is_success()
        && let Ok(json) = resp.json::<serde_json::Value>().await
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
        let purity_grade = classify_purity(ip_matched, expected_ip, None, None);
        let timezone_mismatch = detect_timezone_mismatch(timezone.as_deref(), &local_offset);

        return Ok(ExitIpIntelligence {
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
            is_datacenter: None,
            is_proxy: None,
            is_abuser: None,
            purity_grade,
            latency_ms: elapsed_ms(start),
            provider: "ipwho.is".to_owned(),
        });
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
    let timezone_mismatch = detect_timezone_mismatch(timezone.as_deref(), &local_offset);

    Ok(ExitIpIntelligence {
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
        is_datacenter: None,
        is_proxy: None,
        is_abuser: None,
        purity_grade,
        latency_ms: elapsed_ms(start),
        provider: "ipinfo.io".to_owned(),
    })
}

pub async fn diagnose_fixed_ip_chain(config: &FixedIpConfig, mixed_port: u16) -> FixedIpChainReport {
    let stage1 = probe_local_proxy(mixed_port).await;
    if stage1.status == StageStatus::Failed {
        return FixedIpChainReport {
            stages: vec![stage1],
            exit_intel: None,
            overall_ok: false,
            summary: "本地 Mihomo 代理端口未就绪，已中止后续跳点诊断。".to_owned(),
        };
    }

    let stage2 = probe_vps_jump(config, mixed_port).await;
    let expected_ip = if config.is_ready() {
        config.residential.server.trim()
    } else {
        ""
    };

    let exit_port = config.local_port.filter(|_| config.is_ready()).unwrap_or(mixed_port);
    let uses_default = exit_port == mixed_port;
    let exit_scope = if uses_default { "默认分流" } else { "固定专线" };
    let (stage3, exit_intel) = match query_exit_intelligence(exit_port, expected_ip).await {
        Ok(intel) => {
            let (status, hint) = match intel.purity_grade {
                PurityGrade::ResidentialClean => (StageStatus::Ok, None),
                PurityGrade::DatacenterWarning => (
                    StageStatus::Warning,
                    Some("检测服务将本次出口标记为机房或高风险 IP，请核对出口信息。".to_owned()),
                ),
                PurityGrade::Mismatch => (
                    StageStatus::Warning,
                    Some(if uses_default {
                        "默认分流出口与配置的住宅 IP 不同。检测网站可能未走专线，请核对分流规则。".to_owned()
                    } else {
                        "固定专线出口与配置的住宅 IP 不同，请核对住宅代理并保存应用。".to_owned()
                    }),
                ),
                PurityGrade::Unknown => (StageStatus::Ok, None),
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
                    title: format!("③ {exit_scope} · 出口 IP 检测"),
                    status,
                    latency_ms: Some(intel.latency_ms),
                    detail,
                    hint,
                },
                Some(intel),
            )
        }
        Err(err) => {
            let hint = if uses_default {
                "请检查默认分流规则和检测网站的可用性。本次未单独检测固定专线。"
            } else if stage2.status == StageStatus::Ok {
                "请核对住宅代理的白名单、余额和凭据，并检查检测网站是否可访问。"
            } else {
                "请先检查跳板 VPS 的连通性，再重新检测专线出口。"
            };
            (
                HopDiagnosticStage {
                    id: "exit_purity".to_owned(),
                    title: format!("③ {exit_scope} · 出口 IP 检测"),
                    status: StageStatus::Failed,
                    latency_ms: None,
                    detail: format!("无法通过{exit_scope}获取出口 IP：{err:#}"),
                    hint: Some(hint.to_owned()),
                },
                None,
            )
        }
    };

    let overall_ok =
        stage1.status == StageStatus::Ok && stage2.status == StageStatus::Ok && stage3.status == StageStatus::Ok;
    let summary = if overall_ok {
        if uses_default {
            "已测得默认分流出口，未单独验证固定专线。".to_owned()
        } else {
            "跳板 VPS 可达，已通过固定专线端口测得出口 IP。".to_owned()
        }
    } else if stage2.status == StageStatus::Failed {
        "跳板 VPS 检测失败，请按下方提示排查。".to_owned()
    } else if stage3.status == StageStatus::Failed {
        format!("未能测得{exit_scope}出口，请查看下方提示。")
    } else if stage2.status == StageStatus::Skipped {
        "尚未配置跳板 VPS，仅检测了默认分流出口。".to_owned()
    } else {
        format!("{exit_scope}出口有待核对，请查看下方提示。")
    };

    FixedIpChainReport {
        stages: vec![stage1, stage2, stage3],
        exit_intel,
        overall_ok,
        summary,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exit_address_rejects_invalid_responses_and_compares_ip_literals() {
        assert!(exit_address(&serde_json::json!({ "ip": "unknown" }), "").is_none());
        let json = serde_json::json!({ "ip": "2001:db8:0:0::1" });
        assert_eq!(
            exit_address(&json, "2001:db8::1"),
            Some(("2001:db8::1".to_owned(), true))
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
    fn timezone_mismatch_flags_china_host_with_us_exit() {
        assert!(detect_timezone_mismatch(Some("America/Los_Angeles"), "+08:00"));
        assert!(!detect_timezone_mismatch(Some("Asia/Shanghai"), "+08:00"));
        assert!(!detect_timezone_mismatch(Some("America/New_York"), "-05:00"));
    }
}
