use parking_lot::Mutex;
use serde::Serialize;
use serde_yaml_ng::{Mapping, Value};
use std::collections::BTreeMap;
use std::net::TcpListener;
use std::sync::LazyLock;

const PREFIX: &str = "AnchorIP_Check_";
const GUARD: &str = "NOT,((OR,((DOMAIN,ipinfo.io),(DOMAIN,api.ip.sb),(DOMAIN,api.ipify.org),(DOMAIN,api6.ipify.org),(DOMAIN,api.ipapi.is),(DOMAIN,ipwho.is),(DOMAIN,api.anchor-ip.cc)))),REJECT";

struct CachedProbeIdentity {
    port: u16,
    name: String,
    password: String,
    targets: Vec<String>,
}

static SESSION_PROBE: LazyLock<Mutex<Option<CachedProbeIdentity>>> = LazyLock::new(|| Mutex::new(None));

fn port_collides(config: &Mapping, port: u16) -> bool {
    config
        .get("listeners")
        .and_then(Value::as_sequence)
        .is_some_and(|list| list.iter().any(|l| l["port"].as_u64() == Some(u64::from(port))))
        || crate::core::listener::proxy_listener_keys()
            .any(|key| config.get(key).and_then(Value::as_u64) == Some(u64::from(port)))
}

fn proxies(config: &Mapping) -> &[Value] {
    config
        .get("proxies")
        .and_then(Value::as_sequence)
        .map_or(&[], Vec::as_slice)
}

// One private HTTP listener routes only exit checks. Its rules never change the application's default route.
pub(crate) fn attach(config: &mut Mapping) {
    if proxies(config).is_empty()
        || config.get("sub-rules").is_some_and(|v| !v.is_mapping() && !v.is_null())
        || config
            .get("listeners")
            .is_some_and(|v| !v.is_sequence() && !v.is_null())
    {
        return;
    }
    if config.get("sub-rules").is_some_and(Value::is_null) {
        config.remove("sub-rules");
    }
    if config.get("listeners").is_some_and(Value::is_null) {
        config.remove("listeners");
    }
    let nodes = proxies(config);
    let targets: Vec<String> = std::iter::once("DIRECT")
        .chain(nodes.iter().filter_map(|v| v["name"].as_str()))
        .filter(|target| {
            !target.is_empty()
                && target.trim() == *target
                && !target.contains([',', '\r', '\n'])
                && *target != "US_VPS_Jump"
                && !target.starts_with("AnchorIP_VPS_")
        })
        .map(str::to_owned)
        .collect();

    // Reuse the session's probe listener identity when the target list and port are unchanged so
    // `LAST_VALIDATED` and `RUNTIME_YAML_CACHE` stay warm across idempotent config regenerations.
    let (port, name, password) = {
        let mut slot = SESSION_PROBE.lock();
        let reuse = slot
            .as_ref()
            .filter(|cached| cached.targets == targets && !port_collides(config, cached.port))
            .map(|cached| (cached.port, cached.name.clone(), cached.password.clone()));
        if let Some(found) = reuse {
            found
        } else {
            let Ok(socket) = TcpListener::bind(("127.0.0.1", 0)) else {
                return;
            };
            let Ok(addr) = socket.local_addr() else { return };
            let port = addr.port();
            drop(socket);
            if port_collides(config, port) {
                return;
            }
            let name = format!("{PREFIX}{}", nanoid::nanoid!());
            let password = nanoid::nanoid!(32);
            *slot = Some(CachedProbeIdentity {
                port,
                name: name.clone(),
                password: password.clone(),
                targets: targets.clone(),
            });
            drop(slot);
            (port, name, password)
        }
    };
    let mut users = Vec::new();
    let mut rules = vec![Value::from(GUARD), Value::from("NOT,((DST-PORT,443)),REJECT")];
    for target in &targets {
        let user = format!("p{}", users.len());
        rules.push(Value::from(format!("IN-USER,{user},{target}")));
        let mut account = Mapping::new();
        account.insert("username".into(), user.into());
        account.insert("password".into(), password.as_str().into());
        users.push(Value::Mapping(account));
    }
    rules.push("MATCH,REJECT".into());
    let mut listener = Mapping::new();
    listener.insert("name".into(), name.as_str().into());
    listener.insert("type".into(), "http".into());
    listener.insert("listen".into(), "127.0.0.1".into());
    listener.insert("port".into(), port.into());
    listener.insert("rule".into(), name.as_str().into());
    listener.insert("users".into(), Value::Sequence(users));
    if let Some(listeners) = config
        .entry("listeners".into())
        .or_insert_with(|| Value::Sequence(Vec::new()))
        .as_sequence_mut()
    {
        listeners.push(Value::Mapping(listener));
    }
    if let Some(sub) = config
        .entry("sub-rules".into())
        .or_insert_with(|| Value::Mapping(Mapping::new()))
        .as_mapping_mut()
    {
        sub.insert(name.into(), Value::Sequence(rules));
    }
}

