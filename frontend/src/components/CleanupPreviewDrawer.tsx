import { L } from "../lib/i18n";
import React, { useMemo, useRef, useState } from "react";
import { AlertTriangle, Download, Trash2, X } from "lucide-react";
import type { CleanupTarget, ToastMessage } from "../types";
import { SAFETY_META, formatBytes, formatNumber, isPathExcluded } from "../lib/format";
import { exportCleanupPreview } from "../lib/reportIO";
import { useDialog } from "../lib/useDialog";

export interface CleanupProgress {
  done: number;
  total: number;
  freedHuman: string;
  path: string;
}

interface CleanupPreviewDrawerProps {
  targets: CleanupTarget[];
  exclusions: string[];
  executing: boolean;
  progress: CleanupProgress | null;
  onMessage: (tone: ToastMessage["tone"], title: string, detail?: string) => void;
  onClose: () => void;
  /** Stops a running cleanup after the item in progress; what is done stays done. */
  onStop: () => void;
  onExecuteCleanup: (targets: CleanupTarget[], mode: "recycle" | "permanent") => void;
}

// Enough to review; drawing thousands of rows would freeze the window.
const SHOWN = 300;

export const CleanupPreviewDrawer: React.FC<CleanupPreviewDrawerProps> = ({
  targets,
  exclusions,
  executing,
  onStop,
  progress,
  onMessage,
  onClose,
  onExecuteCleanup,
}) => {
  const [deleteMode, setDeleteMode] = useState<"recycle" | "permanent">("recycle");
  const [confirmPermanent, setConfirmPermanent] = useState(false);
  const [stopping, setStopping] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  // A running cleanup can be stopped but not hidden, so its result is always seen.
  useDialog(boxRef, executing ? undefined : onClose);

  const { activeTargets, skippedTargets } = useMemo(() => {
        const active: CleanupTarget[] = [];
    const skipped: CleanupTarget[] = [];
    for (const t of targets) {
      if (isPathExcluded(t.path, exclusions) || t.safety === "protected") {
        skipped.push(t);
      } else {
        active.push(t);
      }
    }
    return { activeTargets: active, skippedTargets: skipped };
  }, [targets, exclusions]);

  const totalBytes = activeTargets.reduce((acc, t) => acc + t.sizeBytes, 0);
  const hasDocker = activeTargets.some((t) => t.isDockerPrune);
  const needsTick = deleteMode === "permanent" || hasDocker;
  const percent = progress && progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 0;
  const canExecute =
    !executing &&
    activeTargets.length > 0 &&
    (!needsTick || confirmPermanent);

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-slate-950/35 backdrop-blur-[1px]">
      <div className="flex-1" aria-hidden="true" onClick={executing ? undefined : onClose} />
      <div
        ref={boxRef}
        tabIndex={-1}
        className="focus:outline-none w-full max-w-[480px] h-full bg-white dark:bg-[#111827] border-l border-slate-200 dark:border-slate-800 flex flex-col shadow-2xl"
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
            disabled={executing}
            className="disabled:opacity-30 p-1.5 rounded text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
            aria-label={L("Close Cleanup Preview")}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 flex items-center justify-between text-xs">
          <div>
            <span className="font-semibold text-slate-900 dark:text-slate-100 font-mono tabular-nums">
              {activeTargets.length === 1 ? L("1 item ready") : L("{count} items ready", { count: formatNumber(activeTargets.length) })}
            </span>
            {skippedTargets.length > 0 && (
              <span className="ml-2 text-amber-700 dark:text-amber-400">
                {L("· {length} protected skipped", { length: skippedTargets.length })}
              </span>
            )}
          </div>
          <span className="font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
            {formatBytes(totalBytes)}
          </span>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          <div className="border border-slate-200 dark:border-slate-800 rounded-md divide-y divide-slate-100 dark:divide-slate-800/70 max-h-[40vh] overflow-y-auto">
            {activeTargets.slice(0, SHOWN).map((item) => (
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
            {activeTargets.length > SHOWN && (
              <div className="px-3 py-2 text-xs text-slate-500 dark:text-slate-400">
                {L("and {count} more. Export the list to see all of them.", { count: formatNumber(activeTargets.length - SHOWN) })}
              </div>
            )}
          </div>

          <fieldset disabled={executing} className="space-y-2.5 disabled:opacity-60">
            <legend className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              {L("Removal Mode")}
            </legend>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                data-autofocus=""
                aria-pressed={deleteMode === "recycle"}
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
                aria-pressed={deleteMode === "permanent"}
                onClick={() => {
                  setDeleteMode("permanent");
                  setConfirmPermanent(false);
                }}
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
          </fieldset>

          {needsTick && (
            <div className="border border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30 rounded-md p-3.5 text-xs space-y-2">
              <div className="flex items-center gap-2 font-semibold text-rose-800 dark:text-rose-300">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                {L("Permanent Deletion Cannot Be Undone")}
              </div>
              <p className="text-rose-800/90 dark:text-rose-300/90 leading-relaxed">
                {deleteMode === "permanent"
                  ? L("Selected items will be erased immediately without moving to the Windows Recycle Bin.")
                  : L("Docker clears its build cache itself, so that part does not go to the Recycle Bin.")}
              </p>
              <label className="flex items-center gap-2 pt-1 font-medium text-slate-900 dark:text-slate-100">
                <input
                  type="checkbox"
                  disabled={executing}
                  checked={confirmPermanent}
                  onChange={(e) => setConfirmPermanent(e.target.checked)}
                  className="accent-rose-600"
                />
                {L("I have reviewed every path and want to delete permanently")}
              </label>
            </div>
          )}

        </div>

        {executing && progress && (
          <div className="px-4 py-3 border-t border-blue-200 dark:border-blue-900 bg-blue-50/60 dark:bg-blue-950/30 text-xs text-blue-800 dark:text-blue-200 space-y-1.5">
            <div className="flex justify-between gap-2 font-semibold tabular-nums">
              <span role="status">
                {stopping
                  ? L("Stopping after this item...")
                  : L("Cleaning {done} of {total}", { done: formatNumber(progress.done), total: formatNumber(progress.total) })}
              </span>
              <span className="font-mono">{progress.freedHuman}</span>
            </div>
            <div
              role="progressbar"
              aria-label={L("Cleanup progress")}
              aria-valuenow={percent}
              aria-valuemin={0}
              aria-valuemax={100}
              className="h-1.5 rounded bg-blue-200/70 dark:bg-blue-900 overflow-hidden"
            >
              <div className="h-full bg-blue-600 transition-[width]" style={{ width: `${percent}%` }} />
            </div>
            <div className="font-mono text-[11px] truncate" title={progress.path}>{progress.path}</div>
          </div>
        )}

        <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            disabled={executing || activeTargets.length === 0}
            onClick={() => exportCleanupPreview(activeTargets, deleteMode, onMessage)}
            className="disabled:opacity-40 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Download className="w-3.5 h-3.5" />
            {L("Export CSV")}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={executing && stopping}
              onClick={() => {
                if (!executing) return onClose();
                setStopping(true);
                onStop();
              }}
              className="px-3 py-1.5 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 disabled:opacity-40"
            >
              {executing ? L("Stop") : L("Cancel")}
            </button>
            <button
              type="button"
              disabled={!canExecute}
              onClick={() => {
                setStopping(false);
                onExecuteCleanup(activeTargets, deleteMode);
              }}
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
