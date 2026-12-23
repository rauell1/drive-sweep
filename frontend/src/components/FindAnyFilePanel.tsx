import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  File as FileIcon,
  FolderOpen,
  Search,
  Shield,
  Sparkles,
  Square,
  Trash2,
} from "lucide-react";
import type { ActiveSource, AdvisorTarget, CleanupTarget, SafetyTier } from "../types";
import { callNative } from "../lib/api";
import { SAFETY_META, formatBytes, formatNumber, isPathExcluded, middleTruncatePath } from "../lib/format";
import { L } from "../lib/i18n";

interface SearchFileItem {
  path: string;
  dir_path: string;
  name: string;
  size_bytes: number;
  size_human: string;
  mtime_str: string;
  age_days: number;
  ext: string;
  is_protected: boolean;
  risk_level: string;
  risk_reason: string;
}

interface SearchResponse {
  total_matches: number;
  total_matched_bytes: number;
  total_matched_human: string;
  offset: number;
  limit: number;
  items: SearchFileItem[];
}

interface FindAnyFilePanelProps {
  source: ActiveSource;
  hasScan: boolean;
  exclusions: string[];
  onAskAdvisor: (target: AdvisorTarget) => void;
  onToggleExclusion: (path: string) => void;
  onQueueCleanup: (targets: CleanupTarget[]) => void;
  onOpenInExplorer: (path: string) => void;
  /** Paths the last cleanup removed; a new list means the results are out of date. */
  cleanedPaths: string[];
}

const PAGE_SIZE = 100;

function mapSafety(item: SearchFileItem): SafetyTier {
  if (item.is_protected || item.risk_level === "critical") return "protected";
  if (item.risk_level === "safe") return "safe";
  return "review";
}

