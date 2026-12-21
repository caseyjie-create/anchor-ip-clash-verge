use crate::core::notify::notification::{FrontendEvent, NotificationSystem};
use crate::utils::dirs;
use anyhow::{Context as _, Result, anyhow, bail};
use chrono::Utc;
use clash_verge_config_render::HopProxyType;
use parking_lot::Mutex;
use russh::ChannelMsg;
use russh::client;
use russh::keys::{HashAlg, PrivateKeyWithHashAlg, PublicKeyOrCertificate, decode_secret_key};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fmt;
use std::sync::Arc;
use std::time::Duration;
use tauri::AppHandle;
use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};
use tokio::net::TcpStream;
use tokio::time::timeout;
use zeroize::Zeroizing;

const GOST_VERSION: &str = "3.0.0";
const TOTAL_STAGES: u8 = 5;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(20);
const CMD_TIMEOUT: Duration = Duration::from_secs(90);

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum VpsAuthMethod {
    #[default]
    Password,
    PrivateKey,
}

#[derive(Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct VpsDeployRequest {
    pub host: String,
    #[serde(default = "default_ssh_port")]
    pub ssh_port: u16,
    #[serde(default = "default_ssh_user")]
    pub username: String,
    #[serde(default)]
    pub auth_method: VpsAuthMethod,
    /// Password or PEM-encoded OpenSSH private key. Zeroized immediately after SSH auth.
    pub secret: String,
    #[serde(default)]
    pub key_passphrase: Option<String>,
    #[serde(default = "default_socks_port")]
    pub socks_port: u16,
    #[serde(default = "default_true")]
    pub via_local_proxy: bool,
    /// User-confirmed SHA-256 SSH host key fingerprint (`SHA256:...`) for first-time trust or key rotation.
    #[serde(default)]
    pub expected_host_fingerprint: Option<String>,
}

impl fmt::Debug for VpsDeployRequest {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("VpsDeployRequest")
            .field("host", &self.host)
            .field("ssh_port", &self.ssh_port)
            .field("username", &self.username)
            .field("auth_method", &self.auth_method)
            .field("secret", &"<redacted>")
            .field("key_passphrase", &self.key_passphrase.as_ref().map(|_| "<redacted>"))
            .field("socks_port", &self.socks_port)
            .field("via_local_proxy", &self.via_local_proxy)
            .finish()
    }
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct VpsDeployLogEvent {
    pub stage: u8,
    pub total_stages: u8,
    pub status: String,
    pub line: String,
    pub finished: bool,
    pub error: Option<String>,
}

#[derive(Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct VpsDeployResult {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub password: String,
    pub proxy_type: HopProxyType,
    pub udp: bool,
}

impl fmt::Debug for VpsDeployResult {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("VpsDeployResult")
            .field("host", &self.host)
            .field("port", &self.port)
            .field("username", &self.username)
            .field("password", &"<redacted>")
            .field("proxy_type", &self.proxy_type)
            .field("udp", &self.udp)
            .finish()
    }
}

const fn default_ssh_port() -> u16 {
    22
}

fn default_ssh_user() -> String {
    "root".to_owned()
}

const fn default_socks_port() -> u16 {
    20880
}

const fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct KnownHostEntry {
    algorithm: String,
    fingerprint: String,
    pinned_at: String,
}

#[derive(Debug, Clone)]
enum HostKeyRejection {
    FirstConnect {
        host_key_id: String,
        algorithm: String,
        fingerprint: String,
    },
    Mismatch {
        host_key_id: String,
        algorithm: String,
        expected: String,
        presented: String,
    },
}

impl HostKeyRejection {
    fn to_error(&self) -> anyhow::Error {
        match self {
            Self::FirstConnect {
                host_key_id,
                algorithm,
                fingerprint,
            } => anyhow!(
                "SSH_HOST_KEY_VERIFY_REQUIRED|host={host_key_id}|alg={algorithm}|fingerprint={fingerprint}|首次连接该 VPS，请核对服务器 SSH 公钥指纹（{algorithm} {fingerprint}）后再继续，已中止发送密码/私钥。"
            ),
            Self::Mismatch {
                host_key_id,
                algorithm,
                expected,
                presented,
            } => anyhow!(
                "SSH_HOST_KEY_MISMATCH|host={host_key_id}|alg={algorithm}|expected={expected}|fingerprint={presented}|警告：服务器 {host_key_id} 的 SSH 主机密钥已变更（原指纹 {expected}，当前 {presented}），可能存在中间人攻击或重装系统，已中止发送凭据！"
            ),
        }
    }
}

