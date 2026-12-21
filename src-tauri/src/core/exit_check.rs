use anyhow::{Result, bail};
use std::net::IpAddr;
use std::time::{Duration, Instant};

const INFO: &str = "https://ipinfo.io/json";
const SECOND: &str = "https://api.ip.sb/ip";
const IPV4: &str = "https://api.ipify.org";
const IPV6: &str = "https://api6.ipify.org";

pub(crate) fn public_ip(raw: &str) -> Option<IpAddr> {
    let ip = raw.trim().parse::<IpAddr>().ok()?.to_canonical();
    let public = match ip {
        IpAddr::V4(v) => {
            !v.is_private()
                && !v.is_link_local()
                && !v.is_loopback()
                && !v.is_documentation()
                && !v.is_broadcast()
                && !matches!(
                    v.octets(),
                    [0 | 224..=255, ..] | [100, 64..=127, ..] | [198, 18..=19, ..] | [192, 0, 0, _]
                )
        }
        IpAddr::V6(v) => {
            matches!(v.segments()[0], 0x2000..=0x3fff)
                && !matches!(v.segments(), [0x2001, 0xdb8 | 2, ..] | [0x3fff, 0..=0x0fff, ..])
        }
    };
    public.then_some(ip)
}

pub(crate) struct Reading {
    pub ip: IpAddr,
    pub location: Option<String>,
    pub source: &'static str,
    pub latency_ms: u32,
}

pub(crate) fn client(proxy: reqwest::Proxy) -> reqwest::Result<reqwest::Client> {
    reqwest::Client::builder()
        .proxy(proxy)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(8))
        .user_agent(concat!("AnchorIP/", env!("CARGO_PKG_VERSION")))
        .build()
}

fn parse(body: &str, family: Option<u8>) -> Option<(IpAddr, Option<String>)> {
    let json = serde_json::from_str::<serde_json::Value>(body).ok();
    let ip = public_ip(json.as_ref().and_then(|v| v.get("ip")?.as_str()).unwrap_or(body))?;
    if family.is_some_and(|f| f != if ip.is_ipv4() { 4 } else { 6 }) {
        return None;
    }
    let location = json.and_then(|value| {
        let names = ["country", "city"]
            .into_iter()
            .filter_map(|field| value.get(field)?.as_str().map(str::trim))
            .filter(|s| !s.is_empty() && s.len() <= 100)
            .collect::<Vec<_>>();
        (!names.is_empty()).then(|| names.join(" · "))
    });
    Some((ip, location))
}

async fn read(client: &reqwest::Client, source: &'static str, family: Option<u8>) -> Option<Reading> {
    let start = Instant::now();
    let response = client.get(source).send().await.ok()?;
    if !response.status().is_success() {
        return None;
    }
    let (ip, location) = parse(&response.text().await.ok()?, family)?;
    Some(Reading {
        ip,
        location,
        source,
        latency_ms: u32::try_from(start.elapsed().as_millis()).unwrap_or(u32::MAX),
    })
}

pub(crate) fn agree(ip: IpAddr, other: Option<IpAddr>) -> Result<bool> {
    match other {
        Some(value) if value != ip => bail!("两个查询服务返回不同的公网 IP，请检查出口是否轮换或分别实测 IPv4、IPv6"),
        Some(_) => Ok(true),
        None => Ok(false),
    }
}

pub(crate) async fn witness(client: &reqwest::Client) -> Option<Reading> {
    if let Some(result) = read(client, SECOND, None).await {
        return Some(result);
    }
    read(client, IPV4, None).await
}

pub(crate) async fn measure(
    proxy: reqwest::Proxy,
    alternate: Option<reqwest::Proxy>,
    family: Option<u8>,
) -> Result<(Reading, bool)> {
    let alternate = alternate.map(client).transpose()?;
    let client = client(proxy)?;
    if let Some(family) = family {
        let endpoint = match family {
            4 => IPV4,
            6 => IPV6,
            _ => bail!("仅支持 IPv4 和 IPv6"),
        };
        let reading = read(&client, endpoint, Some(family))
            .await
            .ok_or_else(|| anyhow::anyhow!("未能取得指定 IP 协议的公网地址"))?;
        if let Some(other) = alternate {
            let other = read(&other, endpoint, Some(family))
                .await
                .ok_or_else(|| anyhow::anyhow!("无法核实独立端口"))?;
            agree(reading.ip, Some(other.ip))?;
        }
        return Ok((reading, false));
    }
    if let Some(other) = alternate {
        let (first, second) = tokio::join!(read(&client, INFO, None), read(&other, SECOND, None));
        let mut first = match first {
            Some(value) => value,
            None => read(&client, IPV4, None)
                .await
                .ok_or_else(|| anyhow::anyhow!("独立端口未取得有效公网 IP"))?,
        };
        // Always cross-check through the authenticated witness route so a hijacked local port
        // cannot pass unchecked even when the primary client fell back to IPV4.
        let second = if let Some(value) = second {
            value
        } else {
            let prefer_info = first.location.is_none();
            let first_try = if prefer_info { INFO } else { IPV4 };
            let second_try = if prefer_info { IPV4 } else { INFO };
            match read(&other, first_try, None).await {
                Some(v) => v,
                None => read(&other, second_try, None)
                    .await
                    .ok_or_else(|| {
                        anyhow::anyhow!("无法通过认证路由核实独立端口，请检查本地端口是否被其他程序占用")
                    })?,
            }
        };
        let confirmed = agree(first.ip, Some(second.ip))?;
        if first.location.is_none() {
            first.location = second.location;
        }
        return Ok((first, confirmed));
    }
    let (first, second) = tokio::join!(read(&client, INFO, None), read(&client, SECOND, None));
    let (mut first, second) = match (first, second) {
        (Some(a), Some(b)) => (a, Some(b)),
        (Some(a), None) | (None, Some(a)) => {
            let fallback_url = if a.ip.is_ipv6() { IPV6 } else { IPV4 };
            (a, read(&client, fallback_url, None).await)
        }
        (None, None) => (
            read(&client, IPV4, None)
                .await
                .ok_or_else(|| anyhow::anyhow!("所选路径未取得有效公网 IP"))?,
            None,
        ),
    };
    let confirmed = agree(first.ip, second.as_ref().map(|v| v.ip))?;
    if first.location.is_none() {
        first.location = second.and_then(|v| v.location);
    }
    Ok((first, confirmed))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_confirm_consistent_public_readings() -> Result<()> {
        for raw in [
            "",
            "127.0.0.1",
            "10.2.3.4",
            "169.254.1.3",
            "100.64.0.2",
            "192.0.2.4",
            "::ffff:192.168.1.1",
            "fe80::1",
            "fc01::2",
            "2001:db8::1",
        ] {
            assert!(parse(raw, None).is_none());
        }
        let ip = public_ip("8.8.8.8").unwrap();
        assert!(!agree(ip, None)?);
        assert!(agree(ip, public_ip("::ffff:8.8.8.8"))?);
        assert!(agree(ip, public_ip("1.1.1.1")).is_err());
        assert!(parse("::ffff:8.8.8.8", Some(6)).is_none());
        assert!(parse("2606:4700:4700::1111", Some(4)).is_none());
        assert!(parse("2606:4700:4700::1111", Some(6)).is_some());
        assert_eq!(
            parse(r#"{"ip":"8.8.8.8","country":"US","city":"Atlanta"}"#, None),
            Some((ip, Some("US · Atlanta".to_owned())))
        );
        Ok(())
    }
}
