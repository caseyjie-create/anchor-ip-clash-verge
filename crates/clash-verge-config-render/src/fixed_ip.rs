mod auto_region;
mod simulator;
pub use auto_region::validate_selection as validate_first_hop_selection;
pub use simulator::{
    ProtectedRouteImpact, RouteConflict, RouteQuery, RouteSimulationResult, audit_protected_routes, simulate_route,
    strip_anchor_generated_rules, strip_anchor_generated_rules_for,
};

use serde::{Deserialize, Serialize};
use serde_yaml_ng::{Mapping, Sequence, Value};
use std::collections::{HashMap, HashSet};
use std::fmt;

pub const VPS_PROXY_NAME: &str = "US_VPS_Jump";
pub const RESIDENTIAL_PROXY_NAME: &str = "Residential_ISP";
pub const FIXED_IP_GROUP_NAME: &str = "固定住宅IP";

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum ExitLockMode {
    #[default]
    AlertOnly,
    RegionLock,
    ExactIpLock,
}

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

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct FirstHopRegionSelection {
    pub region: String,
    /// An empty list includes future subscription nodes matching this region.
    pub nodes: Vec<String>,
}

/// Additional fixed residential IP route profile for multi-region / per-app binding.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct FixedIpRouteProfile {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub local_port: Option<u16>,
    #[serde(default)]
    pub local_port_allow_lan: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub local_port_username: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub local_port_password: Option<String>,
    pub id: String,
    pub name: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default = "default_true")]
    pub use_three_hop: bool,
    /// When true, omits the intermediate VPS hop (`Airport -> Residential` or direct `Residential`).
    #[serde(default)]
    pub skip_vps_hop: bool,
    #[serde(default = "default_first_hop_target")]
    pub first_hop_target: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub first_hop_region: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub first_hop_pool: Option<Vec<FirstHopRegionSelection>>,
    #[serde(default = "default_vps_endpoint")]
    pub vps: HopEndpoint,
    #[serde(default = "default_residential_endpoint")]
    pub residential: HopEndpoint,
    #[serde(default = "default_true")]
    pub fail_closed: bool,
    #[serde(default)]
    pub exit_lock_mode: ExitLockMode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub locked_exit_ip: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub locked_exit_region: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub backup_profile_id: Option<String>,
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
        self.enabled && self.residential.is_configured() && (self.skip_vps_hop || self.vps.is_configured())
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
        let label: String = self
            .name
            .chars()
            .map(|c| if matches!(c, ',' | '\r' | '\n') { ' ' } else { c })
            .collect();
        let label = label.trim();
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
    pub local_port_allow_lan: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub local_port_username: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub local_port_password: Option<String>,
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_true")]
    pub use_three_hop: bool,
    /// When true, omits the intermediate VPS hop (`Airport -> Residential` or direct `Residential`).
    #[serde(default)]
    pub skip_vps_hop: bool,
    #[serde(default = "default_first_hop_target")]
    pub first_hop_target: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub first_hop_region: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub first_hop_pool: Option<Vec<FirstHopRegionSelection>>,
    #[serde(default = "default_vps_endpoint")]
    pub vps: HopEndpoint,
    #[serde(default = "default_residential_endpoint")]
    pub residential: HopEndpoint,
    #[serde(default = "default_true")]
    pub fail_closed: bool,
    #[serde(default)]
    pub exit_lock_mode: ExitLockMode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub locked_exit_ip: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub locked_exit_region: Option<String>,
    /// Rejects HTTP/3 QUIC (UDP/443) so browsers cleanly fall back to TCP/HTTPS through the proxy rules.
    #[serde(default)]
    pub block_quic: bool,
    /// Rejects Anthropic's IPv6 block (`2607:6bc0::/32`) so IPv4-only residential proxies do not return 502.
    #[serde(default)]
    pub block_anthropic_ipv6: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub backup_profile_id: Option<String>,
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
            local_port_allow_lan: false,
            local_port_username: None,
            local_port_password: None,
            enabled: false,
            use_three_hop: true,
            skip_vps_hop: false,
            first_hop_target: default_first_hop_target(),
            first_hop_region: None,
            first_hop_pool: None,
            vps: default_vps_endpoint(),
            residential: default_residential_endpoint(),
            fail_closed: true,
            exit_lock_mode: ExitLockMode::AlertOnly,
            locked_exit_ip: None,
            locked_exit_region: None,
            block_quic: false,
            block_anthropic_ipv6: false,
            backup_profile_id: None,
            preset_ids: default_preset_ids(),
            custom_domains: Vec::new(),
            process_names: Vec::new(),
            excluded_domains: Vec::new(),
            extra_profiles: Vec::new(),
        }
    }
}