fn load_known_hosts() -> BTreeMap<String, KnownHostEntry> {
    let Ok(path) = dirs::vps_known_hosts_path() else {
        return BTreeMap::new();
    };
    let Ok(raw) = std::fs::read_to_string(path) else {
        return BTreeMap::new();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

fn save_known_hosts(hosts: &BTreeMap<String, KnownHostEntry>) -> Result<()> {
    let path = dirs::vps_known_hosts_path()?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let json = serde_json::to_string_pretty(hosts)?;
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, json)?;
    std::fs::rename(&tmp, &path)?;
    Ok(())
}

fn verify_or_pin_host_key(
    host_key_id: &str,
    algorithm: &str,
    presented_fingerprint: &str,
    expected_fingerprint: Option<&str>,
    hosts: &mut BTreeMap<String, KnownHostEntry>,
) -> std::result::Result<bool, HostKeyRejection> {
    let normalized_expected = expected_fingerprint
        .map(str::trim)
        .filter(|s| !s.is_empty());

    if let Some(pinned) = hosts.get(host_key_id) {
        if pinned.fingerprint == presented_fingerprint {
            return Ok(false);
        }
        if normalized_expected == Some(presented_fingerprint) {
            hosts.insert(
                host_key_id.to_owned(),
                KnownHostEntry {
                    algorithm: algorithm.to_owned(),
                    fingerprint: presented_fingerprint.to_owned(),
                    pinned_at: Utc::now().to_rfc3339(),
                },
            );
            return Ok(true);
        }
        return Err(HostKeyRejection::Mismatch {
            host_key_id: host_key_id.to_owned(),
            algorithm: algorithm.to_owned(),
            expected: pinned.fingerprint.clone(),
            presented: presented_fingerprint.to_owned(),
        });
    }

    if normalized_expected == Some(presented_fingerprint) {
        hosts.insert(
            host_key_id.to_owned(),
            KnownHostEntry {
                algorithm: algorithm.to_owned(),
                fingerprint: presented_fingerprint.to_owned(),
                pinned_at: Utc::now().to_rfc3339(),
            },
        );
        return Ok(true);
    }

    Err(HostKeyRejection::FirstConnect {
        host_key_id: host_key_id.to_owned(),
        algorithm: algorithm.to_owned(),
        fingerprint: presented_fingerprint.to_owned(),
    })
}

struct DeploySshHandler {
    host_key_id: String,
    expected_fingerprint: Option<String>,
    rejection: Arc<Mutex<Option<HostKeyRejection>>>,
}

impl client::Handler for DeploySshHandler {
    type Error = russh::Error;

    // RFC 4253 §8: verify server host key against pinned known_hosts (or user-confirmed fingerprint)
    // before any password or private key is ever transmitted.
    async fn check_server_key(&mut self, server_public_key: &PublicKeyOrCertificate) -> Result<bool, Self::Error> {
        let pk = server_public_key.public_key();
        let fingerprint = pk.fingerprint(HashAlg::Sha256).to_string();
        let algorithm = pk.algorithm().to_string();
        let mut hosts = load_known_hosts();
        match verify_or_pin_host_key(
            &self.host_key_id,
            &algorithm,
            &fingerprint,
            self.expected_fingerprint.as_deref(),
            &mut hosts,
        ) {
            Ok(updated) => {
                if updated && let Err(err) = save_known_hosts(&hosts) {
                    *self.rejection.lock() = Some(HostKeyRejection::Mismatch {
                        host_key_id: self.host_key_id.clone(),
                        algorithm,
                        expected: format!("persist-failed: {err}"),
                        presented: fingerprint,
                    });
                    return Ok(false);
                }
                Ok(true)
            }
            Err(rejection) => {
                *self.rejection.lock() = Some(rejection);
                Ok(false)
            }
        }
    }
}

fn emit_log(
    app: &AppHandle,
    stage: u8,
    status: impl Into<String>,
    line: impl Into<String>,
    finished: bool,
    error: Option<String>,
) {
    NotificationSystem::send_event(
        app.clone(),
        FrontendEvent::VpsDeployLog {
            event: VpsDeployLogEvent {
                stage,
                total_stages: TOTAL_STAGES,
                status: status.into(),
                line: line.into(),
                finished,
                error,
            },
        },
    );
}

fn validate_request(req: &VpsDeployRequest) -> Result<()> {
    let host = req.host.trim();
    if host.is_empty() || host.bytes().any(|b| b.is_ascii_whitespace() || b == b'/' || b == b';') {
        bail!("Invalid VPS host address");
    }
    if req.ssh_port == 0 {
        bail!("SSH port must be between 1 and 65535");
    }
    if req.socks_port < 1024 {
        bail!("Target SOCKS5 port should be >= 1024 to avoid privileged port conflicts");
    }
    if req.username.trim().is_empty() {
        bail!("SSH username is required");
    }
    if req.secret.is_empty() {
        bail!("SSH password or private key is required");
    }
    Ok(())
}

fn format_host_port(host: &str, port: u16) -> String {
    if host.contains(':') && !host.starts_with('[') {
        format!("[{host}]:{port}")
    } else {
        format!("{host}:{port}")
    }
}

async fn connect_tcp_via_http_proxy(proxy_port: u16, target_host: &str, target_port: u16) -> Result<TcpStream> {
    let proxy_addr = format!("127.0.0.1:{proxy_port}");
    let mut stream = timeout(CONNECT_TIMEOUT, TcpStream::connect(&proxy_addr))
        .await
        .context("timed out connecting to local proxy")?
        .with_context(|| format!("failed to connect to local proxy {proxy_addr}"))?;

    let authority = format_host_port(target_host, target_port);
    let handshake =
        format!("CONNECT {authority} HTTP/1.1\r\nHost: {authority}\r\nProxy-Connection: Keep-Alive\r\n\r\n");
    timeout(CONNECT_TIMEOUT, stream.write_all(handshake.as_bytes()))
        .await
        .context("timed out sending proxy CONNECT request")?
        .context("failed to send proxy CONNECT request")?;

    let mut response = Vec::with_capacity(256);
    let mut byte = [0u8; 1];
    timeout(CONNECT_TIMEOUT, async {
        while !response.ends_with(b"\r\n\r\n") {
            let n = stream.read(&mut byte).await?;
            if n == 0 {
                bail!("local proxy closed connection during CONNECT handshake");
            }
            response.push(byte[0]);
            if response.len() > 8192 {
                bail!("local proxy CONNECT response exceeded 8 KiB");
            }
        }
        Ok::<(), anyhow::Error>(())
    })
    .await
    .context("timed out reading local proxy CONNECT response")??;

    let status_line = std::str::from_utf8(&response)
        .unwrap_or_default()
        .lines()
        .next()
        .unwrap_or_default();
    if !status_line.contains(" 200 ") && !status_line.ends_with(" 200") {
        bail!("local proxy rejected CONNECT tunnel: {status_line}");
    }

    Ok(stream)
}

async fn open_ssh_stream(host: &str, ssh_port: u16, local_proxy_port: Option<u16>) -> Result<TcpStream> {
    if let Some(proxy_port) = local_proxy_port {
        connect_tcp_via_http_proxy(proxy_port, host, ssh_port).await
    } else {
        let addr = format_host_port(host, ssh_port);
        timeout(CONNECT_TIMEOUT, TcpStream::connect(&addr))
            .await
            .context("timed out connecting to VPS SSH port")?
            .with_context(|| format!("failed to connect to {addr}"))
    }
}

fn random_alnum(len: usize) -> Result<String> {
    const CHARSET: &[u8] = b"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    let mut bytes = vec![0u8; len];
    getrandom::fill(&mut bytes).map_err(|err| anyhow!("failed to generate cryptographic random bytes: {err}"))?;
    let mut out = String::with_capacity(len);
    for b in bytes {
        let idx = usize::from(b) % CHARSET.len();
        out.push(char::from(CHARSET[idx]));
    }
    Ok(out)
}

async fn exec_remote(session: &client::Handle<DeploySshHandler>, command: &str) -> Result<(u32, String, String)> {
    let mut channel = session
        .channel_open_session()
        .await
        .context("failed to open SSH exec channel")?;
    channel
        .exec(true, command)
        .await
        .context("failed to execute remote command")?;

    let mut stdout = Vec::new();
    let mut stderr = Vec::new();
    let mut exit_code: Option<u32> = None;

    timeout(CMD_TIMEOUT, async {
        while let Some(msg) = channel.wait().await {
            match msg {
                ChannelMsg::Data { data } => stdout.extend_from_slice(&data),
                ChannelMsg::ExtendedData { data, ext: 1 } => stderr.extend_from_slice(&data),
                ChannelMsg::ExitStatus { exit_status } => exit_code = Some(exit_status),
                ChannelMsg::Close => break,
                _ => {}
            }
        }
    })
    .await
    .context("remote SSH command timed out")?;

    Ok((
        exit_code.unwrap_or(1),
        String::from_utf8_lossy(&stdout).trim().to_owned(),
        String::from_utf8_lossy(&stderr).trim().to_owned(),
    ))
}

fn map_arch(uname_m: &str) -> Result<&'static str> {
    match uname_m.trim() {
        "x86_64" | "amd64" => Ok("amd64"),
        "aarch64" | "arm64" => Ok("arm64"),
        other => bail!("Unsupported Linux CPU architecture: {other} (expected amd64 or arm64)"),
    }
}

