import React from "react";
import { Trash2 } from "lucide-react";
import { L } from "../lib/i18n";
import { formatBytes, formatNumber } from "../lib/format";

/** The bar at the bottom of a list: what is ticked, how much space it takes, and the next step. */
export const SelectionBar: React.FC<{
  count: number;
  bytes: number;
  onClear: () => void;
  onReview: () => void;
}> = ({ count, bytes, onClear, onReview }) => (
  // --ds-bar is set by the app while the What-If bar is showing, so the two never overlap.
  <div className="sticky bottom-[calc(1rem+var(--ds-bar,0rem))] z-20 flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-[#111827]/95 backdrop-blur-sm shadow-lg">
    <div className="text-xs" role="status">
      <span className="font-semibold text-slate-900 dark:text-slate-100 font-mono tabular-nums">
        {L("{length} selected", { length: formatNumber(count) })}
      </span>
      <span className="mx-2 text-slate-300 dark:text-slate-700">·</span>
      <span className="font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
        {L("{selectedBytes} reclaimable", { selectedBytes: formatBytes(bytes) })}
      </span>
    </div>
    <div className="flex items-center gap-2">
      {count > 0 && (
        <button
          type="button"
          onClick={onClear}
          className="px-3 py-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          {L("Clear")}
        </button>
      )}
      <button
        type="button"
        disabled={count === 0}
        onClick={onReview}
        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
      >
        <Trash2 className="w-3.5 h-3.5" />
        {L("Review & Clean Selected")}
      </button>
    </div>
  </div>
);
