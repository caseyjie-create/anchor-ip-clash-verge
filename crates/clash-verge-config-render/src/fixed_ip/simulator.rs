use super::{FIXED_IP_GROUP_NAME, FixedIpConfig, PresetCategory, collect_domains_from, sanitize_process_name};
use serde::{Deserialize, Serialize};
use serde_yaml_ng::{Mapping, Value};
use std::collections::{HashMap, HashSet};
use std::net::IpAddr;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct RouteQuery {
    #[serde(default)]
    pub host: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub process_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dst_ip: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub network: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dst_port: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct RouteConflict {
    pub rule_index: u32,
    pub rule: String,
    pub target: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line_name: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct RouteSimulationResult {
    pub normalized_host: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub normalized_process: Option<String>,
    pub mode: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub matched_rule: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub matched_rule_index: Option<u32>,
    pub target_group: String,
    /// One of: `fixed_ip`, `paused_lock`, `proxy`, `direct`, `reject`, `unknown`.
    pub outcome: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line_name: Option<String>,
    pub hop_summary: Vec<String>,
    pub paused: bool,
    pub conflicts: Vec<RouteConflict>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ProtectedRouteImpact {
    pub subject: String,
    /// `process` or `domain`.
    pub kind: String,
    pub before_target: String,
    pub after_target: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub before_line_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub after_line_id: Option<String>,
    /// `safe`, `warn`, or `danger`.
    pub severity: String,
    pub reason: String,
}

#[derive(Clone)]
struct LineMeta {
    id: String,
    name: String,
    hop_summary: Vec<String>,
    paused: bool,
}

fn normalize_host_input(raw: &str) -> (String, Option<IpAddr>, Option<u16>) {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return (String::new(), None, None);
    }
    let without_scheme = trimmed
        .strip_prefix("https://")
        .or_else(|| trimmed.strip_prefix("http://"))
        .or_else(|| trimmed.strip_prefix("wss://"))
        .or_else(|| trimmed.strip_prefix("ws://"))
        .unwrap_or(trimmed);
    let authority = without_scheme.split(['/', '?', '#']).next().unwrap_or("").trim();
    let authority = authority.rsplit('@').next().unwrap_or(authority);

    if let Some(bracketed) = authority.strip_prefix('[') {
        if let Some((ip_part, rest)) = bracketed.split_once(']') {
            let port = rest.strip_prefix(':').and_then(|p| p.parse::<u16>().ok());
            let ip = ip_part.parse::<IpAddr>().ok();
            return (ip_part.to_ascii_lowercase(), ip, port);
        }
    }

    if let Ok(ip) = authority.parse::<IpAddr>() {
        return (authority.to_ascii_lowercase(), Some(ip), None);
    }

    let (host_part, port) = match authority.rsplit_once(':') {
        Some((h, p)) if !h.contains(':') && p.parse::<u16>().is_ok() => (h, p.parse::<u16>().ok()),
        _ => (authority, None),
    };
    let host = host_part.trim_end_matches('.').to_ascii_lowercase();
    let ip = host.parse::<IpAddr>().ok();
    (host, ip, port)
}

fn build_line_index(fixed_ip: &FixedIpConfig, paused_lines: &HashSet<String>) -> HashMap<String, LineMeta> {
    let mut map = HashMap::new();
    let resolved = fixed_ip.resolved_line_proxy_names();
    let format_hops = |use_three_hop: bool,
                       skip_vps_hop: bool,
                       first_hop_target: &str,
                       first_hop_region: Option<&str>,
                       first_hop_pool: Option<&[super::FirstHopRegionSelection]>,
                       vps_server: &str,
                       res_server: &str,
                       res_port: u16|
     -> Vec<String> {
        let mut hops = Vec::new();
        if use_three_hop {
            let entry = if let Some(pool) = first_hop_pool.filter(|p| !p.is_empty()) {
                let labels: Vec<&str> = pool
                    .iter()
                    .map(|c| c.region.trim())
                    .filter(|r| !r.is_empty())
                    .collect();
                if labels.is_empty() {
                    "中转入口: 多地区优选池".to_owned()
                } else {
                    format!("中转入口: 地区优选 {}", labels.join(" / "))
                }
            } else if let Some(region) = first_hop_region.filter(|r| !r.trim().is_empty()) {
                format!("中转入口: 地区优选 {}", region.trim())
            } else {
                let target = first_hop_target.trim();
                format!("中转入口: {}", if target.is_empty() { "自动选择" } else { target })
            };
            hops.push(entry);
        }
        if !skip_vps_hop && !vps_server.trim().is_empty() {
            hops.push(format!("跳板 VPS: {}", vps_server.trim()));
        }
        if !res_server.trim().is_empty() {
            hops.push(format!("住宅出口: {}:{}", res_server.trim(), res_port));
        }
        hops
    };

    if fixed_ip.is_ready()
        && let Some((group_name, _)) = resolved.get("main")
    {
        let meta = LineMeta {
            id: "main".to_owned(),
            name: "主专线".to_owned(),
            hop_summary: format_hops(
                fixed_ip.use_three_hop,
                fixed_ip.skip_vps_hop,
                &fixed_ip.first_hop_target,
                fixed_ip.first_hop_region.as_deref(),
                fixed_ip.first_hop_pool.as_deref(),
                &fixed_ip.vps.server,
                &fixed_ip.residential.server,
                fixed_ip.residential.port,
            ),
            paused: paused_lines.contains("main"),
        };
        map.insert(group_name.clone(), meta);
    }

    for extra in &fixed_ip.extra_profiles {
        if !fixed_ip.enabled || !extra.is_ready() {
            continue;
        }
        let Some((group_name, _)) = resolved.get(&extra.id) else {
            continue;
        };
        let meta = LineMeta {
            id: extra.id.clone(),
            name: if extra.name.trim().is_empty() {
                extra.id.clone()
            } else {
                extra.name.trim().to_owned()
            },
            hop_summary: format_hops(
                extra.use_three_hop,
                extra.skip_vps_hop,
                &extra.first_hop_target,
                extra.first_hop_region.as_deref(),
                extra.first_hop_pool.as_deref(),
                &extra.vps.server,
                &extra.residential.server,
                extra.residential.port,
            ),
            paused: paused_lines.contains(&extra.id),
        };
        map.insert(group_name.clone(), meta);
    }

    map
}

fn ip_in_cidr(ip: IpAddr, cidr: &str) -> bool {
    let Some((net_str, prefix_str)) = cidr.trim().split_once('/') else {
        return cidr.trim().parse::<IpAddr>().ok() == Some(ip);
    };
    let Ok(net) = net_str.trim().parse::<IpAddr>() else {
        return false;
    };
    let Ok(prefix) = prefix_str.trim().parse::<u32>() else {
        return false;
    };
    match (ip, net) {
        (IpAddr::V4(a), IpAddr::V4(b)) if prefix <= 32 => {
            if prefix == 0 {
                return true;
            }
            let mask = u32::MAX << (32 - prefix);
            (u32::from(a) & mask) == (u32::from(b) & mask)
        }
        (IpAddr::V6(a), IpAddr::V6(b)) if prefix <= 128 => {
            if prefix == 0 {
                return true;
            }
            let mask = u128::MAX << (128 - prefix);
            (u128::from(a) & mask) == (u128::from(b) & mask)
        }
        _ => false,
    }
}

struct EvalContext {
    host: String,
    ip: Option<IpAddr>,
    process: Option<String>,
    network: String,
    dst_port: u16,
}

fn eval_simple_condition(rule_type: &str, payload: &str, ctx: &EvalContext) -> bool {
    let rtype = rule_type.trim().to_ascii_uppercase();
    let val = payload.trim();
    match rtype.as_str() {
        "DOMAIN" => ctx.ip.is_none() && !ctx.host.is_empty() && ctx.host.eq_ignore_ascii_case(val),
        "DOMAIN-SUFFIX" => {
            if ctx.ip.is_some() || ctx.host.is_empty() || val.is_empty() {
                return false;
            }
            let suffix = val.trim_start_matches('.').to_ascii_lowercase();
            ctx.host == suffix || ctx.host.ends_with(&format!(".{suffix}"))
        }
        "DOMAIN-KEYWORD" => {
            ctx.ip.is_none() && !ctx.host.is_empty() && !val.is_empty() && ctx.host.contains(&val.to_ascii_lowercase())
        }
        "PROCESS-NAME" => {
            let Some(proc_name) = ctx.process.as_deref() else {
                return false;
            };
            proc_name.eq_ignore_ascii_case(val)
        }
        "IP-CIDR" | "IP-CIDR6" => ctx.ip.is_some_and(|ip| ip_in_cidr(ip, val)),
        "NETWORK" => ctx.network.eq_ignore_ascii_case(val),
        "DST-PORT" => val.parse::<u16>().ok() == Some(ctx.dst_port),
        "MATCH" => true,
        _ => false,
    }
}

fn parse_and_rule(rule: &str) -> Option<(Vec<(&str, &str)>, &str)> {
    let comma = rule.find(',')?;
    if !rule[..comma].trim().eq_ignore_ascii_case("AND") {
        return None;
    }
    let rest = rule[comma + 1..].trim();
    let open = rest.find('(')?;
    let close = rest.rfind(')')?;
    if close <= open + 1 {
        return None;
    }
    let inside = &rest[open + 1..close];
    let after = rest[close + 1..].trim_start_matches(',').trim();
    let target = after.split(',').next()?.trim();
    let mut conds = Vec::new();
    let mut start = 0usize;
    let bytes = inside.as_bytes();
    let mut i = 0usize;
    let mut depth = 0i32;
    while i < bytes.len() {
        match bytes[i] {
            b'(' => depth += 1,
            b')' => depth -= 1,
            b',' if depth == 0 => {
                let piece = inside[start..i].trim().trim_start_matches('(').trim_end_matches(')');
                let mut segs = piece.split(',');
                let k = segs.next()?.trim();
                let v = segs.next()?.trim();
                if !k.is_empty() {
                    conds.push((k, v));
                }
                start = i + 1;
            }
            _ => {}
        }
        i += 1;
    }
    let tail = inside[start..].trim().trim_start_matches('(').trim_end_matches(')');
    if !tail.is_empty() {
        let mut segs = tail.split(',');
        let k = segs.next()?.trim();
        let v = segs.next()?.trim();
        if !k.is_empty() {
            conds.push((k, v));
        }
    }
    Some((conds, target))
}

fn parse_rule_and_match<'a>(rule: &'a str, ctx: &EvalContext) -> Option<&'a str> {
    let trimmed = rule.trim();
    if trimmed.is_empty() || trimmed.starts_with('#') {
        return None;
    }
    if trimmed.to_ascii_uppercase().starts_with("AND,") {
        let (conds, target) = parse_and_rule(trimmed)?;
        if !conds.is_empty() && conds.iter().all(|(t, p)| eval_simple_condition(t, p, ctx)) {
            return Some(target);
        }
        return None;
    }
    let mut parts = trimmed.split(',');
    let rule_type = parts.next()?.trim();
    if rule_type.eq_ignore_ascii_case("MATCH") {
        let target = parts.next()?.trim();
        return Some(target);
    }
    let payload = parts.next()?.trim();
    let target = parts.next()?.trim();
    if eval_simple_condition(rule_type, payload, ctx) {
        Some(target)
    } else {
        None
    }
}

