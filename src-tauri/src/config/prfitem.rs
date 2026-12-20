use super::{PrfExtra, PrfItem, PrfOption};

use crate::{
    config::profiles,
    utils::{
        dirs, help,
        network::{NetworkManager, ProxyType},
        tmpl,
    },
};
use anyhow::{Context as _, Result, bail};
use clash_verge_subscription::decode_subscription;
use std::time::Duration;
use tokio::fs;
use tristr::alias::String;
// TODO, use other re-export
use reqwest_dav::re_exports::url::form_urlencoded;
use tauri::Url;

/// Builds an item from a partial value that must include `itype`.
pub(super) async fn build_profile(item: &PrfItem, file_data: Option<String>) -> Result<PrfItem> {
    let itype = item
        .itype
        .as_ref()
        .ok_or_else(|| anyhow::anyhow!("type should not be null"))?;
    match itype.as_str() {
        "remote" => {
            let url = item
                .url
                .as_ref()
                .ok_or_else(|| anyhow::anyhow!("url should not be null"))?;
            let name = item.name.as_ref();
            let desc = item.desc.as_ref();
            let option = item.option.as_ref();
            build_remote_profile(url, name, desc, option).await
        }
        "local" => {
            let name = item.name.clone().unwrap_or_else(|| "Local File".into());
            let desc = item.desc.clone().unwrap_or_else(|| "".into());
            let option = item.option.as_ref();
            from_local(name, desc, file_data, option).await
        }
        typ => bail!("invalid profile item type \"{typ}\""),
    }
}

async fn append_companion_item(item: &mut PrfItem) -> Result<String> {
    profiles::append_profile(item).await?;
    item.uid
        .clone()
        .ok_or_else(|| anyhow::anyhow!("appended companion item has no uid"))
}

async fn prepare_profile_options(source: Option<&PrfOption>) -> Result<PrfOption> {
    let mut options = PrfOption {
        update_interval: source.and_then(|options| options.update_interval),
        merge: source.and_then(|options| options.merge.clone()),
        script: source.and_then(|options| options.script.clone()),
        rules: source.and_then(|options| options.rules.clone()),
        proxies: source.and_then(|options| options.proxies.clone()),
        groups: source.and_then(|options| options.groups.clone()),
        ..PrfOption::default()
    };
    if options.merge.is_none() {
        options.merge = Some(append_companion_item(&mut build_merge_profile(None)).await?);
    }
    if options.script.is_none() {
        options.script = Some(append_companion_item(&mut build_script_profile(None)).await?);
    }
    if options.rules.is_none() {
        options.rules = Some(append_companion_item(&mut from_rules()).await?);
    }
    if options.proxies.is_none() {
        options.proxies = Some(append_companion_item(&mut from_proxies()).await?);
    }
    if options.groups.is_none() {
        options.groups = Some(append_companion_item(&mut from_groups()).await?);
    }
    Ok(options)
}

async fn from_local(
    name: String,
    desc: String,
    file_data: Option<String>,
    option: Option<&PrfOption>,
) -> Result<PrfItem> {
    let uid = help::get_uid("L").into();
    let file = format!("{uid}.yaml").into();
    let options = prepare_profile_options(option).await?;
    Ok(PrfItem {
        uid: Some(uid),
        itype: Some("local".into()),
        name: Some(name),
        desc: Some(desc),
        file: Some(file),
        url: None,
        selected: None,
        extra: None,
        option: Some(options),
        home: None,
        updated: Some(chrono::Local::now().timestamp() as usize),
        file_data: Some(file_data.unwrap_or_else(|| tmpl::ITEM_LOCAL.into())),
    })
}

pub(crate) struct DownloadedSubscription {
    url: Url,
    suggested_name: Option<std::string::String>,
    extra: Option<PrfExtra>,
    update_interval_minutes: Option<u64>,
    home: Option<String>,
    body: String,
}

pub(crate) struct RemoteProfileRefresh {
    pub(super) extra: Option<PrfExtra>,
    pub(super) home: Option<String>,
    pub(super) updated: usize,
    pub(super) option: PrfOption,
    pub(super) body: String,
}

pub(crate) async fn build_remote_profile(
    url: &str,
    name: Option<&String>,
    desc: Option<&String>,
    option: Option<&PrfOption>,
) -> Result<PrfItem> {
    let (route, downloaded) = fetch_subscription(url, option, false).await?;
    let mut options = option.cloned().unwrap_or_default();
    remember_route(&mut options, route);
    finish_remote_profile(downloaded, name, desc, Some(&options)).await
}

