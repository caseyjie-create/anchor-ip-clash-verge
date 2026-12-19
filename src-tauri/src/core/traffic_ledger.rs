use crate::utils::dirs;
use chrono::Local;
use clash_verge_logging::{Type, logging};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::LazyLock;

const DEFAULT_MONTHLY_LIMIT_MB: u64 = 5120; // 5 GB default soft budget
const MAX_TRACKED_KEYS: usize = 200;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BucketBytes {
    pub upload: u64,
    pub download: u64,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TrafficBuckets {
    pub residential: BucketBytes,
    pub airport: BucketBytes,
    pub direct: BucketBytes,
    pub rejected_count: u64,
    #[serde(default)]
    pub by_group: HashMap<String, BucketBytes>,
    #[serde(default)]
    pub residential_domains: HashMap<String, u64>,
    #[serde(default)]
    pub residential_processes: HashMap<String, u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TrafficLedgerSnapshot {
    pub today: String,
    pub month: String,
    pub monthly_residential_limit_mb: u64,
    pub daily: TrafficBuckets,
    pub monthly: TrafficBuckets,
}

impl TrafficLedgerSnapshot {
    fn new_for(today: String, month: String) -> Self {
        Self {
            today,
            month,
            monthly_residential_limit_mb: DEFAULT_MONTHLY_LIMIT_MB,
            daily: TrafficBuckets::default(),
            monthly: TrafficBuckets::default(),
        }
    }

    fn rollover_if_needed(&mut self, today: &str, month: &str) {
        if self.today != today {
            self.today = today.to_owned();
            self.daily = TrafficBuckets::default();
        }
        if self.month != month {
            self.month = month.to_owned();
            self.monthly = TrafficBuckets::default();
        }
    }
}

#[derive(Debug, Clone, Default, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TrafficLedgerDelta {
    #[serde(default)]
    pub residential_up: u64,
    #[serde(default)]
    pub residential_down: u64,
    #[serde(default)]
    pub airport_up: u64,
    #[serde(default)]
    pub airport_down: u64,
    #[serde(default)]
    pub direct_up: u64,
    #[serde(default)]
    pub direct_down: u64,
    #[serde(default)]
    pub rejected_count: u64,
    #[serde(default)]
    pub by_group: HashMap<String, BucketBytes>,
    #[serde(default)]
    pub residential_domains: HashMap<String, u64>,
    #[serde(default)]
    pub residential_processes: HashMap<String, u64>,
}

fn trim_top_entries(map: &mut HashMap<String, u64>, max_len: usize) {
    if map.len() <= max_len {
        return;
    }
    let mut entries: Vec<(String, u64)> = map.drain().collect();
    entries.sort_by_key(|a| std::cmp::Reverse(a.1));
    entries.truncate(max_len);
    for (k, v) in entries {
        map.insert(k, v);
    }
}

fn apply_delta_to_buckets(buckets: &mut TrafficBuckets, delta: &TrafficLedgerDelta) {
    buckets.residential.upload = buckets.residential.upload.saturating_add(delta.residential_up);
    buckets.residential.download = buckets.residential.download.saturating_add(delta.residential_down);
    buckets.airport.upload = buckets.airport.upload.saturating_add(delta.airport_up);
    buckets.airport.download = buckets.airport.download.saturating_add(delta.airport_down);
    buckets.direct.upload = buckets.direct.upload.saturating_add(delta.direct_up);
    buckets.direct.download = buckets.direct.download.saturating_add(delta.direct_down);
    buckets.rejected_count = buckets.rejected_count.saturating_add(delta.rejected_count);

    for (group, bytes) in &delta.by_group {
        if group.is_empty() {
            continue;
        }
        let entry = buckets.by_group.entry(group.clone()).or_default();
        entry.upload = entry.upload.saturating_add(bytes.upload);
        entry.download = entry.download.saturating_add(bytes.download);
    }

    for (domain, bytes) in &delta.residential_domains {
        if domain.is_empty() || *bytes == 0 {
            continue;
        }
        let entry = buckets.residential_domains.entry(domain.clone()).or_insert(0);
        *entry = entry.saturating_add(*bytes);
    }
    trim_top_entries(&mut buckets.residential_domains, MAX_TRACKED_KEYS);

    for (proc_name, bytes) in &delta.residential_processes {
        if proc_name.is_empty() || *bytes == 0 {
            continue;
        }
        let entry = buckets.residential_processes.entry(proc_name.clone()).or_insert(0);
        *entry = entry.saturating_add(*bytes);
    }
    trim_top_entries(&mut buckets.residential_processes, MAX_TRACKED_KEYS);
}

fn current_dates() -> (String, String) {
    let now = Local::now();
    (now.format("%Y-%m-%d").to_string(), now.format("%Y-%m").to_string())
}

fn load_from_disk() -> TrafficLedgerSnapshot {
    let (today, month) = current_dates();
    let Ok(path) = dirs::traffic_ledger_path() else {
        return TrafficLedgerSnapshot::new_for(today, month);
    };
    let Ok(raw) = std::fs::read_to_string(&path) else {
        return TrafficLedgerSnapshot::new_for(today, month);
    };
    match serde_json::from_str::<TrafficLedgerSnapshot>(&raw) {
        Ok(mut snapshot) => {
            snapshot.rollover_if_needed(&today, &month);
            snapshot
        }
        Err(err) => {
            logging!(warn, Type::File, "failed to parse traffic_ledger.json: {err}");
            TrafficLedgerSnapshot::new_for(today, month)
        }
    }
}

static LEDGER: LazyLock<Mutex<TrafficLedgerSnapshot>> = LazyLock::new(|| Mutex::new(load_from_disk()));

async fn persist_snapshot(snapshot: TrafficLedgerSnapshot) {
    let Ok(path) = dirs::traffic_ledger_path() else {
        return;
    };
    if let Some(parent) = path.parent() {
        let _ = tokio::fs::create_dir_all(parent).await;
    }
    if let Ok(json) = serde_json::to_string_pretty(&snapshot)
        && let Err(err) = tokio::fs::write(&path, json).await
    {
        logging!(warn, Type::File, "failed to save traffic_ledger.json: {err}");
    }
}

pub fn get_snapshot() -> TrafficLedgerSnapshot {
    let (today, month) = current_dates();
    let mut guard = LEDGER.lock();
    guard.rollover_if_needed(&today, &month);
    guard.clone()
}

pub async fn record_delta(delta: TrafficLedgerDelta) -> TrafficLedgerSnapshot {
    let (today, month) = current_dates();
    let snapshot = {
        let mut guard = LEDGER.lock();
        guard.rollover_if_needed(&today, &month);
        apply_delta_to_buckets(&mut guard.daily, &delta);
        apply_delta_to_buckets(&mut guard.monthly, &delta);
        guard.clone()
    };
    persist_snapshot(snapshot.clone()).await;
    snapshot
}

pub async fn set_monthly_limit_mb(limit_mb: u64) -> TrafficLedgerSnapshot {
    let (today, month) = current_dates();
    let snapshot = {
        let mut guard = LEDGER.lock();
        guard.rollover_if_needed(&today, &month);
        guard.monthly_residential_limit_mb = limit_mb;
        guard.clone()
    };
    persist_snapshot(snapshot.clone()).await;
    snapshot
}

pub async fn reset_ledger(scope: &str) -> TrafficLedgerSnapshot {
    let (today, month) = current_dates();
    let snapshot = {
        let mut guard = LEDGER.lock();
        guard.rollover_if_needed(&today, &month);
        guard.daily = TrafficBuckets::default();
        if scope != "daily" {
            guard.monthly = TrafficBuckets::default();
        }
        guard.clone()
    };
    persist_snapshot(snapshot.clone()).await;
    snapshot
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn delta_accumulates_and_rolls_over_daily_independently() {
        let mut snap = TrafficLedgerSnapshot::new_for("2026-12-17".to_owned(), "2026-12".to_owned());
        let mut domains = HashMap::new();
        domains.insert("chatgpt.com".to_owned(), 1024);
        let delta = TrafficLedgerDelta {
            residential_up: 100,
            residential_down: 924,
            airport_down: 5000,
            direct_down: 2000,
            rejected_count: 3,
            residential_domains: domains,
            ..Default::default()
        };
        apply_delta_to_buckets(&mut snap.daily, &delta);
        apply_delta_to_buckets(&mut snap.monthly, &delta);

        assert_eq!(snap.daily.residential.download, 924);
        assert_eq!(snap.daily.rejected_count, 3);
        assert_eq!(snap.daily.residential_domains.get("chatgpt.com"), Some(&1024));

        // Next day within the same month clears daily but keeps monthly.
        snap.rollover_if_needed("2026-12-18", "2026-12");
        assert_eq!(snap.daily.residential.download, 0);
        assert_eq!(snap.monthly.residential.download, 924);
        assert_eq!(snap.monthly.airport.download, 5000);
    }
}
