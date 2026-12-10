import { L } from "../lib/i18n";
import React, { useMemo } from "react";
import {
  ArrowRight,
  Camera,
  Download,
  FolderOpen,
  RefreshCw,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import type {
  ActiveSource,
  AdvisorTarget,
  AppLanguage,
  CleanupTarget,
  StorageCategory,
  StorageNode,
  StorageSnapshot,
  TreemapColorMode,
  WorkspaceTab,
} from "../types";
import {
  CATEGORY_META,
  formatBytes,
  formatNumber,
  formatPercent,
  formatSignedBytes,
} from "../lib/format";
import { t } from "../lib/i18n";
import { exportTreeReport } from "../lib/reportIO";
import { SquarifiedTreemap } from "./SquarifiedTreemap";

interface OverviewViewProps {
  lang: AppLanguage;
  source: ActiveSource;
  tree: StorageNode;
  zoomNode: StorageNode;
  breadcrumbs: StorageNode[];
  sourceSnapshots: StorageSnapshot[];
  quickCleanReclaimableBytes: number;
  stagedSavingsBytes: number;
  stagedPaths: Set<string>;
  colorMode: TreemapColorMode;
  onColorModeChange: (mode: TreemapColorMode) => void;
  minTilePct: number;
  onMinTilePctChange: (pct: number) => void;
  isDark: boolean;
  exclusions: string[];
  onZoomTo: (node: StorageNode) => void;
  onAskAdvisor: (target: AdvisorTarget) => void;
  onToggleExclusion: (path: string) => void;
  onToggleStageTarget: (target: CleanupTarget) => void;
  onQueueCleanup: (targets: CleanupTarget[]) => void;
  onSaveSnapshot: () => void;
  onOpenBatchAiPlan: () => void;
  onRescanDrive: () => void;
  onNavigateTab: (tab: WorkspaceTab) => void;
  onTriggerLocalScan: () => void;
}

export const OverviewView: React.FC<OverviewViewProps> = ({
  lang,
  source,
  tree,
  zoomNode,
  breadcrumbs,
  sourceSnapshots,
  quickCleanReclaimableBytes,
  stagedSavingsBytes,
  stagedPaths,
  colorMode,
  onColorModeChange,
  minTilePct,
  onMinTilePctChange,
  isDark,
  exclusions,
  onZoomTo,
  onAskAdvisor,
  onToggleExclusion,
  onToggleStageTarget,
  onQueueCleanup,
  onSaveSnapshot,
  onOpenBatchAiPlan,
  onRescanDrive,
  onNavigateTab,
  onTriggerLocalScan,
}) => {
  const stats = useMemo(() => {
    const catTotals: Record<StorageCategory, number> = {
      dev: 0,
      cache: 0,
      media: 0,
      archive: 0,
      system: 0,
      documents: 0,
      other: 0,
    };
    let safeBytes = 0;

    function walk(node: StorageNode) {
      if (node.kind === "file") {
        catTotals[node.category] += node.size;
        if (node.safety === "safe") safeBytes += node.size;
      } else if (node.children) {
        for (const c of node.children) walk(c);
      }
    }
    walk(tree);

    const orderedCategories = (Object.entries(catTotals) as Array<[StorageCategory, number]>)
      .filter(([, bytes]) => bytes > 0)
      .sort((a, b) => b[1] - a[1]);

    return {
      safeBytes,
      orderedCategories,
    };
  }, [tree, source.kind, quickCleanReclaimableBytes]);

  const latestDelta = useMemo(() => {
    if (sourceSnapshots.length < 2) return null;
    const prev = sourceSnapshots[sourceSnapshots.length - 2];
    const curr = sourceSnapshots[sourceSnapshots.length - 1];
    return {
      deltaBytes: curr.totalBytes - prev.totalBytes,
      baselineLabel: prev.label,
    };
  }, [sourceSnapshots]);

  const projectedAfterBytes = Math.max(0, tree.size - stagedSavingsBytes);

  return (
    <div className="space-y-5">
      {/* Header Summary & Actions */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {t(lang, "overviewTitle")}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {source.label} · {source.subtitle}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenBatchAiPlan}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60 transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {t(lang, "aiCleanupPlan")}
          </button>
          <button
            type="button"
            onClick={onSaveSnapshot}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            <Camera className="w-3.5 h-3.5" />
            {t(lang, "saveSnapshot")}
          </button>
          <button
            type="button"
            onClick={() => exportTreeReport(tree, "csv")}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            {t(lang, "exportCsv")}
          </button>
          <button
            type="button"
            onClick={() => exportTreeReport(tree, "json")}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            {t(lang, "exportJson")}
          </button>
        </div>
      </div>

      {/* Flat Single-Elevation 4-Metric KPI Strip with Live What-If Readout */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
        <div className="p-4">
          <div className="text-[11px] uppercase tracking-wider font-medium text-slate-500 dark:text-slate-400">
            {t(lang, "indexedFootprint")}
          </div>
          <div className="mt-1 flex items-baseline gap-2 flex-wrap">
            <span className="text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {formatBytes(tree.size)}
            </span>
            {stagedSavingsBytes > 0 && (
              <span className="font-mono tabular-nums text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                → {formatBytes(projectedAfterBytes)}
              </span>
            )}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {L("{itemCount} files mapped", { itemCount: formatNumber(tree.itemCount) })}
          </div>
        </div>

        <div className="p-4">
          <div className="text-[11px] uppercase tracking-wider font-medium text-slate-500 dark:text-slate-400">
            {t(lang, "safeReclaimable")}
          </div>
          <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
            {formatBytes(stats.safeBytes)}
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab("quick-clean")}
            className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
          >
            {t(lang, "openQuickClean")}
            <ArrowRight className="w-3 h-3" />
          </button>
        </div>

        <div className="p-4">
          <div className="text-[11px] uppercase tracking-wider font-medium text-slate-500 dark:text-slate-400">
            {t(lang, "recentSnapshotDelta")}
          </div>
          {latestDelta ? (
            <>
              <div
                className={`mt-1 text-xl font-semibold font-mono tabular-nums inline-flex items-center gap-1.5 ${
                  latestDelta.deltaBytes > 0
                    ? "text-amber-600 dark:text-amber-400"
                    : latestDelta.deltaBytes < 0
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-slate-700 dark:text-slate-300"
                }`}
              >
                {latestDelta.deltaBytes > 0 ? (
                  <TrendingUp className="w-4 h-4" />
                ) : latestDelta.deltaBytes < 0 ? (
                  <TrendingDown className="w-4 h-4" />
                ) : null}
                {formatSignedBytes(latestDelta.deltaBytes)}
              </div>
              <button
                type="button"
                onClick={() => onNavigateTab("trends")}
                className="mt-1 block text-xs text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400"
              >
                {L("vs {baselineLabel} · Diff", { baselineLabel: latestDelta.baselineLabel })}
              </button>
            </>
          ) : (
            <>
              <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-400 dark:text-slate-500">
                {L("1 Snapshot")}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {L("Save another scan to compare growth")}
              </div>
            </>
          )}
        </div>

        <div className="p-4">
          <div className="text-[11px] uppercase tracking-wider font-medium text-slate-500 dark:text-slate-400">
            {t(lang, "scanSourceActions")}
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={onTriggerLocalScan}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 transition-colors"
            >
              <FolderOpen className="w-3.5 h-3.5 text-blue-500" />
              {t(lang, "localFolder")}
            </button>
            <button
              type="button"
              onClick={onRescanDrive}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5 text-emerald-500" />
              {L("Re-scan Drive")}
            </button>
          </div>
        </div>
      </div>

      {/* Category Distribution Bar */}
      {stats.orderedCategories.length > 0 && (
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] px-4 py-3">
          <div className="flex items-center justify-between text-xs mb-2">
            <span className="font-medium text-slate-700 dark:text-slate-300">
              {t(lang, "storageComposition")}
            </span>
            <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {L("{length} active categories", { length: stats.orderedCategories.length })}
            </span>
          </div>
          <div className="flex w-full h-2.5 rounded overflow-hidden bg-slate-100 dark:bg-slate-800 gap-px">
            {stats.orderedCategories.map(([cat, bytes]) => {
              const pct = tree.size > 0 ? (bytes / tree.size) * 100 : 0;
              if (pct < 0.3) return null;
              return (
                <div
                  key={cat}
                  style={{ width: `${pct}%`, backgroundColor: CATEGORY_META[cat].swatch }}
                  title={`${CATEGORY_META[cat].label}: ${formatBytes(bytes)} (${pct.toFixed(1)}%)`}
                />
              );
            })}
          </div>
          <div className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1.5 text-xs">
            {stats.orderedCategories.map(([cat, bytes]) => (
              <div key={cat} className="inline-flex items-center gap-1.5">
                <span
                  className="w-2.5 h-2.5 rounded-xs shrink-0"
                  style={{ backgroundColor: CATEGORY_META[cat].swatch }}
                />
                <span className="text-slate-700 dark:text-slate-300">{CATEGORY_META[cat].label}</span>
                <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {formatBytes(bytes)} ({formatPercent(bytes, tree.size)})
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Centerpiece: Nested Cushion-Shaded Treemap + Sunburst Radial Disk Map */}
      <SquarifiedTreemap
        rootTree={tree}
        zoomNode={zoomNode}
        breadcrumbs={breadcrumbs}
        colorMode={colorMode}
        onColorModeChange={onColorModeChange}
        minTilePct={minTilePct}
        onMinTilePctChange={onMinTilePctChange}
        isDark={isDark}
        sourceKind={source.kind}
        exclusions={exclusions}
        stagedPaths={stagedPaths}
        onZoomTo={onZoomTo}
        onAskAdvisor={onAskAdvisor}
        onToggleExclusion={onToggleExclusion}
        onToggleStageTarget={onToggleStageTarget}
        onQueueCleanup={onQueueCleanup}
      />
    </div>
  );
};
