import { L } from "../lib/i18n";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Compass,
  Layers,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import type { AppLanguage, CleanupTarget } from "../types";
import {
  requestBatchCleanupPlan,
  type BatchCleanupPlan,
  type BatchPlanCandidate,
  type BatchPlanRecommendation,
} from "../lib/api";
import { formatBytes, isPathExcluded, middleTruncatePath } from "../lib/format";
import { t } from "../lib/i18n";
import { useDialog } from "../lib/useDialog";

interface BatchAiPlanDrawerProps {
  lang: AppLanguage;
  sourceLabel: string;
  mode: "scan" | "diff";
  candidates: BatchPlanCandidate[];
  exclusions: string[];
  onClose: () => void;
  onStageTargets: (targets: CleanupTarget[]) => void;
  onQueueCleanup: (targets: CleanupTarget[]) => void;
  onJumpToPathInMap: (path: string) => void;
}

const TIER_META: Record<
  BatchPlanRecommendation["tier"],
  { title: string; subtitle: string; accent: string }
> = {
  quick_win: {
    get title() {
      return L("Zero-Risk Quick Wins");
    },
    get subtitle() {
      return L("Safe caches, temp artifacts, and redundant installers");
    },
    accent: "text-emerald-700 dark:text-emerald-400",
  },
  stale_cache: {
    get title() {
      return L("Stale Project Caches");
    },
    get subtitle() {
      return L("Rebuildable dev dependencies and build artifacts");
    },
    accent: "text-blue-700 dark:text-blue-400",
  },
  review: {
    get title() {
      return L("Needs Review");
    },
    get subtitle() {
      return L("Large or growing personal items: check before deleting");
    },
    accent: "text-amber-700 dark:text-amber-400",
  },
};

