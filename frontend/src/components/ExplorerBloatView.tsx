import React, { useMemo, useState } from "react";
import {
  CheckSquare,
  Copy,
  File as FileIcon,
  Folder,
  Layers,
  Search,
  Shield,
  Sparkles,
  Square,
  Trash2,
} from "lucide-react";
import type {
  ActiveSource,
  AdvisorTarget,
  AppLanguage,
  CleanupTarget,
  DuplicateGroup,
  StorageCategory,
  StorageNode,
} from "../types";
import {
  CATEGORY_META,
  SAFETY_META,
  formatBytes,
  formatNumber,
  isPathExcluded,
  middleTruncatePath,
  normPath,
} from "../lib/format";
import { findFuzzyDuplicates, type FuzzyDuplicateGroup } from "../lib/fuzzyDuplicates";
import { t } from "../lib/i18n";

interface ExplorerBloatViewProps {
  lang: AppLanguage;
  source: ActiveSource;
  tree: StorageNode;
  nativeFuzzyGroups?: FuzzyDuplicateGroup[];
  exclusions: string[];
  stagedPaths: Set<string>;
  duplicates: DuplicateGroup[];
  duplicatesScanning: boolean;
  duplicatesProgress: { hashed: number; total: number } | null;
  onScanDuplicates: (minSizeKb: number) => void;
  onAskAdvisor: (target: AdvisorTarget) => void;
  onToggleExclusion: (path: string) => void;
  onToggleStageTarget: (target: CleanupTarget) => void;
  onQueueCleanup: (targets: CleanupTarget[]) => void;
}

type ExplorerSubTab = "largest" | "bloat" | "duplicates" | "fuzzy";

