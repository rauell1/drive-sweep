import { L } from "../lib/i18n";
import React, { useMemo, useState } from "react";
import { AlertTriangle, Download, Trash2, X } from "lucide-react";
import type { ActiveSource, CleanupTarget } from "../types";
import { SAFETY_META, formatBytes, isPathExcluded } from "../lib/format";
import { exportCleanupPlanCsv } from "../lib/reportIO";

interface CleanupPreviewDrawerProps {
  targets: CleanupTarget[] | null;
  source: ActiveSource;
  exclusions: string[];
  executing: boolean;
  progressText?: string;
  onClose: () => void;
  /** Stops a running cleanup after the item in progress; what is done stays done. */
  onStop: () => void;
  onExecuteCleanup: (targets: CleanupTarget[], mode: "recycle" | "permanent") => void;
}

export const CleanupPreviewDrawer: React.FC<CleanupPreviewDrawerProps> = ({
  targets,
  exclusions,
  executing,
  onStop,
  progressText,
  onClose,
  onExecuteCleanup,
}) => {
  const [deleteMode, setDeleteMode] = useState<"recycle" | "permanent">("recycle");
  const [confirmPermanent, setConfirmPermanent] = useState(false);

  const { activeTargets, skippedTargets } = useMemo(() => {
    const list = targets || [];
    const active: CleanupTarget[] = [];
    const skipped: CleanupTarget[] = [];
    for (const t of list) {
      if (isPathExcluded(t.path, exclusions) || t.safety === "protected") {
        skipped.push(t);
      } else {
        active.push(t);
      }
    }
    return { activeTargets: active, skippedTargets: skipped };
  }, [targets, exclusions]);

  if (!targets) return null;

  const totalBytes = activeTargets.reduce((acc, t) => acc + t.sizeBytes, 0);
  const canExecute =
    !executing &&
    activeTargets.length > 0 &&
    (deleteMode === "recycle" || confirmPermanent);

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-slate-950/35 backdrop-blur-[1px]">
      <div
        className="w-full max-w-[480px] h-full bg-white dark:bg-[#111827] border-l border-slate-200 dark:border-slate-800 flex flex-col shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-label={L("Cleanup Preview and Safety Check")}
      >
        <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Trash2 className="w-4 h-4 text-rose-600 dark:text-rose-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {L("Cleanup Preview & Safety Check")}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
            aria-label={L("Close Cleanup Preview")}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 flex items-center justify-between text-xs">
          <div>
            <span className="font-semibold text-slate-900 dark:text-slate-100 font-mono tabular-nums">
              {L("{length} targets ready", { length: activeTargets.length })}
            </span>
            {skippedTargets.length > 0 && (
              <span className="ml-2 text-amber-600 dark:text-amber-400">
                {L("· {length} protected skipped", { length: skippedTargets.length })}
              </span>
            )}
          </div>
          <span className="font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
            {formatBytes(totalBytes)}
          </span>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          <div className="border border-slate-200 dark:border-slate-800 rounded-md divide-y divide-slate-100 dark:divide-slate-800/70 max-h-[280px] overflow-y-auto">
            {activeTargets.map((item) => (
              <div
                key={item.id + item.path}
                className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                    {L(item.label)}
                    <span className={`ml-1.5 font-normal ${SAFETY_META[item.safety].textClass}`}>
                      · {SAFETY_META[item.safety].shortLabel}
                    </span>
                  </div>
                  <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {item.path}
                  </div>
                </div>
                <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300 shrink-0">
                  {item.isDockerPrune ? "Docker CLI" : formatBytes(item.sizeBytes)}
                </span>
              </div>
            ))}
          </div>

          <div className="space-y-2.5">
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              {L("Removal Mode")}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setDeleteMode("recycle");
                  setConfirmPermanent(false);
                }}
                className={`p-2.5 rounded-md border text-left text-xs transition-colors ${
                  deleteMode === "recycle"
                    ? "border-blue-500 bg-blue-50/70 dark:bg-blue-950/40 text-slate-900 dark:text-slate-100"
                    : "border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400"
                }`}
              >
                <div className="font-semibold">{L("Recycle Bin (Safe)")}</div>
                <div className="text-[11px] opacity-80 mt-0.5">{L("Undoable from Cleanup Log")}</div>
              </button>
              <button
                type="button"
                onClick={() => setDeleteMode("permanent")}
                className={`p-2.5 rounded-md border text-left text-xs transition-colors ${
                  deleteMode === "permanent"
                    ? "border-rose-500 bg-rose-50/70 dark:bg-rose-950/40 text-slate-900 dark:text-slate-100"
                    : "border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400"
                }`}
              >
                <div className="font-semibold">{L("Delete Forever")}</div>
                <div className="text-[11px] opacity-80 mt-0.5">{L("Bypasses Recycle Bin")}</div>
              </button>
            </div>
          </div>

          {deleteMode === "permanent" && (
            <div className="border border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30 rounded-md p-3.5 text-xs space-y-2">
              <div className="flex items-center gap-2 font-semibold text-rose-800 dark:text-rose-300">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                {L("Permanent Deletion Cannot Be Undone")}
              </div>
              <p className="text-rose-800/90 dark:text-rose-300/90 leading-relaxed">
                {L("Selected items will be erased immediately without moving to the Windows Recycle Bin.")}
              </p>
              <label className="flex items-center gap-2 pt-1 font-medium text-slate-900 dark:text-slate-100">
                <input
                  type="checkbox"
                  checked={confirmPermanent}
                  onChange={(e) => setConfirmPermanent(e.target.checked)}
                  className="accent-rose-600"
                />
                {L("I have reviewed every path and want to delete permanently")}
              </label>
            </div>
          )}

          {executing && progressText && (
            <div className="p-3 rounded-md border border-blue-200 dark:border-blue-900 bg-blue-50/60 dark:bg-blue-950/30 text-xs font-mono text-blue-800 dark:text-blue-200 truncate">
              {progressText}
            </div>
          )}
        </div>

        <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => exportCleanupPlanCsv(activeTargets)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Download className="w-3.5 h-3.5" />
            {L("Export CSV")}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={executing ? onStop : onClose}
              className="px-3 py-1.5 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 disabled:opacity-40"
            >
              {executing ? L("Stop") : L("Cancel")}
            </button>
            <button
              type="button"
              disabled={!canExecute}
              onClick={() => onExecuteCleanup(activeTargets, deleteMode)}
              className={`px-4 py-1.5 text-xs font-semibold rounded text-white disabled:opacity-40 transition-colors ${
                deleteMode === "permanent"
                  ? "bg-rose-600 hover:bg-rose-700"
                  : "bg-blue-600 hover:bg-blue-700"
              }`}
            >
              {executing
                ? L("Cleaning...")
                : deleteMode === "recycle"
                  ? L("Move to Recycle Bin ({totalBytes})", { totalBytes: formatBytes(totalBytes) })
                  : L("Delete Permanently")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