pub(super) async fn finish_remote_profile(
    mut downloaded: DownloadedSubscription,
    name: Option<&String>,
    desc: Option<&String>,
    option: Option<&PrfOption>,
) -> Result<PrfItem> {
    let uid: String = help::get_uid("R").into();
    let file = format!("{uid}.yaml").into();
    let name = name
        .cloned()
        .or_else(|| downloaded.suggested_name.take().map(Into::into))
        .unwrap_or_else(|| "Remote File".into());
    let url = downloaded.url.as_str().into();
    let RemoteProfileRefresh {
        extra,
        home,
        updated,
        option: mut saved,
        body,
    } = prepare_remote_refresh(downloaded, option).await?;
    if let Some(source) = option {
        saved.update_interval = source.update_interval.or(saved.update_interval);
        saved.allow_auto_update = source.allow_auto_update.or(saved.allow_auto_update);
        saved.with_proxy = source.with_proxy;
        saved.self_proxy = source.self_proxy;
        saved.user_agent = source.user_agent.clone();
        saved.timeout_seconds = source.timeout_seconds;
    }

    Ok(PrfItem {
        uid: Some(uid),
        itype: Some("remote".into()),
        name: Some(name),
        desc: desc.cloned(),
        file: Some(file),
        url: Some(url),
        selected: None,
        extra,
        option: Some(saved),
        home,
        updated: Some(updated),
        file_data: Some(body),
    })
}

pub(crate) fn subscription_proxy(options: Option<&PrfOption>) -> ProxyType {
    if options.and_then(|options| options.self_proxy) == Some(true) {
        ProxyType::Localhost
    } else if options.and_then(|options| options.with_proxy) == Some(true) {
        ProxyType::System
    } else {
        ProxyType::None
    }
}

pub(super) fn remember_route(option: &mut PrfOption, route: ProxyType) {
    if route != ProxyType::None && subscription_proxy(Some(option)) != route {
        option.self_proxy = Some(route == ProxyType::Localhost);
        option.with_proxy = Some(route == ProxyType::System);
    }
}

fn download_routes(preferred: ProxyType, system_available: bool, direct_only: bool) -> Vec<ProxyType> {
    use ProxyType::{Localhost, None as Direct, System};
    match (preferred, system_available) {
        (Direct, _) if direct_only => vec![Direct],
        (Direct, true) => vec![Direct, System, Localhost],
        (System, true) => vec![System, Localhost],
        (Localhost, true) => vec![Localhost, System],
        (Localhost | System, false) => vec![Localhost],
        (Direct, false) => vec![Direct, Localhost],
    }
}

fn request_failure(error: &anyhow::Error) -> &'static str {
    if error.chain().any(|e| e.to_string().contains("TLS 1.0/1.1")) {
        return "订阅服务器使用旧版 TLS 1.0/1.1，需支持 TLS 1.2 或以上";
    }
    if let Some(err) = error.downcast_ref::<reqwest::Error>() {
        if err.is_timeout() {
            return "请求超时";
        }
        if err.is_body() || err.is_decode() {
            return "读取响应失败，请检查订阅是否超过 4 MiB";
        }
    }
    for cause in error.chain() {
        if let Some(io) = cause.downcast_ref::<std::io::Error>()
            && io.kind() == std::io::ErrorKind::ConnectionRefused
        {
            return "连接被拒绝，请确认服务和代理端口";
        }
        let message = cause.to_string().to_ascii_lowercase();
        if message.contains("certificate") || message.contains("tls") {
            return "TLS 证书或握手失败";
        }
        if message.contains("dns error") || message.contains("failed to lookup") {
            return "域名解析失败";
        }
    }
    "连接失败，请检查网络和代理设置"
}

struct DownloadError {
    reason: std::string::String,
    retry: bool,
}

impl DownloadError {
    fn retry(reason: &str) -> Self {
        Self {
            reason: reason.to_owned(),
            retry: true,
        }
    }
}