fn gost_expected_sha256(arch: &str) -> Result<&'static str> {
    match arch {
        "amd64" => Ok("7b74e679872d1431da152d5df4b3192f660af54c0930bb8de296d10d5603863d"),
        "arm64" => Ok("cbfc8ab9b5253beaf52f93f92d6aca095b6e8b271bffa95f308c854a38297ae4"),
        other => bail!("unsupported gost architecture: {other}"),
    }
}

fn build_install_gost_script(arch: &str) -> Result<String> {
    let expected_sha256 = gost_expected_sha256(arch)?;
    let archive = format!("gost_{GOST_VERSION}_linux_{arch}.tar.gz");
    let primary = format!("https://github.com/go-gost/gost/releases/download/v{GOST_VERSION}/{archive}");
    Ok(format!(
        r#"set -e
if command -v gost >/dev/null 2>&1 && gost -V 2>&1 | grep -q 'gost 3\.'; then
  echo "gost v3 already installed: $(gost -V 2>&1 | head -n1)"
  exit 0
fi
TMPDIR=$(mktemp -d)
trap 'rm -rf "$TMPDIR"' EXIT
if command -v curl >/dev/null 2>&1; then
  curl -fL --connect-timeout 15 --max-time 90 "{primary}" -o "$TMPDIR/gost.tgz"
elif command -v wget >/dev/null 2>&1; then
  wget -q --timeout=30 "{primary}" -O "$TMPDIR/gost.tgz"
else
  echo "Neither curl nor wget is available on the VPS" >&2
  exit 1
fi
if command -v sha256sum >/dev/null 2>&1; then
  echo "{expected_sha256}  $TMPDIR/gost.tgz" | sha256sum -c -
elif command -v shasum >/dev/null 2>&1; then
  echo "{expected_sha256}  $TMPDIR/gost.tgz" | shasum -a 256 -c -
else
  echo "Neither sha256sum nor shasum is available to verify gost archive" >&2
  exit 1
fi
tar -xzf "$TMPDIR/gost.tgz" -C "$TMPDIR"
install -m 0755 "$TMPDIR/gost" /usr/local/bin/gost
/usr/local/bin/gost -V
"#
    ))
}