pub fn validate_backups(config: &FixedIpConfig) -> Result<(), String> {
    let check = |id: &str, name: &str, strict: bool, backup: Option<&str>| {
        let Some(backup) = backup else { return Ok(()) };
        let valid = if backup == "main" {
            config.is_ready()
        } else {
            config.extra_profiles.iter().any(|p| p.id == backup && p.is_ready())
        };
        if id == backup || !valid || !strict {
            return Err(format!(
                "「{name}」需要另一条已启用的备用专线，请重新选择或改用严格保护。"
            ));
        }
        Ok(())
    };
    check(
        "main",
        "主专线",
        config.fail_closed,
        config.backup_profile_id.as_deref(),
    )?;
    for line in config.extra_profiles.iter().filter(|p| p.enabled) {
        check(
            &line.id,
            &line.name,
            line.fail_closed,
            line.backup_profile_id.as_deref(),
        )?;
    }
    Ok(())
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
        self.enabled && self.residential.is_configured() && (self.skip_vps_hop || self.vps.is_configured())
    }

    #[must_use]
    pub fn has_any_ready_chain(&self) -> bool {
        self.is_ready() || (self.enabled && self.extra_profiles.iter().any(FixedIpRouteProfile::is_ready))
    }

    #[must_use]
    pub fn has_any_fail_closed_chain(&self) -> bool {
        (self.is_ready() && self.fail_closed)
            || (self.enabled
                && self
                    .extra_profiles
                    .iter()
                    .any(|profile| profile.is_ready() && profile.fail_closed))
    }

    #[must_use]
    pub fn has_active_exit_lock(&self) -> bool {
        (self.is_ready() && self.exit_lock_mode != ExitLockMode::AlertOnly)
            || (self.enabled
                && self
                    .extra_profiles
                    .iter()
                    .any(|profile| profile.is_ready() && profile.exit_lock_mode != ExitLockMode::AlertOnly))
    }

    /// Computes the exact deduplicated `(group_name, residential_proxy_name)` assigned to each
    /// ready line ID (`"main"` and ready extra profiles), mirroring `claim_unique_name`.
    #[must_use]
    pub fn resolved_line_proxy_names(&self) -> HashMap<String, (String, String)> {
        let mut used_groups: HashSet<String> = HashSet::new();
        let mut used_proxies: HashSet<String> = HashSet::new();
        let mut out = HashMap::new();
        if self.is_ready() {
            used_groups.insert(FIXED_IP_GROUP_NAME.to_owned());
            used_proxies.insert(RESIDENTIAL_PROXY_NAME.to_owned());
            out.insert(
                "main".to_owned(),
                (FIXED_IP_GROUP_NAME.to_owned(), RESIDENTIAL_PROXY_NAME.to_owned()),
            );
        }
        if self.enabled {
            for extra in &self.extra_profiles {
                if extra.is_ready() {
                    let group_name = claim_unique_name(&extra.group_name(), &mut used_groups);
                    let res_name = claim_unique_name(&extra.residential_proxy_name(), &mut used_proxies);
                    out.insert(extra.id.clone(), (group_name, res_name));
                }
            }
        }
        out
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

fn is_subdomain_of(domain: &str, parent: &str) -> bool {
    domain
        .strip_suffix(parent)
        .is_some_and(|prefix| prefix.ends_with('.'))
}

fn combine_routing_rules(
    catalog: &[PresetCategory],
    routes: Vec<(Vec<String>, Vec<String>, String)>,
    excluded_domains: &[String],
    bypass_target: &str,
    process_rules: Vec<String>,
) -> Vec<String> {
    let mut rules = Vec::new();
    let mut claimed: HashSet<String> = HashSet::new();

    // Whole-app process bindings always take precedence over domain rules and cost-saving exclusions.
    rules.extend(process_rules);

    if !excluded_domains.is_empty() {
        // Emit protected subdomains of any excluded domain (and any extra-profile exact claims)
        // ahead of the broad exclusion so `google.com` never shadows `gemini.google.com`.
        let mut overrides: Vec<(usize, String)> = Vec::new();
        for (suffixes, _, group) in &routes {
            let is_extra = group != FIXED_IP_GROUP_NAME;
            for domain in suffixes {
                let shadows_excluded = excluded_domains
                    .iter()
                    .any(|ex| is_subdomain_of(domain, ex) || (is_extra && domain == ex));
                if shadows_excluded && claimed.insert(domain.clone()) {
                    overrides.push((domain.matches('.').count(), format!("DOMAIN-SUFFIX,{domain},{group}")));
                }
            }
        }
        overrides.sort_by_key(|(depth, _)| std::cmp::Reverse(*depth));
        rules.extend(overrides.into_iter().map(|(_, rule)| rule));

        let mut bypass: Vec<(usize, String)> = Vec::new();
        for domain in excluded_domains {
            if claimed.insert(domain.clone()) {
                bypass.push((
                    domain.matches('.').count(),
                    format!("DOMAIN-SUFFIX,{domain},{bypass_target}"),
                ));
            }
        }
        bypass.sort_by_key(|(depth, _)| std::cmp::Reverse(*depth));
        rules.extend(bypass.into_iter().map(|(_, rule)| rule));
    }

    rules.extend(network_rules(catalog, routes, claimed));
    rules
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

    map.insert(
        Value::from("udp"),
        Value::from(endpoint.udp && matches!(endpoint.proxy_type, HopProxyType::Socks5)),
    );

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

fn bypass_target(primary_entry: Option<&str>) -> &str {
    // Rule targets are comma-delimited, even when YAML quotes the entire rule.
    primary_entry
        .filter(|name| !name.contains([',', '\r', '\n']))
        .unwrap_or("REJECT")
}

fn eligible_first_hop(name: &str) -> bool {
    !name.is_empty()
        && name.trim() == name
        && !is_anchor_proxy_name(name)
        && !is_anchor_group_name(name)
        && !matches!(
            name.to_ascii_uppercase().as_str(),
            "GLOBAL"
                | "DIRECT"
                | "REJECT"
                | "REJECT-DROP"
                | "REJECTDROP"
                | "PASS"
                | "PASS-RULE"
                | "COMPATIBLE"
                | "DNS"
                | "REMATCH"
        )
}

fn static_group_members(group: &Value) -> Option<&Sequence> {
    let members = group["proxies"].as_sequence()?;
    if members.is_empty()
        || !matches!(
            group["type"].as_str()?,
            "select" | "url-test" | "fallback" | "load-balance"
        )
        || ["include-all", "include-all-proxies", "include-all-providers"]
            .iter()
            .any(|key| group.get(*key).is_some_and(|flag| flag.as_bool() != Some(false)))
        || group
            .get("use")
            .is_some_and(|v| v.as_sequence().is_none_or(|p| !p.is_empty()))
        || ["filter", "exclude-filter", "exclude-type"]
            .iter()
            .any(|key| group.get(*key).is_some_and(|v| v.as_str() != Some("")))
        || group.get("empty-fallback").is_some_and(|v| v != "REJECT")
    {
        return None;
    }
    Some(members)
}

fn safe_first_hops(config: &Mapping) -> HashSet<&str> {
    let mut safe: HashSet<_> = config
        .get("proxies")
        .and_then(Value::as_sequence)
        .into_iter()
        .flatten()
        .filter_map(|p| {
            let name = p["name"].as_str()?;
            let kind = p["type"].as_str()?;
            (eligible_first_hop(name) && eligible_first_hop(kind)).then_some(name)
        })
        .collect();
    let mut pending: Vec<_> = config
        .get("proxy-groups")
        .and_then(Value::as_sequence)
        .into_iter()
        .flatten()
        .filter_map(|g| {
            let name = g["name"].as_str().filter(|n| eligible_first_hop(n))?;
            Some((name, static_group_members(g)?))
        })
        .collect();
    // A selection can change after rendering. Admit a group only once every possible path ends in a proxy.
    loop {
        let previous = pending.len();
        pending.retain(|(name, members)| {
            if members.iter().all(|m| m.as_str().is_some_and(|n| safe.contains(n))) {
                safe.insert(name);
                return false;
            }
            true
        });
        if pending.len() == previous {
            return safe;
        }
    }
}

fn safe_target<'a>(safe: &HashSet<&'a str>, target: &str) -> &'a str {
    safe.get(target.trim()).copied().unwrap_or("REJECT")
}

