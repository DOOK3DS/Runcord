/*
 * Runcord, a Discord client mod
 * Copyright (c) 2026 RuncordDev and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./styles.css";

import { getPerformanceReport, runPerformanceAnalysis } from "@api/PerformanceCore";
import { Button } from "@components/Button";
import { Divider } from "@components/Divider";
import { Heading } from "@components/Heading";
import { Margins } from "@components/margins";
import { Paragraph } from "@components/Paragraph";
import { SettingsTab, wrapTab } from "@components/settings/tabs/BaseTab";
import { useEffect, useState } from "@webpack/common";

interface Report {
    available: boolean;
    reason?: string;
    info?: { version?: string; platform?: string; arch?: string; telemetry?: boolean; };
    cores?: number;
    report?: {
        cpuStats: Stats;
        heapStats: Stats;
        fpsStats: Stats;
        domStats: Stats;
        leak: { detected: boolean; slopeMBPerMin: number; r2: number; windowSamples: number; };
        system: { memTotalMB: number; memAvailableMB: number; };
        topPlugins: Array<{ name: string; startMs: number; listeners: number; }>;
        topCaches: Array<{ name: string; plugin?: string; entries: number; bytes: number; }>;
        processes: Array<{ type?: string; pid: number; cpu: number; memMB: number; threads?: number; readBytes?: number; writtenBytes?: number; }>;
        actions: Array<{ id: string; kind: string; reason: string; gainPct?: number | null; verdict: string; ts: number; }>;
        ineffective: Record<string, number>;
    };
}

interface Stats {
    p50: number;
    p95: number;
    min: number;
    max: number;
    avg: number;
    samples: number;
}

const num = (value: number | undefined, digits = 1) => value == null ? "—" : value.toFixed(digits);
const mb = (value: number | undefined) => value == null ? "—" : `${value.toFixed(1)} MB`;

function Metric({ label, value, hint }: { label: string; value: string; hint?: string; }) {
    return (
        <div className="vc-perf-metric">
            <span className="vc-perf-metric-label">{label}</span>
            <span className="vc-perf-metric-value">{value}</span>
            {hint && <span className="vc-perf-metric-hint">{hint}</span>}
        </div>
    );
}

function PerformanceSettings() {
    const [data, setData] = useState<Report | null>(null);
    const [busy, setBusy] = useState(false);

    const refresh = () => getPerformanceReport().then(r => setData(r as Report)).catch(err => {
        setData({ available: false, reason: String(err) });
    });

    useEffect(() => {
        refresh();
        const interval = setInterval(refresh, 2000);
        return () => clearInterval(interval);
    }, []);

    const report = data?.report;

    return (
        <SettingsTab>
            <Heading className={Margins.top16}>Runcord Performance Core</Heading>
            <Paragraph className={Margins.bottom16} style={{ color: "var(--text-muted)" }}>
                Native monitoring and adaptive tuning that ships with the core. It is always on and cannot be
                disabled. It only performs allow-listed, reversible actions, never sends telemetry and never
                changes Discord features.
            </Paragraph>

            {!data
                ? <Paragraph>Loading…</Paragraph>
                : !data.available
                    ? (
                        <Paragraph style={{ color: "var(--text-danger)" }}>
                            Native core unavailable: {data.reason ?? "unknown reason"}
                        </Paragraph>
                    )
                    : (
                        <>
                            <div className="vc-perf-metrics">
                                <Metric label="Status" value={report?.leak.detected ? "Memory leak detected" : "Healthy"} />
                                <Metric label="Heap p50" value={mb(report?.heapStats.p50)} hint={`p95 ${mb(report?.heapStats.p95)}`} />
                                <Metric label="CPU p50" value={`${num(report?.cpuStats.p50)}%`} hint={`p95 ${num(report?.cpuStats.p95)}%`} />
                                <Metric label="UI" value={`${num(report?.fpsStats.p50, 0)} fps`} hint={`min ${num(report?.fpsStats.min, 0)}`} />
                                <Metric label="DOM nodes" value={num(report?.domStats.p50, 0)} />
                                <Metric
                                    label="System RAM"
                                    value={mb(report?.system.memAvailableMB)}
                                    hint={`free of ${mb(report?.system.memTotalMB)}`}
                                />
                                <Metric
                                    label="Heap trend"
                                    value={`${num(report?.leak.slopeMBPerMin)} MB/min`}
                                    hint={`r² ${num(report?.leak.r2, 2)} · ${report?.leak.windowSamples ?? 0} samples`}
                                />
                                <Metric
                                    label="Native core"
                                    value={`v${data.info?.version ?? "?"}`}
                                    hint={`${data.info?.platform ?? ""}/${data.info?.arch ?? ""} · ${data.cores ?? "?"} cores`}
                                />
                            </div>

                            <div className="vc-perf-toolbar">
                                <Button
                                    size="small"
                                    variant="secondary"
                                    disabled={busy}
                                    onClick={async () => {
                                        setBusy(true);
                                        try {
                                            await runPerformanceAnalysis();
                                            await refresh();
                                        } finally {
                                            setBusy(false);
                                        }
                                    }}
                                >
                                    {busy ? "Measuring…" : "Run analysis now"}
                                </Button>
                                <span className="vc-perf-note">Samples every 2 s · no telemetry</span>
                            </div>

                            <Divider />

                            <Heading className={Margins.top16}>Electron processes</Heading>
                            <table className="vc-perf-table">
                                <thead>
                                    <tr><th>Process</th><th>PID</th><th>CPU</th><th>Memory</th><th>Threads</th><th>Disk I/O</th></tr>
                                </thead>
                                <tbody>
                                    {report?.processes.map(p => (
                                        <tr key={p.pid}>
                                            <td>{p.type ?? "process"}</td>
                                            <td>{p.pid}</td>
                                            <td>{num(p.cpu)}%</td>
                                            <td>{mb(p.memMB)}</td>
                                            <td>{p.threads ?? "—"}</td>
                                            <td>{p.readBytes == null ? "—" : `${(p.readBytes / 1048576).toFixed(1)} MB`}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>

                            <Heading className={Margins.top16}>Most expensive plugins</Heading>
                            <Paragraph className={Margins.bottom8} style={{ color: "var(--text-muted)" }}>
                                Startup time and active Flux listeners reported by the plugin manager.
                            </Paragraph>
                            <table className="vc-perf-table">
                                <thead>
                                    <tr><th>Plugin</th><th>Start</th><th>Listeners</th></tr>
                                </thead>
                                <tbody>
                                    {report?.topPlugins.length
                                        ? report.topPlugins.map(p => (
                                            <tr key={p.name}>
                                                <td>{p.name}</td>
                                                <td>{num(p.startMs, 2)} ms</td>
                                                <td>{p.listeners}</td>
                                            </tr>
                                        ))
                                        : <tr><td colSpan={3}>No plugin metrics yet.</td></tr>}
                                </tbody>
                            </table>

                            <Heading className={Margins.top16}>Largest caches</Heading>
                            <table className="vc-perf-table">
                                <thead>
                                    <tr><th>Cache</th><th>Plugin</th><th>Entries</th><th>Size</th></tr>
                                </thead>
                                <tbody>
                                    {report?.topCaches.length
                                        ? report.topCaches.map(c => (
                                            <tr key={c.name}>
                                                <td>{c.name}</td>
                                                <td>{c.plugin ?? "core"}</td>
                                                <td>{c.entries}</td>
                                                <td>{mb(c.bytes / 1048576)}</td>
                                            </tr>
                                        ))
                                        : <tr><td colSpan={4}>No caches registered.</td></tr>}
                                </tbody>
                            </table>

                            <Heading className={Margins.top16}>Recent actions</Heading>
                            <Paragraph className={Margins.bottom8} style={{ color: "var(--text-muted)" }}>
                                Every action is measured before and after. Ineffective ones get exponentially
                                longer cooldowns instead of being repeated.
                            </Paragraph>
                            <table className="vc-perf-table">
                                <thead>
                                    <tr><th>Action</th><th>Reason</th><th>Gain</th><th>Result</th></tr>
                                </thead>
                                <tbody>
                                    {report?.actions.length
                                        ? report.actions.map(a => (
                                            <tr key={a.id}>
                                                <td>{a.kind}</td>
                                                <td className="vc-perf-reason">{a.reason}</td>
                                                <td>{a.gainPct == null ? "—" : `${num(a.gainPct, 2)}%`}</td>
                                                <td>{a.verdict}</td>
                                            </tr>
                                        ))
                                        : <tr><td colSpan={4}>No actions needed yet.</td></tr>}
                                </tbody>
                            </table>
                        </>
                    )}
        </SettingsTab>
    );
}

export default wrapTab(PerformanceSettings, "Performance Settings");
