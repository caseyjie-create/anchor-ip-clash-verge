use clash_verge_config_render::fixed_ip::is_anchor_proxy_name;
use serde_yaml_ng::{Mapping, Value};
use std::collections::{HashMap, HashSet};
use tristr::alias::String;

#[derive(Default, Clone)]
pub struct IRuntime {
    pub config: Option<Mapping>,
    pub(crate) dns_override: Option<super::dns::DnsOverrideState>,
    // Keys seen in the profile pipeline, including merge and script output.
    pub exists_keys: HashSet<String>,
    // TODO 或许可以用 FixMap 来存储以提升效率
    pub chain_logs: HashMap<String, Vec<(String, String)>>,
}

impl IRuntime {
    /// Rebuilds `dialer-proxy` links from an ordered proxy chain, or removes them for `None`.
    #[inline]
    pub fn update_proxy_chain_config(&mut self, proxy_chain_config: Option<Value>) {
        let config = if let Some(config) = self.config.as_mut() {
            config
        } else {
            return;
        };

        if let Some(Value::Sequence(proxies)) = config.get_mut("proxies") {
            proxies.iter_mut().for_each(|proxy| {
                if let Some(proxy) = proxy.as_mapping_mut()
                    && !proxy
                        .get("name")
                        .and_then(Value::as_str)
                        .is_some_and(is_anchor_proxy_name)
                    && proxy.get("dialer-proxy").is_some()
                {
                    proxy.remove("dialer-proxy");
                }
            });
        }

        if let Some(Value::Sequence(dialer_proxies)) = proxy_chain_config
            && let Some(Value::Sequence(proxies)) = config.get_mut("proxies")
        {
            for (i, dialer_proxy) in dialer_proxies.iter().enumerate() {
                if let Some(Value::Mapping(proxy)) =
                    proxies.iter_mut().find(|proxy| proxy.get("name") == Some(dialer_proxy))
                    && !dialer_proxy.as_str().is_some_and(is_anchor_proxy_name)
                    && i != 0
                    && let Some(dialer_proxy) = dialer_proxies.get(i - 1)
                {
                    proxy.insert("dialer-proxy".into(), dialer_proxy.to_owned());
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clearing_manual_chain_retains_automatic_first_hop_and_residential_dialer() -> anyhow::Result<()> {
        let mut runtime = IRuntime {
            config: Some(serde_yaml_ng::from_str(
                "proxies:\n- {name: manual, dialer-proxy: old}\n- {name: US_VPS_Jump, dialer-proxy: AnchorIP_Auto_JP}\n- {name: Residential_ISP, dialer-proxy: US_VPS_Jump}",
            )?),
            ..Default::default()
        };
        runtime.update_proxy_chain_config(None);
        let config = runtime.config.unwrap();
        assert!(config["proxies"][0].get("dialer-proxy").is_none());
        assert_eq!(config["proxies"][1]["dialer-proxy"], "AnchorIP_Auto_JP");
        assert_eq!(config["proxies"][2]["dialer-proxy"], "US_VPS_Jump");
        Ok(())
    }
}
