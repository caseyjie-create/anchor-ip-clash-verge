use crate::utils::{dirs, help};
use anyhow::{Context as _, Result, bail};
use clash_verge_config_render::FixedIpConfig;
use clash_verge_logging::{Type, logging};
use serde_yaml_ng::{Mapping, Value};
use std::collections::HashSet;

pub async fn load_fixed_ip_config() -> FixedIpConfig {
    let Ok(path) = dirs::fixed_ip_path() else {
        return FixedIpConfig::default();
    };
    if !tokio::fs::try_exists(&path).await.unwrap_or(false) {
        return FixedIpConfig::default();
    }
    match help::read_yaml::<FixedIpConfig>(&path).await {
        Ok(config) => config,
        Err(err) => {
            logging!(
                warn,
                Type::Config,
                "failed to load fixed_ip.yaml, falling back to default: {err:#}"
            );
            FixedIpConfig::default()
        }
    }
}

pub fn validate_fixed_ip_config(config: &FixedIpConfig) -> Result<()> {
    for code in config
        .first_hop_region
        .iter()
        .chain(config.extra_profiles.iter().filter_map(|p| p.first_hop_region.as_ref()))
    {
        if !clash_verge_config_render::fixed_ip::supports_first_hop_region(code) {
            bail!("未知的入口地区，请重新选择国家或地区");
        }
    }
    let mut ids = HashSet::new();
    for profile in &config.extra_profiles {
        if profile.id.trim().is_empty() || profile.id == "main" || !ids.insert(profile.id.as_str()) {
            bail!("地区专线标识为空或重复，请检查导入的专线配置");
        }
    }
    if !config.enabled {
        return Ok(());
    }
    let mut seen = HashSet::new();
    for port in config.local_ports() {
        if port < 1024 || !seen.insert(port) {
            bail!("专线本地端口 {port} 无效或重复，请使用 1024–65535 之间的独立端口");
        }
    }
    if config.vps.server.trim().is_empty() || config.vps.port == 0 {
        bail!("VPS server address and port must be configured when Fixed IP chain is enabled");
    }
    if config.residential.server.trim().is_empty() || config.residential.port == 0 {
        bail!("Residential IP server address and port must be configured when Fixed IP chain is enabled");
    }
    for extra in config.extra_profiles.iter().filter(|p| p.enabled) {
        if !extra.vps.is_configured() || !extra.residential.is_configured() {
            bail!(
                "Extra fixed IP profile '{}' must configure both VPS and Residential endpoints",
                extra.name
            );
        }
    }
    Ok(())
}

pub(crate) fn check_new_ports(config: &FixedIpConfig, previous: &FixedIpConfig) -> Result<()> {
    for port in config
        .local_ports()
        .filter(|port| !previous.local_ports().any(|p| p == *port))
    {
        let address = (std::net::Ipv4Addr::LOCALHOST, port);
        let _tcp = std::net::TcpListener::bind(address).with_context(|| format!("本机 TCP 端口 {port} 不可用"))?;
        let _udp = std::net::UdpSocket::bind(address).with_context(|| format!("本机 UDP 端口 {port} 不可用"))?;
    }
    Ok(())
}

pub(crate) fn check_rendered_ports(config: &Mapping) -> Result<()> {
    let Some(listeners) = config.get("listeners").and_then(Value::as_sequence) else {
        return Ok(());
    };
    for listener in listeners {
        let Some(name) = listener["name"]
            .as_str()
            .filter(|name| name.starts_with("AnchorIP_In_"))
        else {
            continue;
        };
        let Some(port) = listener["port"].as_u64() else {
            continue;
        };
        let reserved = crate::core::listener::proxy_listener_keys().any(|key| {
            config.get(key).is_some_and(|value| {
                value.as_u64() == Some(port) || value.as_str().and_then(|p| p.parse::<u64>().ok()) == Some(port)
            })
        });
        let overlaps = listeners.iter().any(|other| {
            !std::ptr::eq(other, listener)
                && (other["name"].as_str() == Some(name)
                    || other["port"].as_u64() == Some(port)
                    || other["port"].as_str().and_then(|p| p.parse::<u64>().ok()) == Some(port))
        });
        if reserved || overlaps {
            bail!("专线本地端口 {port} 与其他代理入口冲突");
        }
    }
    Ok(())
}

pub async fn save_fixed_ip_config(config: &FixedIpConfig) -> Result<()> {
    let path = dirs::fixed_ip_path().context("failed to resolve fixed_ip.yaml path")?;
    help::save_yaml(&path, config, Some("# AnchorIP Fixed Residential IP Config")).await?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt as _;
        if let Err(err) = tokio::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600)).await {
            logging!(warn, Type::Config, "failed to tighten fixed_ip.yaml permissions: {err}");
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_duplicate_inbounds_and_mixed_port_collisions() -> Result<()> {
        let mut mapping: Mapping =
            serde_yaml_ng::from_str("mixed-port: 18101\nlisteners: [{name: AnchorIP_In_18101, port: 18101}]")?;
        assert!(check_rendered_ports(&mapping).is_err());
        mapping.remove("mixed-port");
        check_rendered_ports(&mapping)?;
        mapping["listeners"]
            .as_sequence_mut()
            .unwrap()
            .push(serde_yaml_ng::from_str("{name: custom, port: '18101'}")?);
        assert!(check_rendered_ports(&mapping).is_err());
        Ok(())
    }
}