async fn try_routes<T: Send, F, Fut>(routes: &[ProxyType], mut fetch: F) -> Result<(ProxyType, T)>
where
    F: FnMut(ProxyType) -> Fut + Send,
    Fut: Future<Output = Result<T, DownloadError>> + Send,
{
    use clash_verge_task::retry::{RetryError, RetryPolicy, retry_with_state};
    let attempts = std::num::NonZeroUsize::new(routes.len()).context("缺少可用的订阅下载方式")?;
    let policy = RetryPolicy::fixed(attempts, Duration::ZERO);
    let state = (Vec::<std::string::String>::new(), &mut fetch, routes);
    retry_with_state(policy, state, |(failures, fetch, routes), index| {
        Box::pin(async move {
            let route = routes[index];
            let name = match route {
                ProxyType::None => "直连",
                ProxyType::System => "系统代理",
                ProxyType::Localhost => "AnchorIP 代理",
            };
            match fetch(route).await {
                Ok(data) => Ok((route, data)),
                Err(err) => {
                    failures.push(format!("{name} {}", err.reason));
                    let error = anyhow::anyhow!(failures.join("；"));
                    Err(if err.retry {
                        RetryError::Retry(error)
                    } else {
                        RetryError::Stop(error)
                    })
                }
            }
        })
    })
    .await
}

pub(crate) async fn fetch_subscription(
    url: &str,
    option: Option<&PrfOption>,
    direct_only: bool,
) -> Result<(ProxyType, DownloadedSubscription)> {
    let url = fix_dirty_url(url.trim()).map_err(|_| anyhow::anyhow!("订阅链接格式无效"))?;
    anyhow::ensure!(
        matches!(url.scheme(), "https" | "http") && url.has_host(),
        "订阅链接需要 HTTP 或 HTTPS 地址"
    );
    let preferred = subscription_proxy(option);
    let loopback = matches!(url.host_str(), Some("localhost" | "[::1]"))
        || url
            .host_str()
            .and_then(|host| host.parse::<std::net::Ipv4Addr>().ok())
            .is_some_and(|ip| ip.is_loopback());
    let routes = download_routes(
        preferred,
        NetworkManager::system_proxy().is_some(),
        direct_only || loopback,
    );
    try_routes(&routes, |proxy| download_subscription(&url, option, proxy)).await
}

async fn download_subscription(
    url: &Url,
    option: Option<&PrfOption>,
    proxy: ProxyType,
) -> Result<DownloadedSubscription, DownloadError> {
    let accept_invalid_certs = option.is_some_and(|o| o.danger_accept_invalid_certs.unwrap_or(false));
    let user_agent = option
        .and_then(|o| o.user_agent.clone())
        .filter(|s| !s.trim().is_empty());
    let timeout = option.and_then(|o| o.timeout_seconds).filter(|s| *s > 0).unwrap_or(20);
    let resp = NetworkManager::new()
        .get(url.as_str(), proxy, Some(timeout), user_agent, accept_invalid_certs)
        .await
        .map_err(|err| DownloadError::retry(request_failure(&err)))?;

    decode_download(url, resp.status(), resp.headers(), resp.text())
}

fn decode_download(
    url: &Url,
    status: reqwest::StatusCode,
    headers: &reqwest::header::HeaderMap,
    body: &str,
) -> Result<DownloadedSubscription, DownloadError> {
    if !status.is_success() {
        let hint = match status.as_u16() {
            401 => "请检查订阅凭据",
            403 => "服务商拒绝访问，请核对订阅权限或链接",
            404 | 410 => "订阅地址不存在或已失效",
            429 => "请求过于频繁，请稍后重试",
            _ => "服务商返回错误",
        };
        return Err(DownloadError {
            reason: format!("HTTP {status}，{hint}"),
            retry: !matches!(status.as_u16(), 401 | 404 | 410 | 429),
        });
    }
    let document = decode_subscription(url, headers, body).map_err(|error| match error {
        clash_verge_subscription::SubscriptionError::MissingProviders => {
            DownloadError::retry("订阅缺少节点或代理提供商")
        }
        clash_verge_subscription::SubscriptionError::InvalidYaml(_) => {
            DownloadError::retry("返回内容不是有效的 Clash YAML，请检查订阅格式")
        }
    })?;
    if !document.has_sources {
        return Err(DownloadError::retry("订阅节点或代理提供商列表为空"));
    }
    let extra = document.usage.map(|usage| PrfExtra {
        upload: usage.upload,
        download: usage.download,
        total: usage.total,
        expire: usage.expire,
    });
    Ok(DownloadedSubscription {
        suggested_name: document.filename,
        update_interval_minutes: document.update_interval_minutes,
        home: document.home.map(Into::into),
        body: document.body.into(),
        url: url.clone(),
        extra,
    })
}

