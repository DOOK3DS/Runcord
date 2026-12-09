//! Runcord Performance Core
//! SPDX-License-Identifier: GPL-3.0-or-later
//!
//! Native metrics engine for the Runcord Performance Core.
//!
//! The engine is called at a low frequency (one sample every few seconds), so
//! N-API overhead is irrelevant here. The value of doing this in Rust is to keep
//! large ring buffers, sorting, percentiles and regression out of the renderer
//! heap and off the UI thread, and to read OS-level process metrics (CPU,
//! memory, disk I/O) that Electron does not expose.
//!
//! Safety model: this module never touches Discord features, settings, network
//! or files. It only classifies metrics and proposes allow-listed, reversible
//! actions. Every action is validated by the caller and reverted when it does
//! not produce a measurable gain.

use std::collections::{HashMap, VecDeque};

use napi_derive::napi;
use serde_json::{json, Map, Value};
use sysinfo::{Pid, ProcessesToUpdate, System};

/// ~10 minutes of history at a 2 s sampling interval.
const MAX_SAMPLES: usize = 300;
/// How many points are exported to the UI.
const EXPORT_SAMPLES: usize = 60;
const MAX_ACTIONS: usize = 40;
/// Minimum samples needed before trusting a heap trend.
const MIN_TREND_SAMPLES: usize = 15;

#[derive(Clone, Copy, Default)]
struct Sample {
    t_ms: f64,
    cpu: f64,
    heap: f64,
    heap_limit: f64,
    dom: f64,
    fps: f64,
    cache_mb: f64,
    cache_entries: f64,
}

#[derive(Clone)]
struct ActionRecord {
    id: String,
    kind: String,
    target: String,
    ts: f64,
    reason: String,
    expected_gain: f64,
    before_heap: f64,
    after_heap: Option<f64>,
    gain_pct: Option<f64>,
    verdict: String,
}

#[derive(Clone)]
struct Pending {
    kind: String,
    before_heap: f64,
    before_cache_mb: f64,
    started_at_s: f64,
}

struct Config {
    min_action_gap_s: f64,
    trim_cooldown_s: f64,
    gc_cooldown_s: f64,
    throttle_cooldown_s: f64,
    leak_slope_mb_per_min: f64,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            min_action_gap_s: 90.0,
            trim_cooldown_s: 300.0,
            gc_cooldown_s: 180.0,
            throttle_cooldown_s: 180.0,
            leak_slope_mb_per_min: 1.5,
        }
    }
}

fn num(v: &Value, key: &str) -> f64 {
    v.get(key).and_then(Value::as_f64).unwrap_or(0.0)
}

fn num_at(v: &Value, path: &[&str]) -> f64 {
    let mut cur = v;
    for key in path {
        match cur.get(*key) {
            Some(next) => cur = next,
            None => return 0.0,
        }
    }
    cur.as_f64().unwrap_or(0.0)
}

/// Least squares slope and coefficient of determination.
fn linreg(xs: &[f64], ys: &[f64]) -> (f64, f64) {
    let n = xs.len() as f64;
    if xs.len() < 3 || xs.len() != ys.len() {
        return (0.0, 0.0);
    }

    let mx = xs.iter().sum::<f64>() / n;
    let my = ys.iter().sum::<f64>() / n;

    let mut sxx = 0.0;
    let mut sxy = 0.0;
    let mut syy = 0.0;
    for i in 0..xs.len() {
        let dx = xs[i] - mx;
        let dy = ys[i] - my;
        sxx += dx * dx;
        sxy += dx * dy;
        syy += dy * dy;
    }

    if sxx == 0.0 {
        return (0.0, 0.0);
    }

    let slope = sxy / sxx;
    let r2 = if syy == 0.0 { 0.0 } else { (sxy * sxy) / (sxx * syy) };
    (slope, r2)
}

fn percentile(sorted: &[f64], p: f64) -> f64 {
    if sorted.is_empty() {
        return 0.0;
    }
    let idx = ((sorted.len() - 1) as f64 * p).round() as usize;
    sorted[idx]
}