fn build_systemd_script(socks_port: u16, socks_user: &str, socks_pass: &str) -> String {
    format!(
        r#"set -e
umask 077
install -d -m 700 /etc/gost
cat <<'EOF' > /etc/gost/config.yaml
services:
  - name: anchorip-socks5
    addr: ":{socks_port}"
    handler:
      type: socks5
      auth:
        username: "{socks_user}"
        password: "{socks_pass}"
      metadata:
        udp: true
    listener:
      type: tcp
EOF
chmod 600 /etc/gost/config.yaml
cat <<'EOF' > /etc/systemd/system/gost.service
[Unit]
Description=AnchorIP GOST SOCKS5 Jump Proxy
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=/usr/local/bin/gost -C /etc/gost/config.yaml
Restart=always
RestartSec=3
LimitNOFILE=65536

[Install]
WantedBy=multi-user.target
EOF
chmod 600 /etc/systemd/system/gost.service
systemctl daemon-reload
systemctl enable gost
systemctl restart gost
sleep 1
systemctl is-active --quiet gost
"#
    )
}

fn build_firewall_verify_script(socks_port: u16) -> String {
    format!(
        r#"set -e
if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -qi "Status: active"; then
  ufw allow {socks_port}/tcp >/dev/null 2>&1 || true
  ufw allow {socks_port}/udp >/dev/null 2>&1 || true
elif command -v firewall-cmd >/dev/null 2>&1 && firewall-cmd --state >/dev/null 2>&1; then
  firewall-cmd --permanent --add-port={socks_port}/tcp >/dev/null 2>&1 || true
  firewall-cmd --permanent --add-port={socks_port}/udp >/dev/null 2>&1 || true
  firewall-cmd --reload >/dev/null 2>&1 || true
elif command -v iptables >/dev/null 2>&1; then
  iptables -C INPUT -p tcp --dport {socks_port} -j ACCEPT 2>/dev/null || iptables -I INPUT -p tcp --dport {socks_port} -j ACCEPT 2>/dev/null || true
  iptables -C INPUT -p udp --dport {socks_port} -j ACCEPT 2>/dev/null || iptables -I INPUT -p udp --dport {socks_port} -j ACCEPT 2>/dev/null || true
fi
if command -v ss >/dev/null 2>&1; then
  ss -tln | grep -q ":{socks_port} "
elif command -v netstat >/dev/null 2>&1; then
  netstat -tln | grep -q ":{socks_port} "
fi
systemctl is-active gost
"#
    )
}

