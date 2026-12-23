import React, { useMemo, useState } from "react";
import { AllDrivesBloatPanel } from "./AllDrivesBloatPanel";
import { FindAnyFilePanel } from "./FindAnyFilePanel";
import { L } from "../lib/i18n";
import {
  CheckSquare,
  Copy,
  File as FileIcon,
  Folder,
  FolderOpen,
  Layers,
  Search,
  Shield,
  Sparkles,
  Square,
} from "lucide-react";
import type {
  ActiveSource,
  AdvisorTarget,
  AppLanguage,
  CleanupTarget,
  DuplicateGroup,
  StorageCategory,
  StorageNode,
  ToastMessage,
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
import type { FuzzyDuplicateGroup } from "../lib/fuzzyDuplicates";
import { SelectionBar } from "./SelectionBar";
import { t } from "../lib/i18n";

interface ExplorerBloatViewProps {
  lang: AppLanguage;
  source: ActiveSource;
  tree: StorageNode;
  nativeFuzzyGroups?: FuzzyDuplicateGroup[] | null;
  /** Largest files and cache folders across the whole scan (not just what the map keeps). */
  nativeExplorer?: { files: StorageNode[]; bloatDirs: StorageNode[] } | null;
  exclusions: string[];
  stagedPaths: Set<string>;
  duplicates: DuplicateGroup[];
  duplicatesScanning: boolean;
  onCancelDuplicates: () => void;
  duplicatesProgress: { hashed: number; total: number } | null;
  onScanDuplicates: (minSizeKb: number) => void;
  onAskAdvisor: (target: AdvisorTarget) => void;
  onToggleExclusion: (path: string) => void;
  onToggleStageTarget: (target: CleanupTarget) => void;
  onQueueCleanup: (targets: CleanupTarget[]) => void;
  onOpenInExplorer: (path: string) => void;
  onMessage: (tone: ToastMessage["tone"], title: string, detail?: string) => void;
  cleanedPaths: string[];
}

const MAX_ROWS = 300;

type ExplorerSubTab = "alldrives" | "largest" | "bloat" | "find" | "duplicates" | "fuzzy";
type DupKeepStrategy = "newest" | "oldest" | "shortest";

export const ExplorerBloatView: React.FC<ExplorerBloatViewProps> = ({
  lang,
  source,
  tree,
  nativeFuzzyGroups,
  nativeExplorer,
  exclusions,
  stagedPaths,
  duplicates,
  duplicatesScanning,
  onCancelDuplicates,
  duplicatesProgress,
  onScanDuplicates,
  onAskAdvisor,
  onToggleExclusion,
  onToggleStageTarget,
  onQueueCleanup,
  onOpenInExplorer,
  onMessage,
  cleanedPaths,
}) => {
  const [subTab, setSubTab] = useState<ExplorerSubTab>(tree.id === "empty" ? "alldrives" : "largest");
  const [query, setQuery] = useState("");
  const [catFilter, setCatFilter] = useState<StorageCategory | "all">("all");
  const [minAgeDays, setMinAgeDays] = useState<number>(0);
  const [sortBy, setSortBy] = useState<"size" | "age" | "name">("size");
  const [dupMinKb, setDupMinKb] = useState<number>(100);
  const [dupKeepStrategy, setDupKeepStrategy] = useState<DupKeepStrategy>("newest");
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());

  const fuzzyGroups = useMemo(() => nativeFuzzyGroups ?? [], [nativeFuzzyGroups]);

  const fuzzyLoading = !nativeFuzzyGroups && tree.id !== "empty";

  const fuzzyReclaimableTotal = useMemo(
    () => fuzzyGroups.reduce((acc, g) => acc + g.reclaimableBytes, 0),
    [fuzzyGroups]
  );

  const { allFiles, bloatDirs } = useMemo(() => {
    if (nativeExplorer) return { allFiles: nativeExplorer.files, bloatDirs: nativeExplorer.bloatDirs };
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
  }, [tree, nativeExplorer]);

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

    return list.slice(0, MAX_ROWS);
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
            reason: L("Exact SHA-256 duplicate ({hashShort})", { hashShort: g.hashShort }),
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
            reason: `${L(g.reason)} (${L(item.matchTag)})`,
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

  /** A copy that stays whatever is ticked: a protected file or one on the Always Keep list. */
  const isLocked = (copy: DuplicateGroup["copies"][number]) =>
    copy.safety === "protected" || isPathExcluded(copy.path, exclusions);

  const toggleCopy = (group: DuplicateGroup, path: string) => {
    const othersGone = group.copies.every((c) => c.path === path || (selectedPaths.has(c.path) && !isLocked(c)));
    if (!selectedPaths.has(path) && othersGone) {
      onMessage("warning", L("Keep at least one copy"), L("Every other copy of this file is already selected."));
      return;
    }
    togglePath(path, false);
  };

  // The same copies can also be ticked in the other lists, so the last check is made here.
  const reviewSelected = () => {
    const chosen = new Set(selectedTargets.map((item) => item.path));
    let kept = 0;
    for (const group of duplicates) {
      if (!group.copies.every((c) => chosen.has(c.path))) continue;
      const keeper = pickKeeperPath(group.copies);
      if (keeper) chosen.delete(keeper);
      kept += 1;
    }
    if (kept) {
      onMessage(
        "info",
        L("One copy of each file is kept"),
        L("Every copy of a duplicate was selected, so DriveSweep left one out.")
      );
    }
    onQueueCleanup(selectedTargets.filter((item) => chosen.has(item.path)));
  };

  const pickKeeperPath = (copies: DuplicateGroup["copies"]): string | null => {
    if (copies.length === 0) return null;
    // A copy that cannot be deleted is the one to keep, so nothing extra is left behind.
    const locked = copies.filter(isLocked);
    const ordered = [...(locked.length ? locked : copies)].sort((a, b) => {
      if (dupKeepStrategy === "oldest") {
        return a.modifiedAt.localeCompare(b.modifiedAt) || a.path.length - b.path.length;
      }
      if (dupKeepStrategy === "shortest") {
        return a.path.length - b.path.length || b.modifiedAt.localeCompare(a.modifiedAt);
      }
      return b.modifiedAt.localeCompare(a.modifiedAt) || a.path.length - b.path.length;
    });
    return ordered[0].path;
  };

  const selectRedundantDuplicates = () => {
    const next = new Set(selectedPaths);
    for (const g of duplicates) {
      const keeper = pickKeeperPath(g.copies);
      for (const c of g.copies) {
        if (c.path !== keeper && !isLocked(c)) next.add(c.path);
        else next.delete(c.path);
      }
    }
    setSelectedPaths(next);
  };

  const selectOlderFuzzyClones = () => {
    const next = new Set(selectedPaths);
    for (const g of fuzzyGroups) {
      for (const item of g.items) {
        if (!item.keepRecommended && item.safety !== "protected" && !isPathExcluded(item.path, exclusions)) {
          next.add(item.path);
        }
      }
    }
    setSelectedPaths(next);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {t(lang, "explorerTitle")}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {L("Large files, rebuildable caches, exact duplicates and copies in {place}, plus bloat across all drives.", { place: source.label })}
          </p>
        </div>

        {/* Sub-view switcher */}
        <div className="inline-flex flex-wrap rounded-md border border-slate-200 dark:border-slate-700 p-0.5 bg-white dark:bg-[#111827]">
          {(
            [
              ["alldrives", L("All-Drives Bloat")],
              ["largest", `${t(lang, "largestFiles")} (${formatNumber(allFiles.length)})`],
              ["bloat", `${t(lang, "devCacheBloat")} (${formatNumber(bloatDirs.length)})`],
              ["find", L("Find Any File")],
              ["duplicates", `${t(lang, "exactDuplicates")} (${duplicates.length})`],
              ["fuzzy", `${t(lang, "fuzzyDuplicates")} (${fuzzyGroups.length})`],
            ] as Array<[ExplorerSubTab, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={subTab === id}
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

      {subTab === "alldrives" ? (
        <AllDrivesBloatPanel
          exclusions={exclusions}
          onQueueCleanup={onQueueCleanup}
          onToggleExclusion={onToggleExclusion}
          onOpenInExplorer={onOpenInExplorer}
          cleanedPaths={cleanedPaths}
        />
      ) : subTab === "find" ? (
        <FindAnyFilePanel
          source={source}
          hasScan={tree.id !== "empty"}
          exclusions={exclusions}
          onAskAdvisor={onAskAdvisor}
          onToggleExclusion={onToggleExclusion}
          onQueueCleanup={onQueueCleanup}
          onOpenInExplorer={onOpenInExplorer}
          cleanedPaths={cleanedPaths}
        />
      ) : subTab === "largest" || subTab === "bloat" ? (
        <>
          {/* Filter Bar */}
          <div className="flex flex-wrap items-center gap-2.5 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] px-3 py-2.5">
            <div className="flex items-center gap-2 flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 shrink-0" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={L("Search file names, extensions, or folder paths...")}
                aria-label={L("Search file names, extensions, or folder paths...")}
                className="w-full bg-transparent text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
              />
            </div>

            <select
              value={catFilter}
              onChange={(e) => setCatFilter(e.target.value as StorageCategory | "all")}
              aria-label={L("Filter by category")}
              className="px-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200"
            >
              <option value="all">{L("All Categories")}</option>
              {(Object.keys(CATEGORY_META) as StorageCategory[]).map((cat) => (
                <option key={cat} value={cat}>
                  {CATEGORY_META[cat].label}
                </option>
              ))}
            </select>

            <select
              value={minAgeDays}
              onChange={(e) => setMinAgeDays(Number(e.target.value))}
              aria-label={L("Filter by age")}
              className="px-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200"
            >
              <option value={0}>{L("Any Age")}</option>
              <option value={30}>{L("> 30 days untouched")}</option>
              <option value={90}>{L("> 90 days untouched")}</option>
              <option value={180}>{L("> 180 days untouched")}</option>
            </select>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as "size" | "age" | "name")}
              aria-label={L("Sort results")}
              className="px-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200"
            >
              <option value="size">{L("Sort: Largest First")}</option>
              <option value="age">{L("Sort: Oldest First")}</option>
              <option value="name">{L("Sort: Name (A to Z)")}</option>
            </select>
          </div>

          {/* High-Density Data Grid */}
          <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] overflow-hidden">
            {filteredItems.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400">
                {tree.id === "empty"
                  ? L("Scan a drive or folder first to list its largest files.")
                  : L("No entries match your active filters.")}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 pl-4 pr-2 w-8"><span className="sr-only">{L("Select")}</span></th>
                      <th className="py-2.5 px-2 font-medium">{L("Item & Path")}</th>
                      <th className="py-2.5 px-2 font-medium hidden md:table-cell">{L("Category · Safety")}</th>
                      <th className="py-2.5 px-2 font-medium text-right hidden sm:table-cell">{L("Age")}</th>
                      <th className="py-2.5 px-2 font-medium text-right">{L("Size")}</th>
                      <th className="py-2.5 pl-2 pr-4 font-medium text-right">{L("Actions")}</th>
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
                              role="checkbox"
                              aria-checked={checked}
                              onClick={() => togglePath(item.path, disabled)}
                              className="text-slate-500 dark:text-slate-400 hover:text-blue-600 disabled:opacity-30"
                              aria-label={L("Select {name}", { name: item.name })}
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
                                    <span className="ml-1.5 text-[11px] font-normal text-amber-700 dark:text-amber-400">
                                      {L("· Always Keep")}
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
                            {L("{n}d", { n: formatNumber(item.ageDays) })}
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
                                      ? L("Remove from What-If Preview")
                                      : L("Stage in What-If Space Preview")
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
                                title={L("Ask AI Cleanup Advisor")}
                              aria-label={L("Ask AI Cleanup Advisor")}
                              >
                                <Sparkles className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onOpenInExplorer(item.path)}
                                title={L("Show in File Explorer")}
                                aria-label={L("Show in File Explorer")}
                                className="p-1.5 rounded text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                              >
                                <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onToggleExclusion(item.path)}
                                className={`p-1.5 rounded transition-colors ${
                                  excluded
                                    ? "text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40"
                                    : "text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
                                }`}
                                title={excluded ? L("Remove from Always Keep") : L("Protect in Always Keep")}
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
                <span>{L("Minimum file size")}</span>
                <select
                  value={dupMinKb}
                  onChange={(e) => setDupMinKb(Number(e.target.value))}
                  className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
                >
                  <option value={10}>{"10 KB"}</option>
                  <option value={100}>{"100 KB"}</option>
                  <option value={1024}>{"1 MB"}</option>
                  <option value={10240}>{"10 MB"}</option>
                </select>
              </label>
              <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                <span>{L("Keep:")}</span>
                <select
                  value={dupKeepStrategy}
                  onChange={(e) => setDupKeepStrategy(e.target.value as DupKeepStrategy)}
                  aria-label={L("Choose which copy to keep per duplicate group")}
                  className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                >
                  <option value="newest">{L("Keep Newest Copy")}</option>
                  <option value="oldest">{L("Keep Oldest Copy")}</option>
                  <option value="shortest">{L("Keep Shortest Path")}</option>
                </select>
              </label>
              <span className="text-slate-500 dark:text-slate-400 hidden sm:inline">
                {L("Compares the contents of same-size files on this PC, so only true copies are listed.")}
              </span>
            </div>

            <div className="flex items-center gap-2">
              {duplicates.length > 0 && (
                <button
                  type="button"
                  onClick={selectRedundantDuplicates}
                  className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {L("Select Extra Copies")}
                </button>
              )}
              {duplicatesScanning && (
                <button
                  type="button"
                  onClick={onCancelDuplicates}
                  className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                >
                  {L("Cancel")}
                </button>
              )}
              <button
                type="button"
                disabled={duplicatesScanning}
                onClick={() => onScanDuplicates(dupMinKb)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-40 transition-colors"
              >
                <Copy className="w-3.5 h-3.5" />
                {duplicatesScanning ? L("Hashing...") : L("Find Exact Duplicates")}
              </button>
            </div>
          </div>

          {duplicatesScanning && duplicatesProgress && (
            <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] px-4 py-3 text-xs">
              <div className="flex justify-between mb-1.5">
                <span className="text-slate-700 dark:text-slate-300 font-medium">
                  {L("Computing SHA-256 checksums locally...")}
                </span>
                <span className="font-mono tabular-nums text-slate-500">
                  {formatNumber(duplicatesProgress.hashed)} / {formatNumber(duplicatesProgress.total)}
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
                {L("No duplicate scan results yet")}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                {L("Click \"Find Exact Duplicates\" to compare files by byte size and SHA-256 digest.")}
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
                      <span className="text-slate-500 dark:text-slate-400">·</span>
                      <span className="font-mono text-slate-500 dark:text-slate-400">
                        {L("sha256:{hashShort}", { hashShort: group.hashShort })}
                      </span>
                      <span className="text-slate-500 dark:text-slate-400">·</span>
                      <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        {L("{copyCount} copies × {sizeBytes}", { copyCount: group.copyCount, sizeBytes: formatBytes(group.sizeBytes) })}
                      </span>
                    </div>
                    <span className="font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                      {L("Reclaim {reclaimableBytes}", { reclaimableBytes: formatBytes(group.reclaimableBytes) })}
                    </span>
                  </div>

                  <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {(() => {
                      const keeperPath = pickKeeperPath(group.copies);
                      return group.copies.map((copy) => {
                      const excluded = isLocked(copy);
                      const checked = !excluded && selectedPaths.has(copy.path);
                      const isKeeper = copy.path === keeperPath;
                      return (
                        <div
                          key={copy.path}
                          className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/40"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <button
                              type="button"
                              disabled={excluded}
                              onClick={() => toggleCopy(group, copy.path)}
                              role="checkbox"
                              aria-checked={checked}
                              aria-label={L("Select {name}", { name: copy.path })}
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
                                {L("Modified {modifiedAt}", { modifiedAt: copy.modifiedAt })}
                                {isKeeper && (
                                  <span className="ml-2 font-medium text-emerald-700 dark:text-emerald-400">
                                    {L("· Recommended to keep")}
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
                            title={L("Ask AI Cleanup Advisor")}
                              aria-label={L("Ask AI Cleanup Advisor")}
                          >
                            <Sparkles className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    });
                    })()}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        /* Versioned & Copy Clones Sub-view */
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] px-4 py-3 text-xs">
            <div className="space-y-0.5">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                {fuzzyGroups.length === 1
                  ? L("1 group of copies or versions found")
                  : L("{count} groups of copies or versions found", { count: formatNumber(fuzzyGroups.length) })}
                {fuzzyReclaimableTotal > 0 && (
                  <span className="ml-2 font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                    · {L("{size} reclaimable", { size: formatBytes(fuzzyReclaimableTotal) })}
                  </span>
                )}
              </div>
              <div className="text-slate-500 dark:text-slate-400">
                {L("Finds older installer versions (such as _v10.8 next to _v11.0), browser copies such as (1), and _copy or _backup files.")}
              </div>
            </div>
            {fuzzyGroups.length > 0 && (
              <button
                type="button"
                onClick={selectOlderFuzzyClones}
                className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0"
              >
                {L("Select Older & Copy Clones")}
              </button>
            )}
          </div>

          {fuzzyGroups.length === 0 ? (
            <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] p-10 text-center">
              <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                {fuzzyLoading
                  ? L("Still looking for copies and older versions...")
                  : L("No copies or older versions found in {place}", { place: source.label })}
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                {L("Listed here: browser copies such as \"setup (1).exe\", backups such as \"report_backup.pdf\", and several versions of one installer. Files that only share a name must also be the same size.")}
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
                      <span className="text-slate-500 dark:text-slate-400">·</span>
                      <span className="text-slate-500 dark:text-slate-400">{L(group.reason)}</span>
                    </div>
                    <span className="font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                      {L("Reclaim {reclaimableBytes}", { reclaimableBytes: formatBytes(group.reclaimableBytes) })}
                    </span>
                  </div>

                  <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {group.items.map((item) => {
                      const excluded = item.safety === "protected" || isPathExcluded(item.path, exclusions);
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
                              role="checkbox"
                              aria-checked={checked}
                              onClick={() => togglePath(item.path, excluded)}
                              className="text-slate-500 hover:text-blue-600 disabled:opacity-30"
                              aria-label={L("Select {name}", { name: item.name })}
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
                                  [{L(item.matchTag)}]
                                </span>
                              </div>
                              <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                {middleTruncatePath(item.path, 66)}
                                <span className="ml-2 font-sans">
                                  {L("· {ageDays}d old", { ageDays: item.ageDays })}
                                </span>
                                {item.keepRecommended && (
                                  <span className="ml-2 font-sans font-medium text-emerald-700 dark:text-emerald-400">
                                    {L("· Recommended to keep")}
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
                                    reason: `${L(group.reason)} (${L(item.matchTag)})`,
                                  })
                                }
                                className={`p-1.5 rounded transition-colors ${
                                  staged
                                    ? "text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/50"
                                    : "text-slate-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                                }`}
                                title={staged ? L("Remove from What-If Preview") : L("Stage in What-If Preview")}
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
                              title={L("Ask AI Cleanup Advisor")}
                              aria-label={L("Ask AI Cleanup Advisor")}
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
        <SelectionBar
          count={selectedTargets.length}
          bytes={selectedBytes}
          onClear={() => setSelectedPaths(new Set())}
          onReview={reviewSelected}
        />
      )}
    </div>
  );
};