pub(crate) async fn prepare_remote_refresh(
    downloaded: DownloadedSubscription,
    option: Option<&PrfOption>,
) -> Result<RemoteProfileRefresh> {
    let mut options = prepare_profile_options(option).await?;
    options.update_interval = downloaded.update_interval_minutes;
    options.allow_auto_update = Some(true);
    Ok(RemoteProfileRefresh {
        extra: downloaded.extra,
        home: downloaded.home,
        updated: chrono::Local::now().timestamp() as usize,
        option: options,
        body: downloaded.body,
    })
}

pub(super) fn build_merge_profile(uid: Option<String>) -> PrfItem {
    let (id, template) = if let Some(uid) = uid {
        (uid, tmpl::ITEM_MERGE.into())
    } else {
        (help::get_uid("m").into(), tmpl::ITEM_MERGE_EMPTY.into())
    };
    let file = format!("{id}.yaml").into();

    PrfItem {
        uid: Some(id),
        itype: Some("merge".into()),
        file: Some(file),
        updated: Some(chrono::Local::now().timestamp() as usize),
        file_data: Some(template),
        ..Default::default()
    }
}

pub(super) fn build_script_profile(uid: Option<String>) -> PrfItem {
    let id = if let Some(uid) = uid {
        uid
    } else {
        help::get_uid("s").into()
    };
    let file = format!("{id}.js").into(); // js ext
    PrfItem {
        uid: Some(id),
        itype: Some("script".into()),
        file: Some(file),
        updated: Some(chrono::Local::now().timestamp() as usize),
        file_data: Some(tmpl::ITEM_SCRIPT.into()),
        ..Default::default()
    }
}

fn new_seq_item(prefix: &str, itype: &str, template: &str) -> PrfItem {
    let uid = help::get_uid(prefix).into();
    let file = format!("{uid}.yaml").into(); // yaml ext

    PrfItem {
        uid: Some(uid),
        itype: Some(itype.into()),
        file: Some(file),
        updated: Some(chrono::Local::now().timestamp() as usize),
        file_data: Some(template.into()),
        ..Default::default()
    }
}

pub(super) fn from_rules() -> PrfItem {
    new_seq_item("r", "rules", tmpl::ITEM_RULES)
}

pub(super) fn from_proxies() -> PrfItem {
    new_seq_item("p", "proxies", tmpl::ITEM_PROXIES)
}

pub(super) fn from_groups() -> PrfItem {
    new_seq_item("g", "groups", tmpl::ITEM_GROUPS)
}

pub(crate) async fn read_profile_item_file(file: Option<&str>) -> Result<String> {
    let file = file.ok_or_else(|| anyhow::anyhow!("could not find the file"))?;
    let path = dirs::app_profiles_dir()?.join(file);
    let content = fs::read_to_string(&path)
        .await
        .with_context(|| format!("failed to read the file \"{}\"", path.display()))?;
    Ok(content.into())
}