pub async fn deploy_vps_gost(
    app: AppHandle,
    mut request: VpsDeployRequest,
    local_mixed_port: u16,
) -> Result<VpsDeployResult> {
    // Move secrets into Zeroizing containers right away so they are wiped on every exit path.
    let secret = Zeroizing::new(std::mem::take(&mut request.secret));
    let passphrase = request.key_passphrase.take().map(Zeroizing::new);
    let expected_host_fingerprint = request.expected_host_fingerprint.take();

    let host = request.host.trim().to_owned();
    let username = request.username.trim().to_owned();
    let ssh_port = request.ssh_port;
    let socks_port = request.socks_port;
    let proxy_port = request.via_local_proxy.then_some(local_mixed_port);

    if let Err(err) = validate_request(&VpsDeployRequest {
        secret: "non-empty".to_owned(),
        key_passphrase: None,
        ..request
    }) {
        emit_log(&app, 1, "参数校验失败", format!("✗ {err}"), true, Some(err.to_string()));
        return Err(err);
    }
    if secret.is_empty() {
        let err = anyhow!("SSH password or private key is required");
        emit_log(&app, 1, "参数校验失败", format!("✗ {err}"), true, Some(err.to_string()));
        return Err(err);
    }

    let result = run_deploy_steps(
        &app,
        &host,
        ssh_port,
        &username,
        request.auth_method,
        secret,
        passphrase,
        socks_port,
        proxy_port,
        expected_host_fingerprint,
    )
    .await;

    if let Err(ref err) = result {
        emit_log(
            &app,
            5,
            "部署失败",
            format!("✗ {err:#}"),
            true,
            Some(format!("{err:#}")),
        );
    }

    result
}

