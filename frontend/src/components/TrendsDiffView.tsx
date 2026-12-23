import { L } from "../lib/i18n";
import React, { useEffect, useMemo, useState } from "react";
import {
  Camera,
  File as FileIcon,
  Folder,
  Search,
  Sparkles,
  Trash2,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import type {
  ActiveSource,
  AdvisorTarget,
  AppLanguage,
  DiffStatus,
  StorageSnapshot,
} from "../types";
import type { BatchPlanCandidate } from "../lib/api";
import {
  CATEGORY_META,
  formatBytes,
  formatDateShort,
  formatDateTime,
  formatSignedBytes,
  middleTruncatePath,
} from "../lib/format";
import { computeSnapshotDiff } from "../lib/snapshots";
import { t } from "../lib/i18n";

interface TrendsDiffViewProps {
  lang: AppLanguage;
  source: ActiveSource;
  snapshots: StorageSnapshot[];
  onSaveSnapshot: (customLabel?: string) => void;
  onDeleteSnapshot: (id: string) => void;
  onAskAdvisor: (target: AdvisorTarget) => void;
  onOpenDiffAiPlan: (candidates: BatchPlanCandidate[]) => void;
}

export const TrendsDiffView: React.FC<TrendsDiffViewProps> = ({
  lang,
  source,
  snapshots,
  onSaveSnapshot,
  onDeleteSnapshot,
  onAskAdvisor,
  onOpenDiffAiPlan,
}) => {
  const ordered = useMemo(
    () =>
      [...snapshots].sort(
        (a, b) => new Date(a.capturedAt).getTime() - new Date(b.capturedAt).getTime()
      ),
    [snapshots]
  );

  const [baselineId, setBaselineId] = useState<string>("");
  const [targetId, setTargetId] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<"all" | DiffStatus>("all");
  const [search, setSearch] = useState("");
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [shown, setShown] = useState(80);
  const [customSnapLabel, setCustomSnapLabel] = useState("");

  useEffect(() => {
    if (ordered.length >= 2) {
      setBaselineId((prev) =>
        ordered.some((s) => s.id === prev) ? prev : ordered[Math.max(0, ordered.length - 2)].id
      );
      setTargetId((prev) =>
        ordered.some((s) => s.id === prev) ? prev : ordered[ordered.length - 1].id
      );
    } else if (ordered.length === 1) {
      setBaselineId(ordered[0].id);
      setTargetId(ordered[0].id);
    } else {
      setBaselineId("");
      setTargetId("");
    }
  }, [ordered]);

  const baselineSnap = ordered.find((s) => s.id === baselineId) || null;
  const targetSnap = ordered.find((s) => s.id === targetId) || null;

  const diff = useMemo(() => {
    if (!baselineSnap || !targetSnap || baselineSnap.id === targetSnap.id) return null;
    return computeSnapshotDiff(baselineSnap, targetSnap);
  }, [baselineSnap, targetSnap]);

  const filteredDiffEntries = useMemo(() => {
    if (!diff) return [];
    const q = search.trim().toLowerCase();
    return diff.entries.filter((e) => {
      if (statusFilter !== "all" && e.status !== statusFilter) return false;
      if (q && !e.name.toLowerCase().includes(q) && !e.path.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [diff, statusFilter, search]);

  // SVG chart math
  const chartWidth = 760;
  const chartHeight = 220;
  const padL = 72;
  const padR = 20;
  const padT = 18;
  const padB = 34;
  const innerW = chartWidth - padL - padR;
  const innerH = chartHeight - padT - padB;

  const maxBytes = useMemo(() => {
    const m = Math.max(1, ...ordered.map((s) => s.totalBytes));
    return m * 1.12;
  }, [ordered]);

  const points = useMemo(() => {
    if (ordered.length === 0) return [];
    return ordered.map((snap, i) => {
      const x =
        ordered.length === 1 ? padL + innerW / 2 : padL + (i / (ordered.length - 1)) * innerW;
      const y = padT + innerH - (snap.totalBytes / maxBytes) * innerH;
      return { x, y, snap, index: i };
    });
  }, [ordered, innerW, innerH, maxBytes]);

  const linePath = useMemo(() => {
    if (points.length === 0) return "";
    return points.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");
  }, [points]);

  const areaPath = useMemo(() => {
    if (points.length === 0) return "";
    const baseLine = padT + innerH;
    return `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${baseLine} L ${points[0].x.toFixed(1)} ${baseLine} Z`;
  }, [linePath, points, innerH]);

  const statusLabel: Record<DiffStatus, string> = {
    growing: L("Growing"),
    new: L("New"),
    reclaimed: L("Reclaimed"),
    removed: L("Removed"),
  };

  // With many snapshots only some dates fit under the chart.
  const labelStep = Math.max(1, Math.ceil(points.length / 9));

  const activePoint = (hoveredIdx !== null && points[hoveredIdx]) ? points[hoveredIdx] : points[points.length - 1] || null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {t(lang, "trendsTitle")}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {L("Track disk usage over time and compare any two saved snapshots for {label}.", { label: source.label })}
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSaveSnapshot(customSnapLabel.trim() || undefined);
            setCustomSnapLabel("");
          }}
          className="flex flex-wrap items-center gap-2"
        >
          <input
            type="text"
            value={customSnapLabel}
            onChange={(e) => setCustomSnapLabel(e.target.value)}
            placeholder={L("Optional label (e.g. Pre-Release)")}
            aria-label={L("Snapshot label")}
            maxLength={80}
            className="px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 w-52 focus:outline-none focus:border-blue-500"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-blue-600 text-white hover:bg-blue-700 transition-colors shrink-0"
          >
            <Camera className="w-3.5 h-3.5" />
            {t(lang, "saveSnapshot")}
          </button>
        </form>
      </div>

      {/* Historical Storage Trend Chart */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-slate-200 dark:border-slate-800">
          <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
            {ordered.length === 1
              ? L("Footprint timeline (1 snapshot)")
              : L("Footprint timeline ({count} snapshots)", { count: ordered.length })}
          </span>
          {activePoint && (
            <div className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
              {activePoint.snap.label} · {formatDateTime(activePoint.snap.capturedAt)} ·{" "}
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                {formatBytes(activePoint.snap.totalBytes)}
              </span>
            </div>
          )}
        </div>

        {ordered.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400">
            {L("No snapshots saved for this source yet. Click \"Save Snapshot\" to capture your baseline.")}
          </div>
        ) : (
          <div className="p-4">
            <svg
              viewBox={`0 0 ${chartWidth} ${chartHeight}`}
              className="w-full h-[220px] overflow-visible"
              role="img"
              aria-label={L("Storage footprint over time")}
            >
              <defs>
                <linearGradient id="dsTrendGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#3B82F6" stopOpacity="0.28" />
                  <stop offset="100%" stopColor="#3B82F6" stopOpacity="0.02" />
                </linearGradient>
              </defs>

              {/* Horizontal Gridlines & Y-Axis Ticks */}
              {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
                const y = padT + innerH * (1 - frac);
                const val = maxBytes * frac;
                return (
                  <g key={frac}>
                    <line
                      x1={padL}
                      x2={chartWidth - padR}
                      y1={y}
                      y2={y}
                      stroke="currentColor"
                      className="text-slate-200 dark:text-slate-800"
                      strokeDasharray={frac === 0 ? undefined : "3 3"}
                    />
                    <text
                      x={padL - 8}
                      y={y + 4}
                      textAnchor="end"
                      className="fill-slate-500 dark:fill-slate-400 font-mono text-[10px]"
                    >
                      {formatBytes(val)}
                    </text>
                  </g>
                );
              })}

              {/* Area & Line */}
              {points.length > 1 && <path d={areaPath} fill="url(#dsTrendGrad)" />}
              {points.length > 1 && (
                <path
                  d={linePath}
                  fill="none"
                  stroke="#3B82F6"
                  strokeWidth={2.2}
                  strokeLinejoin="round"
                />
              )}

              {/* Data Points */}
              {points.map((p) => {
                const isBase = p.snap.id === baselineId;
                const isTarget = p.snap.id === targetId;
                const isHov = hoveredIdx === p.index;
                return (
                  <g
                    key={p.snap.id}
                    onMouseEnter={() => setHoveredIdx(p.index)}
                    onMouseLeave={() => setHoveredIdx(null)}
                    onClick={() => {
                      if (p.snap.id !== targetId) setBaselineId(p.snap.id);
                    }}
                    className="cursor-pointer"
                  >
                    <circle
                      cx={p.x}
                      cy={p.y}
                      r={isHov || isBase || isTarget ? 5.5 : 4}
                      fill={isTarget ? "#2563EB" : isBase ? "#D97706" : "#3B82F6"}
                      stroke="white"
                      strokeWidth={1.8}
                    />
                    <text
                      visibility={(points.length - 1 - p.index) % labelStep === 0 ? undefined : "hidden"}
                      x={p.x}
                      y={chartHeight - 10}
                      textAnchor="middle"
                      className="fill-slate-500 dark:fill-slate-400 font-mono text-[10px]"
                    >
                      {formatDateShort(p.snap.capturedAt).replace(/,\s*\d{4}$/, "")}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        )}
      </div>

      {/* Snapshot Diff Comparator */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="inline-flex items-center gap-2">
              <span className="font-medium text-amber-700 dark:text-amber-400">{L("Baseline")}</span>
              <select
                value={baselineId}
                onChange={(e) => setBaselineId(e.target.value)}
                className="max-w-[220px] px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100"
              >
                {ordered.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label} ({formatBytes(s.totalBytes)})
                  </option>
                ))}
              </select>
            </label>

            <span className="text-slate-500 dark:text-slate-400 font-mono">→</span>

            <label className="inline-flex items-center gap-2">
              <span className="font-medium text-blue-700 dark:text-blue-400">{L("Compare")}</span>
              <select
                value={targetId}
                onChange={(e) => setTargetId(e.target.value)}
                className="max-w-[220px] px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100"
              >
                {ordered.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label} ({formatBytes(s.totalBytes)})
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex items-center gap-2">
            {diff && diff.entries.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const growingFirst = [...diff.entries]
                    .sort((a, b) => b.deltaBytes - a.deltaBytes)
                    .slice(0, 18)
                    .map<BatchPlanCandidate>((entry) => ({
                      path: entry.path,
                      name: entry.name,
                      kind: entry.kind,
                      sizeBytes: entry.afterBytes || entry.beforeBytes,
                      category: entry.category,
                      safety: entry.safety,
                      deltaBytes: entry.deltaBytes,
                    }));
                  onOpenDiffAiPlan(growingFirst);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-blue-600 text-white hover:bg-blue-700 transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {t(lang, "explainGrowthAi")}
              </button>
            )}
            {ordered.length > 1 && baselineSnap && (
              <button
                type="button"
                onClick={() => onDeleteSnapshot(baselineSnap.id)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-rose-600 dark:hover:text-rose-400"
                title={L("Delete selected baseline snapshot")}
              >
                <Trash2 className="w-3.5 h-3.5" />
                {L("Delete Baseline")}
              </button>
            )}
          </div>
        </div>

        {!diff ? (
          <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400">
            {L("Select two different snapshots (or run a cleanup / save a new snapshot) to compute a path-by-path storage diff.")}
          </div>
        ) : (
          <div>
            {/* Diff Summary Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800 border-b border-slate-200 dark:border-slate-800">
              <div className="px-4 py-3">
                <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {L("Net Footprint Change")}
                </div>
                <div
                  className={`mt-1 text-lg font-semibold font-mono tabular-nums inline-flex items-center gap-1.5 ${
                    diff.netDeltaBytes > 0
                      ? "text-amber-700 dark:text-amber-400"
                      : diff.netDeltaBytes < 0
                        ? "text-emerald-700 dark:text-emerald-400"
                        : "text-slate-700 dark:text-slate-300"
                  }`}
                >
                  {diff.netDeltaBytes > 0 ? (
                    <TrendingUp className="w-4 h-4" />
                  ) : diff.netDeltaBytes < 0 ? (
                    <TrendingDown className="w-4 h-4" />
                  ) : null}
                  {formatSignedBytes(diff.netDeltaBytes)}
                </div>
              </div>
              <div className="px-4 py-3">
                <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {L("New & Growing Bloat")}
                </div>
                <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-amber-700 dark:text-amber-400">
                  +{formatBytes(diff.totalGrowthBytes)}
                </div>
              </div>
              <div className="px-4 py-3">
                <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {L("Reclaimed / Reduced")}
                </div>
                <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                  -{formatBytes(diff.totalReclaimedBytes)}
                </div>
              </div>
            </div>

            {/* Category Deltas Row */}
            {diff.categoryDeltas.length > 0 && (
              <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap gap-x-5 gap-y-1.5 text-xs bg-slate-50/40 dark:bg-slate-900/20">
                {diff.categoryDeltas.map((cd) => (
                  <div key={cd.category} className="inline-flex items-center gap-1.5">
                    <span
                      className="w-2 h-2 rounded-xs"
                      style={{ backgroundColor: CATEGORY_META[cd.category].swatch }}
                    />
                    <span className="text-slate-600 dark:text-slate-300">
                      {CATEGORY_META[cd.category].label}:
                    </span>
                    <span
                      className={`font-mono tabular-nums font-medium ${
                        cd.deltaBytes > 0
                          ? "text-amber-700 dark:text-amber-400"
                          : cd.deltaBytes < 0
                            ? "text-emerald-700 dark:text-emerald-400"
                            : "text-slate-500"
                      }`}
                    >
                      {formatSignedBytes(cd.deltaBytes)}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* Diff Filters */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2 flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={L("Filter changed paths...")}
                  aria-label={L("Filter changed paths...")}
                  className="w-full bg-transparent text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
                />
              </div>
              <div className="inline-flex rounded border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-900/60">
                {(
                  [
                    ["all", L("All")],
                    ["growing", L("Growing")],
                    ["new", L("New")],
                    ["reclaimed", L("Reclaimed")],
                    ["removed", L("Removed")],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={statusFilter === k}
                    onClick={() => setStatusFilter(k)}
                    className={`px-2 py-1 text-xs font-medium rounded transition-colors ${
                      statusFilter === k
                        ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs"
                        : "text-slate-600 dark:text-slate-400"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Diff Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <th className="py-2 pl-4 pr-2 font-medium">{L("Path")}</th>
                    <th className="py-2 px-2 font-medium">{L("Change")}</th>
                    <th className="py-2 px-2 font-medium text-right hidden sm:table-cell">{L("Before")}</th>
                    <th className="py-2 px-2 font-medium text-right hidden sm:table-cell">{L("After")}</th>
                    <th className="py-2 px-2 font-medium text-right">{L("Delta")}</th>
                    <th className="py-2 pl-2 pr-4 font-medium text-right">{L("Advisor")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-[13px]">
                  {filteredDiffEntries.slice(0, shown).map((entry) => (
                    <tr
                      key={entry.path}
                      className="h-10 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-1.5 pl-4 pr-2 max-w-[320px]">
                        <div className="flex items-center gap-2 min-w-0">
                          {entry.kind === "dir" ? (
                            <Folder className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                          ) : (
                            <FileIcon className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          )}
                          <div className="min-w-0">
                            <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                              {entry.name}
                            </div>
                            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {middleTruncatePath(entry.path, 58)}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-1.5 px-2 text-xs whitespace-nowrap">
                        <span
                          className={
                            entry.status === "growing" || entry.status === "new"
                              ? "text-amber-700 dark:text-amber-400 font-medium"
                              : "text-emerald-700 dark:text-emerald-400 font-medium"
                          }
                        >
                          {statusLabel[entry.status]}
                        </span>
                      </td>
                      <td className="py-1.5 px-2 text-right font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400 hidden sm:table-cell whitespace-nowrap">
                        {formatBytes(entry.beforeBytes)}
                      </td>
                      <td className="py-1.5 px-2 text-right font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300 hidden sm:table-cell whitespace-nowrap">
                        {formatBytes(entry.afterBytes)}
                      </td>
                      <td
                        className={`py-1.5 px-2 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                          entry.deltaBytes > 0
                            ? "text-amber-700 dark:text-amber-400"
                            : "text-emerald-700 dark:text-emerald-400"
                        }`}
                      >
                        {formatSignedBytes(entry.deltaBytes)}
                      </td>
                      <td className="py-1.5 pl-2 pr-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() =>
                            onAskAdvisor({
                              path: entry.path,
                              name: entry.name,
                              kind: entry.kind,
                              sizeBytes: entry.afterBytes || entry.beforeBytes,
                              category: entry.category,
                              sourceType: source.kind,
                              existingNote: `Changed by ${formatSignedBytes(entry.deltaBytes)} between "${diff.baseline.label}" and "${diff.target.label}".`,
                            })
                          }
                          className="p-1.5 rounded text-slate-500 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                          title={L("Ask AI why this changed")}
                          aria-label={L("Ask AI why this changed")}
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {filteredDiffEntries.length === 0 && (
                <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  {diff.entries.length === 0
                    ? L("Nothing large changed between these two snapshots.")
                    : L("No entries match your active filters.")}
                </div>
              )}
              {filteredDiffEntries.length > shown && (
                <button
                  type="button"
                  onClick={() => setShown((n) => n + 80)}
                  className="w-full py-2.5 text-xs font-medium text-blue-600 dark:text-blue-400 border-t border-slate-200 dark:border-slate-800"
                >
                  {L("Show more")}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