#[derive(Serialize, specta::Type, Default)]
#[serde(rename_all = "camelCase")]
pub struct ExitRoutes {
    pub revision: String,
    pub dialers: BTreeMap<String, String>,
    pub targets: Vec<String>,
    pub safe_groups: Vec<String>,
}

fn listener(config: &Mapping) -> Option<(&Value, &str, &[Value])> {
    let entry = config.get("listeners")?.as_sequence()?.iter().find(|v| {
        v["name"].as_str().is_some_and(|name| name.starts_with(PREFIX))
            && v["listen"] == "127.0.0.1"
            && v["rule"] == v["name"]
    })?;
    let revision = entry["name"].as_str()?;
    let rules = config.get("sub-rules")?.get(revision)?.as_sequence()?;
    (rules.first()?.as_str()? == GUARD).then_some((entry, revision, rules))
}

pub(crate) fn routes(config: &Mapping) -> ExitRoutes {
    let mut snapshot = ExitRoutes {
        safe_groups: clash_verge_config_render::fixed_ip::safe_first_hop_groups(config),
        ..ExitRoutes::default()
    };
    for node in proxies(config) {
        if let (Some(name), Some(dialer)) = (node["name"].as_str(), node["dialer-proxy"].as_str()) {
            snapshot.dialers.insert(name.to_owned(), dialer.to_owned());
        }
    }
    if let Some((_, revision, rules)) = listener(config) {
        snapshot.revision = revision.to_owned();
        snapshot.targets = rules
            .iter()
            .filter_map(|r| {
                r.as_str()?
                    .strip_prefix("IN-USER,")?
                    .split_once(',')
                    .map(|(_, target)| target.to_owned())
            })
            .collect();
    }
    snapshot
}

pub(crate) fn route_proxy(config: &Mapping, revision: &str, target: &str) -> Option<(reqwest::Proxy, String)> {
    let (entry, active, rules) = listener(config)?;
    if active != revision {
        return None;
    }
    let username = rules.iter().find_map(|r| {
        let (user, name) = r.as_str()?.strip_prefix("IN-USER,")?.split_once(',')?;
        (name == target).then_some(user)
    })?;
    let account = entry["users"]
        .as_sequence()?
        .iter()
        .find(|u| u["username"] == username)?;
    let port = u16::try_from(entry["port"].as_u64()?).ok()?;
    let proxy = reqwest::Proxy::all(format!("http://127.0.0.1:{port}"))
        .ok()?
        .basic_auth(username, account["password"].as_str()?);
    let expected = proxies(config)
        .iter()
        .find(|v| v["name"] == target)
        .and_then(|v| v["server"].as_str())
        .unwrap_or_default();
    Some((proxy, expected.trim().to_owned()))
}

#[cfg(test)]
pub(crate) fn pinned_target(config: &Mapping, port: u16, target: &str) -> Option<String> {
    pinned_listener(config, port, target).map(|(expected, _)| expected)
}

pub(crate) fn pinned_listener(
    config: &Mapping,
    port: u16,
    target: &str,
) -> Option<(String, Option<(String, String)>)> {
    let name = format!("AnchorIP_In_{port}");
    let entry = config.get("listeners")?.as_sequence()?.iter().find(|v| {
        v["name"] == name
            && (v["listen"] == "127.0.0.1" || v["listen"] == "0.0.0.0")
            && v["proxy"] == target
            && v["port"].as_u64() == Some(u64::from(port))
    })?;
    let auth = entry
        .get("users")
        .and_then(Value::as_sequence)
        .and_then(|users| users.first())
        .and_then(|u| Some((u["username"].as_str()?.to_owned(), u["password"].as_str()?.to_owned())));
    let expected = proxies(config).iter().find(|v| v["name"] == target)?["server"]
        .as_str()?
        .trim()
        .to_owned();
    Some((expected, auth))
}