#[allow(clippy::too_many_arguments, clippy::cognitive_complexity)]
async fn run_deploy_steps(
    app: &AppHandle,
    host: &str,
    ssh_port: u16,
    username: &str,
    auth_method: VpsAuthMethod,
    secret: Zeroizing<String>,
    passphrase: Option<Zeroizing<String>>,
    socks_port: u16,
    proxy_port: Option<u16>,
    expected_host_fingerprint: Option<String>,
) -> Result<VpsDeployResult> {
    let via_desc = match proxy_port {
        Some(port) => format!("经由本地代理 127.0.0.1:{port} "),
        None => String::new(),
    };
    emit_log(
        app,
        1,
        "执行中 (1/5)",
        format!("[1/5] 正在{via_desc}SSH 连接 {host}:{ssh_port}..."),
        false,
        None,
    );

    let stream = open_ssh_stream(host, ssh_port, proxy_port).await?;
    let ssh_config = Arc::new(client::Config {
        inactivity_timeout: Some(Duration::from_secs(60)),
        ..Default::default()
    });
    let rejection = Arc::new(Mutex::new(None));
    let handler = DeploySshHandler {
        host_key_id: format_host_port(host, ssh_port),
        expected_fingerprint: expected_host_fingerprint,
        rejection: Arc::clone(&rejection),
    };
    let mut session = match timeout(CONNECT_TIMEOUT, client::connect_stream(ssh_config, stream, handler)).await {
        Ok(Ok(session)) => session,
        Ok(Err(err)) => {
            let rej = rejection.lock().take();
            if let Some(rej) = rej {
                return Err(rej.to_error());
            }
            return Err(err).context("SSH handshake failed");
        }
        Err(_) => bail!("SSH handshake timed out"),
    };

    // Authenticate and drop/zeroize the SSH secret immediately afterward.
    let auth_result = match auth_method {
        VpsAuthMethod::Password => session
            .authenticate_password(username, secret.as_str())
            .await
            .context("SSH password authentication error")?,
        VpsAuthMethod::PrivateKey => {
            let key = decode_secret_key(secret.as_str(), passphrase.as_deref().map(String::as_str))
                .context("failed to parse SSH private key")?;
            let hash_alg = session
                .best_supported_rsa_hash()
                .await
                .context("failed to negotiate RSA hash algorithm")?
                .flatten();
            session
                .authenticate_publickey(username, PrivateKeyWithHashAlg::new(Arc::new(key), hash_alg))
                .await
                .context("SSH public key authentication error")?
        }
    };
    drop(secret);
    drop(passphrase);

    if !auth_result.success() {
        bail!("SSH authentication rejected for user '{username}'");
    }

    let (code, sys_info, stderr) = exec_remote(
        &session,
        "uname -s && uname -m && command -v systemctl >/dev/null 2>&1 && (grep -m1 PRETTY_NAME /etc/os-release 2>/dev/null | cut -d= -f2 | tr -d '\"' || echo Linux)",
    )
    .await?;
    if code != 0 {
        bail!("VPS environment check failed (systemd Linux required): {stderr}");
    }
    let mut lines = sys_info.lines();
    let os_name = lines.next().unwrap_or_default().trim();
    let arch_raw = lines.next().unwrap_or_default().trim();
    let distro = lines.next().unwrap_or("Linux").trim();
    if !os_name.eq_ignore_ascii_case("linux") {
        bail!("Unsupported VPS OS: {os_name} (Linux required)");
    }
    let arch = map_arch(arch_raw)?;

    emit_log(
        app,
        2,
        "执行中 (2/5)",
        format!("✓ SSH 认证成功 ({distro} · linux/{arch})\n[2/5] 正在安装 gost v{GOST_VERSION}..."),
        false,
        None,
    );

    let install_cmd = build_install_gost_script(arch)?;
    let (code, out, err) = exec_remote(&session, &install_cmd).await?;
    if code != 0 {
        bail!("Failed to install gost v{GOST_VERSION}: {err} {out}");
    }

    emit_log(
        app,
        3,
        "执行中 (3/5)",
        format!("✓ gost 安装完成\n[3/5] 正在生成 16 位强密码并配置 systemd 服务 (端口 {socks_port})..."),
        false,
        None,
    );

    let socks_user = format!("fip_{}", random_alnum(6)?.to_ascii_lowercase());
    let socks_pass = random_alnum(16)?;
    let systemd_cmd = build_systemd_script(socks_port, &socks_user, &socks_pass);
    let (code, out, err) = exec_remote(&session, &systemd_cmd).await?;
    if code != 0 {
        bail!("Failed to start gost systemd service: {err} {out}");
    }

    emit_log(
        app,
        4,
        "执行中 (4/5)",
        format!("✓ gost 服务已启动，正在放行防火墙端口 {socks_port} 并校验监听状态..."),
        false,
        None,
    );

    let verify_cmd = build_firewall_verify_script(socks_port);
    let (code, out, err) = exec_remote(&session, &verify_cmd).await?;
    if code != 0 {
        bail!("Service verification failed on port {socks_port}: {err} {out}");
    }

    let _ = session
        .disconnect(russh::Disconnect::ByApplication, "AnchorIP deploy complete", "en")
        .await;

    emit_log(
        app,
        5,
        "✓ 部署成功",
        format!("✓ 连通性与服务状态验证通过！已销毁内存 SSH 凭据，并自动回填 {host}:{socks_port}。"),
        true,
        None,
    );

    Ok(VpsDeployResult {
        host: host.to_owned(),
        port: socks_port,
        username: socks_user,
        password: socks_pass,
        proxy_type: HopProxyType::Socks5,
        udp: true,
    })
}

#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum VpsMaintainAction {
    CheckStatus,
    RestartGost,
    RotatePort { new_port: u16 },
}

#[derive(Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct VpsMaintainRequest {
    pub host: String,
    #[serde(default = "default_ssh_port")]
    pub ssh_port: u16,
    #[serde(default = "default_ssh_user")]
    pub username: String,
    #[serde(default)]
    pub auth_method: VpsAuthMethod,
    pub secret: String,
    #[serde(default)]
    pub key_passphrase: Option<String>,
    #[serde(default = "default_true")]
    pub via_local_proxy: bool,
    #[serde(default)]
    pub expected_host_fingerprint: Option<String>,
    pub action: VpsMaintainAction,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct VpsMaintainResult {
    pub ok: bool,
    pub summary: String,
    pub output: String,
    pub rotated_endpoint: Option<VpsDeployResult>,
}