fn classify_outcome(target: &str, line: Option<&LineMeta>) -> &'static str {
    if let Some(meta) = line {
        return if meta.paused { "paused_lock" } else { "fixed_ip" };
    }
    match target.to_ascii_uppercase().as_str() {
        "DIRECT" => "direct",
        "REJECT" | "REJECT-DROP" => "reject",
        "" => "unknown",
        _ => "proxy",
    }
}

/// Evaluates how Mihomo rules + AnchorIP fixed IP settings route a given host/process query.
#[must_use]
pub fn simulate_route(
    rules: &[String],
    fixed_ip: &FixedIpConfig,
    paused_lines: &HashSet<String>,
    find_process_mode_off: bool,
    query: &RouteQuery,
) -> RouteSimulationResult {
    let (normalized_host, parsed_ip, parsed_port) = normalize_host_input(&query.host);
    let ip = query
        .dst_ip
        .as_deref()
        .and_then(|s| s.trim().parse::<IpAddr>().ok())
        .or(parsed_ip);
    let normalized_process = query.process_name.as_deref().and_then(sanitize_process_name);
    let mode = query
        .mode
        .as_deref()
        .map(|m| m.trim().to_ascii_lowercase())
        .filter(|m| matches!(m.as_str(), "rule" | "global" | "direct"))
        .unwrap_or_else(|| "rule".to_owned());

    let ctx = EvalContext {
        host: normalized_host.clone(),
        ip,
        process: normalized_process.clone(),
        network: query
            .network
            .as_deref()
            .map(|n| n.trim().to_ascii_lowercase())
            .filter(|n| !n.is_empty())
            .unwrap_or_else(|| "tcp".to_owned()),
        dst_port: query.dst_port.or(parsed_port).unwrap_or(443),
    };

    let line_index = build_line_index(fixed_ip, paused_lines);
    let mut warnings = Vec::new();
    if find_process_mode_off && normalized_process.is_some() {
        warnings.push("当前配置关闭了 find-process-mode，按进程名分流规则可能不会生效。".to_owned());
    }
    if let Some(proc_name) = normalized_process.as_deref() {
        let alt_name = if proc_name.to_ascii_lowercase().ends_with(".exe") {
            proc_name[..proc_name.len() - 4].to_owned()
        } else {
            format!("{proc_name}.exe")
        };
        let exact_bound = rules.iter().any(|r| {
            r.trim()
                .to_ascii_lowercase()
                .starts_with(&format!("process-name,{},", proc_name.to_ascii_lowercase()))
        });
        let alt_bound = !exact_bound
            && rules.iter().any(|r| {
                r.trim()
                    .to_ascii_lowercase()
                    .starts_with(&format!("process-name,{},", alt_name.to_ascii_lowercase()))
            });
        if alt_bound {
            warnings.push(format!(
                "规则中已绑定「{alt_name}」，但当前输入为「{proc_name}」（进程名需与系统实际可执行文件名完全一致）。"
            ));
        }
    }

    if mode == "direct" {
        warnings.push("当前处于直连模式（Direct），所有固定 IP 与代理规则均已跳过。".to_owned());
        return RouteSimulationResult {
            normalized_host,
            normalized_process,
            mode,
            matched_rule: Some("MODE,DIRECT".to_owned()),
            matched_rule_index: None,
            target_group: "DIRECT".to_owned(),
            outcome: "direct".to_owned(),
            line_id: None,
            line_name: None,
            hop_summary: vec!["本机直连（跳过固定专线）".to_owned()],
            paused: false,
            conflicts: Vec::new(),
            warnings,
        };
    }

    if mode == "global" {
        warnings.push("当前处于全局模式（Global），规则模式下的固定专线分流不会逐条匹配，请确认 GLOBAL 节点选择。".to_owned());
        return RouteSimulationResult {
            normalized_host,
            normalized_process,
            mode,
            matched_rule: Some("MODE,GLOBAL".to_owned()),
            matched_rule_index: None,
            target_group: "GLOBAL".to_owned(),
            outcome: "proxy".to_owned(),
            line_id: None,
            line_name: None,
            hop_summary: vec!["全局代理组（GLOBAL）".to_owned()],
            paused: false,
            conflicts: Vec::new(),
            warnings,
        };
    }

    let mut matched: Option<(u32, String, String)> = None;
    let mut conflicts = Vec::new();

    for (idx, rule) in rules.iter().enumerate() {
        let Some(target) = parse_rule_and_match(rule, &ctx) else {
            continue;
        };
        let rule_no = u32::try_from(idx + 1).unwrap_or(u32::MAX);
        if matched.is_none() {
            matched = Some((rule_no, rule.clone(), target.to_owned()));
        } else if !rule.trim().to_ascii_uppercase().starts_with("MATCH,") {
            let conflict_line = line_index.get(target);
            conflicts.push(RouteConflict {
                rule_index: rule_no,
                rule: rule.clone(),
                target: target.to_owned(),
                line_id: conflict_line.map(|m| m.id.clone()),
                line_name: conflict_line.map(|m| m.name.clone()),
            });
            if conflicts.len() >= 8 {
                break;
            }
        }
    }

    let (matched_rule_index, matched_rule, target_group) = match matched {
        Some((idx, rule, target)) => (Some(idx), Some(rule), target),
        None => (None, None, "DIRECT".to_owned()),
    };

    let line = line_index.get(&target_group);
    let outcome = classify_outcome(&target_group, line).to_owned();
    let paused = line.is_some_and(|m| m.paused);
    if fixed_ip.enabled
        && outcome != "fixed_ip"
        && !normalized_host.is_empty()
        && fixed_ip.collect_excluded_domains().iter().any(|ex| {
            normalized_host == *ex || normalized_host.ends_with(&format!(".{ex}"))
        })
    {
        warnings.push("该域名命中「省流排除」列表，会主动跳过固定住宅专线以节省住宅流量。".to_owned());
    }
    if paused {
        warnings.push("该专线当前因出口偏离锁定基准而处于锁定暂停状态，流量将被 REJECT 阻断直至恢复或重新确认。".to_owned());
    }
    if conflicts.iter().any(|c| c.target != target_group) {
        warnings.push(format!(
            "存在 {} 条较低优先级的同名/同应用规则指向不同出口，当前由第 {} 条规则优先命中。",
            conflicts.iter().filter(|c| c.target != target_group).count(),
            matched_rule_index.unwrap_or(0)
        ));
    }

    let hop_summary = if let Some(meta) = line {
        if meta.paused {
            vec![format!("{} · 已锁定暂停（REJECT）", meta.name)]
        } else {
            meta.hop_summary.clone()
        }
    } else if outcome == "direct" {
        vec!["本机直连（DIRECT）".to_owned()]
    } else if outcome == "reject" {
        vec!["规则拦截（REJECT）".to_owned()]
    } else {
        vec![format!("普通代理组: {target_group}")]
    };

    RouteSimulationResult {
        normalized_host,
        normalized_process,
        mode,
        matched_rule,
        matched_rule_index,
        target_group,
        outcome,
        line_id: line.map(|m| m.id.clone()),
        line_name: line.map(|m| m.name.clone()),
        hop_summary,
        paused,
        conflicts,
        warnings,
    }
}