fn stats(values: &[f64]) -> Value {
    if values.is_empty() {
        return json!({ "p50": 0.0, "p95": 0.0, "min": 0.0, "max": 0.0, "avg": 0.0, "samples": 0 });
    }

    let mut sorted = values.to_vec();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let avg = sorted.iter().sum::<f64>() / sorted.len() as f64;

    json!({
        "p50": round2(percentile(&sorted, 0.5)),
        "p95": round2(percentile(&sorted, 0.95)),
        "min": round2(sorted[0]),
        "max": round2(sorted[sorted.len() - 1]),
        "avg": round2(avg),
        "samples": sorted.len(),
    })
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

fn severity_name(sev: u8) -> &'static str {
    match sev {
        0 => "normal",
        1 => "elevated",
        _ => "critical",
    }
}

/// Runcord Performance Core engine. One instance lives in the Electron main
/// process for the whole session.
#[napi]
pub struct PerfEngine {
    config: Config,
    samples: VecDeque<Sample>,
    cpu_ewma: f64,
    heap_ewma: f64,
    last_ts: f64,
    last_action_at: f64,
    cooldowns: HashMap<String, f64>,
    ineffective: HashMap<String, u32>,
    actions: VecDeque<ActionRecord>,
    pending: HashMap<String, Pending>,
    next_id: u64,
    sys: System,
    sys_mem_total_mb: f64,
    sys_mem_avail_mb: f64,
    os: Map<String, Value>,
    last_snapshot: Value,
}

#[napi]
impl PerfEngine {
    #[napi(constructor)]
    pub fn new(config: Option<Value>) -> Self {
        let mut cfg = Config::default();
        if let Some(c) = config.as_ref() {
            let gap = num(c, "minActionGapS");
            if gap > 0.0 {
                cfg.min_action_gap_s = gap;
            }
            let trim = num(c, "trimCooldownS");
            if trim > 0.0 {
                cfg.trim_cooldown_s = trim;
            }
            let gc = num(c, "gcCooldownS");
            if gc > 0.0 {
                cfg.gc_cooldown_s = gc;
            }
            let throttle = num(c, "throttleCooldownS");
            if throttle > 0.0 {
                cfg.throttle_cooldown_s = throttle;
            }
            let leak = num(c, "leakSlopeMBPerMin");
            if leak > 0.0 {
                cfg.leak_slope_mb_per_min = leak;
            }
        }

        Self {
            config: cfg,
            samples: VecDeque::with_capacity(MAX_SAMPLES),
            cpu_ewma: 0.0,
            heap_ewma: 0.0,
            last_ts: 0.0,
            last_action_at: 0.0,
            cooldowns: HashMap::new(),
            ineffective: HashMap::new(),
            actions: VecDeque::new(),
            pending: HashMap::new(),
            next_id: 1,
            sys: System::new(),
            sys_mem_total_mb: 0.0,
            sys_mem_avail_mb: 0.0,
            os: Map::new(),
            last_snapshot: Value::Null,
        }
    }

    /// Refreshes OS-level metrics for the given PIDs. Called by the main process
    /// once per tick, before `ingest`.
    #[napi]
    pub fn sample_os(&mut self, pids: Vec<u32>) -> Value {
        self.sys.refresh_memory();
        self.sys_mem_total_mb = self.sys.total_memory() as f64 / 1_048_576.0;
        self.sys_mem_avail_mb = self.sys.available_memory() as f64 / 1_048_576.0;

        let sys_pids: Vec<Pid> = pids.iter().map(|p| Pid::from_u32(*p)).collect();
        if !sys_pids.is_empty() {
            self.sys
                .refresh_processes(ProcessesToUpdate::Some(&sys_pids), true);
        }

        let mut map = Map::new();
        for &pid in &pids {
            let Some(proc) = self.sys.process(Pid::from_u32(pid)) else {
                continue;
            };
            let disk = proc.disk_usage();
            map.insert(
                pid.to_string(),
                json!({
                    "cpu": round2(proc.cpu_usage() as f64),
                    "memMB": round2(proc.memory() as f64 / 1_048_576.0),
                    "readBytes": disk.total_read_bytes,
                    "writtenBytes": disk.total_written_bytes,
                    "threads": proc.tasks().map(|t| t.len()).unwrap_or(0),
                }),
            );
        }

        self.os = map.clone();

        json!({
            "processes": Value::Object(map),
            "memTotalMB": round2(self.sys_mem_total_mb),
            "memAvailableMB": round2(self.sys_mem_avail_mb),
        })
    }