#[must_use]
pub fn preview_with_safe_targets(mut draft: FixedIpConfig, active: &Mapping) -> FixedIpConfig {
    let safe = safe_first_hops(active);
    draft.first_hop_target = safe_target(&safe, &draft.first_hop_target).to_owned();
    for profile in &mut draft.extra_profiles {
        profile.first_hop_target = safe_target(&safe, &profile.first_hop_target).to_owned();
    }
    draft
}

#[must_use]
pub fn safe_first_hop_groups(config: &Mapping) -> Vec<String> {
    let safe = safe_first_hops(config);
    config
        .get("proxy-groups")
        .and_then(Value::as_sequence)
        .into_iter()
        .flatten()
        .filter_map(|g| g["name"].as_str().filter(|n| safe.contains(n)))
        .map(str::to_owned)
        .collect()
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
    id: &'a str,
    backup_profile_id: Option<&'a str>,
    local_port: Option<u16>,
    local_port_allow_lan: bool,
    local_port_username: Option<&'a str>,
    local_port_password: Option<&'a str>,
    vps_name: String,
    res_name: String,
    group_name: String,
    use_three_hop: bool,
    skip_vps_hop: bool,
    first_hop_target: &'a str,
    first_hop_region: Option<&'a str>,
    first_hop_pool: Option<&'a [FirstHopRegionSelection]>,
    vps: &'a HopEndpoint,
    residential: &'a HopEndpoint,
    fail_closed: bool,
    paused: bool,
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
    config: Mapping,
    fixed_ip: &FixedIpConfig,
    custom_presets: Option<&[PresetCategory]>,
) -> Mapping {
    apply_fixed_ip_chain_with_options(config, fixed_ip, custom_presets, &HashSet::new())
}