/// Removes previously injected AnchorIP fixed-IP rules from a rendered runtime YAML map
/// so pre-apply change auditing accurately detects removed process, domain, exclusion, or port bindings.
pub fn strip_anchor_generated_rules_for(config: &mut Mapping, previous: &FixedIpConfig) {
    let Some(seq) = config.get_mut("rules").and_then(Value::as_sequence_mut) else {
        return;
    };
    let excluded: HashSet<String> = previous.collect_excluded_domains().into_iter().collect();
    seq.retain(|entry| {
        let Some(rule) = entry.as_str().map(str::trim) else {
            return true;
        };
        if rule.starts_with("IN-NAME,AnchorIP_In_") {
            return false;
        }
        if previous.block_quic && rule == "AND,((NETWORK,UDP),(DST-PORT,443)),REJECT" {
            return false;
        }
        if previous.block_anthropic_ipv6 && rule == "IP-CIDR6,2607:6bc0::/32,REJECT,no-resolve" {
            return false;
        }
        let mut parts = rule.split(',').map(str::trim);
        let rtype = parts.next().unwrap_or("");
        let payload = parts.next().unwrap_or("");
        let target = parts.next().unwrap_or("");
        if target == FIXED_IP_GROUP_NAME
            || target.starts_with("固定IP·")
            || target.starts_with("AnchorIP_Auto_")
        {
            return false;
        }
        if rtype.eq_ignore_ascii_case("DOMAIN-SUFFIX")
            && !excluded.is_empty()
            && excluded.contains(&payload.to_ascii_lowercase())
        {
            return false;
        }
        true
    });
}