    /// Ingests one renderer/main snapshot and returns the analysis for this tick.
    #[napi]
    pub fn ingest(&mut self, snapshot: Value) -> Value {
        let ts = num(&snapshot, "ts").max(self.last_ts);
        let heap = num_at(&snapshot, &["renderer", "heapUsedMB"]);
        let heap_limit = num_at(&snapshot, &["renderer", "heapLimitMB"]);
        let fps = num_at(&snapshot, &["renderer", "fps"]);
        let dom = num_at(&snapshot, &["renderer", "domNodes"]);

        let mut cpu = num(&snapshot, "cpuTotalPct");
        if cpu <= 0.0 {
            let mut sum = 0.0;
            if let Some(list) = snapshot.get("processes").and_then(Value::as_array) {
                for p in list {
                    sum += num(p, "cpu");
                }
            }
            let cores = num(&snapshot, "cpuCores").max(1.0);
            cpu = sum / cores;
        }

        let mut cache_entries = 0.0;
        let mut cache_bytes = 0.0;
        if let Some(list) = snapshot.get("caches").and_then(Value::as_array) {
            for c in list {
                cache_entries += num(c, "entries");
                cache_bytes += num(c, "bytes");
            }
        }
        let cache_mb = cache_bytes / 1_048_576.0;

        let sample = Sample {
            t_ms: ts,
            cpu,
            heap,
            heap_limit,
            dom,
            fps,
            cache_mb,
            cache_entries,
        };

        if self.samples.len() >= MAX_SAMPLES {
            self.samples.pop_front();
        }
        self.samples.push_back(sample);

        // Exponentially weighted moving averages (alpha 0.3).
        self.cpu_ewma = if self.cpu_ewma == 0.0 { cpu } else { self.cpu_ewma * 0.7 + cpu * 0.3 };
        self.heap_ewma = if self.heap_ewma == 0.0 { heap } else { self.heap_ewma * 0.7 + heap * 0.3 };
        self.last_ts = ts;

        let (slope, r2) = self.heap_trend();
        let leak = self.samples.len() >= MIN_TREND_SAMPLES
            && slope > self.config.leak_slope_mb_per_min
            && r2 > 0.5;

        let heap_ratio = if heap_limit > 0.0 { heap / heap_limit } else { 0.0 };
        let fps_active = fps > 0.0;

        let mut findings: Vec<Value> = Vec::new();
        let mut sev: u8 = 0;

        if leak {
            let s = if slope > self.config.leak_slope_mb_per_min * 2.0 { 2 } else { 1 };
            sev = sev.max(s);
            findings.push(json!({
                "kind": "heap-growth",
                "severity": severity_name(s),
                "value": round2(slope),
                "detail": format!("heap grows {:.1} MB/min (r2 {:.2})", slope, r2),
            }));
        }

        if heap_ratio > 0.0 {
            let s = if heap_ratio >= 0.9 { 2 } else if heap_ratio >= 0.75 { 1 } else { 0 };
            if s > 0 {
                sev = sev.max(s);
                findings.push(json!({
                    "kind": "heap-pressure",
                    "severity": severity_name(s),
                    "value": round2(heap_ratio * 100.0),
                    "detail": format!("renderer heap at {:.0}% of limit", heap_ratio * 100.0),
                }));
            }
        }

        if self.cpu_ewma >= 25.0 {
            let s = if self.cpu_ewma >= 50.0 { 2 } else { 1 };
            sev = sev.max(s);
            findings.push(json!({
                "kind": "cpu-load",
                "severity": severity_name(s),
                "value": round2(self.cpu_ewma),
                "detail": format!("Discord CPU at {:.0}% of all cores", self.cpu_ewma),
            }));
        }

        if fps_active && fps < 45.0 {
            let s = if fps < 30.0 { 2 } else { 1 };
            sev = sev.max(s);
            findings.push(json!({
                "kind": "low-fps",
                "severity": severity_name(s),
                "value": round2(fps),
                "detail": format!("UI at {:.0} fps", fps),
            }));
        }

        let now_s = ts / 1000.0;
        self.pending.retain(|_, p| now_s - p.started_at_s < 600.0);
        let mut actions: Vec<Value> = Vec::new();

        // A global gap prevents the engine from acting every tick.
        let gap_ok = self.last_action_at == 0.0
            || now_s - self.last_action_at >= self.config.min_action_gap_s
            || sev >= 2;

        if gap_ok {
            if (leak || heap_ratio >= 0.75) && (cache_mb >= 2.0 || cache_entries >= 1500.0) {
                let expected = (cache_mb * 0.6).max(1.0);
                if let Some(a) = self.make_action(
                    "trim-caches",
                    "renderer",
                    format!(
                        "heap trend {:.1} MB/min at {:.1} MB cache",
                        slope, cache_mb
                    ),
                    json!({ "keepEntriesPerCache": 200, "maxCaches": 12 }),
                    expected,
                    now_s,
                    heap,
                    cache_mb,
                ) {
                    actions.push(a);
                }
            }

            if heap_ratio >= 0.9 {
                if let Some(a) = self.make_action(
                    "gc-hint",
                    "renderer",
                    "renderer heap above 90% of its limit".to_string(),
                    json!({}),
                    4.0,
                    now_s,
                    heap,
                    cache_mb,
                ) {
                    actions.push(a);
                }
            }

            if self.cpu_ewma >= 50.0 {
                if let Some(a) = self.make_action(
                    "throttle-sampling",
                    "main",
                    format!("sustained CPU load at {:.0}%", self.cpu_ewma),
                    json!({ "intervalMs": 5000 }),
                    0.0,
                    now_s,
                    heap,
                    cache_mb,
                ) {
                    actions.push(a);
                }
            }

            if actions.len() > 2 {
                actions.truncate(2);
            }
        }

        self.last_snapshot = snapshot;

        json!({
            "severity": severity_name(sev),
            "findings": findings,
            "actions": actions,
            "metrics": {
                "cpu": round2(cpu),
                "heapMB": round2(heap),
                "heapLimitMB": round2(heap_limit),
                "fps": round2(fps),
                "domNodes": round2(dom),
                "cacheMB": round2(cache_mb),
                "cacheEntries": cache_entries,
            },
            "trends": {
                "cpuEwma": round2(self.cpu_ewma),
                "heapEWMA": round2(self.heap_ewma),
                "heapSlopeMBPerMin": round2(slope),
                "heapTrendR2": round2(r2),
                "samples": self.samples.len(),
            },
        })
    }

