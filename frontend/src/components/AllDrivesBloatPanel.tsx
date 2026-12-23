import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckSquare, FolderOpen, Loader2, RefreshCw, Shield, Square, X } from "lucide-react";
import type { CleanupTarget } from "../types";
import { callNative } from "../lib/api";
import { formatBytes, isPathExcluded, middleTruncatePath, normPath } from "../lib/format";
import { L } from "../lib/i18n";

/** One finding from the all-drives bloat scan (app/bloat_scanner.py). */
interface BloatItem {
  path: string;
  name: string;
  drive: string;
  category: string;
  category_label: string;
  is_dir: boolean;
  size_bytes: number;
  age_days: number;
  risk_level: "safe" | "caution" | "critical";
  risk_reason: string;
  reason: string;
  default_checked: boolean;
}

interface BloatStatus {
  state: "idle" | "scanning" | "done" | "cancelled" | "error";
  stage: string;
  progress_pct: number;
  items: BloatItem[];
  summary: { total_items?: number; total_bytes?: number };
  error?: string | null;
  finished_at?: string;
  age_seconds?: number;
  stale?: boolean;
}

interface Props {
  exclusions: string[];
  onQueueCleanup: (targets: CleanupTarget[]) => void;
  onToggleExclusion: (path: string) => void;
  onOpenInExplorer: (path: string) => void;
  /** Paths the last cleanup removed. */
  cleanedPaths: string[];
}

function foundAgo(seconds: number | undefined): string {
  if (seconds === undefined) return "";
  if (seconds < 90) return L("Found just now");
  if (seconds < 5400) return L("Found {n} minutes ago", { n: Math.round(seconds / 60) });
  if (seconds < 129600) return L("Found {n} hours ago", { n: Math.round(seconds / 3600) });
  return L("Found {n} days ago", { n: Math.round(seconds / 86400) });
}

/**
 * All-Drives Bloat: leftover installers, temporary files, rebuildable caches and copies across
 * every local drive. It runs only when this tab is opened (or on Refresh); saved results show at
 * once and are refreshed quietly in the background when they are more than six hours old.
 */