/// Convenience wrapper for callers without a previous config snapshot.
pub fn strip_anchor_generated_rules(config: &mut Mapping) {
    let mut defaults = FixedIpConfig::default();
    defaults.block_quic = true;
    defaults.block_anthropic_ipv6 = true;
    strip_anchor_generated_rules_for(config, &defaults);
}

/// Checks every protected application and key domain before applying a new rule set or Fixed IP config.
#[must_use]
pub fn audit_protected_routes(
    before_rules: &[String],
    after_rules: &[String],
    before_cfg: &FixedIpConfig,
    after_cfg: &FixedIpConfig,
    paused_lines: &HashSet<String>,
    catalog: &[PresetCategory],
) -> Vec<ProtectedRouteImpact> {
    let mut impacts = Vec::new();
    let mut seen_procs = HashSet::new();
    let mut seen_domains = HashSet::new();

    let mut check_subject = |subject: String, kind: &'static str, query: RouteQuery| {
        let before = simulate_route(before_rules, before_cfg, paused_lines, false, &query);
        let after = simulate_route(after_rules, after_cfg, paused_lines, false, &query);
        let before_protected = matches!(before.outcome.as_str(), "fixed_ip" | "paused_lock");
        let after_protected = matches!(after.outcome.as_str(), "fixed_ip" | "paused_lock");
        if !before_protected && !after_protected {
            return;
        }
        let (severity, reason) = if before_protected && !after_protected {
            if after.outcome == "direct" {
                ("danger", "原受保护目标将退化为本机直连（DIRECT），存在暴露真实 IP 风险")
            } else if after.outcome == "proxy" {
                ("danger", "原受保护目标将失去固定专线绑定，改走普通代理出口")
            } else {
                ("warn", "原受保护目标将改为拦截或未知目标")
            }
        } else if before_protected && after_protected && before.line_id != after.line_id {
            ("warn", "受保护目标将切换至另一条固定专线，出口 IP 会发生变化")
        } else {
            ("safe", "固定专线保护保持不变")
        };

        impacts.push(ProtectedRouteImpact {
            subject,
            kind: kind.to_owned(),
            before_target: before.line_name.unwrap_or(before.target_group),
            after_target: after.line_name.unwrap_or(after.target_group),
            before_line_id: before.line_id,
            after_line_id: after.line_id,
            severity: severity.to_owned(),
            reason: reason.to_owned(),
        });
    };

    for proc_raw in before_cfg
        .process_names
        .iter()
        .chain(before_cfg.extra_profiles.iter().flat_map(|p| &p.process_names))
    {
        if let Some(proc_name) = sanitize_process_name(proc_raw)
            && seen_procs.insert(proc_name.to_ascii_lowercase())
        {
            check_subject(
                proc_name.clone(),
                "process",
                RouteQuery {
                    host: "example.com".to_owned(),
                    process_name: Some(proc_name),
                    ..Default::default()
                },
            );
        }
    }

    let before_domains = before_cfg
        .collect_domains_with_presets(catalog)
        .into_iter()
        .chain(
            before_cfg
                .extra_profiles
                .iter()
                .flat_map(|p| collect_domains_from(&p.preset_ids, &p.custom_domains, &[], catalog)),
        );
    for domain in before_domains {
        if seen_domains.insert(domain.to_ascii_lowercase()) {
            check_subject(
                domain.clone(),
                "domain",
                RouteQuery {
                    host: domain,
                    ..Default::default()
                },
            );
        }
    }

    // Also audit dedicated local port (`IN-NAME`) listeners so disabling/deleting/retargeting
    // ProxyCat or fingerprint-browser ports always triggers pre-apply confirmation.
    let mut before_ports: Vec<(u16, String, String)> = Vec::new();
    if before_cfg.is_ready()
        && let Some(port) = before_cfg.local_port
    {
        before_ports.push((port, "main".to_owned(), "主专线".to_owned()));
    }
    if before_cfg.enabled {
        for extra in &before_cfg.extra_profiles {
            if extra.is_ready()
                && let Some(port) = extra.local_port
            {
                let name = if extra.name.trim().is_empty() {
                    extra.id.clone()
                } else {
                    extra.name.trim().to_owned()
                };
                before_ports.push((port, extra.id.clone(), name));
            }
        }
    }
    let mut after_ports: HashMap<u16, (String, String)> = HashMap::new();
    if after_cfg.is_ready()
        && let Some(port) = after_cfg.local_port
    {
        after_ports.insert(port, ("main".to_owned(), "主专线".to_owned()));
    }
    if after_cfg.enabled {
        for extra in &after_cfg.extra_profiles {
            if extra.is_ready()
                && let Some(port) = extra.local_port
            {
                let name = if extra.name.trim().is_empty() {
                    extra.id.clone()
                } else {
                    extra.name.trim().to_owned()
                };
                after_ports.insert(port, (extra.id.clone(), name));
            }
        }
    }
    for (port, before_id, before_name) in before_ports {
        match after_ports.get(&port) {
            None => impacts.push(ProtectedRouteImpact {
                subject: format!("独立端口 :{port}"),
                kind: "port".to_owned(),
                before_target: before_name,
                after_target: "已停用（端口关闭）".to_owned(),
                before_line_id: Some(before_id),
                after_line_id: None,
                severity: "danger".to_owned(),
                reason: "原独立代理端口将被关闭，依赖该端口的指纹浏览器或终端将无法联网".to_owned(),
            }),
            Some((after_id, after_name)) if *after_id != before_id => impacts.push(ProtectedRouteImpact {
                subject: format!("独立端口 :{port}"),
                kind: "port".to_owned(),
                before_target: before_name,
                after_target: after_name.clone(),
                before_line_id: Some(before_id),
                after_line_id: Some(after_id.clone()),
                severity: "warn".to_owned(),
                reason: "独立端口改绑至另一条固定专线，出口 IP 将发生变化".to_owned(),
            }),
            Some((after_id, after_name)) => impacts.push(ProtectedRouteImpact {
                subject: format!("独立端口 :{port}"),
                kind: "port".to_owned(),
                before_target: before_name,
                after_target: after_name.clone(),
                before_line_id: Some(before_id),
                after_line_id: Some(after_id.clone()),
                severity: "safe".to_owned(),
                reason: "保持原有独立端口专线绑定".to_owned(),
            }),
        }
    }

    impacts.sort_by_key(|item| match item.severity.as_str() {
        "danger" => 0,
        "warn" => 1,
        _ => 2,
    });
    // Always preserve every danger/warn finding; only cap benign "safe" rows for display brevity.
    let mut safe_kept = 0usize;
    impacts.retain(|item| {
        if item.severity != "safe" {
            return true;
        }
        if safe_kept < 32 {
            safe_kept += 1;
            true
        } else {
            false
        }
    });
    impacts
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fixed_ip::{FixedIpRouteProfile, HopEndpoint, HopProxyType, apply_fixed_ip_chain_with_options};
    use serde_yaml_ng::Mapping;

    fn sample_cfg() -> FixedIpConfig {
        let mut cfg = FixedIpConfig::default();
        cfg.enabled = true;
        cfg.skip_vps_hop = true;
        cfg.first_hop_target = "JP-Node".to_owned();
        cfg.residential = HopEndpoint {
            proxy_type: HopProxyType::Socks5,
            server: "203.0.113.25".to_owned(),
            port: 1080,
            username: Some("demo".to_owned()),
            password: Some("secret".to_owned()),
            udp: true,
        };
        cfg.preset_ids = Vec::new();
        cfg.custom_domains = vec!["chatgpt.com".to_owned()];
        cfg.process_names = vec!["claude.exe".to_owned()];
        cfg.extra_profiles = vec![FixedIpRouteProfile {
            id: "jp-work".to_owned(),
            name: "日本工作专线".to_owned(),
            enabled: true,
            use_three_hop: true,
            skip_vps_hop: true,
            first_hop_target: "JP-Node".to_owned(),
            first_hop_region: Some("JP".to_owned()),
            first_hop_pool: None,
            vps: HopEndpoint {
                proxy_type: HopProxyType::Socks5,
                server: String::new(),
                port: 0,
                username: None,
                password: None,
                udp: true,
            },
            residential: HopEndpoint {
                proxy_type: HopProxyType::Socks5,
                server: "198.51.100.88".to_owned(),
                port: 1080,
                username: None,
                password: None,
                udp: true,
            },
            local_port: Some(18102),
            local_port_allow_lan: false,
            local_port_username: None,
            local_port_password: None,
            fail_closed: true,
            exit_lock_mode: crate::ExitLockMode::ExactIpLock,
            locked_exit_ip: Some("198.51.100.88".to_owned()),
            locked_exit_region: Some("JP".to_owned()),
            backup_profile_id: None,
            preset_ids: Vec::new(),
            custom_domains: vec!["api.chatgpt.com".to_owned()],
            process_names: vec!["chrome.exe".to_owned()],
        }];
        cfg
    }

    fn base_yaml() -> Mapping {
        let yaml = r#"
proxies:
  - name: JP-Node
    type: ss
    server: 192.0.2.1
    port: 8388
    cipher: aes-256-gcm
    password: pass
rules:
  - MATCH,DIRECT
"#;
        serde_yaml_ng::from_str(yaml).unwrap()
    }

    fn extract_rules(map: &Mapping) -> Vec<String> {
        map.get("rules")
            .and_then(serde_yaml_ng::Value::as_sequence)
            .map(|seq| seq.iter().filter_map(|v| v.as_str().map(ToOwned::to_owned)).collect())
            .unwrap_or_default()
    }

    #[test]
    fn simulates_process_precedence_and_reports_domain_conflict() {
        let cfg = sample_cfg();
        let rendered = apply_fixed_ip_chain_with_options(base_yaml(), &cfg, None, &HashSet::new());
        let rules = extract_rules(&rendered);

        let result = simulate_route(
            &rules,
            &cfg,
            &HashSet::new(),
            false,
            &RouteQuery {
                host: "https://chatgpt.com/c/123".to_owned(),
                process_name: Some("chrome.exe".to_owned()),
                ..Default::default()
            },
        );

        assert_eq!(result.normalized_host, "chatgpt.com");
        assert_eq!(result.outcome, "fixed_ip");
        assert_eq!(result.line_id.as_deref(), Some("jp-work"));
        assert!(result.matched_rule.as_deref().unwrap_or("").starts_with("PROCESS-NAME,chrome.exe,"));
        assert!(
            result
                .conflicts
                .iter()
                .any(|c| c.line_id.as_deref() == Some("main") && c.rule.contains("chatgpt.com"))
        );
        // Never leak credentials in hop summary.
        assert!(result.hop_summary.iter().all(|h| !h.contains("secret")));
    }

    #[test]
    fn flags_paused_lock_and_direct_mode_warnings() {
        let cfg = sample_cfg();
        let mut paused = HashSet::new();
        paused.insert("main".to_owned());
        let rendered = apply_fixed_ip_chain_with_options(base_yaml(), &cfg, None, &paused);
        let rules = extract_rules(&rendered);

        let paused_res = simulate_route(
            &rules,
            &cfg,
            &paused,
            false,
            &RouteQuery {
                host: "chatgpt.com".to_owned(),
                ..Default::default()
            },
        );
        assert_eq!(paused_res.outcome, "paused_lock");
        assert!(paused_res.paused);
        assert!(!paused_res.warnings.is_empty());

        let direct_res = simulate_route(
            &rules,
            &cfg,
            &paused,
            false,
            &RouteQuery {
                host: "chatgpt.com".to_owned(),
                mode: Some("direct".to_owned()),
                ..Default::default()
            },
        );
        assert_eq!(direct_res.outcome, "direct");
        assert!(direct_res.warnings.iter().any(|w| w.contains("直连模式")));
    }

    #[test]
    fn audits_degraded_protected_app_to_direct() {
        let before = sample_cfg();
        let mut after = sample_cfg();
        after.process_names.clear(); // Removes claude.exe protection!

        let before_rules = extract_rules(&apply_fixed_ip_chain_with_options(
            base_yaml(),
            &before,
            None,
            &HashSet::new(),
        ));
        let after_rules = extract_rules(&apply_fixed_ip_chain_with_options(
            base_yaml(),
            &after,
            None,
            &HashSet::new(),
        ));

        let impacts = audit_protected_routes(&before_rules, &after_rules, &before, &after, &HashSet::new(), &[]);
        let claude = impacts.iter().find(|i| i.subject == "claude.exe").expect("claude impact");
        assert_eq!(claude.severity, "danger");
        assert_eq!(claude.after_target, "DIRECT");

        let chrome = impacts.iter().find(|i| i.subject == "chrome.exe").expect("chrome impact");
        assert_eq!(chrome.severity, "safe");
    }

    #[test]
    fn stripping_anchor_rules_from_runtime_allows_audit_to_detect_removed_bindings() {
        let before = sample_cfg();
        let mut after = sample_cfg();
        after.process_names.clear();
        after.custom_domains.clear();

        let runtime_before = apply_fixed_ip_chain_with_options(base_yaml(), &before, None, &HashSet::new());
        let before_rules = extract_rules(&runtime_before);

        let mut cleaned_base = runtime_before.clone();
        strip_anchor_generated_rules(&mut cleaned_base);
        let runtime_after = apply_fixed_ip_chain_with_options(cleaned_base, &after, None, &HashSet::new());
        let after_rules = extract_rules(&runtime_after);

        let impacts = audit_protected_routes(&before_rules, &after_rules, &before, &after, &HashSet::new(), &[]);
        let claude = impacts.iter().find(|i| i.subject == "claude.exe").expect("claude impact");
        assert_eq!(claude.severity, "danger");
        assert_eq!(claude.after_target, "DIRECT");

        let chatgpt = impacts.iter().find(|i| i.subject == "chatgpt.com").expect("chatgpt impact");
        assert_eq!(chatgpt.severity, "danger");
    }

    #[test]
    fn hints_on_exe_suffix_mismatch_and_excluded_domains() {
        let mut cfg = sample_cfg();
        cfg.excluded_domains = vec!["assets.chatgpt.com".to_owned()];
        let rendered = apply_fixed_ip_chain_with_options(base_yaml(), &cfg, None, &HashSet::new());
        let rules = extract_rules(&rendered);

        let proc_hint = simulate_route(
            &rules,
            &cfg,
            &HashSet::new(),
            false,
            &RouteQuery {
                host: "example.com".to_owned(),
                process_name: Some("claude".to_owned()),
                ..Default::default()
            },
        );
        assert!(proc_hint.warnings.iter().any(|w| w.contains("claude.exe")));

        let excluded_hint = simulate_route(
            &rules,
            &cfg,
            &HashSet::new(),
            false,
            &RouteQuery {
                host: "assets.chatgpt.com".to_owned(),
                ..Default::default()
            },
        );
        assert!(excluded_hint.warnings.iter().any(|w| w.contains("省流排除")));
    }

    #[test]
    fn audits_beyond_32_domains_without_missing_removed_protection() {
        let mut before = sample_cfg();
        before.custom_domains = (1..=36).map(|i| format!("site{i}.example.com")).collect();
        let mut after = before.clone();
        // Remove the 35th protected domain (beyond the old 32-domain cap)
        after.custom_domains.retain(|d| d != "site35.example.com");

        let rendered_before = apply_fixed_ip_chain_with_options(base_yaml(), &before, None, &HashSet::new());
        let rendered_after = apply_fixed_ip_chain_with_options(base_yaml(), &after, None, &HashSet::new());
        let impacts = audit_protected_routes(
            &extract_rules(&rendered_before),
            &extract_rules(&rendered_after),
            &before,
            &after,
            &HashSet::new(),
            &[],
        );

        let hit = impacts
            .iter()
            .find(|item| item.subject == "site35.example.com")
            .expect("35th domain loss must be detected");
        assert_eq!(hit.severity, "danger");
        assert_eq!(hit.after_target, "DIRECT");
    }

    #[test]
    fn simulates_ip_literals_and_case_insensitive_and_rules_and_duplicate_line_names() {
        let mut cfg = sample_cfg();
        let make_extra = |id: &str, domain: &str| crate::FixedIpRouteProfile {
            id: id.to_owned(),
            name: "美国专线".to_owned(),
            enabled: true,
            local_port: None,
            local_port_allow_lan: false,
            local_port_username: None,
            local_port_password: None,
            use_three_hop: true,
            skip_vps_hop: true,
            first_hop_target: "PROXY".to_owned(),
            first_hop_region: None,
            first_hop_pool: None,
            vps: crate::HopEndpoint {
                proxy_type: crate::HopProxyType::Socks5,
                server: String::new(),
                port: 0,
                username: None,
                password: None,
                udp: true,
            },
            residential: crate::HopEndpoint {
                proxy_type: crate::HopProxyType::Socks5,
                server: "203.0.113.55".to_owned(),
                port: 1080,
                username: None,
                password: None,
                udp: true,
            },
            fail_closed: true,
            exit_lock_mode: crate::ExitLockMode::AlertOnly,
            locked_exit_ip: None,
            locked_exit_region: None,
            preset_ids: vec![],
            custom_domains: vec![domain.to_owned()],
            process_names: vec![],
            backup_profile_id: None,
        };
        cfg.extra_profiles = vec![
            make_extra("dup-a", "a.example.org"),
            make_extra("dup-b", "b.example.org"),
        ];

        let rendered = apply_fixed_ip_chain_with_options(base_yaml(), &cfg, None, &HashSet::new());
        let mut rules = extract_rules(&rendered);
        // Prepend a lowercase spaced AND rule with ,no-resolve
        rules.insert(
            0,
            "and,((NETWORK,TCP), (IP-CIDR,198.51.100.0/24,no-resolve)),REJECT".to_owned(),
        );

        let ip_hit = simulate_route(
            &rules,
            &cfg,
            &HashSet::new(),
            false,
            &RouteQuery {
                host: "198.51.100.42".to_owned(),
                ..Default::default()
            },
        );
        assert_eq!(ip_hit.outcome, "reject");

        // IP literal must NOT match DOMAIN-KEYWORD / DOMAIN-SUFFIX rules
        let ip_only_rules = vec![
            "DOMAIN-KEYWORD,203,PROXY".to_owned(),
            "MATCH,DIRECT".to_owned(),
        ];
        let ip_no_domain = simulate_route(
            &ip_only_rules,
            &cfg,
            &HashSet::new(),
            false,
            &RouteQuery {
                host: "203.0.113.9".to_owned(),
                ..Default::default()
            },
        );
        assert_eq!(ip_no_domain.outcome, "direct");

        // Duplicate display-name extra line #2 resolves to its own line_id
        let dup_b = simulate_route(
            &rules,
            &cfg,
            &HashSet::new(),
            false,
            &RouteQuery {
                host: "b.example.org".to_owned(),
                ..Default::default()
            },
        );
        assert_eq!(dup_b.outcome, "fixed_ip");
        assert_eq!(dup_b.line_id.as_deref(), Some("dup-b"));
    }

    #[test]
    fn strip_for_removes_excluded_domains_and_audit_catches_removed_local_port() {
        let mut before = sample_cfg();
        before.local_port = Some(18105);
        before.excluded_domains = vec!["cdn.chatgpt.com".to_owned()];

        let mut after = before.clone();
        after.local_port = None;
        after.excluded_domains.clear();

        let runtime_before = apply_fixed_ip_chain_with_options(base_yaml(), &before, None, &HashSet::new());
        let before_rules = extract_rules(&runtime_before);
        assert!(before_rules.iter().any(|r| r.contains("cdn.chatgpt.com")));

        let mut cleaned_base = runtime_before.clone();
        strip_anchor_generated_rules_for(&mut cleaned_base, &before);
        let cleaned_rules = extract_rules(&cleaned_base);
        assert!(
            !cleaned_rules.iter().any(|r| r.contains("cdn.chatgpt.com")),
            "excluded_domains bypass must be stripped before re-rendering audit"
        );

        let runtime_after = apply_fixed_ip_chain_with_options(cleaned_base, &after, None, &HashSet::new());
        let after_rules = extract_rules(&runtime_after);
        let impacts = audit_protected_routes(&before_rules, &after_rules, &before, &after, &HashSet::new(), &[]);
        let port_impact = impacts
            .iter()
            .find(|i| i.kind == "port" && i.subject == "独立端口 :18105")
            .expect("removed dedicated port must be flagged");
        assert_eq!(port_impact.severity, "danger");
    }
}
