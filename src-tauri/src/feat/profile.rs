use crate::core::notify::{Refresh, announce};
use crate::{
    cmd,
    config::Config,
    core::{handle, tray},
    process::AsyncHandler,
};
use anyhow::Result;
use clash_verge_config_render::fixed_ip::{FIXED_IP_GROUP_NAME, is_anchor_proxy_name};
use clash_verge_logging::{Type, logging};
use serde_yaml_ng::{Mapping, Value};
use std::collections::{HashMap, HashSet};
use tauri_plugin_mihomo::models::{Proxy, ProxyType};
use tristr::alias::String;

/// Toggle proxy profile
pub async fn toggle_proxy_profile(profile_index: String) {
    if let Err(err) = cmd::patch_profiles_config_by_profile_index(profile_index.clone()).await {
        logging!(
            error,
            Type::Config,
            "toggle proxy profile {profile_index} failed: {err}"
        );
    }
}

/// First `select` group in config order that lists `group_name`.
fn parent_selector<'a>(groups: &'a [serde_yaml_ng::Value], group_name: &str) -> Option<&'a str> {
    let field = |group: &'a serde_yaml_ng::Value, key: &str| group.get(key)?.as_str();
    groups
        .iter()
        .filter(|group| field(group, "type") == Some("select"))
        .filter(|group| {
            group
                .get("proxies")
                .and_then(|members| members.as_sequence())
                .is_some_and(|members| members.iter().any(|member| member.as_str() == Some(group_name)))
        })
        .filter_map(|group| field(group, "name"))
        .find(|name| *name != "GLOBAL")
}

fn reaches<'a>(groups: &[Proxy], mut roots: impl Iterator<Item = &'a str>, group_name: &str) -> bool {
    let by_name: HashMap<&str, &Proxy> = groups.iter().map(|group| (group.name.as_str(), group)).collect();
    let mut seen = HashSet::new();
    roots.any(|name| {
        let mut hop = by_name.get(name).copied();
        while let Some(group) = hop.filter(|group| seen.insert(group.name.as_str())) {
            if group.name == group_name {
                return true;
            }
            hop = group.now.as_deref().and_then(|now| by_name.get(now).copied());
        }
        false
    })
}

// A dialer or a standby route can depend on a selector that no current rule traverses.
fn line_uses_selector(config: &Mapping, groups: &[Proxy], selector: &str) -> bool {
    let entries = config
        .get("proxies")
        .and_then(Value::as_sequence)
        .into_iter()
        .flatten()
        .filter(|proxy| proxy["name"].as_str().is_some_and(is_anchor_proxy_name))
        .filter_map(|proxy| proxy["dialer-proxy"].as_str());
    let fallbacks = config
        .get("proxy-groups")
        .and_then(Value::as_sequence)
        .into_iter()
        .flatten()
        .filter(|group| {
            group["name"]
                .as_str()
                .is_some_and(|name| name == FIXED_IP_GROUP_NAME || name.starts_with("固定IP·"))
        })
        .filter_map(|group| group["proxies"].as_sequence())
        .flatten()
        .filter_map(Value::as_str);
    let by_name: HashMap<_, _> = groups.iter().map(|group| (group.name.as_str(), group)).collect();
    let mut pending: Vec<_> = entries
        .chain(fallbacks)
        .filter_map(|name| by_name.get(name).copied())
        .collect();
    let mut seen = HashSet::new();
    while let Some(group) = pending.pop() {
        if !seen.insert(group.name.as_str()) {
            continue;
        }
        if group.name == selector {
            return true;
        }
        if let Some(current) = group.now.as_deref().and_then(|name| by_name.get(name)) {
            pending.push(*current);
        }
        // Automatic groups can put an inactive selector into service without another user action.
        if matches!(
            group.proxy_type,
            ProxyType::URLTest | ProxyType::Fallback | ProxyType::LoadBalance
        ) && let Some(members) = group.all.as_deref()
        {
            pending.extend(members.iter().filter_map(|name| by_name.get(name.as_str()).copied()));
        }
    }
    false
}