/// Injects primary and enabled extra fixed IP chains while enforcing runtime exit-lock pauses.
/// Paused lines route their policy groups and dedicated listeners to `REJECT` while keeping the
/// underlying residential proxy in `proxies` so private exit probes can still verify recovery.
#[must_use]
pub fn apply_fixed_ip_chain_with_options(
    mut config: Mapping,
    fixed_ip: &FixedIpConfig,
    custom_presets: Option<&[PresetCategory]>,
    paused_line_ids: &HashSet<String>,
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
                id: &extra.id,
                backup_profile_id: extra.backup_profile_id.as_deref(),
                local_port: extra.local_port,
                local_port_allow_lan: extra.local_port_allow_lan,
                local_port_username: extra.local_port_username.as_deref(),
                local_port_password: extra.local_port_password.as_deref(),
                vps_name,
                res_name,
                group_name,
                use_three_hop: extra.use_three_hop,
                skip_vps_hop: extra.skip_vps_hop,
                first_hop_target: &extra.first_hop_target,
                first_hop_region: extra.first_hop_region.as_deref(),
                first_hop_pool: extra.first_hop_pool.as_deref(),
                vps: &extra.vps,
                residential: &extra.residential,
                fail_closed: extra.fail_closed,
                paused: paused_line_ids.contains(extra.id.as_str()),
                preset_ids: &extra.preset_ids,
                domains: collect_domains_from(&extra.preset_ids, &extra.custom_domains, &[], catalog),
                processes: collect_processes(&extra.process_names),
            });
        }
    }

    if fixed_ip.is_ready() {
        chains.push(ChainSpec {
            id: "main",
            backup_profile_id: fixed_ip.backup_profile_id.as_deref(),
            local_port: fixed_ip.local_port,
            local_port_allow_lan: fixed_ip.local_port_allow_lan,
            local_port_username: fixed_ip.local_port_username.as_deref(),
            local_port_password: fixed_ip.local_port_password.as_deref(),
            vps_name: VPS_PROXY_NAME.to_owned(),
            res_name: RESIDENTIAL_PROXY_NAME.to_owned(),
            group_name: FIXED_IP_GROUP_NAME.to_owned(),
            use_three_hop: fixed_ip.use_three_hop,
            skip_vps_hop: fixed_ip.skip_vps_hop,
            first_hop_target: &fixed_ip.first_hop_target,
            first_hop_region: fixed_ip.first_hop_region.as_deref(),
            first_hop_pool: fixed_ip.first_hop_pool.as_deref(),
            vps: &fixed_ip.vps,
            residential: &fixed_ip.residential,
            fail_closed: fixed_ip.fail_closed,
            paused: paused_line_ids.contains("main"),
            preset_ids: &fixed_ip.preset_ids,
            domains: fixed_ip.collect_domains_with_presets(catalog),
            processes: collect_processes(&fixed_ip.process_names),
        });
    }

    // If any chain binds processes, a subscription's `find-process-mode: off` must not
    // silently disable Mihomo PROCESS-NAME rules.
    if chains.iter().any(|c| !c.processes.is_empty())
        && config.get("find-process-mode").and_then(Value::as_str) == Some("off")
    {
        config.insert(Value::from("find-process-mode"), Value::from("always"));
    }

    // When top-level IPv6 is explicitly disabled while Fixed IP is active, also keep
    // `dns.ipv6: false` so AAAA lookups cannot leak or return 502 through IPv4-only ISPs.
    if config.get("ipv6").and_then(Value::as_bool) == Some(false)
        && let Some(dns) = config.get_mut("dns").and_then(Value::as_mapping_mut)
    {
        dns.insert(Value::from("ipv6"), Value::from(false));
    }

    // Safety checks must see the same members that will be submitted to Mihomo.
    let reserved = chains
        .iter()
        .flat_map(|c| [c.vps_name.as_str(), c.res_name.as_str(), c.group_name.as_str()]);
    config = super::cleanup_with_reserved(config, reserved);
    // Omitting the dialer makes Mihomo connect directly. Only an explicit two-hop route may do that.
    let safe = safe_first_hops(&config);
    let mut automatic = auto_region::Groups::default();
    let first_hops: Vec<Option<String>> = chains
        .iter()
        .map(|c| {
            let bypass = c.id == "main" && !fixed_ip.excluded_domains.is_empty();
            (c.use_three_hop || !c.fail_closed || bypass).then(|| {
                automatic
                    .register(c.id, c.first_hop_region, c.first_hop_pool)
                    .unwrap_or_else(|| safe_target(&safe, c.first_hop_target).to_owned())
            })
        })
        .collect();

    inject_fixed_ip_proxies(&mut config, &chains, &first_hops);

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
        if chain.paused {
            injected_groups.push(paused_protection_group(&chain.group_name));
            continue;
        }
        let fallback = match chain.backup_profile_id {
            Some(id) => chains
                .iter()
                .find(|other| other.id == id && id != chain.id && !other.paused)
                .map(|other| other.res_name.as_str()),
            None if !chain.fail_closed => first_hop.as_deref(),
            None => None,
        };
        injected_groups.push(protection_group(&chain.group_name, &chain.res_name, fallback));
    }
    injected_groups.extend(automatic.into_values());
    injected_groups.extend(groups);
    config.insert(Value::from("proxy-groups"), Value::Sequence(injected_groups));

    // 3. Prepend deduplicated listeners, QUIC/IPv6 guards, PROCESS-NAME, and depth-sorted domain rules.
    let existing_rules = take_sequence(&mut config, "rules");
    let mut claimed_processes: HashSet<String> = HashSet::new();
    let mut generated_rules: Vec<String> = Vec::new();

    if chains.iter().any(|chain| chain.local_port.is_some()) {
        inject_dedicated_listeners(&mut config, &chains, &mut generated_rules);
    }

    if fixed_ip.block_quic {
        generated_rules.push("AND,((NETWORK,UDP),(DST-PORT,443)),REJECT".to_owned());
    }
    if fixed_ip.block_anthropic_ipv6 {
        generated_rules.push("IP-CIDR6,2607:6bc0::/32,REJECT,no-resolve".to_owned());
    }

    let primary = chains.iter().zip(&first_hops).find(|(c, _)| c.id == "main");
    let bypass_target = bypass_target(primary.and_then(|(_, entry)| entry.as_deref())).to_owned();
    let excluded_domains = fixed_ip.collect_excluded_domains();

    let mut process_rules: Vec<String> = Vec::new();
    let mut routes: Vec<(Vec<String>, Vec<String>, String)> = Vec::with_capacity(chains.len());
    for chain in chains {
        for proc_name in &chain.processes {
            if claimed_processes.insert(proc_name.to_ascii_lowercase()) {
                process_rules.push(format!("PROCESS-NAME,{proc_name},{}", chain.group_name));
            }
        }
        routes.push((chain.domains, chain.preset_ids.to_vec(), chain.group_name));
    }
    generated_rules.extend(combine_routing_rules(
        catalog,
        routes,
        &excluded_domains,
        &bypass_target,
        process_rules,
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

fn inject_fixed_ip_proxies(config: &mut Mapping, chains: &[ChainSpec<'_>], first_hops: &[Option<String>]) {
    let mut proxies = take_sequence(config, "proxies");
    proxies.retain(|entry| {
        !entry
            .as_mapping()
            .and_then(|m| m.get("name"))
            .and_then(Value::as_str)
            .is_some_and(is_anchor_proxy_name)
    });
    for (chain, first_hop) in chains.iter().zip(first_hops.iter()) {
        if chain.skip_vps_hop {
            proxies.push(Value::Mapping(build_proxy_mapping(
                &chain.res_name,
                chain.residential,
                first_hop.as_deref().filter(|_| chain.use_three_hop),
            )));
        } else {
            proxies.push(Value::Mapping(build_proxy_mapping(
                &chain.vps_name,
                chain.vps,
                first_hop.as_deref().filter(|_| chain.use_three_hop),
            )));
            proxies.push(Value::Mapping(build_proxy_mapping(
                &chain.res_name,
                chain.residential,
                Some(&chain.vps_name),
            )));
        }
    }
    config.insert(Value::from("proxies"), Value::Sequence(proxies));
}

fn inject_dedicated_listeners(config: &mut Mapping, chains: &[ChainSpec<'_>], generated_rules: &mut Vec<String>) {
    let mut listeners = take_sequence(config, "listeners");
    listeners.retain(|listener| {
        !listener["name"]
            .as_str()
            .is_some_and(|name| name.starts_with("AnchorIP_In_"))
    });
    for chain in chains {
        let Some(port) = chain.local_port else { continue };
        let name = format!("AnchorIP_In_{port}");
        let mut listener = Mapping::new();
        listener.insert("name".into(), name.clone().into());
        listener.insert("type".into(), "mixed".into());
        listener.insert(
            "listen".into(),
            if chain.local_port_allow_lan {
                "0.0.0.0"
            } else {
                "127.0.0.1"
            }
            .into(),
        );
        listener.insert("port".into(), port.into());
        if let (Some(user), Some(pass)) = (
            chain.local_port_username.map(str::trim).filter(|u| !u.is_empty()),
            chain.local_port_password.filter(|p| !p.is_empty()),
        ) {
            let mut account = Mapping::new();
            account.insert("username".into(), user.into());
            account.insert("password".into(), pass.into());
            listener.insert("users".into(), Value::Sequence(vec![Value::Mapping(account)]));
        }
        // Pin the inbound to the residential proxy even when the user changes the selector,
        // or reject traffic when the line is paused by exit-lock protection.
        let target_proxy = if chain.paused { "REJECT" } else { chain.res_name.as_str() };
        listener.insert("proxy".into(), target_proxy.into());
        listeners.push(Value::Mapping(listener));
        generated_rules.push(format!("IN-NAME,{name},{target_proxy}"));
    }
    config.insert("listeners".into(), Value::Sequence(listeners));
}

fn paused_protection_group(name: &str) -> Value {
    let mut group = Mapping::new();
    group.insert("name".into(), name.into());
    group.insert("type".into(), "select".into());
    group.insert("proxies".into(), Value::Sequence(vec!["REJECT".into()]));
    Value::Mapping(group)
}

fn protection_group(name: &str, residential: &str, fallback: Option<&str>) -> Value {
    let fallback = fallback.filter(|name| *name != "REJECT");
    let mut group = Mapping::new();
    group.insert("name".into(), name.into());
    group.insert(
        "proxies".into(),
        Value::Sequence(vec![residential.into(), fallback.unwrap_or("REJECT").into()]),
    );
    if fallback.is_some() {
        group.insert("type".into(), "fallback".into());
        group.insert("url".into(), "https://www.gstatic.com/generate_204".into());
        group.insert("expected-status".into(), "204".into());
        group.insert("interval".into(), 60.into());
        group.insert("timeout".into(), 4000.into());
        group.insert("max-failed-times".into(), 2.into());
        group.insert("lazy".into(), false.into());
    } else {
        group.insert("type".into(), "select".into());
    }
    Value::Mapping(group)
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
    lines.push(format!(
        "    udp: {}",
        endpoint.udp && matches!(endpoint.proxy_type, HopProxyType::Socks5)
    ));
    if let Some(dialer) = dialer_proxy.map(str::trim).filter(|d| !d.is_empty()) {
        lines.push(format!("    dialer-proxy: {}", serde_json::json!(dialer)));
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

    if fixed_ip.use_three_hop || fixed_ip.extra_profiles.iter().any(|p| p.enabled && p.use_three_hop) {
        lines.push("# 下方预览所选入口。应用时若入口缺失或可能直连，将阻止该专线连接跳板。".to_owned());
    }
    lines.push("proxies:".to_owned());
    let mut automatic = auto_region::Groups::default();
    let mut preview_hop =
        |enabled: bool, id: &str, target: &str, code: Option<&str>, pool: Option<&[FirstHopRegionSelection]>| {
            enabled.then(|| {
                automatic.register(id, code, pool).unwrap_or_else(|| {
                    if eligible_first_hop(target.trim()) {
                        target.trim()
                    } else {
                        "REJECT"
                    }
                    .to_owned()
                })
            })
        };
    let primary = preview_hop(
        fixed_ip.use_three_hop || !fixed_ip.fail_closed || !fixed_ip.excluded_domains.is_empty(),
        "main",
        &fixed_ip.first_hop_target,
        fixed_ip.first_hop_region.as_deref(),
        fixed_ip.first_hop_pool.as_deref(),
    );
    let primary_dialer = primary.as_deref().filter(|_| fixed_ip.use_three_hop);
    let extras: Vec<_> = fixed_ip
        .extra_profiles
        .iter()
        .filter(|p| p.enabled)
        .map(|p| {
            (
                p,
                preview_hop(
                    p.use_three_hop || !p.fail_closed,
                    &p.id,
                    &p.first_hop_target,
                    p.first_hop_region.as_deref(),
                    p.first_hop_pool.as_deref(),
                ),
            )
        })
        .collect();
    if fixed_ip.skip_vps_hop {
        push_preview_proxy(
            &mut lines,
            RESIDENTIAL_PROXY_NAME,
            &fixed_ip.residential,
            "RESIDENTIAL_IP",
            primary_dialer,
            redact_secrets,
        );
    } else {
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
    }

    for (extra, dialer) in &extras {
        let vps_name = extra.vps_proxy_name();
        let res_name = extra.residential_proxy_name();
        if extra.skip_vps_hop {
            push_preview_proxy(
                &mut lines,
                &res_name,
                &extra.residential,
                "EXTRA_RESIDENTIAL_IP",
                dialer.as_deref().filter(|_| extra.use_three_hop),
                redact_secrets,
            );
        } else {
            push_preview_proxy(
                &mut lines,
                &vps_name,
                &extra.vps,
                "EXTRA_VPS_IP",
                dialer.as_deref().filter(|_| extra.use_three_hop),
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
    }

    lines.push(String::new());
    lines.push("proxy-groups:".to_owned());
    let preview_group = |name: &str, res: &str, strict: bool, backup: Option<&str>, entry: Option<&str>| {
        let backup_res = backup.and_then(|id| {
            if id == "main" {
                Some(RESIDENTIAL_PROXY_NAME.to_owned())
            } else {
                extras
                    .iter()
                    .find(|(p, _)| p.id == id)
                    .map(|(p, _)| p.residential_proxy_name())
            }
        });
        let fallback = if backup.is_some() || strict {
            backup_res.as_deref()
        } else {
            entry
        };
        protection_group(name, res, fallback)
    };
    let mut groups = vec![preview_group(
        FIXED_IP_GROUP_NAME,
        RESIDENTIAL_PROXY_NAME,
        fixed_ip.fail_closed,
        fixed_ip.backup_profile_id.as_deref(),
        primary.as_deref(),
    )];
    for (extra, dialer) in &extras {
        groups.push(preview_group(
            &extra.group_name(),
            &extra.residential_proxy_name(),
            extra.fail_closed,
            extra.backup_profile_id.as_deref(),
            dialer.as_deref(),
        ));
    }

    let mut claimed_procs: HashSet<String> = HashSet::new();
    let mut rule_lines: Vec<String> = Vec::new();
    groups.extend(automatic.into_values());
    let yaml = serde_yaml_ng::to_string(&groups).expect("generated proxy groups");
    lines.extend(yaml.lines().map(|line| format!("  {line}")));
    if fixed_ip.block_quic {
        rule_lines.push("  - \"AND,((NETWORK,UDP),(DST-PORT,443)),REJECT\"".to_owned());
    }
    if fixed_ip.block_anthropic_ipv6 {
        rule_lines.push("  - \"IP-CIDR6,2607:6bc0::/32,REJECT,no-resolve\"".to_owned());
    }
    let bypass_target = bypass_target(primary.as_deref()).to_owned();
    let excluded_domains = fixed_ip.collect_excluded_domains();
    let mut process_rules: Vec<String> = Vec::new();
    for extra in fixed_ip.extra_profiles.iter().filter(|p| p.enabled) {
        let group = extra.group_name();
        for proc_name in collect_processes(&extra.process_names) {
            if claimed_procs.insert(proc_name.to_ascii_lowercase()) {
                process_rules.push(format!("PROCESS-NAME,{proc_name},{group}"));
            }
        }
    }
    for proc_name in collect_processes(&fixed_ip.process_names) {
        if claimed_procs.insert(proc_name.to_ascii_lowercase()) {
            process_rules.push(format!("PROCESS-NAME,{proc_name},{FIXED_IP_GROUP_NAME}"));
        }
    }
    let mut routes: Vec<(Vec<String>, Vec<String>, String)> = fixed_ip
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
        .collect();
    routes.push((
        fixed_ip.collect_domains_with_presets(catalog),
        fixed_ip.preset_ids.clone(),
        FIXED_IP_GROUP_NAME.to_owned(),
    ));
    for rule in combine_routing_rules(catalog, routes, &excluded_domains, &bypass_target, process_rules) {
        rule_lines.push(format!("  - {}", serde_json::json!(rule)));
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
    fn pool_dialers_stay_line_specific_and_invalid_or_ambiguous_pools_block() {
        let mut fixed = sample_fixed_ip();
        fixed.first_hop_pool = Some(vec![
            FirstHopRegionSelection {
                region: "JP".into(),
                nodes: vec!["Tokyo 01|02".into()],
            },
            FirstHopRegionSelection {
                region: "TW".into(),
                nodes: Vec::new(),
            },
        ]);
        fixed.extra_profiles.push(serde_yaml_ng::from_str(
            "id: second\nname: second\nfirstHopPool: [{region: US, nodes: ['美国 01']}]\nvps: {server: v.example, port: 80}\nresidential: {server: r.example, port: 80}",
        ).unwrap());
        fixed.excluded_domains = vec!["video.example".into()];
        let rendered = apply_fixed_ip_chain(sample_profile(), &fixed);
        let preview: Mapping = serde_yaml_ng::from_str(&render_preview_yaml(&fixed, true)).unwrap();
        let main = "AnchorIP_Auto_Pool_6d61696e";
        let second = "AnchorIP_Auto_Pool_7365636f6e64";
        assert_eq!(rendered["proxies"][1]["dialer-proxy"], second);
        assert_eq!(rendered["proxies"][3]["dialer-proxy"], main);
        assert_eq!(rendered["rules"][0], format!("DOMAIN-SUFFIX,video.example,{main}"));
        for group in [main, second] {
            let runtime = rendered["proxy-groups"]
                .as_sequence()
                .unwrap()
                .iter()
                .find(|g| g["name"] == group)
                .unwrap();
            assert_eq!(runtime["empty-fallback"], "REJECT");
            assert!(preview["proxy-groups"].as_sequence().unwrap().contains(runtime));
        }
        assert_eq!(apply_fixed_ip_chain(rendered.clone(), &fixed), rendered);
        fixed.first_hop_region = Some("JP".into());
        assert!(validate_first_hop_selection(Some("JP"), fixed.first_hop_pool.as_deref()).is_err());
        fixed.extra_profiles.clear();
        assert_eq!(
            apply_fixed_ip_chain(sample_profile(), &fixed)["proxies"][1]["dialer-proxy"],
            "REJECT"
        );
        fixed.first_hop_region = None;
        fixed.first_hop_pool = Some(Vec::new());
        assert_eq!(
            apply_fixed_ip_chain(sample_profile(), &fixed)["rules"][0],
            "DOMAIN-SUFFIX,video.example,REJECT"
        );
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
        assert_eq!(refreshed["proxy-groups"][2], *group);
        assert!(
            refreshed["proxy-groups"][3]["proxies"]
                .as_sequence()
                .unwrap()
                .is_empty()
        );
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
            local_port_allow_lan: false,
            local_port_username: None,
            local_port_password: None,
            enabled: true,
            use_three_hop: true,
            skip_vps_hop: false,
            first_hop_target: "PROXY".to_owned(),
            first_hop_region: None,
            first_hop_pool: None,
            vps: HopEndpoint {
                proxy_type: HopProxyType::Socks5,
                server: "198.23.214.88".to_owned(),
                port: 20880,
                username: Some("fip_user".to_owned()),
                password: Some("supersecret12345".to_owned()),
                udp: true,
            },
            residential: HopEndpoint {
                proxy_type: HopProxyType::Socks5,
                server: "104.222.58.14".to_owned(),
                port: 8443,
                username: Some("isp_user".to_owned()),
                password: Some("ispsecret".to_owned()),
                udp: true,
            },
            fail_closed: true,
            exit_lock_mode: ExitLockMode::AlertOnly,
            locked_exit_ip: None,
            locked_exit_region: None,
            block_quic: false,
            block_anthropic_ipv6: false,
            backup_profile_id: None,
            preset_ids: vec!["openai".to_owned(), "cf".to_owned()],
            custom_domains: vec!["https://Example.COM/path?x=1".to_owned(), "*.sub.test.io".to_owned()],
            process_names: Vec::new(),
            excluded_domains: Vec::new(),
            extra_profiles: Vec::new(),
        }
    }

    #[test]
    fn clean_missing_members_before_computing_entry_safety() {
        let mut profile = sample_profile();
        profile["proxy-groups"][0]["proxies"]
            .as_sequence_mut()
            .unwrap()
            .push("removed".into());
        let rendered = apply_fixed_ip_chain(profile, &sample_fixed_ip());
        assert_eq!(rendered["proxies"][1]["dialer-proxy"], "PROXY");
        assert_eq!(safe_first_hop_groups(&rendered), ["PROXY"]);
        assert_eq!(rendered["proxy-groups"][1]["proxies"].as_sequence().unwrap().len(), 1);
    }

    #[test]
    fn backup_points_at_a_residential_node_without_chaining_or_retargeting_local_ports() {
        let mut fixed = sample_fixed_ip();
        fixed.local_port = Some(9200);
        fixed.backup_profile_id = Some("second".into());
        fixed.extra_profiles.push(serde_yaml_ng::from_str(
            "id: second\nname: second\nbackupProfileId: main\nvps: {server: v.example, port: 80}\nresidential: {server: r.example, port: 80}"
        ).unwrap());
        assert!(validate_backups(&fixed).is_ok());
        let render = apply_fixed_ip_chain(sample_profile(), &fixed);
        let preview: Mapping = serde_yaml_ng::from_str(&render_preview_yaml(&fixed, true)).unwrap();
        let main = &render["proxy-groups"][0];
        assert_eq!(main["type"], "fallback");
        assert_eq!(main["proxies"][0], RESIDENTIAL_PROXY_NAME);
        assert_eq!(main["proxies"][1], "AnchorIP_ISP_second");
        assert_eq!(render["proxy-groups"][1]["proxies"][1], RESIDENTIAL_PROXY_NAME);
        assert_eq!(preview["proxy-groups"][0], *main);
        assert_eq!(render["listeners"][0]["proxy"], RESIDENTIAL_PROXY_NAME);
        fixed.extra_profiles[0].enabled = false;
        assert!(validate_backups(&fixed).is_err());
        let render = apply_fixed_ip_chain(sample_profile(), &fixed);
        assert_eq!(render["proxy-groups"][0]["type"], "select");
        assert_eq!(render["proxy-groups"][0]["proxies"][1], "REJECT");
        fixed.backup_profile_id = Some("main".into());
        assert!(validate_backups(&fixed).is_err());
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
    fn three_hop_never_dials_the_vps_directly_when_an_entry_can_bypass_the_subscription() {
        let profile: Mapping = serde_yaml_ng::from_str(
            "proxies:
  - {name: Tokyo, type: socks5, server: example.org, port: 1080}
  - {name: Alias, type: direct}
proxy-providers:
  provider: {}
proxy-groups:
  - {name: Safe, type: select, proxies: [Japan]}
  - {name: Japan, type: select, proxies: [Tokyo]}
  - {name: Mixed, type: select, proxies: [Tokyo, DIRECT]}
  - {name: Nested, type: select, proxies: [Safe, Mixed]}
  - {name: Dynamic, type: select, proxies: [Tokyo], use: [provider]}
  - {name: All, type: select, proxies: [Tokyo], include-all: true}
  - {name: Loop, type: select, proxies: [Loop]}
  - {name: Empty, type: select, proxies: []}
  - {name: Indirect, type: select, proxies: [Alias]}
rules: [MATCH]",
        )
        .unwrap();
        let mut fixed = sample_fixed_ip();
        fixed.fail_closed = false;
        for target in [
            "Mixed", "Nested", "Alias", "Indirect", "Loop", "Empty", "All", "Dynamic", "DIRECT", "missing", "",
        ] {
            fixed.first_hop_target = target.into();
            let rendered = apply_fixed_ip_chain(profile.clone(), &fixed);
            assert_eq!(rendered["proxies"][2]["dialer-proxy"], "REJECT", "{target}");
            assert_eq!(rendered["proxy-groups"][0]["proxies"][1], "REJECT");
            assert_eq!(safe_first_hop_groups(&rendered), ["Safe", "Japan"]);
            assert_eq!(rendered["proxy-groups"][3], profile["proxy-groups"][2]);
        }
        for target in ["Tokyo", "Safe"] {
            fixed.first_hop_target = target.into();
            let rendered = apply_fixed_ip_chain(profile.clone(), &fixed);
            assert_eq!(rendered["proxies"][2]["dialer-proxy"], target);
            let removed = apply_fixed_ip_chain(Mapping::new(), &fixed);
            assert_eq!(removed["proxies"][0]["dialer-proxy"], "REJECT");
        }
        fixed.extra_profiles.push(serde_yaml_ng::from_str(
            "id: alt\nname: second\nfirstHopTarget: Nested\nvps: {server: v.example, port: 80}\nresidential: {server: r.example, port: 80}"
        ).unwrap());
        let rendered = apply_fixed_ip_chain(profile, &fixed);
        assert_eq!(rendered["proxies"][2]["dialer-proxy"], "REJECT");
        assert_eq!(rendered["proxies"][4]["dialer-proxy"], "Safe");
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
        assert_eq!(vps.get("server").and_then(Value::as_str), Some("198.23.214.88"));
        assert_eq!(vps.get("port").and_then(Value::as_u64), Some(20880));

        let res = proxies
            .iter()
            .find_map(|p| {
                let m = p.as_mapping()?;
                (m.get("name").and_then(Value::as_str) == Some(RESIDENTIAL_PROXY_NAME)).then_some(m)
            })
            .expect("Residential_ISP must be injected");
        assert_eq!(res.get("dialer-proxy").and_then(Value::as_str), Some(VPS_PROXY_NAME));
        assert_eq!(res.get("server").and_then(Value::as_str), Some("104.222.58.14"));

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
            local_port_allow_lan: false,
            local_port_username: None,
            local_port_password: None,
            id: "uk-tiktok".to_owned(),
            name: "英国TikTok".to_owned(),
            enabled: true,
            use_three_hop: true,
            skip_vps_hop: false,
            first_hop_target: "PROXY".to_owned(),
            first_hop_region: None,
            first_hop_pool: None,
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
            exit_lock_mode: ExitLockMode::AlertOnly,
            locked_exit_ip: None,
            locked_exit_region: None,
            backup_profile_id: None,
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
        assert_eq!(group_proxies, vec![RESIDENTIAL_PROXY_NAME, "PROXY"]);
        assert_eq!(fixed_group["type"], "fallback");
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
        assert!(!debug_str.contains("supersecret12345"));
        assert!(!debug_str.contains("ispsecret"));
        assert!(debug_str.contains("<redacted>"));

        let preview = render_preview_yaml(&fixed_ip, true);
        assert!(!preview.contains("supersecret12345"));
        assert!(!preview.contains("ispsecret"));
        assert!(preview.contains("••••••••"));
    }

    #[test]
    fn duplicate_extra_profile_names_are_deduplicated_for_mihomo() {
        let mut fixed_ip = sample_fixed_ip();
        let make_extra = |id: &str| FixedIpRouteProfile {
            local_port: None,
            local_port_allow_lan: false,
            local_port_username: None,
            local_port_password: None,
            id: id.to_owned(),
            name: "地区专线 2".to_owned(),
            enabled: true,
            use_three_hop: false,
            skip_vps_hop: false,
            first_hop_target: "PROXY".to_owned(),
            first_hop_region: None,
            first_hop_pool: None,
            vps: fixed_ip.vps.clone(),
            residential: fixed_ip.residential.clone(),
            fail_closed: true,
            exit_lock_mode: ExitLockMode::AlertOnly,
            locked_exit_ip: None,
            locked_exit_region: None,
            backup_profile_id: None,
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
    fn excluded_domains_do_not_fall_back_to_direct_or_an_unrelated_group() {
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
        assert!(rules.contains(&"DOMAIN-SUFFIX,cdn.openai.com,REJECT"));
        assert!(!rules.iter().any(|r| r.ends_with(",PROXY")));
        let mut profile = sample_profile();
        profile["proxy-groups"][0]["proxies"]
            .as_sequence_mut()
            .unwrap()
            .push("DIRECT".into());
        let preview: Mapping = serde_yaml_ng::from_str(&render_preview_yaml(
            &preview_with_safe_targets(fixed_ip.clone(), &profile),
            true,
        ))
        .unwrap();
        assert_eq!(preview["rules"][0], "DOMAIN-SUFFIX,cdn.openai.com,REJECT");
        assert_eq!(
            apply_fixed_ip_chain(profile, &fixed_ip)["rules"][0],
            "DOMAIN-SUFFIX,cdn.openai.com,REJECT"
        );
        fixed_ip.first_hop_target = "removed".into();
        assert_eq!(
            apply_fixed_ip_chain(sample_profile(), &fixed_ip)["rules"][0],
            "DOMAIN-SUFFIX,cdn.openai.com,REJECT"
        );
    }

    #[test]
    fn no_vps_hop_quic_block_lan_auth_and_anti_leak_fixes_work() {
        let mut fixed = sample_fixed_ip();
        fixed.skip_vps_hop = true;
        fixed.use_three_hop = true;
        fixed.vps.server.clear();
        fixed.vps.port = 0;
        fixed.local_port = Some(18105);
        fixed.local_port_allow_lan = true;
        fixed.local_port_username = Some("lanuser".into());
        fixed.local_port_password = Some("lanpass".into());
        fixed.block_quic = true;
        fixed.block_anthropic_ipv6 = true;
        fixed.preset_ids = vec!["claude".into(), "gemini".into()];
        fixed.excluded_domains = vec!["google.com".into()];
        fixed.process_names = vec!["Cursor.exe".into()];
        assert!(fixed.is_ready());

        let mut profile = sample_profile();
        profile.insert("find-process-mode".into(), "off".into());
        profile.insert("ipv6".into(), false.into());
        let mut dns = Mapping::new();
        dns.insert("ipv6".into(), true.into());
        profile.insert("dns".into(), Value::Mapping(dns));

        let rendered = apply_fixed_ip_chain(profile, &fixed);
        assert_eq!(rendered["find-process-mode"], "always");
        assert_eq!(rendered["dns"]["ipv6"], false);
        let proxies = rendered["proxies"].as_sequence().unwrap();
        assert!(proxies.iter().all(|p| p["name"] != VPS_PROXY_NAME));
        let res = proxies.iter().find(|p| p["name"] == RESIDENTIAL_PROXY_NAME).unwrap();
        assert_eq!(res["dialer-proxy"], "PROXY");

        let listener = &rendered["listeners"][0];
        assert_eq!(listener["listen"], "0.0.0.0");
        assert_eq!(listener["users"][0]["username"], "lanuser");
        assert_eq!(listener["users"][0]["password"], "lanpass");

        let rules: Vec<&str> = rendered["rules"]
            .as_sequence()
            .unwrap()
            .iter()
            .filter_map(Value::as_str)
            .collect();
        assert!(rules.contains(&"AND,((NETWORK,UDP),(DST-PORT,443)),REJECT"));
        assert!(rules.contains(&"IP-CIDR6,2607:6bc0::/32,REJECT,no-resolve"));
        let gemini_pos = rules.iter().position(|r| *r == "DOMAIN-SUFFIX,gemini.google.com,固定住宅IP").unwrap();
        let google_excl_pos = rules.iter().position(|r| *r == "DOMAIN-SUFFIX,google.com,PROXY").unwrap();
        assert!(gemini_pos < google_excl_pos, "protected subdomain must precede excluded parent domain");
    }

    #[test]
    fn paused_line_blocks_policy_group_and_dedicated_listener_while_keeping_proxy_for_recheck() {
        let mut fixed = sample_fixed_ip();
        fixed.local_port = Some(18109);
        fixed.fail_closed = false;
        fixed.exit_lock_mode = ExitLockMode::ExactIpLock;
        fixed.locked_exit_ip = Some("104.222.58.14".to_owned());

        let paused = HashSet::from(["main".to_owned()]);
        let rendered = apply_fixed_ip_chain_with_options(sample_profile(), &fixed, None, &paused);

        let proxies = rendered["proxies"].as_sequence().unwrap();
        assert!(
            proxies.iter().any(|p| p["name"] == RESIDENTIAL_PROXY_NAME),
            "residential proxy must stay defined so private exit probes can verify recovery"
        );

        let group = rendered["proxy-groups"]
            .as_sequence()
            .unwrap()
            .iter()
            .find(|g| g["name"] == FIXED_IP_GROUP_NAME)
            .unwrap();
        assert_eq!(group["type"], "select");
        assert_eq!(group["proxies"], Value::Sequence(vec!["REJECT".into()]));

        let listener = &rendered["listeners"][0];
        assert_eq!(listener["port"], 18109);
        assert_eq!(listener["proxy"], "REJECT");

        let rules: Vec<&str> = rendered["rules"]
            .as_sequence()
            .unwrap()
            .iter()
            .filter_map(Value::as_str)
            .collect();
        assert!(rules.contains(&"IN-NAME,AnchorIP_In_18109,REJECT"));
    }

    #[test]
    fn paused_backup_line_is_never_wired_into_primary_fallback() {
        let mut fixed = sample_fixed_ip();
        fixed.backup_profile_id = Some("bk-1".to_owned());
        fixed.extra_profiles = vec![FixedIpRouteProfile {
            id: "bk-1".to_owned(),
            name: "备用美国".to_owned(),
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
            vps: default_vps_endpoint(),
            residential: HopEndpoint {
                proxy_type: HopProxyType::Socks5,
                server: "203.0.113.88".to_owned(),
                port: 1080,
                username: None,
                password: None,
                udp: true,
            },
            fail_closed: true,
            exit_lock_mode: ExitLockMode::ExactIpLock,
            locked_exit_ip: Some("203.0.113.88".to_owned()),
            locked_exit_region: None,
            preset_ids: vec![],
            custom_domains: vec![],
            process_names: vec![],
            backup_profile_id: None,
        }];

        let paused = HashSet::from(["bk-1".to_owned()]);
        let rendered = apply_fixed_ip_chain_with_options(sample_profile(), &fixed, None, &paused);
        let main_group = rendered["proxy-groups"]
            .as_sequence()
            .unwrap()
            .iter()
            .find(|g| g["name"] == FIXED_IP_GROUP_NAME)
            .unwrap();
        let members: Vec<&str> = main_group["proxies"]
            .as_sequence()
            .unwrap()
            .iter()
            .filter_map(Value::as_str)
            .collect();
        assert_eq!(members, vec![RESIDENTIAL_PROXY_NAME, "REJECT"]);
    }

    #[test]
    fn whole_app_process_rule_precedes_excluded_domain_bypass_and_subdomain_overrides() {
        let mut fixed = sample_fixed_ip();
        fixed.process_names = vec!["claude.exe".to_owned()];
        fixed.custom_domains = vec!["gemini.google.com".to_owned()];
        fixed.excluded_domains = vec!["google.com".to_owned()];

        let rendered = apply_fixed_ip_chain(sample_profile(), &fixed);
        let rules: Vec<&str> = rendered["rules"]
            .as_sequence()
            .unwrap()
            .iter()
            .filter_map(Value::as_str)
            .collect();
        let proc_pos = rules
            .iter()
            .position(|r| *r == "PROCESS-NAME,claude.exe,固定住宅IP")
            .expect("process rule");
        let excl_pos = rules
            .iter()
            .position(|r| *r == "DOMAIN-SUFFIX,google.com,PROXY")
            .expect("excluded domain bypass rule");
        assert!(
            proc_pos < excl_pos,
            "whole-app PROCESS-NAME binding must precede excluded_domains bypass rules"
        );
    }
}
