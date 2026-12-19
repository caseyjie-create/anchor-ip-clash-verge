mod auto_region;
pub use auto_region::supported as supports_first_hop_region;

use serde::{Deserialize, Serialize};
use serde_yaml_ng::{Mapping, Sequence, Value};
use std::collections::HashSet;
use std::fmt;

pub const VPS_PROXY_NAME: &str = "US_VPS_Jump";
pub const RESIDENTIAL_PROXY_NAME: &str = "Residential_ISP";
pub const FIXED_IP_GROUP_NAME: &str = "固定住宅IP";

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "lowercase")]
pub enum HopProxyType {
    #[default]
    Socks5,
    Http,
}

impl HopProxyType {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Socks5 => "socks5",
            Self::Http => "http",
        }
    }
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct HopEndpoint {
    #[serde(default)]
    pub proxy_type: HopProxyType,
    #[serde(default)]
    pub server: String,
    #[serde(default)]
    pub port: u16,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub username: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub password: Option<String>,
    #[serde(default = "default_true")]
    pub udp: bool,
}

impl HopEndpoint {
    #[must_use]
    pub fn is_configured(&self) -> bool {
        !self.server.trim().is_empty() && self.port > 0
    }
}

impl fmt::Debug for HopEndpoint {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("HopEndpoint")
            .field("proxy_type", &self.proxy_type)
            .field("server", &self.server)
            .field("port", &self.port)
            .field("username", &self.username)
            .field(
                "password",
                &self.password.as_deref().filter(|p| !p.is_empty()).map(|_| "<redacted>"),
            )
            .field("udp", &self.udp)
            .finish()
    }
}

/// Additional fixed residential IP route profile for multi-region / per-app binding.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct FixedIpRouteProfile {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub local_port: Option<u16>,
    pub id: String,
    pub name: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default = "default_true")]
    pub use_three_hop: bool,
    #[serde(default = "default_first_hop_target")]
    pub first_hop_target: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub first_hop_region: Option<String>,
    #[serde(default = "default_vps_endpoint")]
    pub vps: HopEndpoint,
    #[serde(default = "default_residential_endpoint")]
    pub residential: HopEndpoint,
    #[serde(default = "default_true")]
    pub fail_closed: bool,
    #[serde(default)]
    pub preset_ids: Vec<String>,
    #[serde(default)]
    pub custom_domains: Vec<String>,
    #[serde(default)]
    pub process_names: Vec<String>,
}

impl FixedIpRouteProfile {
    #[must_use]
    pub fn is_ready(&self) -> bool {
        self.enabled && self.vps.is_configured() && self.residential.is_configured()
    }

    #[must_use]
    pub fn slug(&self) -> String {
        let cleaned: String = self
            .id
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
            .collect();
        if cleaned.is_empty() {
            "extra".to_owned()
        } else {
            cleaned
        }
    }

    #[must_use]
    pub fn vps_proxy_name(&self) -> String {
        format!("AnchorIP_VPS_{}", self.slug())
    }

    #[must_use]
    pub fn residential_proxy_name(&self) -> String {
        format!("AnchorIP_ISP_{}", self.slug())
    }