    /// Registers the measured result of an applied action. Returns whether the
    /// action produced a measurable gain. Ineffective actions get exponentially
    /// longer cooldowns so the engine stops trying them.
    #[napi]
    pub fn record_outcome(&mut self, action_id: String, after: Value) -> Value {
        let Some(p) = self.pending.remove(&action_id) else {
            return json!({ "ok": false, "error": "unknown-action" });
        };

        let after_heap = num(&after, "heapUsedMB");
        let after_cache = num(&after, "cacheMB");

        let gain_pct = if p.before_heap > 0.0 && after_heap > 0.0 {
            (p.before_heap - after_heap) / p.before_heap * 100.0
        } else {
            0.0
        };
        let effective = gain_pct >= 0.5;

        if effective {
            self.ineffective.remove(&p.kind);
        } else {
            let count = self.ineffective.entry(p.kind.clone()).or_insert(0);
            *count = (*count + 1).min(4);
            // The cooldown was already set when the action fired; extend it now
            // that we know it did not help, using the updated strike count.
            let now_s = self.last_ts / 1000.0;
            let until = now_s + self.cooldown_for(&p.kind);
            self.cooldowns.insert(p.kind.clone(), until);
        }

        if let Some(record) = self.actions.iter_mut().rev().find(|a| a.id == action_id) {
            record.after_heap = Some(round2(after_heap));
            record.gain_pct = Some(round2(gain_pct));
            record.verdict = if effective { "effective" } else { "ineffective" }.to_string();
        }

        json!({
            "ok": true,
            "kind": p.kind,
            "gainPct": round2(gain_pct),
            "heapBeforeMB": round2(p.before_heap),
            "heapAfterMB": round2(after_heap),
            "cacheBeforeMB": round2(p.before_cache_mb),
            "cacheAfterMB": round2(after_cache),
            "effective": effective,
        })
    }

