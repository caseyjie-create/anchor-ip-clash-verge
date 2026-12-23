use crate::cmd::fixed_ip::{
    bind_domain_to_fixed_ip_line, get_exit_routes, simulate_fixed_ip_route, verify_fixed_ip_exit,
};
use crate::config::{Config, MixedPort, fixed_ip};
use crate::core::handle;
use clash_verge_config_render::{
    ExitLockMode, FixedIpConfig, RESIDENTIAL_PROXY_NAME, RouteQuery, RouteSimulationResult,
};
use serde::{Deserialize, Serialize};
use warp::Filter as _;
use warp::http::{HeaderValue, StatusCode};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalApiStatus {
    pub version: String,
    pub mode: String,
    pub fixed_ip_enabled: bool,
    pub active_line_count: usize,
    pub paused_count: usize,
    pub mixed_port: u16,
}

/// Sanitized line metadata returned by local API. Never exposes proxy credentials or passwords.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalApiLineSummary {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    pub ready: bool,
    pub architecture: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub local_port: Option<u16>,
    pub allow_lan: bool,
    pub local_port_has_auth: bool,
    pub fail_closed: bool,
    pub exit_lock_mode: ExitLockMode,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub locked_exit_ip: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub locked_exit_region: Option<String>,
    pub paused: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub paused_reason: Option<String>,
    pub bound_processes: Vec<String>,
    pub custom_domains_count: usize,
    pub preset_ids: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExplainQueryParams {
    #[serde(default)]
    host: String,
    #[serde(default)]
    process: Option<String>,
    #[serde(default)]
    mode: Option<String>,
    #[serde(default)]
    network: Option<String>,
    #[serde(default)]
    port: Option<u16>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CheckExitBody {
    #[serde(default)]
    line_id: Option<String>,
    #[serde(default)]
    family: Option<u8>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BindDomainBody {
    domain: String,
    #[serde(default)]
    line_id: Option<String>,
    #[serde(default)]
    process: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BindDomainResponse {
    #[serde(flatten)]
    pub route: RouteSimulationResult,
    /// UTC epoch milliseconds captured strictly after Mihomo config reload and save succeed.
    pub applied_at: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ObserveQueryParams {
    #[serde(default)]
    domain: String,
    #[serde(default)]
    process: Option<String>,
    #[serde(default)]
    since: Option<i64>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ObservedConnectionItem {
    pub process: String,
    pub process_unidentified: bool,
    pub host: String,
    pub outbound: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub actual_line_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub actual_line_name: Option<String>,
    pub rule: String,
    pub started_at: String,
    pub is_new_since: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ObserveResponse {
    pub observable: bool,
    pub domain: String,
    pub matched_count: usize,
    pub new_match_count: usize,
    pub multi_window_ambiguous: bool,
    pub unidentified_process_only: bool,
    pub items: Vec<ObservedConnectionItem>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

#[derive(Debug, Clone)]
pub(crate) struct RawObservedInput {
    pub host: String,
    pub process: String,
    pub is_inner: bool,
    pub chains: Vec<String>,
    pub rule: String,
    pub rule_payload: String,
    pub start: String,
}

fn domain_matches_host(domain: &str, host: &str) -> bool {
    let d = domain.trim().trim_end_matches('.').to_ascii_lowercase();
    let h = host.trim().trim_end_matches('.').to_ascii_lowercase();
    if d.is_empty() || h.is_empty() {
        return false;
    }
    h == d || h.ends_with(&format!(".{d}"))
}

fn connection_outbound_name(chains: &[String]) -> String {
    if let Some(rej) = chains
        .iter()
        .find(|c| c.eq_ignore_ascii_case("REJECT") || c.eq_ignore_ascii_case("REJECT-DROP"))
    {
        return rej.clone();
    }
    if let Some(dir) = chains.iter().find(|c| c.eq_ignore_ascii_case("DIRECT")) {
        return dir.clone();
    }
    if let Some(res) = chains
        .iter()
        .find(|c| *c == RESIDENTIAL_PROXY_NAME || c.starts_with("AnchorIP_ISP_"))
    {
        return res.clone();
    }
    chains.first().cloned().unwrap_or_default()
}

pub(crate) fn summarize_observed_connections(
    domain: &str,
    process_filter: Option<&str>,
    since_ms: Option<i64>,
    cfg: &FixedIpConfig,
    raw: &[RawObservedInput],
) -> ObserveResponse {
    let target_domain = domain.trim().trim_end_matches('.').to_ascii_lowercase();
    if target_domain.is_empty() {
        return ObserveResponse {
            observable: true,
            domain: String::new(),
            matched_count: 0,
            new_match_count: 0,
            multi_window_ambiguous: false,
            unidentified_process_only: false,
            items: Vec::new(),
            note: Some("缺少待观测域名".to_owned()),
        };
    }

    let resolved = cfg.resolved_line_proxy_names();
    let mut proxy_to_line: std::collections::HashMap<String, (String, String)> = std::collections::HashMap::new();
    for (line_id, (_, res_name)) in &resolved {
        let display_name = if line_id == "main" {
            "主专线".to_owned()
        } else {
            cfg.extra_profiles
                .iter()
                .find(|p| p.id == *line_id)
                .map_or_else(
                    || line_id.clone(),
                    |p| {
                        if p.name.trim().is_empty() {
                            p.id.clone()
                        } else {
                            p.name.trim().to_owned()
                        }
                    },
                )
        };
        proxy_to_line.insert(res_name.clone(), (line_id.clone(), display_name));
    }

    let proc_needle = process_filter
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty());

    let mut items: Vec<(Option<i64>, ObservedConnectionItem)> = Vec::new();

    for conn in raw {
        if conn.is_inner || !domain_matches_host(&target_domain, &conn.host) {
            continue;
        }
        let proc_name = conn.process.trim().to_owned();
        let process_unidentified = proc_name.is_empty();
        if let Some(ref needle) = proc_needle {
            let p_low = proc_name.to_ascii_lowercase();
            let stripped_needle = needle.strip_suffix(".exe").unwrap_or(needle);
            let stripped_proc = p_low.strip_suffix(".exe").unwrap_or(&p_low);
            if !process_unidentified && stripped_proc != stripped_needle {
                continue;
            }
        }
        let outbound = connection_outbound_name(&conn.chains);
        let (actual_line_id, actual_line_name) = proxy_to_line
            .get(&outbound)
            .map_or((None, None), |(id, name)| (Some(id.clone()), Some(name.clone())));

        let parsed_ms = chrono::DateTime::parse_from_rfc3339(&conn.start)
            .ok()
            .map(|dt| dt.timestamp_millis());
        let is_new_since = match (since_ms, parsed_ms) {
            (Some(s), Some(ts)) => ts >= s,
            (None, _) => true,
            (Some(_), None) => false,
        };

        let rule_str = if conn.rule_payload.trim().is_empty() {
            conn.rule.clone()
        } else {
            format!("{}({})", conn.rule, conn.rule_payload)
        };
        items.push((
            parsed_ms,
            ObservedConnectionItem {
                process: if process_unidentified {
                    "未知进程".to_owned()
                } else {
                    proc_name
                },
                process_unidentified,
                host: conn.host.clone(),
                outbound,
                actual_line_id,
                actual_line_name,
                rule: rule_str,
                started_at: conn.start.clone(),
                is_new_since,
            },
        ));
    }

    // If a browser process filter was requested and we have identified matches,
    // drop unidentified-process entries so they never pollute browser attribution.
    if proc_needle.is_some() && items.iter().any(|(_, i)| !i.process_unidentified) {
        items.retain(|(_, i)| !i.process_unidentified);
    }

    let new_match_count = items.iter().filter(|(_, i)| i.is_new_since).count();
    let matched_count = items.len();

    // When observing after a rule-apply timestamp and new connections exist,
    // evaluate process attribution and multi-outbound ambiguity over post-since
    // connections only so older pre-bind connections cannot poison the verdict.
    let use_new_window = since_ms.is_some() && new_match_count > 0;
    let mut proc_outbounds: std::collections::HashMap<String, std::collections::HashSet<String>> =
        std::collections::HashMap::new();
    for (_, item) in items.iter().filter(|(_, i)| !use_new_window || i.is_new_since) {
        let proc_key = if item.process_unidentified {
            "unknown".to_owned()
        } else {
            item.process.to_ascii_lowercase()
        };
        proc_outbounds
            .entry(proc_key)
            .or_default()
            .insert(item.outbound.clone());
    }

    let unidentified_process_only = {
        let mut scoped = items
            .iter()
            .filter(|(_, i)| !use_new_window || i.is_new_since)
            .peekable();
        scoped.peek().is_some() && scoped.all(|(_, i)| i.process_unidentified)
    };
    let multi_window_ambiguous = proc_outbounds.values().any(|set| set.len() > 1);

    // Prioritize post-since connections and newest timestamps before truncating
    // so long-lived pre-bind connections never evict newly observed requests.
    items.sort_by(|(ts_a, a), (ts_b, b)| {
        b.is_new_since
            .cmp(&a.is_new_since)
            .then_with(|| ts_b.cmp(ts_a))
    });
    let items: Vec<ObservedConnectionItem> = items.into_iter().take(12).map(|(_, i)| i).collect();

    ObserveResponse {
        observable: true,
        domain: target_domain,
        matched_count,
        new_match_count,
        multi_window_ambiguous,
        unidentified_process_only,
        items,
        note: if unidentified_process_only {
            Some("内核未上报这些连接的进程归属，无法确认是否来自当前浏览器".to_owned())
        } else if multi_window_ambiguous {
            Some("同一浏览器进程存在多条不同出站连接，无法唯一归因到当前标签页".to_owned())
        } else {
            None
        },
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ApiErrorBody {
    error: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    code: Option<String>,
}

pub(crate) fn is_allowed_extension_origin(origin: &str) -> bool {
    let trimmed = origin.trim();
    trimmed.starts_with("chrome-extension://")
        || trimmed.starts_with("moz-extension://")
        || trimmed.starts_with("extension://")
}

pub(crate) fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    if left.len() != right.len() {
        return false;
    }
    let mut diff = 0u8;
    for (a, b) in left.iter().zip(right.iter()) {
        diff |= a ^ b;
    }
    diff == 0
}

fn is_authorized(expected: &str, instance_hdr: Option<&str>, auth_hdr: Option<&str>) -> bool {
    if let Some(val) = instance_hdr
        && constant_time_eq(val.trim().as_bytes(), expected.as_bytes())
    {
        return true;
    }
    if let Some(raw) = auth_hdr
        && let Some(bearer) = raw.trim().strip_prefix("Bearer ").or_else(|| raw.trim().strip_prefix("bearer "))
        && constant_time_eq(bearer.trim().as_bytes(), expected.as_bytes())
    {
        return true;
    }
    false
}

fn json_response<T: Serialize>(status: StatusCode, payload: &T, origin: Option<&str>) -> warp::http::Response<String> {
    let body = serde_json::to_string(payload).unwrap_or_else(|_| "{\"error\":\"serialization_failed\"}".to_owned());
    let mut builder = warp::http::Response::builder()
        .status(status)
        .header("Content-Type", "application/json; charset=utf-8")
        .header("Cache-Control", "no-store");
    if let Some(orig) = origin
        && is_allowed_extension_origin(orig)
        && HeaderValue::from_str(orig).is_ok()
    {
        builder = builder
            .header("Access-Control-Allow-Origin", orig)
            .header("Vary", "Origin")
            .header("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Instance-Token")
            .header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    }
    builder.body(body).unwrap_or_default()
}

fn starting_response(origin: Option<&str>) -> warp::http::Response<String> {
    json_response(
        StatusCode::SERVICE_UNAVAILABLE,
        &ApiErrorBody {
            error: "AnchorIP is still starting up, please retry shortly".to_owned(),
            code: Some("STARTING".to_owned()),
        },
        origin,
    )
}

fn has_port_auth(username: Option<&str>, password: Option<&str>) -> bool {
    username.is_some_and(|u| !u.trim().is_empty()) && password.is_some_and(|p| !p.is_empty())
}

const fn architecture_label(use_three_hop: bool, skip_vps_hop: bool) -> &'static str {
    if !use_three_hop && skip_vps_hop {
        "direct-residential"
    } else if !use_three_hop {
        "direct-vps-two-hop"
    } else if skip_vps_hop {
        "no-vps-two-hop"
    } else {
        "three-hop-vps"
    }
}

pub(crate) async fn collect_lines_summary() -> Vec<LocalApiLineSummary> {
    let cfg = (**Config::fixed_ip().await.latest_arc()).clone();
    let pauses = fixed_ip::list_lock_pauses();
    let pause_map: std::collections::HashMap<&str, &str> = pauses
        .iter()
        .map(|p| (p.profile_id.as_str(), p.reason.as_str()))
        .collect();

    let mut lines = Vec::with_capacity(1 + cfg.extra_profiles.len());
    let main_paused = pause_map.get("main").copied();
    lines.push(LocalApiLineSummary {
        id: "main".to_owned(),
        name: "主专线".to_owned(),
        enabled: cfg.enabled,
        ready: cfg.is_ready(),
        architecture: architecture_label(cfg.use_three_hop, cfg.skip_vps_hop),
        local_port: cfg.local_port,
        allow_lan: cfg.local_port_allow_lan,
        local_port_has_auth: has_port_auth(cfg.local_port_username.as_deref(), cfg.local_port_password.as_deref()),
        fail_closed: cfg.fail_closed,
        exit_lock_mode: cfg.exit_lock_mode,
        locked_exit_ip: cfg.locked_exit_ip.clone(),
        locked_exit_region: cfg.locked_exit_region.clone(),
        paused: main_paused.is_some(),
        paused_reason: main_paused.map(ToOwned::to_owned),
        bound_processes: cfg.process_names.clone(),
        custom_domains_count: cfg.custom_domains.len(),
        preset_ids: cfg.preset_ids.clone(),
    });

    for extra in &cfg.extra_profiles {
        let extra_paused = pause_map.get(extra.id.as_str()).copied();
        lines.push(LocalApiLineSummary {
            id: extra.id.clone(),
            name: if extra.name.trim().is_empty() {
                extra.id.clone()
            } else {
                extra.name.trim().to_owned()
            },
            enabled: cfg.enabled && extra.enabled,
            ready: cfg.enabled && extra.is_ready(),
            architecture: architecture_label(extra.use_three_hop, extra.skip_vps_hop),
            local_port: extra.local_port,
            allow_lan: extra.local_port_allow_lan,
            local_port_has_auth: has_port_auth(
                extra.local_port_username.as_deref(),
                extra.local_port_password.as_deref(),
            ),
            fail_closed: extra.fail_closed,
            exit_lock_mode: extra.exit_lock_mode,
            locked_exit_ip: extra.locked_exit_ip.clone(),
            locked_exit_region: extra.locked_exit_region.clone(),
            paused: extra_paused.is_some(),
            paused_reason: extra_paused.map(ToOwned::to_owned),
            bound_processes: extra.process_names.clone(),
            custom_domains_count: extra.custom_domains.len(),
            preset_ids: extra.preset_ids.clone(),
        });
    }
    lines
}

pub fn routes(
    token: String,
) -> impl warp::Filter<Extract = (warp::http::Response<String>,), Error = warp::Rejection> + Clone {
    let options_preflight = warp::options()
        .and(warp::path("api"))
        .and(warp::path("v1"))
        .and(warp::path::tail())
        .and(warp::header::optional::<String>("origin"))
        .map(|_tail, origin: Option<String>| {
            let mut builder = warp::http::Response::builder().status(StatusCode::NO_CONTENT);
            if let Some(orig) = origin.as_deref()
                && is_allowed_extension_origin(orig)
                && HeaderValue::from_str(orig).is_ok()
            {
                builder = builder
                    .header("Access-Control-Allow-Origin", orig)
                    .header("Vary", "Origin")
                    .header("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Instance-Token")
                    .header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
                    .header("Access-Control-Max-Age", "600");
            }
            builder.body(String::new()).unwrap_or_default()
        });

    let auth_headers = warp::header::optional::<String>("x-instance-token")
        .and(warp::header::optional::<String>("authorization"))
        .and(warp::header::optional::<String>("origin"));

    let status_token = token.clone();
    let status_route = warp::get()
        .and(warp::path!("api" / "v1" / "status"))
        .and(auth_headers)
        .then(move |inst: Option<String>, auth: Option<String>, origin: Option<String>| {
            let expected = status_token.clone();
            async move {
                if !crate::utils::server::commands_ready() {
                    return starting_response(origin.as_deref());
                }
                if !is_authorized(&expected, inst.as_deref(), auth.as_deref()) {
                    return json_response(
                        StatusCode::UNAUTHORIZED,
                        &ApiErrorBody {
                            error: "Missing or invalid AnchorIP local API token".to_owned(),
                            code: Some("UNAUTHORIZED".to_owned()),
                        },
                        origin.as_deref(),
                    );
                }
                let lines = collect_lines_summary().await;
                let fixed_ip_enabled = Config::fixed_ip().await.latest_arc().enabled;
                let mixed_port = MixedPort::effective().await;
                let mode = Config::clash()
                    .await
                    .data_arc()
                    .0
                    .get("mode")
                    .and_then(|v| v.as_str())
                    .unwrap_or("rule")
                    .to_ascii_lowercase();
                let payload = LocalApiStatus {
                    version: env!("CARGO_PKG_VERSION").to_owned(),
                    mode,
                    fixed_ip_enabled,
                    active_line_count: lines.iter().filter(|l| l.ready).count(),
                    paused_count: lines.iter().filter(|l| l.paused).count(),
                    mixed_port,
                };
                json_response(StatusCode::OK, &payload, origin.as_deref())
            }
        });

    let lines_token = token.clone();
    let lines_route = warp::get()
        .and(warp::path!("api" / "v1" / "lines"))
        .and(auth_headers)
        .then(move |inst: Option<String>, auth: Option<String>, origin: Option<String>| {
            let expected = lines_token.clone();
            async move {
                if !crate::utils::server::commands_ready() {
                    return starting_response(origin.as_deref());
                }
                if !is_authorized(&expected, inst.as_deref(), auth.as_deref()) {
                    return json_response(
                        StatusCode::UNAUTHORIZED,
                        &ApiErrorBody {
                            error: "Missing or invalid AnchorIP local API token".to_owned(),
                            code: Some("UNAUTHORIZED".to_owned()),
                        },
                        origin.as_deref(),
                    );
                }
                let lines = collect_lines_summary().await;
                json_response(StatusCode::OK, &serde_json::json!({ "lines": lines }), origin.as_deref())
            }
        });

    let explain_token = token.clone();
    let explain_route = warp::get()
        .and(warp::path!("api" / "v1" / "explain"))
        .and(warp::query::<ExplainQueryParams>())
        .and(auth_headers)
        .then(
            move |params: ExplainQueryParams, inst: Option<String>, auth: Option<String>, origin: Option<String>| {
                let expected = explain_token.clone();
                async move {
                    if !crate::utils::server::commands_ready() {
                        return starting_response(origin.as_deref());
                    }
                    if !is_authorized(&expected, inst.as_deref(), auth.as_deref()) {
                        return json_response(
                            StatusCode::UNAUTHORIZED,
                            &ApiErrorBody {
                                error: "Missing or invalid AnchorIP local API token".to_owned(),
                                code: Some("UNAUTHORIZED".to_owned()),
                            },
                            origin.as_deref(),
                        );
                    }
                    let query = RouteQuery {
                        host: params.host,
                        process_name: params.process,
                        mode: params.mode,
                        network: params.network,
                        dst_port: params.port,
                        dst_ip: None,
                    };
                    match simulate_fixed_ip_route(query).await {
                        Ok(result) => json_response(StatusCode::OK, &result, origin.as_deref()),
                        Err(err) => json_response(
                            StatusCode::BAD_REQUEST,
                            &ApiErrorBody {
                                error: err.detail,
                                code: err.code,
                            },
                            origin.as_deref(),
                        ),
                    }
                }
            },
        );

    let check_token = token.clone();
    let check_route = warp::post()
        .and(warp::path!("api" / "v1" / "check-exit"))
        .and(warp::body::content_length_limit(8 * 1024))
        .and(warp::body::json::<CheckExitBody>())
        .and(auth_headers)
        .then(
            move |body: CheckExitBody, inst: Option<String>, auth: Option<String>, origin: Option<String>| {
                let expected = check_token.clone();
                async move {
                    if !crate::utils::server::commands_ready() {
                        return starting_response(origin.as_deref());
                    }
                    if !is_authorized(&expected, inst.as_deref(), auth.as_deref()) {
                        return json_response(
                            StatusCode::UNAUTHORIZED,
                            &ApiErrorBody {
                                error: "Missing or invalid AnchorIP local API token".to_owned(),
                                code: Some("UNAUTHORIZED".to_owned()),
                            },
                            origin.as_deref(),
                        );
                    }
                    let line_id = body
                        .line_id
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .unwrap_or("main");
                    let cfg = (**Config::fixed_ip().await.latest_arc()).clone();
                    let (local_port, outbound) = if line_id == "main" {
                        if !cfg.is_ready() {
                            return json_response(
                                StatusCode::BAD_REQUEST,
                                &ApiErrorBody {
                                    error: "主专线尚未启用或配置不完整".to_owned(),
                                    code: Some("FIXED_IP_NOT_READY".to_owned()),
                                },
                                origin.as_deref(),
                            );
                        }
                        (cfg.local_port, RESIDENTIAL_PROXY_NAME.to_owned())
                    } else {
                        let Some(extra) = cfg
                            .extra_profiles
                            .iter()
                            .find(|p| p.id == line_id && cfg.enabled && p.is_ready())
                        else {
                            return json_response(
                                StatusCode::NOT_FOUND,
                                &ApiErrorBody {
                                    error: format!("未找到已启用的固定专线：{line_id}"),
                                    code: Some("FIXED_IP_LINE_NOT_FOUND".to_owned()),
                                },
                                origin.as_deref(),
                            );
                        };
                        let mut target = extra.residential_proxy_name();
                        let previous = cfg
                            .extra_profiles
                            .iter()
                            .take_while(|p| p.id != line_id)
                            .filter(|p| p.is_ready() && p.residential_proxy_name() == target)
                            .count();
                        if previous > 0 {
                            target.push_str(&format!(" #{}", previous + 1));
                        }
                        (extra.local_port, target)
                    };
                    let routes = match get_exit_routes().await {
                        Ok(r) => r,
                        Err(err) => {
                            return json_response(
                                StatusCode::INTERNAL_SERVER_ERROR,
                                &ApiErrorBody {
                                    error: err.detail,
                                    code: err.code,
                                },
                                origin.as_deref(),
                            );
                        }
                    };
                    match verify_fixed_ip_exit(local_port, Some(outbound), Some(routes.revision), body.family).await {
                        Ok(res) => json_response(StatusCode::OK, &res, origin.as_deref()),
                        Err(err) => json_response(
                            StatusCode::BAD_GATEWAY,
                            &ApiErrorBody {
                                error: err.detail,
                                code: err.code,
                            },
                            origin.as_deref(),
                        ),
                    }
                }
            },
        );

    let observe_token = token.clone();
    let observe_route = warp::get()
        .and(warp::path!("api" / "v1" / "observe"))
        .and(warp::query::<ObserveQueryParams>())
        .and(auth_headers)
        .then(
            move |params: ObserveQueryParams, inst: Option<String>, auth: Option<String>, origin: Option<String>| {
                let expected = observe_token.clone();
                async move {
                    if !crate::utils::server::commands_ready() {
                        return starting_response(origin.as_deref());
                    }
                    if !is_authorized(&expected, inst.as_deref(), auth.as_deref()) {
                        return json_response(
                            StatusCode::UNAUTHORIZED,
                            &ApiErrorBody {
                                error: "Missing or invalid AnchorIP local API token".to_owned(),
                                code: Some("UNAUTHORIZED".to_owned()),
                            },
                            origin.as_deref(),
                        );
                    }
                    let cfg = (**Config::fixed_ip().await.latest_arc()).clone();
                    let snapshot = match handle::Handle::mihomo().get_connections().await {
                        Ok(s) => s,
                        Err(err) => {
                            let resp = ObserveResponse {
                                observable: false,
                                domain: params.domain,
                                matched_count: 0,
                                new_match_count: 0,
                                multi_window_ambiguous: false,
                                unidentified_process_only: false,
                                items: Vec::new(),
                                note: Some(format!("当前无法读取内核活动连接：{err}")),
                            };
                            return json_response(StatusCode::OK, &resp, origin.as_deref());
                        }
                    };
                    let raw: Vec<RawObservedInput> = snapshot
                        .connections
                        .unwrap_or_default()
                        .into_iter()
                        .map(|c| {
                            let is_inner = format!("{:?}", c.metadata.connection_type).eq_ignore_ascii_case("INNER");
                            let proc_name = if !c.metadata.process.trim().is_empty() {
                                c.metadata.process
                            } else {
                                std::path::Path::new(&c.metadata.process_path)
                                    .file_name()
                                    .and_then(|s| s.to_str())
                                    .unwrap_or_default()
                                    .to_owned()
                            };
                            RawObservedInput {
                                host: if !c.metadata.host.trim().is_empty() {
                                    c.metadata.host
                                } else {
                                    c.metadata.sniff_host
                                },
                                process: proc_name,
                                is_inner,
                                chains: c.chains,
                                rule: c.rule,
                                rule_payload: c.rule_payload,
                                start: c.start,
                            }
                        })
                        .collect();
                    let resp = summarize_observed_connections(
                        &params.domain,
                        params.process.as_deref(),
                        params.since,
                        &cfg,
                        &raw,
                    );
                    json_response(StatusCode::OK, &resp, origin.as_deref())
                }
            },
        );

    let bind_token = token;
    let bind_route = warp::post()
        .and(warp::path!("api" / "v1" / "bind-domain"))
        .and(warp::body::content_length_limit(8 * 1024))
        .and(warp::body::json::<BindDomainBody>())
        .and(auth_headers)
        .then(
            move |body: BindDomainBody, inst: Option<String>, auth: Option<String>, origin: Option<String>| {
                let expected = bind_token.clone();
                async move {
                    if !crate::utils::server::commands_ready() {
                        return starting_response(origin.as_deref());
                    }
                    if !is_authorized(&expected, inst.as_deref(), auth.as_deref()) {
                        return json_response(
                            StatusCode::UNAUTHORIZED,
                            &ApiErrorBody {
                                error: "Missing or invalid AnchorIP local API token".to_owned(),
                                code: Some("UNAUTHORIZED".to_owned()),
                            },
                            origin.as_deref(),
                        );
                    }
                    let line_id = body
                        .line_id
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .unwrap_or("main");
                    match bind_domain_to_fixed_ip_line(&body.domain, line_id, body.process).await {
                        Ok(route) => {
                            let resp = BindDomainResponse {
                                route,
                                applied_at: chrono::Utc::now().timestamp_millis(),
                            };
                            json_response(StatusCode::OK, &resp, origin.as_deref())
                        }
                        Err(err) => json_response(
                            StatusCode::BAD_REQUEST,
                            &ApiErrorBody {
                                error: err.detail,
                                code: err.code,
                            },
                            origin.as_deref(),
                        ),
                    }
                }
            },
        );

    options_preflight
        .or(status_route)
        .unify()
        .or(lines_route)
        .unify()
        .or(explain_route)
        .unify()
        .or(check_route)
        .unify()
        .or(bind_route)
        .unify()
        .or(observe_route)
        .unify()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_tokens_and_restricts_cors_to_browser_extensions() {
        assert!(is_authorized("secret-tok", Some("secret-tok"), None));
        assert!(is_authorized("secret-tok", None, Some("Bearer secret-tok")));
        assert!(!is_authorized("secret-tok", Some("wrong"), None));
        assert!(!is_authorized("secret-tok", None, Some("Basic secret-tok")));

        assert!(is_allowed_extension_origin("chrome-extension://abcdefghijklmnop"));
        assert!(is_allowed_extension_origin("moz-extension://1234-5678"));
        assert!(!is_allowed_extension_origin("https://evil.example"));
        assert!(!is_allowed_extension_origin("http://localhost:3000"));
    }

    #[test]
    fn observe_connections_distinguishes_new_hits_misses_and_multi_window_ambiguity() {
        let mut cfg = FixedIpConfig::default();
        cfg.enabled = true;
        cfg.skip_vps_hop = true;
        cfg.residential.server = "203.0.113.10".to_owned();
        cfg.residential.port = 8443;

        let raw = vec![
            RawObservedInput {
                host: "chatgpt.com".to_owned(),
                process: "chrome.exe".to_owned(),
                is_inner: false,
                chains: vec!["Tokyo-01".to_owned(), RESIDENTIAL_PROXY_NAME.to_owned()],
                rule: "DomainSuffix".to_owned(),
                rule_payload: "chatgpt.com".to_owned(),
                start: "2026-12-22T02:00:10Z".to_owned(),
            },
            RawObservedInput {
                host: "api.chatgpt.com".to_owned(),
                process: "chrome.exe".to_owned(),
                is_inner: false,
                chains: vec!["DIRECT".to_owned()],
                rule: "MATCH".to_owned(),
                rule_payload: String::new(),
                start: "2026-12-22T02:00:12Z".to_owned(),
            },
            RawObservedInput {
                host: "unrelated.example".to_owned(),
                process: "chrome.exe".to_owned(),
                is_inner: false,
                chains: vec!["DIRECT".to_owned()],
                rule: "MATCH".to_owned(),
                rule_payload: String::new(),
                start: "2026-12-22T02:00:15Z".to_owned(),
            },
        ];

        let since_after_all = chrono::DateTime::parse_from_rfc3339("2026-12-22T02:01:00Z")
            .unwrap()
            .timestamp_millis();
        let before_new = summarize_observed_connections("chatgpt.com", Some("chrome.exe"), Some(since_after_all), &cfg, &raw);
        assert_eq!(before_new.matched_count, 2);
        assert_eq!(before_new.new_match_count, 0);
        assert!(before_new.multi_window_ambiguous);
        assert!(before_new.items.iter().all(|i| i.host.contains("chatgpt.com")));

        let since_before = chrono::DateTime::parse_from_rfc3339("2026-12-22T02:00:05Z")
            .unwrap()
            .timestamp_millis();
        let after_new = summarize_observed_connections("chatgpt.com", Some("chrome.exe"), Some(since_before), &cfg, &raw);
        assert_eq!(after_new.new_match_count, 2);
        assert!(after_new.multi_window_ambiguous);
        // Items are sorted newest-first so recent connections are never evicted by older ones.
        assert_eq!(after_new.items[0].outbound, "DIRECT");
        assert_eq!(after_new.items[1].actual_line_id.as_deref(), Some("main"));
        assert!(!after_new.unidentified_process_only);
    }

    #[test]
    fn observe_connections_flags_unidentified_process_instead_of_verified_hit() {
        let mut cfg = FixedIpConfig::default();
        cfg.enabled = true;
        cfg.skip_vps_hop = true;
        cfg.residential.server = "203.0.113.10".to_owned();
        cfg.residential.port = 8443;

        let raw = vec![RawObservedInput {
            host: "chatgpt.com".to_owned(),
            process: String::new(),
            is_inner: false,
            chains: vec!["Tokyo-01".to_owned(), RESIDENTIAL_PROXY_NAME.to_owned()],
            rule: "DomainSuffix".to_owned(),
            rule_payload: "chatgpt.com".to_owned(),
            start: "2026-12-22T02:00:10Z".to_owned(),
        }];

        let res = summarize_observed_connections("chatgpt.com", Some("chrome.exe"), None, &cfg, &raw);
        assert_eq!(res.matched_count, 1);
        assert!(res.unidentified_process_only);
        assert!(res.items[0].process_unidentified);
        assert!(res.note.as_deref().unwrap_or_default().contains("进程归属"));
    }

    #[test]
    fn bind_domain_response_exposes_applied_at_and_excludes_mid_flight_connections() {
        let mut cfg = FixedIpConfig::default();
        cfg.enabled = true;
        cfg.skip_vps_hop = true;
        cfg.residential.server = "203.0.113.10".to_owned();
        cfg.residential.port = 8443;

        let resp = BindDomainResponse {
            route: RouteSimulationResult {
                normalized_host: "chatgpt.com".to_owned(),
                normalized_process: Some("chrome.exe".to_owned()),
                mode: "rule".to_owned(),
                matched_rule: Some("DOMAIN-SUFFIX,chatgpt.com,固定住宅IP".to_owned()),
                matched_rule_index: Some(1),
                target_group: "固定住宅IP".to_owned(),
                outcome: "fixed_ip".to_owned(),
                line_id: Some("main".to_owned()),
                line_name: Some("主专线".to_owned()),
                hop_summary: vec!["主专线".to_owned()],
                paused: false,
                conflicts: Vec::new(),
                warnings: Vec::new(),
            },
            applied_at: 101_000,
        };
        let serialized = serde_json::to_value(&resp).expect("serialize BindDomainResponse");
        assert_eq!(serialized["appliedAt"], 101_000);
        assert_eq!(serialized["lineId"], "main");
        assert_eq!(serialized["normalizedHost"], "chatgpt.com");

        // Timeline: click @ 100000ms, mid-flight old-rule conn @ 100500ms, rule applied @ 101000ms,
        // post-apply conn @ 101250ms (using +08:00 RFC3339Nano format like Mihomo).
        let raw = vec![
            RawObservedInput {
                host: "chatgpt.com".to_owned(),
                process: "chrome.exe".to_owned(),
                is_inner: false,
                chains: vec!["DIRECT".to_owned()],
                rule: "MATCH".to_owned(),
                rule_payload: String::new(),
                start: "1970-01-01T00:01:40.500000Z".to_owned(),
            },
            RawObservedInput {
                host: "chatgpt.com".to_owned(),
                process: "chrome.exe".to_owned(),
                is_inner: false,
                chains: vec!["Tokyo-01".to_owned(), RESIDENTIAL_PROXY_NAME.to_owned()],
                rule: "DomainSuffix".to_owned(),
                rule_payload: "chatgpt.com".to_owned(),
                start: "1970-01-01T08:01:41.250123456+08:00".to_owned(),
            },
        ];
        let observed = summarize_observed_connections("chatgpt.com", Some("chrome.exe"), Some(101_000), &cfg, &raw);
        assert_eq!(observed.matched_count, 2);
        assert_eq!(observed.new_match_count, 1);
        assert!(
            !observed.multi_window_ambiguous,
            "an older pre-bind DIRECT connection must not make a clean post-bind hit ambiguous"
        );
        assert!(observed.items[0].is_new_since, "post-apply connection at 101250ms must be prioritized first");
        assert_eq!(observed.items[0].actual_line_id.as_deref(), Some("main"));
        assert!(!observed.items[1].is_new_since, "mid-flight connection at 100500ms must not count as post-bind");
    }

    #[test]
    fn observe_connections_keeps_new_connection_ahead_of_twelve_old_connections_without_ambiguity() {
        let mut cfg = FixedIpConfig::default();
        cfg.enabled = true;
        cfg.skip_vps_hop = true;
        cfg.residential.server = "203.0.113.10".to_owned();
        cfg.residential.port = 8443;

        let mut raw = Vec::new();
        for idx in 0..12 {
            raw.push(RawObservedInput {
                host: "chatgpt.com".to_owned(),
                process: "chrome.exe".to_owned(),
                is_inner: false,
                chains: vec!["DIRECT".to_owned()],
                rule: "MATCH".to_owned(),
                rule_payload: String::new(),
                start: format!("2026-12-22T02:00:{idx:02}Z"),
            });
        }
        raw.push(RawObservedInput {
            host: "chatgpt.com".to_owned(),
            process: "chrome.exe".to_owned(),
            is_inner: false,
            chains: vec!["Tokyo-01".to_owned(), RESIDENTIAL_PROXY_NAME.to_owned()],
            rule: "DomainSuffix".to_owned(),
            rule_payload: "chatgpt.com".to_owned(),
            start: "2026-12-22T02:01:05Z".to_owned(),
        });

        let applied_at = chrono::DateTime::parse_from_rfc3339("2026-12-22T02:01:00Z")
            .unwrap()
            .timestamp_millis();
        let observed = summarize_observed_connections("chatgpt.com", Some("chrome.exe"), Some(applied_at), &cfg, &raw);
        assert_eq!(observed.matched_count, 13);
        assert_eq!(observed.new_match_count, 1);
        assert!(!observed.multi_window_ambiguous);
        assert_eq!(observed.items.len(), 12);
        assert!(observed.items[0].is_new_since);
        assert_eq!(observed.items[0].actual_line_id.as_deref(), Some("main"));
    }
}