export const FindAnyFilePanel: React.FC<FindAnyFilePanelProps> = ({
  source,
  hasScan,
  exclusions,
  onAskAdvisor,
  onToggleExclusion,
  onQueueCleanup,
  onOpenInExplorer,
  cleanedPaths,
}) => {
  const [query, setQuery] = useState("");
  const [ext, setExt] = useState("");
  const [minMb, setMinMb] = useState("");
  const [minAge, setMinAge] = useState(0);
  const [category, setCategory] = useState("");
  const [sortBy, setSortBy] = useState<"size" | "name" | "mtime" | "oldest">("size");
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const runRef = useRef(0);
  const [result, setResult] = useState<SearchResponse | null>(null);
  const [selected, setSelected] = useState<Map<string, CleanupTarget>>(new Map());

  const runSearch = useCallback(
    async (nextOffset = 0) => {
      if (!hasScan) return;
      const run = ++runRef.current;
      setLoading(true);
      setError("");
      try {
        const res = await callNative<SearchResponse>(
          "search_all_files",
          query.trim(),
          Number(minMb) || 0,
          minAge,
          ext.trim(),
          sortBy,
          nextOffset,
          PAGE_SIZE,
          category
        );
        if (run !== runRef.current) return; // a newer search has started
        setResult(res);
        setOffset(nextOffset);
      } catch (err) {
        if (run !== runRef.current) return;
        setResult(null);
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (run === runRef.current) setLoading(false);
      }
    },
    [hasScan, query, minMb, minAge, ext, sortBy, category]
  );

  // Results follow the filters. Typing waits a moment, so a search starts once per word.
  useEffect(() => {
    if (!hasScan) return;
    const id = window.setTimeout(() => runSearch(0), 300);
    return () => window.clearTimeout(id);
  }, [hasScan, runSearch, source.id, cleanedPaths]);

  useEffect(() => setSelected(new Map()), [source.id, cleanedPaths]);

  if (!hasScan) {
    return (
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] p-10 text-center">
        <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
          {L("Scan a drive or folder first to search every file.")}
        </p>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          {L("Choose a drive in the sidebar, then filter by name, extension, size, or age.")}
        </p>
      </div>
    );
  }

  const items = result?.items || [];
  const totalMatches = result?.total_matches || 0;
  const pageStart = totalMatches === 0 ? 0 : offset + 1;
  const pageEnd = Math.min(totalMatches, offset + items.length);

  const toggleItem = (item: SearchFileItem) => {
    const safety = mapSafety(item);
    if (safety === "protected" || isPathExcluded(item.path, exclusions)) return;
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(item.path)) {
        next.delete(item.path);
      } else {
        next.set(item.path, {
          id: item.path,
          label: item.name,
          path: item.path,
          sizeBytes: item.size_bytes,
          safety,
          reason: item.risk_reason,
        });
      }
      return next;
    });
  };

  const selectedList = Array.from(selected.values()).filter(
    (t) => !isPathExcluded(t.path, exclusions)
  );
  const selectedBytes = selectedList.reduce((acc, t) => acc + t.sizeBytes, 0);

  return (
    <div className="space-y-3">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          runSearch(0);
        }}
        className="flex flex-wrap items-center gap-2 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] px-3 py-2.5"
      >
        <div className="flex items-center gap-2 flex-1 min-w-[180px]">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label={L("Search filename or path across drive")}
            placeholder={L("Search filename or path across drive...")}
            className="w-full bg-transparent text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
          />
        </div>

        <input
          type="text"
          value={ext}
          onChange={(e) => setExt(e.target.value)}
          aria-label={L("File extension")}
          placeholder={L("Ext (.iso)")}
          className="w-24 px-2 py-1.5 text-xs font-mono rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100"
        />

        <input
          type="number"
          min={0}
          step={1}
          value={minMb}
          onChange={(e) => setMinMb(e.target.value)}
          aria-label={L("Minimum size in MB")}
          placeholder={L("Min MB")}
          className="w-24 px-2 py-1.5 text-xs font-mono rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100"
        />

        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          aria-label={L("Filter by file type")}
          className="px-2 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200"
        >
          <option value="">{L("All Categories")}</option>
          <option value="Archives & Images">{L("Archives & Images")}</option>
          <option value="Media & Video">{L("Media & Video")}</option>
          <option value="Code & Packages">{L("Code & Packages")}</option>
          <option value="Documents & Data">{L("Documents & Data")}</option>
          <option value="Logs, Cache & Temp">{L("Logs, Cache & Temp")}</option>
          <option value="Other Files">{L("Other Files")}</option>
        </select>

        <select
          value={minAge}
          onChange={(e) => setMinAge(Number(e.target.value))}
          aria-label={L("Filter by age")}
          className="px-2 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200"
        >
          <option value={0}>{L("Any Age")}</option>
          <option value={30}>{L("> 30 days untouched")}</option>
          <option value={90}>{L("> 90 days untouched")}</option>
          <option value={180}>{L("> 180 days untouched")}</option>
          <option value={365}>{L("> 1 year untouched")}</option>
        </select>

        <select
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as "size" | "name" | "mtime" | "oldest")}
          aria-label={L("Sort results")}
          className="px-2 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200"
        >
          <option value="size">{L("Largest First")}</option>
          <option value="oldest">{L("Oldest First")}</option>
          <option value="mtime">{L("Newest First")}</option>
          <option value="name">{L("Name (A-Z)")}</option>
        </select>

        <button
          type="submit"
          disabled={loading}
          className="px-3.5 py-1.5 text-xs font-semibold rounded bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-40"
        >
          {loading ? L("Searching...") : L("Search")}
        </button>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 px-1">
        <span className="font-mono tabular-nums">
          {result
            ? L("{count} matching files ({total}) · showing {start}-{end}", {
                count: formatNumber(totalMatches),
                total: result.total_matched_human,
                start: pageStart,
                end: pageEnd,
              })
            : L("Ready to search")}
        </span>
        <div className="flex items-center gap-2">
          {selectedList.length > 0 && (
            <button
              type="button"
              onClick={() => onQueueCleanup(selectedList)}
              className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded bg-blue-600 text-white hover:bg-blue-700"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {L("Clean {count} ({size})", {
                count: selectedList.length,
                size: formatBytes(selectedBytes),
              })}
            </button>
          )}
          {totalMatches > PAGE_SIZE && (
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                disabled={offset === 0 || loading}
                onClick={() => runSearch(Math.max(0, offset - PAGE_SIZE))}
                aria-label={L("Previous page")}
                className="p-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-30 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={offset + PAGE_SIZE >= totalMatches || loading}
                onClick={() => runSearch(offset + PAGE_SIZE)}
                aria-label={L("Next page")}
                className="p-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-30 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] overflow-hidden">
        {items.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400">
            {error ? error : loading ? L("Searching scanned files...") : L("No files match these filters.")}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <th className="py-2 pl-4 pr-2 w-10 font-medium">{L("Pick")}</th>
                  <th className="py-2 px-2 font-medium">{L("File & Location")}</th>
                  <th className="py-2 px-2 font-medium">{L("Safety")}</th>
                  <th className="py-2 px-2 font-medium text-right hidden sm:table-cell">{L("Modified")}</th>
                  <th className="py-2 px-2 font-medium text-right">{L("Size")}</th>
                  <th className="py-2 pl-2 pr-4 font-medium text-right">{L("Actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-[13px]">
                {items.map((item) => {
                  const safety = mapSafety(item);
                  const excluded = isPathExcluded(item.path, exclusions);
                  const disabled = safety === "protected" || excluded;
                  const checked = !disabled && selected.has(item.path);
                  return (
                    <tr key={item.path} className="h-10 hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-1.5 pl-4 pr-2">
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() => toggleItem(item)}
                          role="checkbox"
                          aria-checked={checked}
                          aria-label={L("Select {name}", { name: item.name })}
                          className="text-slate-500 hover:text-blue-600 disabled:opacity-30"
                        >
                          {checked ? (
                            <CheckSquare className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                        </button>
                      </td>
                      <td className="py-1.5 px-2 max-w-[380px]">
                        <div className="flex items-center gap-1.5 font-medium text-slate-900 dark:text-slate-100 truncate">
                          <FileIcon className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span className="truncate">{item.name}</span>
                        </div>
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate" title={item.path}>
                          {middleTruncatePath(item.dir_path, 62)}
                        </div>
                      </td>
                      <td className="py-1.5 px-2 text-xs">
                        <span className={SAFETY_META[safety].textClass}>
                          {SAFETY_META[safety].shortLabel}
                        </span>
                      </td>
                      <td className="py-1.5 px-2 text-right font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap hidden sm:table-cell">
                        {item.mtime_str || ""}
                      </td>
                      <td className="py-1.5 px-2 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {item.size_human}
                      </td>
                      <td className="py-1.5 pl-2 pr-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onOpenInExplorer(item.path)}
                            title={L("Show in File Explorer")}
                            aria-label={L("Show in File Explorer")}
                            className="p-1 rounded text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onAskAdvisor({
                                path: item.path,
                                name: item.name,
                                kind: "file",
                                sizeBytes: item.size_bytes,
                                modifiedAt: item.mtime_str,
                                ageDays: item.age_days,
                                ext: item.ext,
                                parentPath: item.dir_path,
                                sourceType: source.kind,
                                existingNote: item.risk_reason,
                              })
                            }
                            title={L("Ask AI Advisor")}
                            aria-label={L("Ask AI Advisor")}
                            className="p-1 rounded text-slate-500 hover:text-blue-600 dark:hover:text-blue-400"
                          >
                            <Sparkles className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onToggleExclusion(item.path)}
                            title={excluded ? L("Remove from Always Keep") : L("Protect in Always Keep")}
                            aria-label={excluded ? L("Remove from Always Keep") : L("Protect in Always Keep")}
                            className={`p-1 rounded ${
                              excluded ? "text-amber-500" : "text-slate-500 dark:text-slate-400 hover:text-amber-500"
                            }`}
                          >
                            <Shield className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