    /// Aggregated report for the UI and for logs.
    #[napi]
    pub fn report(&self) -> Value {
        let cpus: Vec<f64> = self.samples.iter().map(|s| s.cpu).collect();
        let heaps: Vec<f64> = self.samples.iter().map(|s| s.heap).collect();
        let fpss: Vec<f64> = self
            .samples
            .iter()
            .map(|s| s.fps)
            .filter(|f| *f > 0.0)
            .collect();
        let doms: Vec<f64> = self.samples.iter().map(|s| s.dom).collect();

        let (slope, r2) = self.heap_trend();
        let leak = self.samples.len() >= MIN_TREND_SAMPLES
            && slope > self.config.leak_slope_mb_per_min
            && r2 > 0.5;

        let history: Vec<Value> = self
            .samples
            .iter()
            .rev()
            .take(EXPORT_SAMPLES)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .map(|s| {
                json!({
                    "t": s.t_ms,
                    "cpu": round2(s.cpu),
                    "heapMB": round2(s.heap),
                    "heapLimitMB": round2(s.heap_limit),
                    "fps": round2(s.fps),
                    "domNodes": round2(s.dom),
                    "cacheMB": round2(s.cache_mb),
                    "cacheEntries": s.cache_entries,
                })
            })
            .collect();

        let actions: Vec<Value> = self
            .actions
            .iter()
            .rev()
            .take(20)
            .map(|a| {
                json!({
                    "id": a.id,
                    "kind": a.kind,
                    "target": a.target,
                    "ts": a.ts,
                    "reason": a.reason,
                    "expectedGainMB": round2(a.expected_gain),
                    "heapBeforeMB": round2(a.before_heap),
                    "heapAfterMB": a.after_heap,
                    "gainPct": a.gain_pct,
                    "verdict": a.verdict,
                })
            })
            .collect();

        json!({
            "version": env!("CARGO_PKG_VERSION"),
            "cpuStats": stats(&cpus),
            "heapStats": stats(&heaps),
            "fpsStats": stats(&fpss),
            "domStats": stats(&doms),
            "leak": {
                "detected": leak,
                "slopeMBPerMin": round2(slope),
                "r2": round2(r2),
                "windowSamples": self.samples.len().min(120),
            },
            "system": {
                "memTotalMB": round2(self.sys_mem_total_mb),
                "memAvailableMB": round2(self.sys_mem_avail_mb),
            },
            "os": Value::Object(self.os.clone()),
            "topCaches": self.rank_caches(),
            "topPlugins": self.rank_plugins(),
            "processes": self
                .last_snapshot
                .get("processes")
                .cloned()
                .unwrap_or_else(|| Value::Array(Vec::new())),
            "actions": actions,
            "ineffective": json!(self.ineffective),
            "history": history,
        })
    }