    #[must_use]
    pub fn group_name(&self) -> String {
        let label = self.name.trim();
        if label.is_empty() {
            format!("固定IP·{}", self.slug())
        } else {
            format!("固定IP·{label}")
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct FixedIpConfig {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub local_port: Option<u16>,
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_true")]
    pub use_three_hop: bool,
    #[serde(default = "default_first_hop_target")]
    pub first_hop_target: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub first_hop_region: Option<String>,
    #[serde(default = "default_vps_endpoint")]
    pub vps: HopEndpoint,
    #[serde(default = "default_residential_endpoint")]
    pub residential: HopEndpoint,
    #[serde(default = "default_true")]
    pub fail_closed: bool,
    #[serde(default = "default_preset_ids")]
    pub preset_ids: Vec<String>,
    #[serde(default)]
    pub custom_domains: Vec<String>,
    /// Process names (e.g. `Cursor.exe`, `Claude.exe`, `AdsPower Global.exe`) locked to the fixed IP.
    #[serde(default)]
    pub process_names: Vec<String>,
    /// Domains explicitly excluded from residential routing (routed to airport instead to save cost).
    #[serde(default)]
    pub excluded_domains: Vec<String>,
    /// Optional additional regional/per-app fixed IP chains (V2 multi-profile).
    #[serde(default)]
    pub extra_profiles: Vec<FixedIpRouteProfile>,
}

impl Default for FixedIpConfig {
    fn default() -> Self {
        Self {
            local_port: None,
            enabled: false,
            use_three_hop: true,
            first_hop_target: default_first_hop_target(),
            first_hop_region: None,
            vps: default_vps_endpoint(),
            residential: default_residential_endpoint(),
            fail_closed: true,
            preset_ids: default_preset_ids(),
            custom_domains: Vec::new(),
            process_names: Vec::new(),
            excluded_domains: Vec::new(),
            extra_profiles: Vec::new(),
        }
    }
}

fn collect_domains_from(
    preset_ids: &[String],
    custom_domains: &[String],
    excluded_domains: &[String],
    catalog: &[PresetCategory],
) -> Vec<String> {
    let excluded: HashSet<String> = excluded_domains.iter().filter_map(|raw| sanitize_domain(raw)).collect();
    let mut seen = HashSet::new();
    let mut domains = Vec::new();
    let selected: HashSet<&str> = preset_ids.iter().map(String::as_str).collect();

    for domain in catalog
        .iter()
        .flat_map(|category| &category.items)
        .filter(|item| selected.contains(item.id.as_str()))
        .flat_map(|item| &item.domains)
    {
        if let Some(domain) = sanitize_domain(domain)
            && !excluded.contains(&domain)
            && seen.insert(domain.clone())
        {
            domains.push(domain);
        }
    }

    for raw in custom_domains {
        if let Some(domain) = sanitize_domain(raw)
            && !excluded.contains(&domain)
            && seen.insert(domain.clone())
        {
            domains.push(domain);
        }
    }

    domains
}

/// Normalizes a user-entered process name or executable path into a safe `PROCESS-NAME` token.
#[must_use]
pub fn sanitize_process_name(raw: &str) -> Option<String> {
    let trimmed = raw.trim().trim_matches('"');
    if trimmed.is_empty() || trimmed.starts_with('#') {
        return None;
    }
    let basename = trimmed.rsplit(['\\', '/']).next().unwrap_or(trimmed).trim();
    if basename.is_empty() || basename.contains([',', '\r', '\n']) {
        return None;
    }
    Some(basename.to_owned())
}

fn collect_processes(raw_list: &[String]) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for raw in raw_list {
        if let Some(name) = sanitize_process_name(raw)
            && seen.insert(name.to_ascii_lowercase())
        {
            out.push(name);
        }
    }
    out
}

impl FixedIpConfig {
    pub fn local_ports(&self) -> impl Iterator<Item = u16> + '_ {
        self.local_port.filter(|_| self.is_ready()).into_iter().chain(
            self.extra_profiles
                .iter()
                .filter(|p| self.enabled && p.is_ready())
                .filter_map(|p| p.local_port),
        )
    }

    #[must_use]
    pub fn is_ready(&self) -> bool {
        self.enabled && self.vps.is_configured() && self.residential.is_configured()
    }

    #[must_use]
    pub fn has_any_ready_chain(&self) -> bool {
        self.is_ready() || (self.enabled && self.extra_profiles.iter().any(FixedIpRouteProfile::is_ready))
    }

    #[must_use]
    pub fn collect_domains(&self) -> Vec<String> {
        self.collect_domains_with_presets(&preset_categories())
    }

    #[must_use]
    pub fn collect_domains_with_presets(&self, catalog: &[PresetCategory]) -> Vec<String> {
        collect_domains_from(&self.preset_ids, &self.custom_domains, &self.excluded_domains, catalog)
    }

    #[must_use]
    pub fn collect_excluded_domains(&self) -> Vec<String> {
        let mut seen = HashSet::new();
        let mut out = Vec::new();
        for raw in &self.excluded_domains {
            if let Some(domain) = sanitize_domain(raw)
                && seen.insert(domain.clone())
            {
                out.push(domain);
            }
        }
        out
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct PresetItem {
    pub id: String,
    pub name: String,
    pub default_checked: bool,
    pub domains: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub cidrs: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub process_names: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct PresetCategory {
    pub id: String,
    pub title: String,
    pub desc: String,
    pub items: Vec<PresetItem>,
}

const fn default_true() -> bool {
    true
}

fn default_first_hop_target() -> String {
    "PROXY".to_owned()
}

const fn default_vps_endpoint() -> HopEndpoint {
    HopEndpoint {
        proxy_type: HopProxyType::Socks5,
        server: String::new(),
        port: 20880,
        username: None,
        password: None,
        udp: true,
    }
}

const fn default_residential_endpoint() -> HopEndpoint {
    HopEndpoint {
        proxy_type: HopProxyType::Socks5,
        server: String::new(),
        port: 8443,
        username: None,
        password: None,
        udp: true,
    }
}

fn default_preset_ids() -> Vec<String> {
    preset_categories()
        .into_iter()
        .flat_map(|cat| cat.items)
        .filter(|item| item.default_checked)
        .map(|item| item.id)
        .collect()
}

#[must_use]
pub fn preset_categories() -> Vec<PresetCategory> {
    #[derive(Deserialize)]
    struct Catalog {
        categories: Vec<PresetCategory>,
    }
    static BUILTIN: std::sync::LazyLock<Vec<PresetCategory>> = std::sync::LazyLock::new(|| {
        serde_json::from_str::<Catalog>(include_str!("../../../docs/presets.sample.json"))
            .expect("invalid embedded preset catalog")
            .categories
    });
    BUILTIN.clone()
}

fn network_rules(
    catalog: &[PresetCategory],
    routes: impl IntoIterator<Item = (Vec<String>, Vec<String>, String)>,
    mut claimed: HashSet<String>,
) -> Vec<String> {
    let mut domains = Vec::new();
    let mut ranges = Vec::new();
    for (suffixes, ids, group) in routes {
        for domain in suffixes {
            if claimed.insert(domain.clone()) {
                domains.push((domain.matches('.').count(), format!("DOMAIN-SUFFIX,{domain},{group}")));
            }
        }
        for cidr in catalog
            .iter()
            .flat_map(|cat| &cat.items)
            .filter(|item| ids.contains(&item.id))
            .flat_map(|item| &item.cidrs)
        {
            let Some((address, width)) = cidr.split_once('/') else {
                continue;
            };
            let (Ok(ip), Ok(bits)) = (address.parse::<std::net::IpAddr>(), width.parse::<u8>()) else {
                continue;
            };
            let kind = match ip {
                std::net::IpAddr::V4(v4)
                    if (8..=32).contains(&bits) && !v4.is_private() && !v4.is_loopback() && !v4.is_link_local() =>
                {
                    "IP-CIDR"
                }
                std::net::IpAddr::V6(_) if (16..=128).contains(&bits) && !ip.is_loopback() => "IP-CIDR6",
                _ => continue,
            };
            if !ip.is_unspecified() && !ip.is_multicast() && claimed.insert(format!("{ip}/{bits}")) {
                ranges.push((usize::from(bits), format!("{kind},{ip}/{bits},{group},no-resolve")));
            }
        }
    }
    // Mihomo stops at the first match. Preserve line priority for equal suffixes.
    domains.sort_by_key(|(depth, _)| std::cmp::Reverse(*depth));
    ranges.sort_by_key(|(bits, _)| std::cmp::Reverse(*bits));
    domains.into_iter().chain(ranges).map(|(_, rule)| rule).collect()
}

/// Normalizes user-entered URLs, wildcards, or host:port strings into a clean domain suffix.
#[must_use]
pub fn sanitize_domain(raw: &str) -> Option<String> {
    let mut s = raw.trim().to_ascii_lowercase();
    if s.is_empty() || s.starts_with('#') {
        return None;
    }

    for prefix in ["https://", "http://"] {
        if let Some(rest) = s.strip_prefix(prefix) {
            s = rest.to_owned();
            break;
        }
    }

    if let Some((host, _)) = s.split_once('/') {
        s = host.to_owned();
    }
    if let Some((host, _)) = s.split_once('?') {
        s = host.to_owned();
    }
    if let Some((host, _)) = s.split_once('#') {
        s = host.to_owned();
    }
    if let Some((host, _)) = s.split_once(':') {
        s = host.to_owned();
    }

    let trimmed = s.trim_start_matches("*.").trim_matches('.');
    if trimmed.is_empty()
        || !trimmed.contains('.')
        || trimmed
            .bytes()
            .any(|b| !(b.is_ascii_alphanumeric() || b == b'-' || b == b'.'))
    {
        return None;
    }

    Some(trimmed.to_owned())
}

fn build_proxy_mapping(name: &str, endpoint: &HopEndpoint, dialer_proxy: Option<&str>) -> Mapping {
    let mut map = Mapping::new();
    map.insert(Value::from("name"), Value::from(name));
    map.insert(Value::from("type"), Value::from(endpoint.proxy_type.as_str()));
    map.insert(Value::from("server"), Value::from(endpoint.server.trim()));
    map.insert(Value::from("port"), Value::from(endpoint.port));

    if let Some(user) = endpoint.username.as_deref().map(str::trim).filter(|u| !u.is_empty()) {
        map.insert(Value::from("username"), Value::from(user));
    }
    if let Some(pass) = endpoint.password.as_deref().filter(|p| !p.is_empty()) {
        map.insert(Value::from("password"), Value::from(pass));
    }

    map.insert(Value::from("udp"), Value::from(endpoint.udp));

    if let Some(dialer) = dialer_proxy.map(str::trim).filter(|d| !d.is_empty()) {
        map.insert(Value::from("dialer-proxy"), Value::from(dialer));
    }

    map
}

fn is_anchor_group_name(name: &str) -> bool {
    name == FIXED_IP_GROUP_NAME || name.starts_with("固定IP·") || name.starts_with(auto_region::PREFIX)
}

#[must_use]
pub fn is_anchor_proxy_name(name: &str) -> bool {
    matches!(name, VPS_PROXY_NAME | RESIDENTIAL_PROXY_NAME)
        || name.starts_with("AnchorIP_VPS_")
        || name.starts_with("AnchorIP_ISP_")
}

fn target_exists_in_config(config: &Mapping, name: &str) -> bool {
    if is_anchor_group_name(name) || is_anchor_proxy_name(name) {
        return false;
    }
    let in_groups = config
        .get("proxy-groups")
        .and_then(Value::as_sequence)
        .is_some_and(|seq| {
            seq.iter()
                .filter_map(Value::as_mapping)
                .filter_map(|g| g.get("name").and_then(Value::as_str))
                .any(|n| n == name)
        });
    if in_groups {
        return true;
    }
    config.get("proxies").and_then(Value::as_sequence).is_some_and(|seq| {
        seq.iter()
            .filter_map(Value::as_mapping)
            .filter_map(|p| p.get("name").and_then(Value::as_str))
            .any(|n| n == name)
    })
}

fn find_first_available_group(config: &Mapping) -> Option<String> {
    config
        .get("proxy-groups")
        .and_then(Value::as_sequence)?
        .iter()
        .filter_map(Value::as_mapping)
        .filter_map(|group| group.get("name").and_then(Value::as_str))
        .find(|name| !is_anchor_group_name(name))
        .map(str::to_owned)
}

fn resolve_first_hop(config: &Mapping, use_three_hop: bool, explicit_target: &str) -> Option<String> {
    if !use_three_hop {
        return None;
    }
    let explicit = explicit_target.trim();
    if !explicit.is_empty() && target_exists_in_config(config, explicit) {
        return Some(explicit.to_owned());
    }
    find_first_available_group(config)
}

fn claim_unique_name(base: &str, used: &mut HashSet<String>) -> String {
    if used.insert(base.to_owned()) {
        return base.to_owned();
    }
    let mut suffix = 2u32;
    loop {
        let candidate = format!("{base} #{suffix}");
        if used.insert(candidate.clone()) {
            return candidate;
        }
        suffix += 1;
    }
}

fn take_sequence(config: &mut Mapping, key: &str) -> Sequence {
    config
        .get_mut(key)
        .and_then(Value::as_sequence_mut)
        .map_or_default(std::mem::take)
}

struct ChainSpec<'a> {
    local_port: Option<u16>,
    vps_name: String,
    res_name: String,
    group_name: String,
    use_three_hop: bool,
    first_hop_target: &'a str,
    first_hop_region: Option<&'a str>,
    vps: &'a HopEndpoint,
    residential: &'a HopEndpoint,
    fail_closed: bool,
    preset_ids: &'a [String],
    domains: Vec<String>,
    processes: Vec<String>,
}

/// Injects primary and any enabled extra fixed residential IP chains using built-in presets.
#[must_use]
pub fn apply_fixed_ip_chain(config: Mapping, fixed_ip: &FixedIpConfig) -> Mapping {
    apply_fixed_ip_chain_with_presets(config, fixed_ip, None)
}

/// Injects primary and enabled extra fixed IP chains, optionally using a cloud-refreshed preset catalog.
#[must_use]
pub fn apply_fixed_ip_chain_with_presets(
    mut config: Mapping,
    fixed_ip: &FixedIpConfig,
    custom_presets: Option<&[PresetCategory]>,
) -> Mapping {
    if !fixed_ip.has_any_ready_chain() {
        return config;
    }

    // Mihomo's strict default omits the process when no process rule is evaluated.
    config
        .entry(Value::from("find-process-mode"))
        .or_insert_with(|| Value::from("always"));

    let fallback_catalog;
    let catalog = match custom_presets {
        Some(presets) if !presets.is_empty() => presets,
        _ => {
            fallback_catalog = preset_categories();
            &fallback_catalog
        }
    };

    let mut chains: Vec<ChainSpec<'_>> = Vec::new();
    let mut used_group_names: HashSet<String> = config
        .get("proxy-groups")
        .and_then(Value::as_sequence)
        .into_iter()
        .flatten()
        .filter_map(Value::as_mapping)
        .filter_map(|g| g.get("name").and_then(Value::as_str))
        .filter(|name| !is_anchor_group_name(name))
        .map(str::to_owned)
        .collect();
    let mut used_proxy_names: HashSet<String> = config
        .get("proxies")
        .and_then(Value::as_sequence)
        .into_iter()
        .flatten()
        .filter_map(Value::as_mapping)
        .filter_map(|p| p.get("name").and_then(Value::as_str))
        .filter(|name| !is_anchor_proxy_name(name))
        .map(str::to_owned)
        .collect();
    // Reserve primary names first so extra profiles can never collide with them.
    if fixed_ip.is_ready() {
        used_group_names.insert(FIXED_IP_GROUP_NAME.to_owned());
        used_proxy_names.insert(VPS_PROXY_NAME.to_owned());
        used_proxy_names.insert(RESIDENTIAL_PROXY_NAME.to_owned());
    }

    // Extra per-app / regional chains take routing precedence for their explicitly bound domains & processes.
    for extra in &fixed_ip.extra_profiles {
        if extra.is_ready() {
            let group_name = claim_unique_name(&extra.group_name(), &mut used_group_names);
            let vps_name = claim_unique_name(&extra.vps_proxy_name(), &mut used_proxy_names);
            let res_name = claim_unique_name(&extra.residential_proxy_name(), &mut used_proxy_names);
            chains.push(ChainSpec {
                local_port: extra.local_port,
                vps_name,
                res_name,
                group_name,
                use_three_hop: extra.use_three_hop,
                first_hop_target: &extra.first_hop_target,
                first_hop_region: extra.first_hop_region.as_deref(),
                vps: &extra.vps,
                residential: &extra.residential,
                fail_closed: extra.fail_closed,
                preset_ids: &extra.preset_ids,
                domains: collect_domains_from(&extra.preset_ids, &extra.custom_domains, &[], catalog),
                processes: collect_processes(&extra.process_names),
            });
        }
    }

    if fixed_ip.is_ready() {
        chains.push(ChainSpec {
            local_port: fixed_ip.local_port,
            vps_name: VPS_PROXY_NAME.to_owned(),
            res_name: RESIDENTIAL_PROXY_NAME.to_owned(),
            group_name: FIXED_IP_GROUP_NAME.to_owned(),
            use_three_hop: fixed_ip.use_three_hop,
            first_hop_target: &fixed_ip.first_hop_target,
            first_hop_region: fixed_ip.first_hop_region.as_deref(),
            vps: &fixed_ip.vps,
            residential: &fixed_ip.residential,
            fail_closed: fixed_ip.fail_closed,
            preset_ids: &fixed_ip.preset_ids,
            domains: fixed_ip.collect_domains_with_presets(catalog),
            processes: collect_processes(&fixed_ip.process_names),
        });
    }

    // Resolve first hops before mutating proxy-groups.
    let first_hops: Vec<Option<String>> = chains
        .iter()
        .map(|c| match (c.use_three_hop, c.first_hop_region) {
            (true, Some(code)) => Some(auto_region::target(code)),
            _ => resolve_first_hop(&config, c.use_three_hop, c.first_hop_target),
        })
        .collect();

    // 1. Upsert proxies idempotently.
    let mut proxies = take_sequence(&mut config, "proxies");
    proxies.retain(|entry| {
        !entry
            .as_mapping()
            .and_then(|m| m.get("name"))
            .and_then(Value::as_str)
            .is_some_and(is_anchor_proxy_name)
    });
    for (chain, first_hop) in chains.iter().zip(first_hops.iter()) {
        proxies.push(Value::Mapping(build_proxy_mapping(
            &chain.vps_name,
            chain.vps,
            first_hop.as_deref(),
        )));
        proxies.push(Value::Mapping(build_proxy_mapping(
            &chain.res_name,
            chain.residential,
            Some(&chain.vps_name),
        )));
    }
    config.insert(Value::from("proxies"), Value::Sequence(proxies));

    // 2. Prepend policy groups (primary first, then extras) idempotently.
    let mut groups = take_sequence(&mut config, "proxy-groups");
    groups.retain(|entry| {
        !entry
            .as_mapping()
            .and_then(|m| m.get("name"))
            .and_then(Value::as_str)
            .is_some_and(is_anchor_group_name)
    });

    let mut injected_groups = Sequence::with_capacity(chains.len());
    for (chain, first_hop) in chains.iter().zip(first_hops.iter()).rev() {
        let mut group_proxies = vec![Value::from(chain.res_name.as_str())];
        if chain.fail_closed {
            group_proxies.push(Value::from("REJECT"));
        } else if let Some(fallback) = first_hop.as_deref() {
            group_proxies.push(Value::from(fallback));
        } else {
            group_proxies.push(Value::from("DIRECT"));
        }

        let mut group = Mapping::new();
        group.insert(Value::from("name"), Value::from(chain.group_name.as_str()));
        group.insert(Value::from("type"), Value::from("select"));
        group.insert(Value::from("proxies"), Value::Sequence(group_proxies));
        injected_groups.push(Value::Mapping(group));
    }
    injected_groups.extend(auto_region::groups(first_hops.iter().filter_map(Option::as_deref)));
    injected_groups.extend(groups);
    config.insert(Value::from("proxy-groups"), Value::Sequence(injected_groups));

    // 3. Prepend deduplicated bypass (excluded), PROCESS-NAME, and DOMAIN-SUFFIX rules.
    let existing_rules = take_sequence(&mut config, "rules");
    let mut claimed_domains: HashSet<String> = HashSet::new();
    let mut claimed_processes: HashSet<String> = HashSet::new();
    let mut generated_rules: Vec<String> = Vec::new();

    if chains.iter().any(|chain| chain.local_port.is_some()) {
        let mut listeners = take_sequence(&mut config, "listeners");
        listeners.retain(|listener| {
            !listener["name"]
                .as_str()
                .is_some_and(|name| name.starts_with("AnchorIP_In_"))
        });
        for chain in &chains {
            let Some(port) = chain.local_port else { continue };
            let name = format!("AnchorIP_In_{port}");
            let mut listener = Mapping::new();
            listener.insert("name".into(), name.clone().into());
            listener.insert("type".into(), "mixed".into());
            listener.insert("listen".into(), "127.0.0.1".into());
            listener.insert("port".into(), port.into());
            // Pin the inbound to the residential proxy even when the user changes the selector.
            listener.insert("proxy".into(), chain.res_name.clone().into());
            listeners.push(Value::Mapping(listener));
            generated_rules.push(format!("IN-NAME,{name},{}", chain.res_name));
        }
        config.insert("listeners".into(), Value::Sequence(listeners));
    }

    // Excluded domains explicitly route to the airport first-hop (never burn residential quota).
    let bypass_target = if let Some(code) = fixed_ip
        .first_hop_region
        .as_deref()
        .filter(|_| fixed_ip.is_ready() && fixed_ip.use_three_hop)
    {
        auto_region::target(code)
    } else {
        resolve_first_hop(&config, true, &fixed_ip.first_hop_target).unwrap_or_else(|| "DIRECT".to_owned())
    };
    for domain in fixed_ip.collect_excluded_domains() {
        if claimed_domains.insert(domain.clone()) {
            generated_rules.push(format!("DOMAIN-SUFFIX,{domain},{bypass_target}"));
        }
    }

    for chain in &chains {
        for proc_name in &chain.processes {
            if claimed_processes.insert(proc_name.to_ascii_lowercase()) {
                generated_rules.push(format!("PROCESS-NAME,{proc_name},{}", chain.group_name));
            }
        }
    }
    generated_rules.extend(network_rules(
        catalog,
        chains
            .into_iter()
            .map(|chain| (chain.domains, chain.preset_ids.to_vec(), chain.group_name)),
        claimed_domains,
    ));

    let generated_set: HashSet<&str> = generated_rules.iter().map(String::as_str).collect();
    let mut final_rules = Sequence::with_capacity(generated_rules.len() + existing_rules.len());
    for rule in &generated_rules {
        final_rules.push(Value::from(rule.as_str()));
    }
    for rule in existing_rules {
        let is_duplicate = rule.as_str().is_some_and(|text| generated_set.contains(text));
        if !is_duplicate {
            final_rules.push(rule);
        }
    }
    config.insert(Value::from("rules"), Value::Sequence(final_rules));

    config
}

fn push_preview_proxy(
    lines: &mut Vec<String>,
    name: &str,
    endpoint: &HopEndpoint,
    fallback_host: &str,
    dialer_proxy: Option<&str>,
    redact_secrets: bool,
) {
    let host = if endpoint.server.trim().is_empty() {
        fallback_host
    } else {
        endpoint.server.trim()
    };
    lines.push(format!("  - name: \"{name}\""));
    lines.push(format!("    type: {}", endpoint.proxy_type.as_str()));
    lines.push(format!("    server: \"{host}\""));
    lines.push(format!("    port: {}", endpoint.port));
    if let Some(user) = endpoint.username.as_deref().map(str::trim).filter(|u| !u.is_empty()) {
        lines.push(format!("    username: \"{user}\""));
    }
    if let Some(pass) = endpoint.password.as_deref().filter(|p| !p.is_empty()) {
        let display = if redact_secrets {
            "••••••••"
        } else {
            pass
        };
        lines.push(format!("    password: \"{display}\""));
    }
    lines.push(format!("    udp: {}", endpoint.udp));
    if let Some(dialer) = dialer_proxy.map(str::trim).filter(|d| !d.is_empty()) {
        lines.push(format!("    dialer-proxy: \"{dialer}\""));
    }
}

/// Renders a human-readable YAML preview of the injected Fixed IP snippet, optionally masking passwords.
#[must_use]
pub fn render_preview_yaml(fixed_ip: &FixedIpConfig, redact_secrets: bool) -> String {
    render_preview_yaml_with_presets(fixed_ip, None, redact_secrets)
}

#[must_use]
pub fn render_preview_yaml_with_presets(
    fixed_ip: &FixedIpConfig,
    custom_presets: Option<&[PresetCategory]>,
    redact_secrets: bool,
) -> String {
    let mut lines = vec!["# AnchorIP 原生渲染注入（无需覆写脚本）".to_owned()];

    if !fixed_ip.enabled {
        lines.push("# 当前专线已暂停，不注入节点与规则。".to_owned());
        return lines.join("\n");
    }

    let fallback_catalog;
    let catalog = match custom_presets {
        Some(presets) if !presets.is_empty() => presets,
        _ => {
            fallback_catalog = preset_categories();
            &fallback_catalog
        }
    };

    lines.push("proxies:".to_owned());
    let preview_hop = |enabled: bool, target: &str, code: Option<&str>| {
        enabled
            .then(|| code.map_or_else(|| target.trim().to_owned(), auto_region::target))
            .filter(|s| !s.is_empty())
    };
    let primary = preview_hop(
        fixed_ip.use_three_hop,
        &fixed_ip.first_hop_target,
        fixed_ip.first_hop_region.as_deref(),
    );
    let primary_dialer = primary.as_deref();
    let extras: Vec<_> = fixed_ip
        .extra_profiles
        .iter()
        .filter(|p| p.enabled)
        .map(|p| {
            (
                p,
                preview_hop(p.use_three_hop, &p.first_hop_target, p.first_hop_region.as_deref()),
            )
        })
        .collect();
    push_preview_proxy(
        &mut lines,
        VPS_PROXY_NAME,
        &fixed_ip.vps,
        "YOUR_VPS_IP",
        primary_dialer,
        redact_secrets,
    );
    push_preview_proxy(
        &mut lines,
        RESIDENTIAL_PROXY_NAME,
        &fixed_ip.residential,
        "RESIDENTIAL_IP",
        Some(VPS_PROXY_NAME),
        redact_secrets,
    );

    for (extra, dialer) in &extras {
        let vps_name = extra.vps_proxy_name();
        let res_name = extra.residential_proxy_name();
        push_preview_proxy(
            &mut lines,
            &vps_name,
            &extra.vps,
            "EXTRA_VPS_IP",
            dialer.as_deref(),
            redact_secrets,
        );
        push_preview_proxy(
            &mut lines,
            &res_name,
            &extra.residential,
            "EXTRA_RESIDENTIAL_IP",
            Some(&vps_name),
            redact_secrets,
        );
    }

    lines.push(String::new());
    lines.push("proxy-groups:".to_owned());
    lines.push(format!("  - name: \"{FIXED_IP_GROUP_NAME}\""));
    lines.push("    type: select".to_owned());
    lines.push("    proxies:".to_owned());
    lines.push(format!("      - \"{RESIDENTIAL_PROXY_NAME}\""));
    if fixed_ip.fail_closed {
        lines.push("      - \"REJECT\"  # 严格防串 IP".to_owned());
    } else {
        let fallback = primary_dialer.unwrap_or("DIRECT");
        lines.push(format!("      - \"{fallback}\""));
    }

    for (extra, dialer) in &extras {
        lines.push(format!("  - name: \"{}\"", extra.group_name()));
        lines.push("    type: select".to_owned());
        lines.push("    proxies:".to_owned());
        lines.push(format!("      - \"{}\"", extra.residential_proxy_name()));
        if extra.fail_closed {
            lines.push("      - \"REJECT\"  # 严格防串 IP".to_owned());
        } else {
            let fallback = dialer.as_deref().unwrap_or("DIRECT");
            lines.push(format!("      - \"{fallback}\""));
        }
    }

    let mut claimed_domains: HashSet<String> = HashSet::new();
    let mut claimed_procs: HashSet<String> = HashSet::new();
    let mut rule_lines: Vec<String> = Vec::new();
    let targets = primary_dialer
        .into_iter()
        .chain(extras.iter().filter_map(|(_, d)| d.as_deref()));
    let groups = auto_region::groups(targets);
    if !groups.is_empty() {
        let yaml = serde_yaml_ng::to_string(&groups).expect("generated region groups");
        lines.extend(yaml.lines().map(|line| format!("  {line}")));
    }
    let bypass_target = primary_dialer.unwrap_or(&fixed_ip.first_hop_target).trim();
    let bypass_target = if bypass_target.is_empty() {
        "PROXY"
    } else {
        bypass_target
    };
    for domain in fixed_ip.collect_excluded_domains() {
        if claimed_domains.insert(domain.clone()) {
            rule_lines.push(format!(
                "  - \"DOMAIN-SUFFIX,{domain},{bypass_target}\"  # 已踢出住宅节省流量"
            ));
        }
    }
    for extra in fixed_ip.extra_profiles.iter().filter(|p| p.enabled) {
        let group = extra.group_name();
        for proc_name in collect_processes(&extra.process_names) {
            if claimed_procs.insert(proc_name.to_ascii_lowercase()) {
                rule_lines.push(format!("  - \"PROCESS-NAME,{proc_name},{group}\""));
            }
        }
    }
    for proc_name in collect_processes(&fixed_ip.process_names) {
        if claimed_procs.insert(proc_name.to_ascii_lowercase()) {
            rule_lines.push(format!("  - \"PROCESS-NAME,{proc_name},{FIXED_IP_GROUP_NAME}\""));
        }
    }
    let routes = fixed_ip
        .extra_profiles
        .iter()
        .filter(|p| p.enabled)
        .map(|extra| {
            (
                collect_domains_from(&extra.preset_ids, &extra.custom_domains, &[], catalog),
                extra.preset_ids.clone(),
                extra.group_name(),
            )
        })
        .chain(std::iter::once((
            fixed_ip.collect_domains_with_presets(catalog),
            fixed_ip.preset_ids.clone(),
            FIXED_IP_GROUP_NAME.to_owned(),
        )));
    for rule in network_rules(catalog, routes, claimed_domains) {
        rule_lines.push(format!("  - \"{rule}\""));
    }

    lines.push(String::new());
    lines.push(format!("rules: # 置顶注入 {} 条", rule_lines.len()));
    lines.extend(rule_lines);

    lines.join("\n")
}

#[cfg(test)]
#[allow(clippy::expect_used, clippy::panic, reason = "tests assert by panicking")]
mod tests {
    use super::*;

    fn sample_profile() -> Mapping {
        serde_yaml_ng::from_str(
            r#"
proxies:
  - name: "HK-01"
    type: trojan
    server: hk.example.com
    port: 443
proxy-groups:
  - name: "PROXY"
    type: select
    proxies:
      - "HK-01"
rules:
  - "GEOIP,CN,DIRECT"
  - "MATCH,PROXY"
"#,
        )
        .expect("sample yaml should parse")
    }

    #[test]
    fn automatic_region_survives_renames_and_never_falls_back_to_the_first_selector() {
        let mut fixed = sample_fixed_ip();
        fixed.first_hop_region = Some("JP".into());
        fixed.excluded_domains = vec!["video.example".into()];
        fixed.extra_profiles.push(serde_yaml_ng::from_str(
            "id: two\nname: second\nfirstHopRegion: JP\nvps: {server: v.example, port: 80}\nresidential: {server: r.example, port: 80}"
        ).unwrap());
        let input = sample_profile();
        let rendered = apply_fixed_ip_chain(input, &fixed);
        let groups = rendered["proxy-groups"].as_sequence().unwrap();
        let automatic: Vec<_> = groups.iter().filter(|g| g["name"] == "AnchorIP_Auto_JP").collect();
        assert_eq!(automatic.len(), 1);
        let group = automatic[0];
        assert_eq!(group["type"], "url-test");
        assert_eq!(group["empty-fallback"], "REJECT");
        assert_eq!(group["include-all"], true);
        assert!(group["filter"].as_str().unwrap().contains("Tokyo"));
        assert!(group["filter"].as_str().unwrap().contains("大阪"));
        assert_eq!(rendered["rules"][0], "DOMAIN-SUFFIX,video.example,AnchorIP_Auto_JP");
        for proxy in rendered["proxies"]
            .as_sequence()
            .unwrap()
            .iter()
            .filter(|p| p["name"] == VPS_PROXY_NAME || p["name"] == "AnchorIP_VPS_two")
        {
            assert_eq!(proxy["dialer-proxy"], "AnchorIP_Auto_JP");
        }
        let mut updated = rendered.clone();
        updated["proxies"][0]["name"] = "JP-NEW".into();
        let refreshed = apply_fixed_ip_chain(updated, &fixed);
        assert_eq!(refreshed["proxy-groups"], rendered["proxy-groups"]);
        let preview: Mapping = serde_yaml_ng::from_str(&render_preview_yaml(&fixed, true)).unwrap();
        assert_eq!(preview["proxy-groups"][2], *group);
        fixed.first_hop_region = Some("invalid".into());
        fixed.extra_profiles.clear();
        let invalid = apply_fixed_ip_chain(sample_profile(), &fixed);
        assert_eq!(invalid["proxies"][1]["dialer-proxy"], "REJECT");
        fixed.use_three_hop = false;
        let two = apply_fixed_ip_chain(sample_profile(), &fixed);
        assert!(two["proxies"][1].get("dialer-proxy").is_none());
    }

    fn sample_fixed_ip() -> FixedIpConfig {
        FixedIpConfig {
            local_port: None,
            enabled: true,
            use_three_hop: true,
            first_hop_target: "PROXY".to_owned(),
            first_hop_region: None,
            vps: HopEndpoint {
                proxy_type: HopProxyType::Socks5,
                server: "198.51.100.18".to_owned(),
                port: 20880,
                username: Some("demo-vps".to_owned()),
                password: Some("example-vps-password".to_owned()),
                udp: true,
            },
            residential: HopEndpoint {
                proxy_type: HopProxyType::Socks5,
                server: "192.0.2.24".to_owned(),
                port: 8443,
                username: Some("demo-isp".to_owned()),
                password: Some("example-isp-password".to_owned()),
                udp: true,
            },
            fail_closed: true,
            preset_ids: vec!["openai".to_owned(), "cf".to_owned()],
            custom_domains: vec!["https://Example.COM/path?x=1".to_owned(), "*.sub.test.io".to_owned()],
            process_names: Vec::new(),
            excluded_domains: Vec::new(),
            extra_profiles: Vec::new(),
        }
    }

    #[test]
    fn disabled_config_leaves_profile_untouched() {
        let mut fixed_ip = sample_fixed_ip();
        fixed_ip.enabled = false;

        let original = sample_profile();
        let rendered = apply_fixed_ip_chain(original.clone(), &fixed_ip);
        assert_eq!(rendered, original);
    }

    #[test]
    fn active_chain_enables_process_lookup_unless_explicitly_configured() {
        let fixed_ip = sample_fixed_ip();
        let rendered = apply_fixed_ip_chain(sample_profile(), &fixed_ip);
        assert_eq!(rendered["find-process-mode"], "always");
        for mode in ["strict", "off"] {
            let mut profile = sample_profile();
            profile.insert("find-process-mode".into(), mode.into());
            let rendered = apply_fixed_ip_chain(profile, &fixed_ip);
            assert_eq!(rendered["find-process-mode"], mode);
        }
    }

    #[test]
    fn injects_three_hop_fail_closed_chain_and_top_rules() {
        let fixed_ip = sample_fixed_ip();
        let rendered = apply_fixed_ip_chain(sample_profile(), &fixed_ip);

        let proxies = rendered
            .get("proxies")
            .and_then(Value::as_sequence)
            .expect("proxies should be a sequence");
        assert_eq!(proxies.len(), 3);

        let vps = proxies
            .iter()
            .find_map(|p| {
                let m = p.as_mapping()?;
                (m.get("name").and_then(Value::as_str) == Some(VPS_PROXY_NAME)).then_some(m)
            })
            .expect("US_VPS_Jump must be injected");
        assert_eq!(vps.get("dialer-proxy").and_then(Value::as_str), Some("PROXY"));
        assert_eq!(vps.get("server").and_then(Value::as_str), Some("198.51.100.18"));
        assert_eq!(vps.get("port").and_then(Value::as_u64), Some(20880));

        let res = proxies
            .iter()
            .find_map(|p| {
                let m = p.as_mapping()?;
                (m.get("name").and_then(Value::as_str) == Some(RESIDENTIAL_PROXY_NAME)).then_some(m)
            })
            .expect("Residential_ISP must be injected");
        assert_eq!(res.get("dialer-proxy").and_then(Value::as_str), Some(VPS_PROXY_NAME));
        assert_eq!(res.get("server").and_then(Value::as_str), Some("192.0.2.24"));

        let groups = rendered
            .get("proxy-groups")
            .and_then(Value::as_sequence)
            .expect("proxy-groups should be a sequence");
        let fixed_group = groups[0].as_mapping().expect("fixed group should be first");
        assert_eq!(
            fixed_group.get("name").and_then(Value::as_str),
            Some(FIXED_IP_GROUP_NAME)
        );
        let group_proxies: Vec<&str> = fixed_group
            .get("proxies")
            .and_then(Value::as_sequence)
            .expect("group proxies")
            .iter()
            .filter_map(Value::as_str)
            .collect();
        assert_eq!(group_proxies, vec![RESIDENTIAL_PROXY_NAME, "REJECT"]);

        let rules: Vec<&str> = rendered
            .get("rules")
            .and_then(Value::as_sequence)
            .expect("rules")
            .iter()
            .filter_map(Value::as_str)
            .collect();
        assert!(rules.first().is_some_and(|r| r.ends_with(FIXED_IP_GROUP_NAME)));
        assert!(rules.contains(&"DOMAIN-SUFFIX,openai.com,固定住宅IP"));
        assert!(rules.contains(&"DOMAIN-SUFFIX,challenges.cloudflare.com,固定住宅IP"));
        assert!(rules.contains(&"DOMAIN-SUFFIX,example.com,固定住宅IP"));
        assert!(rules.contains(&"DOMAIN-SUFFIX,sub.test.io,固定住宅IP"));
        assert_eq!(rules.last(), Some(&"MATCH,PROXY"));
    }

    #[test]
    fn extra_profile_binds_specific_apps_to_dedicated_residential_ip() {
        let mut fixed_ip = sample_fixed_ip();
        fixed_ip.local_port = Some(18101);
        fixed_ip.preset_ids.push("tiktok".to_owned());
        fixed_ip.extra_profiles.push(FixedIpRouteProfile {
            local_port: Some(18102),
            id: "uk-tiktok".to_owned(),
            name: "英国TikTok".to_owned(),
            enabled: true,
            use_three_hop: true,
            first_hop_target: "PROXY".to_owned(),
            first_hop_region: None,
            vps: HopEndpoint {
                proxy_type: HopProxyType::Socks5,
                server: "45.66.77.88".to_owned(),
                port: 20881,
                username: None,
                password: None,
                udp: true,
            },
            residential: HopEndpoint {
                proxy_type: HopProxyType::Socks5,
                server: "81.22.33.44".to_owned(),
                port: 9000,
                username: None,
                password: None,
                udp: true,
            },
            fail_closed: true,
            preset_ids: vec!["tiktok".to_owned()],
            custom_domains: vec!["shop.uk.example.com".to_owned()],
            process_names: vec!["BitBrowser.exe".to_owned()],
        });

        let rendered = apply_fixed_ip_chain(sample_profile(), &fixed_ip);
        let rules: Vec<&str> = rendered
            .get("rules")
            .and_then(Value::as_sequence)
            .expect("rules")
            .iter()
            .filter_map(Value::as_str)
            .collect();

        let listeners = rendered["listeners"].as_sequence().expect("listeners");
        assert_eq!(listeners.len(), 2);
        assert_eq!(listeners[0]["listen"], "127.0.0.1");
        assert_eq!(listeners[0]["proxy"], "AnchorIP_ISP_uk-tiktok");
        assert_eq!(listeners[1]["proxy"], RESIDENTIAL_PROXY_NAME);
        assert_eq!(rules[0], "IN-NAME,AnchorIP_In_18102,AnchorIP_ISP_uk-tiktok");
        assert_eq!(
            apply_fixed_ip_chain(rendered.clone(), &fixed_ip)["listeners"],
            rendered["listeners"]
        );

        // TikTok should route to the dedicated UK profile instead of primary, without duplicate rules.
        assert!(rules.contains(&"DOMAIN-SUFFIX,tiktok.com,固定IP·英国TikTok"));
        assert!(!rules.contains(&"DOMAIN-SUFFIX,tiktok.com,固定住宅IP"));
        assert!(rules.contains(&"DOMAIN-SUFFIX,shop.uk.example.com,固定IP·英国TikTok"));
        assert!(rules.contains(&"PROCESS-NAME,BitBrowser.exe,固定IP·英国TikTok"));
        assert!(rules.contains(&"DOMAIN-SUFFIX,openai.com,固定住宅IP"));
    }

    #[test]
    fn selected_networks_survive_preview_and_specific_sites_win() {
        let mut fixed = sample_fixed_ip();
        fixed.preset_ids = vec!["telegram".into(), "youtube".into(), "youtube-studio".into()];
        let rendered = apply_fixed_ip_chain(Mapping::new(), &fixed);
        let preview = render_preview_yaml_with_presets(&fixed, None, true);
        let rules = rendered["rules"].as_sequence().expect("rules");
        for prefix in ["IP-CIDR,91.108.4.0/22,", "IP-CIDR6,2001:b28:f23d::/48,"] {
            let rule = format!("{prefix}{FIXED_IP_GROUP_NAME},no-resolve");
            assert!(rules.contains(&Value::String(rule.clone())));
            assert!(preview.contains(&rule));
        }
        assert!(
            preview.find("DOMAIN-SUFFIX,studio.youtube.com,").unwrap()
                < preview.find("DOMAIN-SUFFIX,youtube.com,").unwrap()
        );
        assert!(!preview.contains("PROCESS-NAME,Telegram.exe"));
    }

    #[test]
    fn process_binding_and_excluded_domains_work_as_expected() {
        let mut fixed_ip = sample_fixed_ip();
        fixed_ip.process_names = vec![r"C:\Apps\Cursor.exe".to_owned(), "Claude.exe".to_owned()];
        fixed_ip.excluded_domains = vec!["oaistatic.com".to_owned()];

        let rendered = apply_fixed_ip_chain(sample_profile(), &fixed_ip);
        let rules: Vec<&str> = rendered
            .get("rules")
            .and_then(Value::as_sequence)
            .expect("rules")
            .iter()
            .filter_map(Value::as_str)
            .collect();

        assert!(rules.contains(&"DOMAIN-SUFFIX,oaistatic.com,PROXY"));
        assert!(!rules.contains(&"DOMAIN-SUFFIX,oaistatic.com,固定住宅IP"));
        assert!(rules.contains(&"PROCESS-NAME,Cursor.exe,固定住宅IP"));
        assert!(rules.contains(&"PROCESS-NAME,Claude.exe,固定住宅IP"));
    }

    #[test]
    fn two_hop_mode_omits_first_hop_dialer_proxy() {
        let mut fixed_ip = sample_fixed_ip();
        fixed_ip.use_three_hop = false;
        fixed_ip.fail_closed = false;

        let rendered = apply_fixed_ip_chain(sample_profile(), &fixed_ip);
        let proxies = rendered.get("proxies").and_then(Value::as_sequence).expect("proxies");
        let vps = proxies
            .iter()
            .find_map(|p| {
                let m = p.as_mapping()?;
                (m.get("name").and_then(Value::as_str) == Some(VPS_PROXY_NAME)).then_some(m)
            })
            .expect("US_VPS_Jump must exist");
        assert!(vps.get("dialer-proxy").is_none());

        let fixed_group = rendered
            .get("proxy-groups")
            .and_then(Value::as_sequence)
            .expect("groups")[0]
            .as_mapping()
            .expect("first group");
        let group_proxies: Vec<&str> = fixed_group
            .get("proxies")
            .and_then(Value::as_sequence)
            .expect("group proxies")
            .iter()
            .filter_map(Value::as_str)
            .collect();
        assert_eq!(group_proxies, vec![RESIDENTIAL_PROXY_NAME, "DIRECT"]);
    }

    #[test]
    fn reinjection_is_idempotent() {
        let fixed_ip = sample_fixed_ip();
        let once = apply_fixed_ip_chain(sample_profile(), &fixed_ip);
        let twice = apply_fixed_ip_chain(once.clone(), &fixed_ip);
        assert_eq!(once, twice);
    }

    #[test]
    fn sanitize_domain_handles_urls_wildcards_and_rejects_invalid() {
        assert_eq!(
            sanitize_domain("https://ChatGPT.com/c/123"),
            Some("chatgpt.com".to_owned())
        );
        assert_eq!(
            sanitize_domain("*.api.openai.com:443"),
            Some("api.openai.com".to_owned())
        );
        assert_eq!(sanitize_domain("  # comment"), None);
        assert_eq!(sanitize_domain("localhost"), None);
        assert_eq!(sanitize_domain("bad domain.com"), None);
    }

    #[test]
    fn debug_and_preview_redact_passwords() {
        let fixed_ip = sample_fixed_ip();
        let debug_str = format!("{fixed_ip:?}");
        assert!(!debug_str.contains("example-vps-password"));
        assert!(!debug_str.contains("example-isp-password"));
        assert!(debug_str.contains("<redacted>"));

        let preview = render_preview_yaml(&fixed_ip, true);
        assert!(!preview.contains("example-vps-password"));
        assert!(!preview.contains("example-isp-password"));
        assert!(preview.contains("••••••••"));
    }

    #[test]
    fn duplicate_extra_profile_names_are_deduplicated_for_mihomo() {
        let mut fixed_ip = sample_fixed_ip();
        let make_extra = |id: &str| FixedIpRouteProfile {
            local_port: None,
            id: id.to_owned(),
            name: "地区专线 2".to_owned(),
            enabled: true,
            use_three_hop: false,
            first_hop_target: "PROXY".to_owned(),
            first_hop_region: None,
            vps: fixed_ip.vps.clone(),
            residential: fixed_ip.residential.clone(),
            fail_closed: true,
            preset_ids: vec!["tiktok".to_owned()],
            custom_domains: Vec::new(),
            process_names: Vec::new(),
        };
        fixed_ip.extra_profiles = vec![make_extra("extra-a"), make_extra("extra-b")];

        let rendered = apply_fixed_ip_chain(sample_profile(), &fixed_ip);
        let group_names: Vec<&str> = rendered
            .get("proxy-groups")
            .and_then(Value::as_sequence)
            .expect("groups")
            .iter()
            .filter_map(Value::as_mapping)
            .filter_map(|g| g.get("name").and_then(Value::as_str))
            .collect();
        let unique: HashSet<&str> = group_names.iter().copied().collect();
        assert_eq!(
            group_names.len(),
            unique.len(),
            "group names must be unique: {group_names:?}"
        );
    }

    #[test]
    fn excluded_domains_fallback_to_direct_when_no_airport_group_exists() {
        let mut fixed_ip = sample_fixed_ip();
        fixed_ip.use_three_hop = false;
        fixed_ip.first_hop_target = "PROXY".to_owned();
        fixed_ip.excluded_domains = vec!["cdn.openai.com".to_owned()];

        let empty_profile = Mapping::new();
        let rendered = apply_fixed_ip_chain(empty_profile, &fixed_ip);
        let rules: Vec<&str> = rendered
            .get("rules")
            .and_then(Value::as_sequence)
            .expect("rules")
            .iter()
            .filter_map(Value::as_str)
            .collect();
        assert!(rules.contains(&"DOMAIN-SUFFIX,cdn.openai.com,DIRECT"));
        assert!(!rules.iter().any(|r| r.ends_with(",PROXY")));
    }
}
