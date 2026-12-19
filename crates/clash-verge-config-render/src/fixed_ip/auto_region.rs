use serde_yaml_ng::Value;
use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::sync::LazyLock;

pub(super) const PREFIX: &str = "AnchorIP_Auto_";

type Regions = BTreeMap<&'static str, (&'static str, Vec<&'static str>, Vec<&'static str>)>;
static REGIONS: LazyLock<Regions> = LazyLock::new(|| {
    let mut regions: Regions =
        serde_json::from_str(include_str!("../../../../src/assets/geo/regions.json")).expect("bundled region aliases");
    let cities: Vec<(&str, &str, &str, f64, f64)> =
        serde_json::from_str(include_str!("../../../../src/assets/geo/cities.json")).expect("bundled city list");
    let mut seen = HashSet::new();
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

pub fn supported(code: &str) -> bool {
    REGIONS.contains_key(code)
}

pub(super) fn target(code: &str) -> String {
    if supported(code) {
        format!("{PREFIX}{code}")
    } else {
        "REJECT".to_owned()
    }
}

fn filter(code: &str) -> String {
    let (label, names, tags) = &REGIONS[code];
    let token = |country: &str| match country {
        "CN" => "CN(?!2)".to_owned(),
        "TV" => "(?!)".to_owned(),
        "NO" => r"NO(?!\s+(?:ping|proxy|delay|available))".to_owned(),
        _ => country.to_owned(),
    };
    let mut words = vec![token(code)];
    let mut local = vec![label.to_string()];
    for name in names.iter().chain(tags) {
        if name.starts_with(|c: char| c.is_ascii_alphabetic()) {
            words.push(name.replace('(', r"\(").replace(')', r"\)"));
        } else {
            local.push(if *name == "中国" {
                "中国(?!香港|澳门|澳門|台湾|台灣|臺灣)".to_owned()
            } else {
                name.to_string()
            });
        }
    }
    let flag: String = code
        .bytes()
        .filter_map(|b| char::from_u32(0x1f1e6 + u32::from(b - b'A')))
        .collect();
    let mut other_labels = Vec::new();
    let mut other_codes = Vec::new();
    for (&other, (other_label, _, airports)) in REGIONS.iter() {
        if other != code && !airports.is_empty() {
            if !label.contains(other_label) {
                other_labels.push(*other_label);
            }
            other_codes.push(token(other));
        }
    }
    let conflicts = format!(
        r"{}|(?<![a-z])(?:{})(?![a-z])",
        other_labels.join("|"),
        other_codes.join("|")
    );
    let words = words.join("|");
    let local = local.join("|");
    // Exclusions must run in the positive filter too. Mihomo can probe an excluded proxy before removing it.
    format!(
        r"(?i)^(?!AnchorIP_|US_VPS_Jump|Residential_ISP)(?!.*(?:://|[a-z0-9_-]+\.[a-z]{{2,}}\b))(?:[^🇦-🇿]*{flag}|(?!.*(?:[🇦-🇿]{{2}}|{conflicts})).*(?:{local}|(?<![a-z])(?:{words})(?![a-z])))"
    )
}

pub(super) fn groups<'a>(targets: impl Iterator<Item = &'a str>) -> Vec<Value> {
    targets
        .filter_map(|target| target.strip_prefix(PREFIX))
        .filter(|code| supported(code))
        .collect::<BTreeSet<_>>()
        .into_iter()
        .map(|code| {
            let group = serde_json::json!({
                "name": target(code),
                "type": "url-test",
                "include-all": true,
                "filter": filter(code),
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
        })
        .collect()
}