    /// Detects a monotonic heap drift. Exposed for tests/diagnostics.
    #[napi]
    pub fn heap_trend_report(&self) -> Value {
        let (slope, r2) = self.heap_trend();
        json!({ "slopeMBPerMin": round2(slope), "r2": round2(r2), "samples": self.samples.len() })
    }
}

impl PerfEngine {
    fn heap_trend(&self) -> (f64, f64) {
        let window: Vec<&Sample> = self.samples.iter().rev().take(120).collect();
        if window.len() < MIN_TREND_SAMPLES {
            return (0.0, 0.0);
        }
        let xs: Vec<f64> = window.iter().map(|s| s.t_ms / 60_000.0).collect();
        let ys: Vec<f64> = window.iter().map(|s| s.heap).collect();
        linreg(&xs, &ys)
    }

    fn cooldown_for(&self, kind: &str) -> f64 {
        let base = match kind {
            "trim-caches" => self.config.trim_cooldown_s,
            "gc-hint" => self.config.gc_cooldown_s,
            "throttle-sampling" => self.config.throttle_cooldown_s,
            _ => 300.0,
        };
        let strikes = *self.ineffective.get(kind).unwrap_or(&0);
        base * 2f64.powi(strikes as i32)
    }

    fn make_action(
        &mut self,
        kind: &str,
        target: &str,
        reason: String,
        params: Value,
        expected_gain: f64,
        now_s: f64,
        before_heap: f64,
        before_cache_mb: f64,
    ) -> Option<Value> {
        if let Some(until) = self.cooldowns.get(kind) {
            if now_s < *until {
                return None;
            }
        }

        let id = format!("{}-{}", kind, self.next_id);
        self.next_id += 1;

        self.cooldowns
            .insert(kind.to_string(), now_s + self.cooldown_for(kind));
        self.last_action_at = now_s;

        self.pending.insert(
            id.clone(),
            Pending {
                kind: kind.to_string(),
                before_heap,
                before_cache_mb,
                started_at_s: now_s,
            },
        );

        self.actions.push_back(ActionRecord {
            id: id.clone(),
            kind: kind.to_string(),
            target: target.to_string(),
            ts: now_s,
            reason: reason.clone(),
            expected_gain,
            before_heap,
            after_heap: None,
            gain_pct: None,
            verdict: "pending".to_string(),
        });
        while self.actions.len() > MAX_ACTIONS {
            self.actions.pop_front();
        }

        Some(json!({
            "id": id,
            "kind": kind,
            "target": target,
            "reason": reason,
            "params": params,
            "expectedGainMB": round2(expected_gain),
            "heapBeforeMB": round2(before_heap),
            "cacheBeforeMB": round2(before_cache_mb),
        }))
    }

    fn rank_caches(&self) -> Value {
        let mut list: Vec<Value> = self
            .last_snapshot
            .get("caches")
            .and_then(Value::as_array)
            .map(|a| a.clone())
            .unwrap_or_default();

        list.sort_by(|a, b| {
            num(b, "bytes")
                .partial_cmp(&num(a, "bytes"))
                .unwrap_or(std::cmp::Ordering::Equal)
        });
        list.truncate(12);
        Value::Array(list)
    }

    fn rank_plugins(&self) -> Value {
        let mut list: Vec<Value> = self
            .last_snapshot
            .get("plugins")
            .and_then(Value::as_array)
            .map(|a| a.clone())
            .unwrap_or_default();

        list.sort_by(|a, b| {
            let ka = num(a, "cacheEntries") * 1024.0 + num(a, "startMs");
            let kb = num(b, "cacheEntries") * 1024.0 + num(b, "startMs");
            kb.partial_cmp(&ka).unwrap_or(std::cmp::Ordering::Equal)
        });
        list.truncate(12);
        Value::Array(list)
    }
}

/// Static info about the native core, used by the settings UI.
#[napi]
pub fn core_info() -> Value {
    json!({
        "name": "Runcord Performance Core",
        "version": env!("CARGO_PKG_VERSION"),
        "platform": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "sampling": "event-loop friendly, low frequency",
        "telemetry": false,
    })
}