pub async fn maintain_vps_gost(
    app: AppHandle,
    mut request: VpsMaintainRequest,
    local_mixed_port: u16,
) -> Result<VpsMaintainResult> {
    let secret = Zeroizing::new(std::mem::take(&mut request.secret));
    let passphrase = request.key_passphrase.take().map(Zeroizing::new);
    let host = request.host.trim().to_owned();
    let username = request.username.trim().to_owned();
    let ssh_port = request.ssh_port;
    let proxy_port = request.via_local_proxy.then_some(local_mixed_port);

    if host.is_empty()
        || host.chars().any(|c| c.is_whitespace() || c.is_control())
        || username.is_empty()
        || username.chars().any(char::is_control)
        || ssh_port == 0
        || secret.is_empty()
    {
        bail!("请填写合法的 VPS 地址、SSH 端口、用户名与凭据");
    }

    emit_log(
        &app,
        1,
        "连接 VPS 中...",
        format!("正在连接 {host}:{ssh_port} 执行维护操作..."),
        false,
        None,
    );

    let stream = open_ssh_stream(&host, ssh_port, proxy_port).await?;
    let ssh_config = Arc::new(client::Config {
        inactivity_timeout: Some(Duration::from_secs(60)),
        ..Default::default()
    });
    let rejection = Arc::new(Mutex::new(None));
    let handler = DeploySshHandler {
        host_key_id: format_host_port(&host, ssh_port),
        expected_fingerprint: request.expected_host_fingerprint.take(),
        rejection: Arc::clone(&rejection),
    };
    let mut session = match timeout(CONNECT_TIMEOUT, client::connect_stream(ssh_config, stream, handler)).await {
        Ok(Ok(session)) => session,
        Ok(Err(err)) => {
            let rej = rejection.lock().take();
            if let Some(rej) = rej {
                return Err(rej.to_error());
            }
            return Err(err).context("SSH handshake failed");
        }
        Err(_) => bail!("SSH handshake timed out"),
    };

    let auth_result = match request.auth_method {
        VpsAuthMethod::Password => session
            .authenticate_password(&username, secret.as_str())
            .await
            .context("SSH password authentication error")?,
        VpsAuthMethod::PrivateKey => {
            let key = decode_secret_key(secret.as_str(), passphrase.as_deref().map(String::as_str))
                .context("failed to parse SSH private key")?;
            let hash_alg = session
                .best_supported_rsa_hash()
                .await
                .context("failed to negotiate RSA hash algorithm")?
                .flatten();
            session
                .authenticate_publickey(&username, PrivateKeyWithHashAlg::new(Arc::new(key), hash_alg))
                .await
                .context("SSH public key authentication error")?
        }
    };
    drop(secret);
    drop(passphrase);

    if !auth_result.success() {
        bail!("SSH authentication rejected for user '{username}'");
    }

    let result = match request.action {
        VpsMaintainAction::CheckStatus => {
            let (code, out, err) = exec_remote(
                &session,
                "echo \"service: $(systemctl is-active gost 2>&1 || true)\" && systemctl status gost --no-pager -n 6 2>&1 | tail -n 10",
            )
            .await?;
            let ok = code == 0 && out.contains("service: active");
            let summary = if ok {
                "gost 服务运行正常".to_owned()
            } else {
                "gost 服务未运行或存在异常".to_owned()
            };
            VpsMaintainResult {
                ok,
                summary,
                output: if out.is_empty() { err } else { out },
                rotated_endpoint: None,
            }
        }
        VpsMaintainAction::RestartGost => {
            let (code, out, err) = exec_remote(
                &session,
                "systemctl restart gost && sleep 1 && systemctl is-active gost",
            )
            .await?;
            if code != 0 {
                bail!("重启 gost 失败：{err} {out}");
            }
            VpsMaintainResult {
                ok: true,
                summary: "gost 服务已重启并恢复运行".to_owned(),
                output: out,
                rotated_endpoint: None,
            }
        }
        VpsMaintainAction::RotatePort { new_port } => {
            if new_port < 1024 {
                bail!("新端口需为 1024-65535 之间的高位端口");
            }
            let _ = exec_remote(
                &session,
                "umask 077; [ -f /etc/systemd/system/gost.service ] && cp -p /etc/systemd/system/gost.service /etc/systemd/system/gost.service.anchorip.bak || true; [ -f /etc/gost/config.yaml ] && cp -p /etc/gost/config.yaml /etc/gost/config.yaml.anchorip.bak || true",
            )
            .await;
            let rollback_cmd = "[ -f /etc/systemd/system/gost.service.anchorip.bak ] && mv -f /etc/systemd/system/gost.service.anchorip.bak /etc/systemd/system/gost.service || true; [ -f /etc/gost/config.yaml.anchorip.bak ] && mv -f /etc/gost/config.yaml.anchorip.bak /etc/gost/config.yaml || true; systemctl daemon-reload && systemctl restart gost || true";

            let socks_user = format!("fip_{}", random_alnum(6)?.to_ascii_lowercase());
            let socks_pass = random_alnum(16)?;
            let systemd_cmd = build_systemd_script(new_port, &socks_user, &socks_pass);
            let (code, out, err) = exec_remote(&session, &systemd_cmd).await?;
            if code != 0 {
                let _ = exec_remote(&session, rollback_cmd).await;
                bail!("切换端口失败（已自动回滚旧配置）：{err} {out}");
            }
            let verify_cmd = build_firewall_verify_script(new_port);
            let (code, out, err) = exec_remote(&session, &verify_cmd).await?;
            if code != 0 {
                let _ = exec_remote(&session, rollback_cmd).await;
                bail!("新端口 {new_port} 校验失败（已自动回滚旧配置）：{err} {out}");
            }
            let _ = exec_remote(
                &session,
                "rm -f /etc/systemd/system/gost.service.anchorip.bak /etc/gost/config.yaml.anchorip.bak",
            )
            .await;
            VpsMaintainResult {
                ok: true,
                summary: format!("已切换至新端口 {new_port} 并轮换 16 位强密码"),
                output: out,
                rotated_endpoint: Some(VpsDeployResult {
                    host: host.clone(),
                    port: new_port,
                    username: socks_user,
                    password: socks_pass,
                    proxy_type: HopProxyType::Socks5,
                    udp: true,
                }),
            }
        }
    };

    let _ = session
        .disconnect(russh::Disconnect::ByApplication, "AnchorIP maintain complete", "en")
        .await;

    emit_log(
        &app,
        TOTAL_STAGES,
        if result.ok {
            "✓ 维护完成"
        } else {
            "⚠ 服务异常"
        },
        format!("✓ {}（已擦除内存 SSH 凭据）", result.summary),
        true,
        None,
    );

    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn map_arch_accepts_amd64_and_arm64() {
        assert_eq!(map_arch("x86_64").ok(), Some("amd64"));
        assert_eq!(map_arch("aarch64").ok(), Some("arm64"));
        assert!(map_arch("mips64").is_err());
    }

    #[test]
    fn random_alnum_generates_exact_length_alphanumeric() {
        let token = random_alnum(16).unwrap_or_default();
        assert_eq!(token.len(), 16);
        assert!(token.bytes().all(|b| b.is_ascii_alphanumeric()));
    }

    #[test]
    fn debug_redacts_ssh_and_socks_secrets() {
        let req = VpsDeployRequest {
            host: "198.23.214.88".to_owned(),
            ssh_port: 22,
            username: "root".to_owned(),
            auth_method: VpsAuthMethod::Password,
            secret: "top-secret-root-pw".to_owned(),
            key_passphrase: Some("top-secret-passphrase".to_owned()),
            socks_port: 20880,
            via_local_proxy: true,
            expected_host_fingerprint: None,
        };
        let rendered = format!("{req:?}");
        assert!(!rendered.contains("top-secret-root-pw"));
        assert!(!rendered.contains("top-secret-passphrase"));
    }

    #[test]
    fn host_key_tofu_rejects_unverified_and_mismatch_before_auth() {
        let mut hosts = BTreeMap::new();
        // First connect without explicit fingerprint must reject and report fingerprint.
        let first = verify_or_pin_host_key("1.2.3.4:22", "ssh-ed25519", "SHA256:aaa", None, &mut hosts);
        assert!(matches!(first, Err(HostKeyRejection::FirstConnect { .. })));

        // Confirmed fingerprint pins the host.
        let pinned = verify_or_pin_host_key(
            "1.2.3.4:22",
            "ssh-ed25519",
            "SHA256:aaa",
            Some("SHA256:aaa"),
            &mut hosts,
        );
        assert_eq!(pinned.ok(), Some(true));

        // Subsequent connections with matching key pass automatically.
        let repeat = verify_or_pin_host_key("1.2.3.4:22", "ssh-ed25519", "SHA256:aaa", None, &mut hosts);
        assert_eq!(repeat.ok(), Some(false));

        // Changed key (MITM or reinstall) must reject unless explicitly confirmed.
        let mitm = verify_or_pin_host_key("1.2.3.4:22", "ssh-ed25519", "SHA256:bbb", None, &mut hosts);
        assert!(matches!(mitm, Err(HostKeyRejection::Mismatch { .. })));
    }
}
