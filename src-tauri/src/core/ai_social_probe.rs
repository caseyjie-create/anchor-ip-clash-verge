use anyhow::Result;
use futures::future::join_all;
use serde::Serialize;
use std::time::{Duration, Instant};

const PROBE_TIMEOUT: Duration = Duration::from_secs(9);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ProbeStatus {
    Available,
    Challenged,
    Blocked,
    Error,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AiSocialProbeResult {
    pub id: String,
    pub name: String,
    pub category: String,
    pub status: ProbeStatus,
    pub latency_ms: Option<u32>,
    pub region: Option<String>,
    pub detail: String,
}

struct TargetSpec {
    id: &'static str,
    name: &'static str,
    category: &'static str,
    url: &'static str,
    is_trace: bool,
    accept_401: bool,
}

const TARGETS: &[TargetSpec] = &[
    TargetSpec {
        id: "chatgpt",
        name: "ChatGPT / OpenAI",
        category: "AI",
        url: "https://chatgpt.com/cdn-cgi/trace",
        is_trace: true,
        accept_401: false,
    },
    TargetSpec {
        id: "openai_api",
        name: "OpenAI API",
        category: "AI",
        url: "https://api.openai.com/v1/models",
        is_trace: false,
        accept_401: true,
    },
    TargetSpec {
        id: "claude",
        name: "Claude / Anthropic",
        category: "AI",
        url: "https://claude.ai/login",
        is_trace: false,
        accept_401: false,
    },
    TargetSpec {
        id: "gemini",
        name: "Google Gemini",
        category: "AI",
        url: "https://gemini.google.com/",
        is_trace: false,
        accept_401: false,
    },
    TargetSpec {
        id: "twitter",
        name: "Twitter / X",
        category: "Social",
        url: "https://x.com/",
        is_trace: false,
        accept_401: false,
    },
    TargetSpec {
        id: "tiktok",
        name: "TikTok",
        category: "Social",
        url: "https://www.tiktok.com/",
        is_trace: false,
        accept_401: false,
    },
    TargetSpec {
        id: "instagram",
        name: "Instagram",
        category: "Social",
        url: "https://www.instagram.com/",
        is_trace: false,
        accept_401: false,
    },
    TargetSpec {
        id: "cloudflare",
        name: "Cloudflare 风控检测",
        category: "Guard",
        url: "https://challenges.cloudflare.com/cdn-cgi/trace",
        is_trace: true,
        accept_401: false,
    },
];

fn parse_cf_trace_field(body: &str, key: &str) -> Option<String> {
    body.lines()
        .find_map(|line| line.strip_prefix(&format!("{key}=")))
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .map(str::to_owned)
}

async fn probe_single(client: &reqwest::Client, spec: &TargetSpec) -> AiSocialProbeResult {
    let start = Instant::now();
    let resp = match client.get(spec.url).send().await {
        Ok(r) => r,
        Err(err) => {
            return AiSocialProbeResult {
                id: spec.id.to_owned(),
                name: spec.name.to_owned(),
                category: spec.category.to_owned(),
                status: ProbeStatus::Error,
                latency_ms: None,
                region: None,
                detail: format!("连接失败：{err}"),
            };
        }
    };

    let latency_ms = Some(u32::try_from(start.elapsed().as_millis()).unwrap_or(u32::MAX));
    let status_code = resp.status().as_u16();
    let cf_mitigated = resp
        .headers()
        .get("cf-mitigated")
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.eq_ignore_ascii_case("challenge"));
    let final_url = resp.url().as_str().to_owned();
    let body = resp.text().await.unwrap_or_default();

    if spec.is_trace && status_code == 200 {
        let loc = parse_cf_trace_field(&body, "loc");
        let ip = parse_cf_trace_field(&body, "ip").unwrap_or_else(|| "未知".to_owned());
        let colo = parse_cf_trace_field(&body, "colo").unwrap_or_else(|| "-".to_owned());
        let blocked_loc = matches!(loc.as_deref(), Some("CN" | "HK" | "RU" | "KP" | "IR"));
        let status = if blocked_loc {
            ProbeStatus::Blocked
        } else {
            ProbeStatus::Available
        };
        let detail = if blocked_loc {
            format!(
                "出口地区 {} 受限（IP {} / 节点 {}）",
                loc.as_deref().unwrap_or("?"),
                ip,
                colo
            )
        } else {
            format!("正常可达（出口 IP {} · 节点 {}）", ip, colo)
        };
        return AiSocialProbeResult {
            id: spec.id.to_owned(),
            name: spec.name.to_owned(),
            category: spec.category.to_owned(),
            status,
            latency_ms,
            region: loc,
            detail,
        };
    }

    if spec.accept_401 && status_code == 401 {
        return AiSocialProbeResult {
            id: spec.id.to_owned(),
            name: spec.name.to_owned(),
            category: spec.category.to_owned(),
            status: ProbeStatus::Available,
            latency_ms,
            region: None,
            detail: "API 正常放行（HTTP 401 未携带 Key，未触发地区/IP 封锁）".to_owned(),
        };
    }

    if cf_mitigated {
        return AiSocialProbeResult {
            id: spec.id.to_owned(),
            name: spec.name.to_owned(),
            category: spec.category.to_owned(),
            status: ProbeStatus::Challenged,
            latency_ms,
            region: None,
            detail: format!("触发 Cloudflare 人机验证（HTTP {status_code}）"),
        };
    }

    if final_url.contains("unavailable") || final_url.contains("unsupported") || status_code == 451 {
        return AiSocialProbeResult {
            id: spec.id.to_owned(),
            name: spec.name.to_owned(),
            category: spec.category.to_owned(),
            status: ProbeStatus::Blocked,
            latency_ms,
            region: None,
            detail: format!("地区不受支持或被封锁（HTTP {status_code}）"),
        };
    }

    if status_code == 403 {
        return AiSocialProbeResult {
            id: spec.id.to_owned(),
            name: spec.name.to_owned(),
            category: spec.category.to_owned(),
            status: ProbeStatus::Blocked,
            latency_ms,
            region: None,
            detail: "返回 HTTP 403（可能触发 IP 风控或地区拦截）".to_owned(),
        };
    }

    if (200..400).contains(&status_code) {
        return AiSocialProbeResult {
            id: spec.id.to_owned(),
            name: spec.name.to_owned(),
            category: spec.category.to_owned(),
            status: ProbeStatus::Available,
            latency_ms,
            region: None,
            detail: format!("正常可达（HTTP {status_code}）"),
        };
    }

    AiSocialProbeResult {
        id: spec.id.to_owned(),
        name: spec.name.to_owned(),
        category: spec.category.to_owned(),
        status: ProbeStatus::Challenged,
        latency_ms,
        region: None,
        detail: format!("返回 HTTP {status_code}，建议人工在浏览器确认"),
    }
}

pub async fn probe_ai_social_access(mixed_port: u16) -> Result<Vec<AiSocialProbeResult>> {
    let proxy = reqwest::Proxy::all(format!("http://127.0.0.1:{mixed_port}"))?;
    let client = reqwest::Client::builder()
        .proxy(proxy)
        .timeout(PROBE_TIMEOUT)
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36")
        .build()?;

    let futures = TARGETS.iter().map(|spec| probe_single(&client, spec));
    Ok(join_all(futures).await)
}