/// A pick in a group no rule reaches only carries traffic once the first `select` group listing that group
/// points at it. Returns that `select` group, whose connections are then stale.
async fn follow_group_selection(group_name: &str) -> Option<std::string::String> {
    if !Config::verge()
        .await
        .data_arc()
        .auto_switch_selector_group
        .unwrap_or(true)
    {
        return None;
    }
    if Config::clash()
        .await
        .data_arc()
        .get_mode()
        .is_some_and(|mode| mode != "rule")
    {
        return None;
    }
    let runtime = Config::runtime().await.latest_arc();
    let config = runtime.config.as_ref()?;
    let selector = parent_selector(config.get("proxy-groups")?.as_sequence()?, group_name)?;
    let mihomo = handle::Handle::mihomo();
    let groups = mihomo.get_groups().await.ok()?.proxies;
    let current = groups.iter().find(|group| group.name == selector)?;
    // The runtime config can lag the core, which alone knows what this group is now.
    if current.proxy_type != ProxyType::Selector {
        return None;
    }
    if current.now.as_deref() == Some(group_name) || line_uses_selector(config, &groups, selector) {
        return None;
    }
    let rules = mihomo.get_rules().await.ok()?.rules;
    if reaches(&groups, rules.iter().map(|r| r.proxy.as_str()), group_name) {
        return None;
    }
    if let Err(err) = mihomo.select_node_for_group(selector, group_name).await {
        logging!(warn, Type::Core, "Failed to point {selector} at {group_name}: {err:#}");
        return None;
    }
    if let Err(error) = crate::config::profiles::record_selected_node(selector, group_name).await {
        logging!(
            warn,
            Type::Config,
            "Failed to persist proxy selection for {selector}: {error:#}"
        );
    }
    Some(selector.to_owned())
}

pub async fn switch_proxy_node(group_name: &str, proxy_name: &str, unfix: bool) -> Result<()> {
    let mihomo = handle::Handle::mihomo();
    let auto_close = Config::verge().await.data_arc().auto_close_connection.unwrap_or(false);
    let previous_proxy = if auto_close {
        match mihomo.get_proxy_by_name(group_name).await {
            Ok(group) => group.now.filter(|name| !name.is_empty()),
            Err(err) => {
                logging!(
                    warn,
                    Type::Core,
                    "Failed to read previous proxy selection for {group_name}: {err}"
                );
                None
            }
        }
    } else {
        None
    };
    if unfix {
        mihomo.unfixed_proxy(group_name).await?;
    } else {
        mihomo.select_node_for_group(group_name, proxy_name).await?;
    }

    let save_result = if unfix {
        crate::config::profiles::forget_selected_node(group_name).await
    } else {
        crate::config::profiles::record_selected_node(group_name, proxy_name).await
    };
    // The core selection is already applied; persistence failure must not report it as failed.
    if let Err(error) = save_result {
        logging!(
            warn,
            Type::Config,
            "Failed to persist proxy selection for {group_name}: {error:#}"
        );
    }
    let mut stale_proxies: Vec<_> = previous_proxy.into_iter().collect();
    if !unfix
        && let Some(followed) = follow_group_selection(group_name).await
        && auto_close
    {
        stale_proxies.push(followed);
    }
    finish_proxy_switch(stale_proxies).await;
    Ok(())
}