export const BatchAiPlanDrawer: React.FC<BatchAiPlanDrawerProps> = ({
  lang,
  sourceLabel,
  mode,
  candidates,
  exclusions,
  onClose,
  onStageTargets,
  onQueueCleanup,
  onJumpToPathInMap,
}) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<BatchCleanupPlan | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const runRef = useRef(0);
  useDialog(boxRef, onClose);

  const runPlan = async () => {
    if (candidates.length === 0) {
      setError(L("There are no large folders or files to look at here. Scan a drive or folder first."));
      setPlan(null);
      return;
    }
    const run = ++runRef.current;
    setLoading(true);
    setError(null);
    try {
      const result = await requestBatchCleanupPlan(candidates.slice(0, 20), {
        sourceLabel,
        mode,
      });
      if (run === runRef.current) setPlan(result);
    } catch (err) {
      if (run !== runRef.current) return;
      setPlan(null);
      setError(
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      if (run === runRef.current) setLoading(false);
    }
  };

  useEffect(() => {
    runPlan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceLabel, mode]);

  const safeTargets = useMemo<CleanupTarget[]>(() => {
    if (!plan) return [];
    return plan.recommendations
      .filter(
        (rec) =>
          (rec.tier === "quick_win" || rec.tier === "stale_cache") &&
          !isPathExcluded(rec.path, exclusions)
      )
      .map((rec) => ({
        id: rec.path,
        label: rec.name,
        path: rec.path,
        sizeBytes: rec.sizeBytes,
        safety: "safe" as const,
        reason: rec.reason,
      }));
  }, [plan, exclusions]);

  const safeTargetsBytes = safeTargets.reduce((acc, item) => acc + item.sizeBytes, 0);

  const tiers: BatchPlanRecommendation["tier"][] = [
    "quick_win",
    "stale_cache",
    "review",
  ];

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-slate-950/35 backdrop-blur-[1px]" onClick={onClose}>
      <div
        ref={boxRef}
        onClick={(e) => e.stopPropagation()}
        aria-modal="true"
        className="w-full max-w-[500px] h-full bg-white dark:bg-[#111827] border-l border-slate-200 dark:border-slate-800 flex flex-col shadow-2xl"
        role="dialog"
        aria-label={t(lang, "aiCleanupPlan")}
      >
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                {mode === "diff" ? L("AI Growth & Diff Analysis") : t(lang, "aiCleanupPlan")}
              </h2>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {sourceLabel} · {L("{count} top candidates analyzed", { count: Math.min(candidates.length, 20) })}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              disabled={loading}
              onClick={runPlan}
              className="p-1.5 rounded text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
              title={L("Regenerate AI Plan")}
              aria-label={L("Regenerate AI Plan")}
            >
              <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label={L("Close AI Cleanup Plan")}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {loading ? (
            <div className="space-y-3 animate-pulse" role="status" aria-label={L("Loading...")}>
              <div className="h-20 rounded-md bg-slate-200 dark:bg-slate-800" />
              <div className="h-14 rounded-md bg-slate-100 dark:bg-slate-800/70" />
              <div className="h-28 rounded-md bg-slate-100 dark:bg-slate-800/70" />
              <div className="h-28 rounded-md bg-slate-100 dark:bg-slate-800/70" />
            </div>
          ) : error ? (
            <div className="border border-rose-200 dark:border-rose-800/70 bg-rose-50/70 dark:bg-rose-950/30 rounded-md p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-rose-800 dark:text-rose-300">
                <AlertCircle className="w-4 h-4 shrink-0" />
                {L("Could Not Generate Cleanup Plan")}
              </div>
              <p className="text-xs text-rose-700 dark:text-rose-300/90 leading-relaxed">
                {error}
              </p>
              <button
                type="button"
                onClick={runPlan}
                className="px-3 py-1.5 text-xs font-medium rounded bg-rose-600 text-white hover:bg-rose-700"
              >
                {L("Retry Plan")}
              </button>
            </div>
          ) : plan ? (
            <>
              {/* Executive Summary & Safe Savings */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-3.5 bg-slate-50/70 dark:bg-slate-900/40 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] uppercase tracking-wider font-semibold text-slate-500 dark:text-slate-400">
                    {L("Executive Diagnosis")}
                  </span>
                  <span className="font-mono tabular-nums text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                    {L("About {size} of safe savings", { size: formatBytes(safeTargetsBytes) })}
                  </span>
                </div>
                <p className="text-xs text-slate-800 dark:text-slate-200 leading-relaxed">
                  {plan.executiveSummary}
                </p>
                {plan.anomalyHighlight && (
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800 text-xs text-amber-700 dark:text-amber-300 leading-relaxed">
                    <span className="font-semibold">{L("Key Anomaly:")} </span>
                    {plan.anomalyHighlight}
                  </div>
                )}
              </div>

              {/* Tiered Recommendations */}
              {tiers.map((tierKey) => {
                const items = plan.recommendations.filter((r) => r.tier === tierKey);
                if (items.length === 0) return null;
                const meta = TIER_META[tierKey];
                const tierBytes = items.reduce((acc, i) => acc + i.sizeBytes, 0);

                return (
                  <div
                    key={tierKey}
                    className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden"
                  >
                    <div className="px-3.5 py-2.5 bg-slate-50/70 dark:bg-slate-900/40 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                      <div>
                        <div className={`text-xs font-semibold ${meta.accent}`}>
                          {meta.title} ({items.length})
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {meta.subtitle}
                        </div>
                      </div>
                      <span className="font-mono tabular-nums text-xs font-semibold text-slate-700 dark:text-slate-300 shrink-0">
                        {formatBytes(tierBytes)}
                      </span>
                    </div>

                    <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                      {items.map((rec) => {
                        const excluded = isPathExcluded(rec.path, exclusions);
                        const targetObj: CleanupTarget = {
                          id: rec.path,
                          label: rec.name,
                          path: rec.path,
                          sizeBytes: rec.sizeBytes,
                          safety: rec.tier === "review" ? "review" : "safe",
                          reason: rec.reason,
                        };
                        return (
                          <div key={rec.path} className="p-3 space-y-1.5 text-xs">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                                  {rec.name}
                                  {excluded && (
                                    <span className="ml-1.5 text-[11px] font-normal text-amber-700 dark:text-amber-400">
                                      {L("· Protected")}
                                    </span>
                                  )}
                                </div>
                                <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate" title={rec.path}>
                                  {middleTruncatePath(rec.path, 52)}
                                </div>
                              </div>
                              <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 shrink-0">
                                {formatBytes(rec.sizeBytes)}
                              </span>
                            </div>

                            <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                              {rec.reason}
                            </p>

                            <div className="flex items-center justify-between gap-2 pt-0.5">
                              <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400 truncate">
                                {L("Rebuild: {rebuildHint}", { rebuildHint: rec.rebuildHint })}
                              </span>
                              <div className="inline-flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    onJumpToPathInMap(rec.path);
                                    onClose();
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                                  title={L("Inspect in Disk Map")}
                                >
                                  <Compass className="w-3 h-3" />
                                  {L("Map")}
                                </button>
                                {!excluded && (
                                  <button
                                    type="button"
                                    onClick={() => onStageTargets([targetObj])}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] rounded border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                                  >
                                    <Layers className="w-3 h-3" />
                                    {L("Stage")}
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}

              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {L("Privacy: only paths, sizes and ages are sent. File contents never leave this PC.")}
              </p>
            </>
          ) : null}
        </div>

        {/* Footer Actions */}
        {plan && safeTargets.length > 0 && (
          <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs">
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                {L("{length} safe wins", { length: safeTargets.length })}
              </span>
              <span className="mx-1.5 text-slate-300 dark:text-slate-700">·</span>
              <span className="font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                {formatBytes(safeTargetsBytes)}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onStageTargets(safeTargets);
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/50 transition-colors"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {L("Stage What-If")}
              </button>
              <button
                type="button"
                onClick={() => {
                  onQueueCleanup(safeTargets);
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md bg-blue-600 text-white hover:bg-blue-700 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {L("Review & Clean")}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