fn blocked_entry(value: &str) -> bool {
    matches!(
        value.to_ascii_uppercase().as_str(),
        "" | "DIRECT"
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

pub(crate) fn active_entry(view: &clash_verge_proxy_view::ProxyViewV1, target: &str) -> Option<String> {
    use clash_verge_proxy_view::{ProxyMemberRef, ProxyNodeSource};

    let mut name = target;
    let mut seen = std::collections::HashSet::new();
    while !blocked_entry(name) && seen.insert(name) {
        let Some(group) = view.groups.iter().find(|group| group.name.as_str() == name) else {
            // A bare dialer can only address a core node. Provider nodes need a group.
            let node = view
                .records
                .values()
                .find(|node| node.name.as_str() == name && matches!(node.source, ProxyNodeSource::Core { .. }))?;
            return (!blocked_entry(&node.proxy_type)).then(|| name.to_owned());
        };
        if group.proxy_type == "LoadBalance" {
            return Some(name.to_owned());
        }
        let current = group.now.as_ref()?;
        let mut members = group.members.iter().filter(|member| match member {
            ProxyMemberRef::Group { name }
            | ProxyMemberRef::Node { name, .. }
            | ProxyMemberRef::Unresolved { name, .. } => name == current,
        });
        let member = members.next()?;
        // Mihomo's "now" only identifies a name, not which same-name member was used.
        if blocked_entry(current) || members.next().is_some() {
            return None;
        }
        match member {
            ProxyMemberRef::Group { name: nested } => name = nested.as_str(),
            ProxyMemberRef::Node { record_id, .. } => {
                let node = view.records.get(record_id)?;
                return (!blocked_entry(&node.proxy_type)).then(|| current.to_string());
            }
            ProxyMemberRef::Unresolved { .. } => return None,
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn entry_requires_a_unique_live_group_member_or_a_core_node() -> anyhow::Result<()> {
        use std::future::ready;
        let proxies = serde_json::from_str(
            r#"{"proxies":{
                "JP auto":{"type":"URLTest","all":["JP 1","JP 2","JP 2"],"now":"JP 1"},
                "Manual":{"type":"Selector","all":["US 1"],"now":"US 1"},
                "US 1":{"type":"Shadowsocks"}
            }}"#,
        )?;
        let providers = serde_json::from_str(
            r#"{"providers":{"airport":{"vehicleType":"HTTP","proxies":[
                {"name":"JP 1","type":"Shadowsocks"},
                {"name":"JP 2","type":"Shadowsocks"},
                {"name":"JP 2","type":"Shadowsocks"}
            ]}}}"#,
        )?;
        let mut view = crate::feat::proxy_view::load_proxy_view(None, ready(Ok(proxies)), ready(Ok(providers))).await?;
        assert_eq!(active_entry(&view, "JP auto").as_deref(), Some("JP 1"));
        assert_eq!(active_entry(&view, "Manual").as_deref(), Some("US 1"));
        assert_eq!(active_entry(&view, "US 1").as_deref(), Some("US 1"));
        assert!(active_entry(&view, "JP 1").is_none());
        view.groups.iter_mut().find(|g| g.name == "JP auto").unwrap().now = Some("JP 2".into());
        assert!(active_entry(&view, "JP auto").is_none());
        Ok(())
    }

    #[test]
    fn port_cannot_report_another_lines_exit() -> anyhow::Result<()> {
        let cfg: Mapping = serde_yaml_ng::from_str(
            "proxies: [{name: R, server: gateway.example}]\nlisteners: [{name: AnchorIP_In_18001, listen: 127.0.0.1, port: 18001, proxy: R}]",
        )?;
        assert_eq!(pinned_target(&cfg, 18001, "R").as_deref(), Some("gateway.example"));
        assert!(pinned_target(&cfg, 18001, "Other").is_none());
        assert!(pinned_target(&cfg, 18002, "R").is_none());
        Ok(())
    }

    #[test]
    fn exit_check_is_scoped_to_the_rendered_route_and_revision() -> anyhow::Result<()> {
        let mut config: Mapping = serde_yaml_ng::from_str(
            "proxies:
  - {name: US_VPS_Jump, dialer-proxy: Airport}
  - {name: Residential_ISP, dialer-proxy: US_VPS_Jump, server: 192.0.2.4}
  - {name: AnchorIP_ISP_two, server: 192.0.2.5}
  - {name: 'unsafe,name', server: 192.0.2.6}
rules: [MATCH]
listeners: [{name: unrelated, port: 12001}]",
        )?;
        let original = config.clone();
        attach(&mut config);
        assert_eq!(config["rules"], original["rules"]);
        assert_eq!(config["listeners"][0], original["listeners"][0]);
        let snapshot = routes(&config);
        assert_eq!(snapshot.dialers["US_VPS_Jump"], "Airport");
        assert_eq!(snapshot.targets, ["DIRECT", "Residential_ISP", "AnchorIP_ISP_two"]);
        let check = |name| route_proxy(&config, &snapshot.revision, name).map(|(_, ip)| ip);
        assert_eq!(check("Residential_ISP").as_deref(), Some("192.0.2.4"));
        assert_eq!(check("AnchorIP_ISP_two").as_deref(), Some("192.0.2.5"));
        assert!(check("US_VPS_Jump").is_none());
        assert!(route_proxy(&config, "previous", "Residential_ISP").is_none());
        assert!(!serde_json::to_string(&snapshot)?.contains("password"));
        Ok(())
    }
}