async fn finish_proxy_switch(stale_proxies: Vec<std::string::String>) {
    let mihomo = handle::Handle::mihomo();
    announce(Refresh::Proxies);

    if !stale_proxies.is_empty() {
        AsyncHandler::spawn(move || async move {
            let connections = match mihomo.get_connections().await {
                Ok(connections) => connections,
                Err(err) => {
                    logging!(
                        warn,
                        Type::Core,
                        "Failed to read connections after switching proxy: {err}"
                    );
                    return;
                }
            };
            futures::future::join_all(
                connections
                    .connections
                    .unwrap_or_default()
                    .into_iter()
                    .filter(|connection| stale_proxies.iter().any(|proxy| connection.chains.contains(proxy)))
                    .map(|connection| async move {
                        if let Err(err) = mihomo.close_connection(&connection.id).await {
                            logging!(
                                warn,
                                Type::Core,
                                "Failed to close connection {} after switching proxy: {err}",
                                connection.id
                            );
                        }
                    }),
            )
            .await;
        });
    }
    if let Err(err) = tray::Tray::global().update_menu().await {
        logging!(
            warn,
            Type::Tray,
            "Failed to refresh tray after switching proxy: {err:#}"
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_first_select_group_follows_a_group() -> Result<()> {
        let groups: Vec<serde_yaml_ng::Value> = serde_yaml_ng::from_str(
            "
- { name: GLOBAL, type: select, proxies: [Auto, Proxy, Direct] }
- { name: Auto, type: url-test, proxies: [Node] }
- { name: Proxy, type: select, proxies: [Auto, Node] }
- { name: Direct, type: select, proxies: [DIRECT, Auto] }
",
        )?;

        assert_eq!(parent_selector(&groups, "Auto"), Some("Proxy"));
        assert_eq!(parent_selector(&groups, "Proxy"), None);
        Ok(())
    }

    #[test]
    fn rules_reach_the_groups_on_their_current_path() -> Result<()> {
        let groups: Vec<Proxy> = serde_yaml_ng::from_str(
            "
- { name: Proxy, type: Selector, now: Auto }
- { name: Auto, type: URLTest, now: Node }
- { name: Spare, type: Selector, now: Node }
",
        )?;
        let roots = ["DIRECT", "Proxy"];
        assert!(reaches(&groups, roots.into_iter(), "Auto"));
        assert!(!reaches(&groups, roots.into_iter(), "Spare"));
        Ok(())
    }

    #[test]
    fn implicit_parent_switch_preserves_dialers_and_standby_routes() -> Result<()> {
        let config: Mapping = serde_yaml_ng::from_str(
            "
proxies:
  - {name: US_VPS_Jump, dialer-proxy: Entry}
proxy-groups:
  - {name: 固定住宅IP, type: fallback, proxies: [Residential_ISP, Spare]}
  - {name: Entry, type: select, proxies: [Nested, Other]}
  - {name: Nested, type: select, proxies: [JP, HK]}
  - {name: Daily, type: select, proxies: [Other]}
",
        )?;
        let groups: Vec<Proxy> = serde_yaml_ng::from_str(
            "
- {name: Entry, type: Selector, now: Nested}
- {name: Nested, type: Selector, now: JP}
- {name: Spare, type: Selector, now: JP}
- {name: Daily, type: Selector, now: Other}
",
        )?;
        for name in ["Entry", "Nested", "Spare"] {
            assert!(line_uses_selector(&config, &groups, name));
        }
        assert!(!line_uses_selector(&config, &groups, "Daily"));
        Ok(())
    }

    #[test]
    fn automatic_entries_protect_inactive_selectors_without_changing_rule_reachability() -> Result<()> {
        let config: Mapping = serde_yaml_ng::from_str("proxies: [{name: US_VPS_Jump, dialer-proxy: Entry}]")?;
        for kind in ["URLTest", "Fallback", "LoadBalance", "Selector"] {
            let now = if kind == "LoadBalance" { "" } else { ", now: B" };
            let groups: Vec<Proxy> = serde_yaml_ng::from_str(&format!(
                "
- {{name: Entry, type: {kind}, all: [S, B]{now}}}
- {{name: S, type: Selector, all: [C, D], now: D}}
- {{name: C, type: Selector, now: JP}}
- {{name: D, type: Selector, now: HK}}
"
            ))?;
            assert_eq!(line_uses_selector(&config, &groups, "S"), kind != "Selector");
            assert_eq!(line_uses_selector(&config, &groups, "D"), kind != "Selector");
            assert!(!line_uses_selector(&config, &groups, "C"));
            assert!(!reaches(&groups, ["Entry"].into_iter(), "S"));
        }
        Ok(())
    }
}