export const AllDrivesBloatPanel: React.FC<Props> = ({
  exclusions,
  onQueueCleanup,
  onToggleExclusion,
  onOpenInExplorer,
  cleanedPaths,
}) => {
  const [status, setStatus] = useState<BloatStatus | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [category, setCategory] = useState("all");
  const [limit, setLimit] = useState(200);
  const pollRef = useRef<number | null>(null);
  const mounted = useRef(true);

  const poll = useCallback(async () => {
    try {
      const st = await callNative<BloatStatus>("get_bloat_status");
      if (!mounted.current) return;
      setStatus(st);
      if (st.state === "scanning") pollRef.current = window.setTimeout(poll, 700);
      else pollRef.current = null;
    } catch {
      pollRef.current = null;
    }
  }, []);

  const start = useCallback(
    async (background: boolean) => {
      try {
        await callNative("start_bloat_scan", true, 1, 1, 1, background);
        if (pollRef.current === null) poll();
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        setStatus((prev) => ({ stage: "", progress_pct: 0, items: [], summary: {}, ...prev, state: "error", error }));
      }
    },
    [poll]
  );

  useEffect(() => {
    mounted.current = true;
    (async () => {
      const st = await callNative<BloatStatus>("get_bloat_status").catch(() => null);
      if (!mounted.current || !st) return;
      setStatus(st);
      if (st.state === "scanning") poll();
      else if (st.state !== "done") start(false);
      else if (st.stale) start(true);
    })();
    return () => {
      mounted.current = false;
      if (pollRef.current !== null) window.clearTimeout(pollRef.current);
    };
  }, [poll, start]);

  // Asking again after a cleanup is not needed: what was removed simply leaves the list.
  const items = useMemo(() => {
    const gone = new Set(cleanedPaths);
    return (status?.items || []).filter((it) => !gone.has(normPath(it.path)));
  }, [status?.items, cleanedPaths]);
  const totalBytes = useMemo(() => items.reduce((a, it) => a + it.size_bytes, 0), [items]);
  const categories = useMemo(() => {
    const map = new Map<string, { label: string; bytes: number; count: number }>();
    for (const it of items) {
      const c = map.get(it.category) || { label: it.category_label, bytes: 0, count: 0 };
      c.bytes += it.size_bytes;
      c.count += 1;
      map.set(it.category, c);
    }
    return [...map.entries()].sort((a, b) => b[1].bytes - a[1].bytes);
  }, [items]);
  const inCategory = useMemo(
    () => items.filter((it) => category === "all" || it.category === category),
    [items, category]
  );
  const shown = useMemo(() => inCategory.slice(0, limit), [inCategory, limit]);

  const selectable = (it: BloatItem) => it.risk_level !== "critical" && !isPathExcluded(it.path, exclusions);
  const toggle = (it: BloatItem) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(it.path)) next.delete(it.path);
      else if (selectable(it)) next.add(it.path);
      return next;
    });
  const selectRecommended = () =>
    setSelected(new Set(items.filter((it) => it.default_checked && selectable(it)).map((it) => it.path)));

  const chosen = items.filter((it) => selected.has(it.path) && selectable(it));
  const chosenBytes = chosen.reduce((a, it) => a + it.size_bytes, 0);
  const scanning = status?.state === "scanning";

  const queue = () =>
    onQueueCleanup(
      chosen.map((it) => ({
        id: it.path,
        label: it.name,
        path: it.path,
        sizeBytes: it.size_bytes,
        safety: it.risk_level === "safe" ? "safe" : "review",
        reason: L(it.reason),
      }))
    );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] px-3 py-2.5">
        <div className="text-xs text-slate-600 dark:text-slate-300">
          {scanning ? (
            <span className="inline-flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              {L(status?.stage || "Scanning...")} {status?.progress_pct ? `${status.progress_pct}%` : ""}
            </span>
          ) : status?.state === "done" ? (
            <span>
              {L("{count} items, {size} across all drives.", {
                count: items.length,
                size: formatBytes(totalBytes),
              })}{" "}
              <span className="text-slate-500 dark:text-slate-400">{foundAgo(status.age_seconds)}</span>
            </span>
          ) : status?.state === "error" ? (
            <span className="text-rose-700 dark:text-rose-300">{L(status.error || "The scan stopped with an error.")}</span>
          ) : status?.state === "cancelled" ? (
            <span>{L("Scan cancelled.")}</span>
          ) : (
            <span>{L("Looking for leftover installers, temporary files, caches and copies on every drive.")}</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {scanning ? (
            <button
              type="button"
              onClick={() => callNative("cancel_bloat_scan").catch(() => undefined)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
              {L("Cancel")}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => start(false)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              {L("Refresh")}
            </button>
          )}
          <button
            type="button"
            onClick={selectRecommended}
            disabled={!items.length}
            className="px-3 py-1.5 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 disabled:opacity-40"
          >
            {L("Select Likely Bloat")}
          </button>
          <button
            type="button"
            onClick={queue}
            disabled={!chosen.length}
            className="px-3 py-1.5 text-xs font-semibold rounded bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-40"
          >
            {L("Review {size}", { size: formatBytes(chosenBytes) })}
          </button>
        </div>
      </div>

      {categories.length > 0 && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={L("Filter by type of bloat")}>
          {[["all", { label: L("All"), bytes: totalBytes, count: items.length }] as const, ...categories].map(
            ([id, c]) => (
              <button
                key={id}
                type="button"
                aria-pressed={category === id}
                onClick={() => setCategory(id)}
                className={`px-2.5 py-1 text-xs rounded border ${
                  category === id
                    ? "border-blue-600 bg-blue-600 text-white"
                    : "border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                }`}
              >
                {L(c.label)} · {formatBytes(c.bytes)}
              </button>
            )
          )}
        </div>
      )}

      {shown.length > 0 && (
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-600 dark:text-slate-300">
                <th className="py-2.5 pl-4 pr-2 w-8">
                  <span className="sr-only">{L("Select")}</span>
                </th>
                <th className="py-2.5 px-2 font-medium">{L("Item")}</th>
                <th className="py-2.5 px-2 font-medium hidden md:table-cell">{L("Why it is listed")}</th>
                <th className="py-2.5 px-2 font-medium text-right">{L("Size")}</th>
                <th className="py-2.5 pl-2 pr-4 font-medium text-right">
                  <span className="sr-only">{L("Actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-[13px]">
              {shown.map((it) => {
                const excluded = isPathExcluded(it.path, exclusions);
                const canPick = selectable(it);
                const checked = canPick && selected.has(it.path);
                return (
                  <tr key={it.path} className={excluded ? "opacity-60" : ""}>
                    <td className="pl-4 pr-2">
                      <button
                        type="button"
                        disabled={!canPick}
                        onClick={() => toggle(it)}
                        aria-pressed={checked}
                        aria-label={L("Select {name} for cleanup", { name: it.name })}
                        className="text-slate-500 dark:text-slate-400 disabled:opacity-30"
                      >
                        {checked ? (
                          <CheckSquare className="w-4 h-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                        ) : (
                          <Square className="w-4 h-4" aria-hidden="true" />
                        )}
                      </button>
                    </td>
                    <td className="py-1.5 px-2 max-w-[360px]">
                      <div className="font-medium text-slate-900 dark:text-slate-100 truncate">{it.name}</div>
                      <div className="font-mono text-[11px] text-slate-600 dark:text-slate-400 truncate">
                        {middleTruncatePath(it.path, 64)}
                      </div>
                    </td>
                    <td className="py-1.5 px-2 text-xs text-slate-600 dark:text-slate-300 hidden md:table-cell">
                      <div>{L(it.reason)}</div>
                      <div className="text-slate-500 dark:text-slate-400">
                        {L(it.category_label)} · {L("{n} days old", { n: it.age_days })}
                      </div>
                    </td>
                    <td className="py-1.5 px-2 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {formatBytes(it.size_bytes)}
                    </td>
                    <td className="py-1.5 pl-2 pr-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onOpenInExplorer(it.path)}
                        title={L("Show in File Explorer")}
                        aria-label={L("Show in File Explorer")}
                        className="p-1.5 rounded text-slate-500 dark:text-slate-400 hover:text-blue-600"
                      >
                        <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleExclusion(it.path)}
                        title={excluded ? L("Remove from Always Keep") : L("Always Keep")}
                        aria-label={excluded ? L("Remove from Always Keep") : L("Always Keep")}
                        className="p-1.5 rounded text-slate-500 dark:text-slate-400 hover:text-amber-600"
                      >
                        <Shield className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {inCategory.length > shown.length && (
            <button
              type="button"
              onClick={() => setLimit((n) => n + 400)}
              className="w-full py-2.5 text-xs font-medium text-blue-600 dark:text-blue-400 border-t border-slate-200 dark:border-slate-800"
            >
              {L("Show more")}
            </button>
          )}
        </div>
      )}
    </div>
  );
};