/// Fix URLs where query parameters are incorrectly appended to the path segment
///
/// Incorrect Example: https://example.com/path&param1=value1
pub(super) fn fix_dirty_url(input: &str) -> Result<Url> {
    let mut url = match Url::parse(input) {
        Ok(u) => u,
        Err(e) => {
            return Err(anyhow::anyhow!(
                "failed to parse subscription URL: {:?}, input: {}",
                e,
                help::mask_url(input)
            ));
        }
    };

    if url.query().is_none() && url.path().contains('&') {
        let path = url.path().to_string();

        if let Some((clean_path, dirty_params)) = path.split_once('&') {
            url.set_path(clean_path);

            url.query_pairs_mut()
                .extend_pairs(form_urlencoded::parse(dirty_params.as_bytes()));
        }
    }

    Ok(url)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::{
        io::{AsyncBufReadExt as _, AsyncWriteExt as _, BufReader},
        net::TcpListener,
    };

    #[tokio::test]
    async fn one_failed_download_does_not_cancel_three_other_subscriptions() -> Result<()> {
        use ProxyType::{Localhost, None as Direct, System};
        use futures::{StreamExt as _, stream};
        use reqwest::StatusCode;

        let url = Url::parse("https://example.invalid/private-token?secret=do-not-show")?;
        let routes = download_routes(Direct, true, false);
        let results = stream::iter(0..4)
            .map(|index| {
                let url = &url;
                try_routes(&routes, move |route| async move {
                    let (status, body) = match (index, route) {
                        (0, Direct) | (1, Direct) => (StatusCode::FORBIDDEN, "do-not-show"),
                        (0, _) => return Err(DownloadError::retry("连接被拒绝")),
                        (2, Direct) => (StatusCode::OK, "proxies: []"),
                        (2, System) => (StatusCode::OK, "<html>login</html>"),
                        _ => (StatusCode::OK, "proxies: [{ name: test, type: direct }]"),
                    };
                    decode_download(url, status, &Default::default(), body)
                })
            })
            .buffered(4)
            .collect::<Vec<_>>()
            .await;
        let failure = results[0]
            .as_ref()
            .err()
            .context("first subscription should fail")?
            .to_string();
        assert!(failure.contains("403") && failure.contains("连接被拒绝"));
        assert!(!failure.contains("private-token") && !failure.contains("do-not-show"));
        assert_eq!(
            results
                .into_iter()
                .filter_map(Result::ok)
                .map(|(route, _)| route)
                .collect::<Vec<_>>(),
            [System, Localhost, Direct]
        );
        assert_eq!(download_routes(Direct, false, false), [Direct, Localhost]);
        assert_eq!(download_routes(Localhost, true, false), [Localhost, System]);
        Ok(())
    }

    #[test]
    fn explicit_refresh_never_crosses_the_proxy_boundary() {
        use ProxyType::{Localhost, None as Direct, System};
        for available in [true, false] {
            assert_eq!(download_routes(Direct, available, true), [Direct]);
            for preferred in [Localhost, System] {
                let routes = download_routes(preferred, available, false);
                assert!(!routes.contains(&Direct));
                assert!(routes.contains(&Localhost));
                assert_eq!(routes.contains(&System), available);
            }
        }
    }

    #[tokio::test]
    async fn import_and_refresh_share_subscription_decoding() -> Result<()> {
        const BODY: &str = "# keep this comment\nproxies: [{name: test, type: direct}]\n";
        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let url = format!("http://{}/subscription", listener.local_addr()?);
        let server = tokio::spawn(async move {
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\
                Content-Disposition: attachment; filename=remote.yaml\r\n\
                Profile-Update-Interval: 2\r\n\
                Profile-Web-Page-Url: https://example.invalid/\r\n\
                Subscription-Userinfo: upload=1; download=2; total=3; expire=4\r\n\r\n{BODY}",
                BODY.len()
            );
            for _ in 0..2 {
                let (socket, _) = listener.accept().await?;
                let mut socket = BufReader::new(socket);
                let mut line = std::string::String::new();
                loop {
                    line.clear();
                    if socket.read_line(&mut line).await? == 0 || line == "\r\n" {
                        break;
                    }
                }
                socket.get_mut().write_all(response.as_bytes()).await?;
            }
            Ok::<_, std::io::Error>(())
        });
        let option = PrfOption {
            update_interval: Some(0),
            allow_auto_update: Some(false),
            timeout_seconds: Some(5),
            merge: Some("test-merge".into()),
            script: Some("test-script".into()),
            rules: Some("test-rules".into()),
            proxies: Some("test-proxies".into()),
            groups: Some("test-groups".into()),
            ..Default::default()
        };
        let item: clash_verge_profile::PrfItem = build_remote_profile(&url, None, None, Some(&option)).await?;
        let refresh_option = PrfOption {
            update_interval: None,
            ..option
        };
        let (_, downloaded) = fetch_subscription(&url, Some(&refresh_option), false).await?;
        let refresh = prepare_remote_refresh(downloaded, Some(&refresh_option)).await?;
        server.await??;
        assert_eq!(item.itype.as_deref(), Some("remote"));
        assert_eq!(item.name.as_deref(), Some("remote.yaml"));
        assert_eq!(item.home.as_deref(), Some("https://example.invalid/"));
        assert_eq!(item.file_data.as_deref(), Some(BODY));
        assert_eq!(item.current_merge().map(String::as_str), Some("test-merge"));
        let usage = item.extra.context("expected decoded usage")?;
        assert_eq!((usage.upload, usage.download, usage.total, usage.expire), (1, 2, 3, 4));
        let fetched_option = item.option.context("expected profile options")?;
        assert_eq!(fetched_option.update_interval, Some(0));
        assert_eq!(fetched_option.allow_auto_update, Some(false));
        assert_eq!(fetched_option.timeout_seconds, Some(5));

        assert_eq!(refresh.body.as_str(), BODY);
        assert_eq!(refresh.home, item.home);
        let usage = refresh.extra.context("expected refresh usage")?;
        assert_eq!((usage.upload, usage.download, usage.total, usage.expire), (1, 2, 3, 4));
        assert_eq!(refresh.option.update_interval, Some(120));
        assert_eq!(
            PrfOption::merge(Some(&refresh.option), Some(&fetched_option)),
            Some(fetched_option)
        );
        Ok(())
    }
}