export const ExplorerBloatView: React.FC<ExplorerBloatViewProps> = ({
  lang,
  source,
  tree,
  nativeFuzzyGroups,
  exclusions,
  stagedPaths,
  duplicates,
  duplicatesScanning,
  duplicatesProgress,
  onScanDuplicates,
  onAskAdvisor,
  onToggleExclusion,
  onToggleStageTarget,
  onQueueCleanup,
}) => {
  const [subTab, setSubTab] = useState<ExplorerSubTab>("largest");
  const [query, setQuery] = useState("");
  const [catFilter, setCatFilter] = useState<StorageCategory | "all">("all");
  const [minAgeDays, setMinAgeDays] = useState<number>(0);
  const [sortBy, setSortBy] = useState<"size" | "age" | "name">("size");
  const [dupMinKb, setDupMinKb] = useState<number>(100);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());

  const fuzzyGroups = useMemo(
    () =>
      nativeFuzzyGroups && nativeFuzzyGroups.length > 0
        ? nativeFuzzyGroups
        : findFuzzyDuplicates(tree, exclusions, 1024 * 1024),
    [nativeFuzzyGroups, tree, exclusions]
  );

  const fuzzyReclaimableTotal = useMemo(
    () => fuzzyGroups.reduce((acc, g) => acc + g.reclaimableBytes, 0),
    [fuzzyGroups]
  );

  const { allFiles, bloatDirs } = useMemo(() => {
    const files: StorageNode[] = [];
    const dirs: StorageNode[] = [];

    function walk(node: StorageNode) {
      if (node.kind === "file" && node.size > 0) {
        files.push(node);
      } else if (node.kind === "dir") {
        if (node.path !== tree.path && (node.isDevBloat || node.safety === "safe") && node.size > 0) {
          dirs.push(node);
        }
        if (node.children) {
          for (const c of node.children) walk(c);
        }
      }
    }
    walk(tree);
    return { allFiles: files, bloatDirs: dirs };
  }, [tree]);

  const filteredItems = useMemo(() => {
    const base = subTab === "bloat" ? bloatDirs : allFiles;
    const q = query.trim().toLowerCase();
    const list = base.filter((item) => {
      if (catFilter !== "all" && item.category !== catFilter) return false;
      if (minAgeDays > 0 && item.ageDays < minAgeDays) return false;
      if (q && !item.name.toLowerCase().includes(q) && !item.path.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });

    if (sortBy === "age") list.sort((a, b) => b.ageDays - a.ageDays);
    else if (sortBy === "name") list.sort((a, b) => a.name.localeCompare(b.name));
    else list.sort((a, b) => b.size - a.size);

    return list.slice(0, 150);
  }, [subTab, bloatDirs, allFiles, query, catFilter, minAgeDays, sortBy]);

  const itemByPath = useMemo(() => {
    const map = new Map<string, CleanupTarget>();
    for (const f of [...allFiles, ...bloatDirs]) {
      map.set(f.path, {
        id: f.id,
        label: f.name,
        path: f.path,
        sizeBytes: f.size,
        safety: f.safety,
        reason: f.riskReason,
      });
    }
    for (const g of duplicates) {
      for (const c of g.copies) {
        if (!map.has(c.path)) {
          map.set(c.path, {
            id: c.path,
            label: c.name,
            path: c.path,
            sizeBytes: c.sizeBytes,
            safety: c.safety,
            reason: `Exact SHA-256 duplicate (${g.hashShort})`,
          });
        }
      }
    }
    for (const g of fuzzyGroups) {
      for (const item of g.items) {
        if (!map.has(item.path)) {
          map.set(item.path, {
            id: item.path,
            label: item.name,
            path: item.path,
            sizeBytes: item.sizeBytes,
            safety: item.safety,
            reason: `${g.reason} (${item.matchTag})`,
          });
        }
      }
    }
    return map;
  }, [allFiles, bloatDirs, duplicates, fuzzyGroups]);

  const selectedTargets = useMemo(() => {
    const out: CleanupTarget[] = [];
    for (const p of selectedPaths) {
      if (isPathExcluded(p, exclusions)) continue;
      const t = itemByPath.get(p);
      if (t && t.safety !== "protected") out.push(t);
    }
    return out;
  }, [selectedPaths, itemByPath, exclusions]);

  const selectedBytes = selectedTargets.reduce((acc, t) => acc + t.sizeBytes, 0);

  const togglePath = (path: string, disabled: boolean) => {
    if (disabled) return;
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const selectRedundantDuplicates = () => {
    const next = new Set(selectedPaths);
    for (const g of duplicates) {
      for (const c of g.copies) {
        if (!c.keepRecommended && !isPathExcluded(c.path, exclusions)) {
          next.add(c.path);
        }
      }
    }
    setSelectedPaths(next);
  };

  const selectOlderFuzzyClones = () => {
    const next = new Set(selectedPaths);
    for (const g of fuzzyGroups) {
      for (const item of g.items) {
        if (!item.keepRecommended && !isPathExcluded(item.path, exclusions)) {
          next.add(item.path);
        }
      }
    }
    setSelectedPaths(next);
  };

  return (
    <div className="space-y-4 pb-20">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {t(lang, "explorerTitle")}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Search large files, stale build directories, exact SHA-256 duplicates, and versioned/copy clones inside {source.label}.
          </p>
        </div>

        {/* Sub-view switcher */}
        <div className="inline-flex flex-wrap rounded-md border border-slate-200 dark:border-slate-700 p-0.5 bg-white dark:bg-[#111827]">
          {(
            [
              ["largest", `${t(lang, "largestFiles")} (${formatNumber(allFiles.length)})`],
              ["bloat", `${t(lang, "devCacheBloat")} (${formatNumber(bloatDirs.length)})`],
              ["duplicates", `${t(lang, "exactDuplicates")} (${duplicates.length})`],
              ["fuzzy", `${t(lang, "fuzzyDuplicates")} (${fuzzyGroups.length})`],
            ] as Array<[ExplorerSubTab, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id)}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors ${
                subTab === id
                  ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {subTab === "largest" || subTab === "bloat" ? (
        <>
          {/* Filter Bar */}
          <div className="flex flex-wrap items-center gap-2.5 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] px-3 py-2.5">
            <div className="flex items-center gap-2 flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 shrink-0" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search file names, extensions, or folder paths..."
                className="w-full bg-transparent text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
              />
            </div>

            <select
              value={catFilter}
              onChange={(e) => setCatFilter(e.target.value as StorageCategory | "all")}
              aria-label="Filter by category"
              className="px-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200"
            >
              <option value="all">All Categories</option>
              {(Object.keys(CATEGORY_META) as StorageCategory[]).map((cat) => (
                <option key={cat} value={cat}>
                  {CATEGORY_META[cat].label}
                </option>
              ))}
            </select>

            <select
              value={minAgeDays}
              onChange={(e) => setMinAgeDays(Number(e.target.value))}
              aria-label="Filter by age"
              className="px-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200"
            >
              <option value={0}>Any Age</option>
              <option value={30}>&gt; 30 days untouched</option>
              <option value={90}>&gt; 90 days untouched</option>
              <option value={180}>&gt; 180 days untouched</option>
            </select>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as "size" | "age" | "name")}
              aria-label="Sort results"
              className="px-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200"
            >
              <option value="size">Sort: Largest First</option>
              <option value="age">Sort: Oldest First</option>
              <option value="name">Sort: Name (A–Z)</option>
            </select>
          </div>

          {/* High-Density Data Grid */}
          <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] overflow-hidden">
            {filteredItems.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400">
                No entries match your active filters.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 pl-4 pr-2 w-8"></th>
                      <th className="py-2.5 px-2 font-medium">Item &amp; Path</th>
                      <th className="py-2.5 px-2 font-medium hidden md:table-cell">Category · Safety</th>
                      <th className="py-2.5 px-2 font-medium text-right hidden sm:table-cell">Age</th>
                      <th className="py-2.5 px-2 font-medium text-right">Size</th>
                      <th className="py-2.5 pl-2 pr-4 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-[13px]">
                    {filteredItems.map((item) => {
                      const excluded = isPathExcluded(item.path, exclusions);
                      const disabled = excluded || item.safety === "protected";
                      const checked = !disabled && selectedPaths.has(item.path);

                      return (
                        <tr
                          key={item.id}
                          className={`h-11 transition-colors ${
                            excluded
                              ? "opacity-55"
                              : "hover:bg-slate-50 dark:hover:bg-slate-800/40"
                          }`}
                        >
                          <td className="pl-4 pr-2">
                            <button
                              type="button"
                              disabled={disabled}
                              onClick={() => togglePath(item.path, disabled)}
                              className="text-slate-500 dark:text-slate-400 hover:text-blue-600 disabled:opacity-30"
                              aria-label={`Select ${item.name}`}
                            >
                              {checked ? (
                                <CheckSquare className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                              ) : (
                                <Square className="w-4 h-4" />
                              )}
                            </button>
                          </td>
                          <td className="py-1.5 px-2 max-w-[340px]">
                            <div className="flex items-center gap-2 min-w-0">
                              {item.kind === "dir" ? (
                                <Folder className="w-4 h-4 text-blue-500 shrink-0" />
                              ) : (
                                <FileIcon className="w-4 h-4 text-slate-400 shrink-0" />
                              )}
                              <div className="min-w-0">
                                <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                                  {item.name}
                                  {excluded && (
                                    <span className="ml-1.5 text-[11px] font-normal text-amber-600 dark:text-amber-400">
                                      · Always Keep
                                    </span>
                                  )}
                                </div>
                                <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                  {middleTruncatePath(item.path, 62)}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="py-1.5 px-2 text-xs text-slate-500 dark:text-slate-400 hidden md:table-cell whitespace-nowrap">
                            <span>{CATEGORY_META[item.category].label}</span>
                            <span className="mx-1.5 text-slate-300 dark:text-slate-700">·</span>
                            <span className={SAFETY_META[item.safety].textClass}>
                              {SAFETY_META[item.safety].shortLabel}
                            </span>
                          </td>
                          <td className="py-1.5 px-2 text-right font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400 hidden sm:table-cell whitespace-nowrap">
                            {item.ageDays}d
                          </td>
                          <td className="py-1.5 px-2 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                            {formatBytes(item.size)}
                          </td>
                          <td className="py-1.5 pl-2 pr-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              {!disabled && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onToggleStageTarget({
                                      id: item.id,
                                      label: item.name,
                                      path: item.path,
                                      sizeBytes: item.size,
                                      safety: item.safety,
                                      reason: item.riskReason,
                                    })
                                  }
                                  className={`p-1.5 rounded transition-colors ${
                                    stagedPaths.has(normPath(item.path))
                                      ? "text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/50"
                                      : "text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                                  }`}
                                  title={
                                    stagedPaths.has(normPath(item.path))
                                      ? "Remove from What-If Preview"
                                      : "Stage in What-If Space Preview"
                                  }
                                >
                                  <Layers className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  onAskAdvisor({
                                    path: item.path,
                                    name: item.name,
                                    kind: item.kind,
                                    sizeBytes: item.size,
                                    itemCount: item.itemCount,
                                    modifiedAt: item.modifiedAt,
                                    ageDays: item.ageDays,
                                    ext: item.ext,
                                    category: item.category,
                                    sourceType: source.kind,
                                    existingNote: item.riskReason,
                                  })
                                }
                                className="p-1.5 rounded text-slate-500 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 transition-colors"
                                title="Ask AI Cleanup Advisor"
                              >
                                <Sparkles className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onToggleExclusion(item.path)}
                                className={`p-1.5 rounded transition-colors ${
                                  excluded
                                    ? "text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40"
                                    : "text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
                                }`}
                                title={excluded ? "Remove from Always Keep" : "Protect in Always Keep"}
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
        </>
      ) : subTab === "duplicates" ? (
        /* SHA-256 Duplicates Sub-view */
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] px-4 py-3">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <label className="inline-flex items-center gap-2 text-slate-600 dark:text-slate-300">
                <span>Minimum file size</span>
                <select
                  value={dupMinKb}
                  onChange={(e) => setDupMinKb(Number(e.target.value))}
                  className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
                >
                  <option value={10}>10 KB</option>
                  <option value={100}>100 KB</option>
                  <option value={1024}>1 MB</option>
                  <option value={10240}>10 MB</option>
                </select>
              </label>
              <span className="text-slate-400 hidden sm:inline">
                {source.kind === "local"
                  ? "Hashes candidate files locally in your browser using WebCrypto SHA-256."
                  : source.kind === "import"
                    ? "Imported reports do not include raw file contents for cryptographic hashing."
                    : "Computes exact SHA-256 duplicate groups across the demo drive."}
              </span>
            </div>

            <div className="flex items-center gap-2">
              {duplicates.length > 0 && (
                <button
                  type="button"
                  onClick={selectRedundantDuplicates}
                  className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Select Extra Copies
                </button>
              )}
              <button
                type="button"
                disabled={duplicatesScanning || source.kind === "import"}
                onClick={() => onScanDuplicates(dupMinKb)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-40 transition-colors"
              >
                <Copy className="w-3.5 h-3.5" />
                {duplicatesScanning ? "Hashing..." : "Find Exact Duplicates"}
              </button>
            </div>
          </div>

          {duplicatesScanning && duplicatesProgress && (
            <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] px-4 py-3 text-xs">
              <div className="flex justify-between mb-1.5">
                <span className="text-slate-700 dark:text-slate-300 font-medium">
                  Computing SHA-256 checksums locally...
                </span>
                <span className="font-mono tabular-nums text-slate-500">
                  {duplicatesProgress.hashed} / {duplicatesProgress.total}
                </span>
              </div>
              <div className="h-1.5 w-full rounded bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-blue-600 transition-all"
                  style={{
                    width: `${
                      duplicatesProgress.total > 0
                        ? Math.round((duplicatesProgress.hashed / duplicatesProgress.total) * 100)
                        : 100
                    }%`,
                  }}
                />
              </div>
            </div>
          )}

          {duplicates.length === 0 && !duplicatesScanning ? (
            <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] p-10 text-center">
              <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                No duplicate scan results yet
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Click &ldquo;Find Exact Duplicates&rdquo; to compare files by byte size and SHA-256 digest.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {duplicates.map((group) => (
                <div
                  key={group.hashShort + group.name}
                  className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] overflow-hidden"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-slate-50/70 dark:bg-slate-900/40 border-b border-slate-200 dark:border-slate-800 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {group.name}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="font-mono text-slate-500 dark:text-slate-400">
                        sha256:{group.hashShort}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        {group.copyCount} copies × {formatBytes(group.sizeBytes)}
                      </span>
                    </div>
                    <span className="font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
                      Reclaim {formatBytes(group.reclaimableBytes)}
                    </span>
                  </div>

                  <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {group.copies.map((copy) => {
                      const excluded = isPathExcluded(copy.path, exclusions);
                      const checked = !excluded && selectedPaths.has(copy.path);
                      return (
                        <div
                          key={copy.path}
                          className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/40"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <button
                              type="button"
                              disabled={excluded}
                              onClick={() => togglePath(copy.path, excluded)}
                              className="text-slate-500 hover:text-blue-600 disabled:opacity-30"
                            >
                              {checked ? (
                                <CheckSquare className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                              ) : (
                                <Square className="w-4 h-4" />
                              )}
                            </button>
                            <div className="min-w-0">
                              <div className="font-mono text-slate-800 dark:text-slate-200 truncate">
                                {copy.path}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                Modified {copy.modifiedAt}
                                {copy.keepRecommended && (
                                  <span className="ml-2 font-medium text-emerald-600 dark:text-emerald-400">
                                    · Recommended to keep (newest)
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              onAskAdvisor({
                                path: copy.path,
                                name: copy.name,
                                kind: "file",
                                sizeBytes: copy.sizeBytes,
                                modifiedAt: copy.modifiedAt,
                                sourceType: source.kind,
                                existingNote: `Exact duplicate copy (${group.copyCount} total copies, sha256:${group.hashShort}).`,
                              })
                            }
                            className="p-1.5 rounded text-slate-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40 shrink-0"
                            title="Ask AI Cleanup Advisor"
                          >
                            <Sparkles className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        /* Versioned & Copy Clones Sub-view (works on Demo, Local, and Imported reports) */
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] px-4 py-3 text-xs">
            <div className="space-y-0.5">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                {fuzzyGroups.length} versioned or copy clone {fuzzyGroups.length === 1 ? "group" : "groups"} detected
                {fuzzyReclaimableTotal > 0 && (
                  <span className="ml-2 font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                    · {formatBytes(fuzzyReclaimableTotal)} reclaimable
                  </span>
                )}
              </div>
              <div className="text-slate-500 dark:text-slate-400">
                Catches superseded installers (<span className="font-mono">_v10.8</span> vs <span className="font-mono">_v11.0</span>), browser <span className="font-mono">(1)</span> duplicates, and <span className="font-mono">_Copy / _backup</span> files instantly across all scan sources.
              </div>
            </div>
            {fuzzyGroups.length > 0 && (
              <button
                type="button"
                onClick={selectOlderFuzzyClones}
                className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0"
              >
                Select Older &amp; Copy Clones
              </button>
            )}
          </div>

          {fuzzyGroups.length === 0 ? (
            <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] p-10 text-center">
              <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                No versioned or copy clones found in {source.label}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Try switching to Demo C:\, Demo D:\, or loading the sample full-drive report to inspect versioned installer and download clone detection.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {fuzzyGroups.map((group) => (
                <div
                  key={group.id}
                  className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] overflow-hidden"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-slate-50/70 dark:bg-slate-900/40 border-b border-slate-200 dark:border-slate-800 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900 dark:text-slate-100 capitalize">
                        {group.baseLabel}
                        <span className="font-mono lowercase text-slate-500">{group.ext}</span>
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-500 dark:text-slate-400">{group.reason}</span>
                    </div>
                    <span className="font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
                      Reclaim {formatBytes(group.reclaimableBytes)}
                    </span>
                  </div>

                  <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {group.items.map((item) => {
                      const excluded = isPathExcluded(item.path, exclusions);
                      const checked = !excluded && selectedPaths.has(item.path);
                      const staged = stagedPaths.has(normPath(item.path));
                      return (
                        <div
                          key={item.path}
                          className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/40"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <button
                              type="button"
                              disabled={excluded}
                              onClick={() => togglePath(item.path, excluded)}
                              className="text-slate-500 hover:text-blue-600 disabled:opacity-30"
                              aria-label={`Select ${item.name}`}
                            >
                              {checked ? (
                                <CheckSquare className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                              ) : (
                                <Square className="w-4 h-4" />
                              )}
                            </button>
                            <div className="min-w-0">
                              <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                                {item.name}
                                <span className="ml-2 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                  [{item.matchTag}]
                                </span>
                              </div>
                              <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                {middleTruncatePath(item.path, 66)}
                                <span className="ml-2 font-sans">
                                  · {item.ageDays}d old
                                </span>
                                {item.keepRecommended && (
                                  <span className="ml-2 font-sans font-medium text-emerald-600 dark:text-emerald-400">
                                    · Keep (Newest)
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                              {formatBytes(item.sizeBytes)}
                            </span>
                            {!excluded && (
                              <button
                                type="button"
                                onClick={() =>
                                  onToggleStageTarget({
                                    id: item.path,
                                    label: item.name,
                                    path: item.path,
                                    sizeBytes: item.sizeBytes,
                                    safety: item.safety,
                                    reason: `${group.reason} (${item.matchTag})`,
                                  })
                                }
                                className={`p-1.5 rounded transition-colors ${
                                  staged
                                    ? "text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/50"
                                    : "text-slate-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                                }`}
                                title={staged ? "Remove from What-If Preview" : "Stage in What-If Preview"}
                              >
                                <Layers className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                onAskAdvisor({
                                  path: item.path,
                                  name: item.name,
                                  kind: "file",
                                  sizeBytes: item.sizeBytes,
                                  ageDays: item.ageDays,
                                  modifiedAt: item.modifiedAt,
                                  sourceType: source.kind,
                                  existingNote: `${group.reason}. Variant tag: ${item.matchTag}.`,
                                })
                              }
                              className="p-1.5 rounded text-slate-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                              title="Ask AI Cleanup Advisor"
                            >
                              <Sparkles className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {selectedTargets.length > 0 && (
        <div className="fixed bottom-4 left-4 right-4 lg:left-[276px] z-20 flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-[#111827]/95 backdrop-blur-sm shadow-lg">
          <div className="text-xs">
            <span className="font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {selectedTargets.length} items selected
            </span>
            <span className="mx-2 text-slate-300 dark:text-slate-700">·</span>
            <span className="font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
              {formatBytes(selectedBytes)}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedPaths(new Set())}
              className="px-3 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
            >
              {t(lang, "clear")}
            </button>
            <button
              type="button"
              onClick={() => onQueueCleanup(selectedTargets)}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-md bg-blue-600 text-white hover:bg-blue-700 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {t(lang, "reviewAndClean")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
