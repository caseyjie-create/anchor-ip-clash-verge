use super::{FirstHopRegionSelection, eligible_first_hop};
use serde_yaml_ng::Value;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fmt::Write as _;
use std::sync::{LazyLock, RwLock};

pub(super) const PREFIX: &str = "AnchorIP_Auto_";

type Regions = BTreeMap<&'static str, (&'static str, Vec<&'static str>, Vec<&'static str>)>;
static REGIONS: LazyLock<Regions> = LazyLock::new(|| {
    let mut regions: Regions =
        serde_json::from_str(include_str!("../../../../src/assets/geo/regions.json")).expect("bundled region aliases");
    let cities: Vec<(&str, &str, &str, f64, f64)> =
        serde_json::from_str(include_str!("../../../../src/assets/geo/cities.json")).expect("bundled city list");
    let mut seen: HashSet<_> = regions
        .values()
        .flat_map(|(label, names, _)| std::iter::once(label).chain(names))
        .map(|name| name.to_lowercase())
        .collect();
    for (local, city, code, ..) in cities {
        let Some((_, names, _)) = regions.get_mut(code) else {
            continue;
        };
        for name in [local, city] {
            let valid = if name.is_ascii() {
                name.len() >= 4 && name.bytes().all(|c| c.is_ascii_alphabetic() || c == b' ')
            } else {
                name.chars().count() >= 2 && name.chars().all(|c| ('\u{3400}'..='\u{9fff}').contains(&c))
            };
            if valid && seen.insert(name.to_lowercase()) {
                names.push(name);
            }
        }
    }
    regions
});

pub fn validate_selection(region: Option<&str>, pool: Option<&[FirstHopRegionSelection]>) -> Result<(), &'static str> {
    if region.is_some_and(|code| !REGIONS.contains_key(code)) {
        return Err("未知的入口地区，请重新选择国家或地区");
    }
    let Some(pool) = pool else { return Ok(()) };
    if region.is_some() || pool.is_empty() {
        return Err("入口地区选择为空或冲突，请重新选择");
    }
    let mut regions = HashSet::new();
    let mut names = HashSet::new();
    for part in pool {
        if !REGIONS.contains_key(part.region.as_str()) || !regions.insert(&part.region) {
            return Err("入口地区未知或重复，请重新选择");
        }
        if part
            .nodes
            .iter()
            .any(|node| !eligible_first_hop(node) || node.contains(char::is_control) || !names.insert(node))
        {
            return Err("入口节点无效或重复，请重新勾选");
        }
    }
    Ok(())
}

fn flag(code: &str) -> String {
    code.bytes()
        .filter_map(|b| char::from_u32(0x1f1e6 + u32::from(b - b'A')))
        .collect()
}

fn literal(value: &str) -> String {
    value.replace('.', r"\.").replace('(', r"\(").replace(')', r"\)")
}

// Match the longest name, as the picker does. E.g. 印度 in 印度尼西亚 is not a second country.
fn guard_substrings(pattern: &mut String, name: &str, own: &[String]) {
    let token = name.to_lowercase();
    for parent in own {
        for (index, _) in parent.match_indices(&token) {
            let guard = if index == 0 {
                format!("(?!{})", literal(parent))
            } else {
                let (prefix, tail) = parent.split_at(index);
                format!("(?!(?<={}){})", literal(prefix), literal(tail))
            };
            pattern.insert_str(0, &guard);
        }
    }
}

static REGION_FILTER_CACHE: LazyLock<RwLock<HashMap<String, String>>> = LazyLock::new(|| RwLock::new(HashMap::new()));

fn region_filter(code: &str) -> String {
    if let Ok(cache) = REGION_FILTER_CACHE.read()
        && let Some(cached) = cache.get(code)
    {
        return cached.clone();
    }
    let computed = compute_region_filter(code);
    if let Ok(mut cache) = REGION_FILTER_CACHE.write() {
        cache.insert(code.to_owned(), computed.clone());
    }
    computed
}

