use serde::Serialize;
use serde_yaml_ng::{Mapping, Value};
use std::collections::BTreeMap;
use std::net::TcpListener;

const PREFIX: &str = "AnchorIP_Check_";
const GUARD: &str = "NOT,((OR,((DOMAIN,ipinfo.io),(DOMAIN,api.ip.sb),(DOMAIN,api.ipify.org),(DOMAIN,api6.ipify.org),(DOMAIN,api.ipapi.is),(DOMAIN,ipwho.is)))),REJECT";

fn proxies(config: &Mapping) -> &[Value] {
    config
        .get("proxies")
        .and_then(Value::as_sequence)
        .map_or(&[], Vec::as_slice)
}

// One private HTTP listener routes only exit checks. Its rules never change the application's default route.
pub(crate) fn attach(config: &mut Mapping) {
    let nodes = proxies(config);
    if nodes.is_empty()
        || config.get("sub-rules").is_some_and(|v| !v.is_mapping())
        || config.get("listeners").is_some_and(|v| !v.is_sequence())
    {
        return;
    }
    let Ok(socket) = TcpListener::bind(("127.0.0.1", 0)) else {
        return;
    };
    let Ok(addr) = socket.local_addr() else { return };
    let port = addr.port();
    if config
        .get("listeners")
        .and_then(Value::as_sequence)
        .is_some_and(|list| list.iter().any(|l| l["port"].as_u64() == Some(u64::from(port))))
        || crate::core::listener::proxy_listener_keys()
            .any(|key| config.get(key).and_then(Value::as_u64) == Some(u64::from(port)))
    {
        return;
    }
    let name = format!("{PREFIX}{}", nanoid::nanoid!());
    let password = nanoid::nanoid!(32);
    let mut users = Vec::new();
    let mut rules = vec![Value::from(GUARD), Value::from("NOT,((DST-PORT,443)),REJECT")];
    let targets = std::iter::once("DIRECT").chain(nodes.iter().filter_map(|v| v["name"].as_str()));
    for target in targets {
        if target.is_empty()
            || target.trim() != target
            || target.contains([',', '\r', '\n'])
            || target == "US_VPS_Jump"
            || target.starts_with("AnchorIP_VPS_")
        {
            continue;
        }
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
mod tests {
    use super::*;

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
