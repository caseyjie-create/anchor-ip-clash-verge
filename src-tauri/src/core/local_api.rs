use crate::cmd::fixed_ip::{
    bind_domain_to_fixed_ip_line, get_exit_routes, simulate_fixed_ip_route, verify_fixed_ip_exit,
};
use crate::config::{Config, MixedPort, fixed_ip};
use clash_verge_config_render::{ExitLockMode, RESIDENTIAL_PROXY_NAME, RouteQuery};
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

fn architecture_label(use_three_hop: bool, skip_vps_hop: bool) -> &'static str {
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
}