fn compute_region_filter(code: &str) -> String {
    let (label, names, _) = &REGIONS[code];
    let own = std::iter::once(label)
        .chain(names)
        .map(|name| name.to_lowercase())
        .collect::<Vec<_>>();
    let (mut words, mut local, mut other_words, mut other_local) = (Vec::new(), Vec::new(), Vec::new(), Vec::new());
    for (&country, (title, aliases, tags)) in REGIONS.iter() {
        let (word_list, local_list) = if code == country {
            (&mut words, &mut local)
        } else {
            (&mut other_words, &mut other_local)
        };
        for &name in std::iter::once(&country)
            .chain(tags)
            .chain(std::iter::once(title))
            .chain(aliases)
        {
            // Common airport/protocol abbreviations (LA=Los Angeles, SS=Shadowsocks, WS=WebSocket,
            // CF=Cloudflare, TV/IO/AI/ME/IN/ID) must not be treated as conflicting foreign country codes.
            if country != code && matches!(name, "LA" | "SS" | "WS" | "CF" | "TV" | "IO" | "AI" | "ME" | "TO") {
                continue;
            }
            let mut pattern = match name {
                "CN" => "CN(?!2)".to_owned(),
                "TV" => continue,
                "NO" => r"NO(?![.\s]*(?:\d|ping|proxy|delay|available))".to_owned(),
                _ => literal(name),
            };
            if country != code {
                guard_substrings(&mut pattern, name, &own);
            }
            if name.starts_with(|c: char| c.is_ascii_alphabetic()) {
                word_list.push(pattern);
            } else {
                local_list.push(pattern);
            }
        }
    }
    let flag = flag(code);
    let pattern = |local: Vec<String>, words: Vec<String>| {
        format!(r"{}|(?<![a-z])(?:{})(?![a-z])", local.join("|"), words.join("|"))
    };
    let conflicts = pattern(other_local, other_words);
    let matches = pattern(local, words);
    let accepted = match code {
        "US" => "🇺🇸|🇺🇲",
        "TW" => "🇹🇼|🇨🇳",
        _ => &flag,
    };
    let positive = match code {
        "US" => format!(".*(?:{accepted})"),
        "TW" => "(?!.*🇨🇳).*🇹🇼".to_owned(),
        _ => format!(".*{flag}"),
    };
    format!(r"(?=(?:{positive}|.*(?:{matches})))(?!.*(?:(?!(?:{accepted}))[🇦-🇿]{{2}}|{conflicts}))")
}

fn exact_node(name: &str) -> String {
    // Mihomo splits filters at backticks before parsing regular expressions.
    let mut literal = String::new();
    for c in name.chars() {
        if c.is_ascii_punctuation() {
            write!(literal, r"\x{:02x}", u32::from(c)).expect("writing to String");
        } else {
            literal.push(c);
        }
    }
    literal
}

fn pool_filter(pool: &[FirstHopRegionSelection]) -> String {
    pool.iter()
        .map(|part| {
            if part.nodes.is_empty() {
                return region_filter(&part.region);
            }
            // Exact node names were already validated and chosen by the user; avoid duplicating
            // the full 220-region conflict alternation for every explicit node bucket.
            let names = part
                .nodes
                .iter()
                .map(|name| exact_node(name))
                .collect::<Vec<_>>()
                .join("|");
            format!(r"(?=(?-i:{names})\z)")
        })
        .collect::<Vec<_>>()
        .join("|")
}

const INFO: &str = r"套餐(?:到期|重置|剩余|有效|流量)|订阅(?:获取|更新|到期|地址|链接)|剩余流量|流量(?:剩余|重置|用尽|已用)|到期(?:时间|日期)|官网地址|traffic\s*(?:left|reset)|expire[sd]?\s*[:：]";
const DOMAIN_SPAM: &str = r"[a-z0-9_-]+\.(?:com|net|org|io|cc|cn|me|xyz|top|vip|site|app|dev|club|info|shop|link|live|pro)\b";

#[derive(Default)]
pub(super) struct Groups(BTreeMap<String, Value>);

impl Groups {
    pub(super) fn register(
        &mut self,
        id: &str,
        region: Option<&str>,
        pool: Option<&[FirstHopRegionSelection]>,
    ) -> Option<String> {
        if validate_selection(region, pool).is_err() {
            return Some("REJECT".into());
        }
        let name = if pool.is_some() {
            let mut name = format!("{PREFIX}Pool_");
            for byte in id.bytes() {
                write!(name, "{byte:02x}").expect("writing to String");
            }
            name
        } else {
            format!("{PREFIX}{}", region?)
        };
        self.0.entry(name.clone()).or_insert_with(|| {
            let include = match pool {
                Some(parts) => pool_filter(parts),
                None => region_filter(region.expect("single region")),
            };
            // Exclusions belong in the positive filter. Mihomo can probe a proxy before applying exclude-filter.
            let filter = format!(
                r"(?i)^(?!AnchorIP_|US_VPS_Jump|Residential_ISP|\s)(?!.*(?:\s\z|://|{DOMAIN_SPAM}|{INFO}))(?:{include}).+"
            );
            let group = serde_json::json!({
                "name": name,
                "type": "url-test",
                "include-all": true,
                "filter": filter,
                "exclude-type": "Direct|Reject|RejectDrop|Pass|Compatible|Dns|Rematch",
                "empty-fallback": "REJECT",
                "url": "https://www.gstatic.com/generate_204",
                "expected-status": "204",
                "interval": 60,
                "timeout": 4000,
                "tolerance": 10,
                "max-failed-times": 2,
                "lazy": false,
                "hidden": true
            });
            serde_yaml_ng::to_value(group).expect("region policy contains only scalar values")
        });
        Some(name)
    }

    pub(super) fn into_values(self) -> impl Iterator<Item = Value> {
        self.0.into_values()
    }
}
