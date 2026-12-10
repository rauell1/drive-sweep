import { L } from "../lib/i18n";
import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckSquare,
  FolderPlus,
  RefreshCw,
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
  CustomFolderRule,
  QuickCleanItem,
  SafetyTier,
  StorageNode,
} from "../types";
import {
  SAFETY_META,
  formatBytes,
  formatNumber,
  isPathExcluded,
  middleTruncatePath,
} from "../lib/format";
import { t } from "../lib/i18n";

interface QuickCleanViewProps {
  lang: AppLanguage;
  source: ActiveSource;
  tree: StorageNode;
  demoPresets: QuickCleanItem[];
  customFolders: CustomFolderRule[];
  exclusions: string[];
  loading: boolean;
  onRefreshDemoPresets: () => void;
  onAddCustomFolder: (name: string, path: string, contentsOnly: boolean) => void;
  onRemoveCustomFolder: (id: string) => void;
  onAskAdvisor: (target: AdvisorTarget) => void;
  onToggleExclusion: (path: string) => void;
  onQueueCleanup: (targets: CleanupTarget[]) => void;
}

interface UnifiedPresetRow {
  id: string;
  group: string;
  label: string;
  path: string;
  sizeBytes: number;
  fileCount: number;
  safety: SafetyTier;
  reason: string;
  runningApp?: string | null;
  contentsOnly: boolean;
  defaultChecked: boolean;
  isDockerPrune?: boolean;
  isCustom?: boolean;
}

function deriveLocalCleanableRows(tree: StorageNode): UnifiedPresetRow[] {
  const rows: UnifiedPresetRow[] = [];
  const seen = new Set<string>();

  function walk(node: StorageNode) {
    if (seen.has(node.path)) return;
    if (node.kind === "dir" && node.isDevBloat && node.size > 0) {
      seen.add(node.path);
      rows.push({
        id: `local-dev-${node.path}`,
        group: "Build & Dependency Caches",
        label: `${node.name} (${node.path.split("/").slice(-2, -1)[0] || tree.name})`,
        path: node.path,
        sizeBytes: node.size,
        fileCount: node.itemCount,
        safety: "safe",
        reason: node.riskReason,
        contentsOnly: false,
        defaultChecked: true,
      });
      return; // Do not double-count nested children inside a dev bloat directory
    }
    if (node.kind === "file" && (node.category === "cache" || node.safety === "safe") && node.size > 0) {
      seen.add(node.path);
      rows.push({
        id: `local-cache-${node.path}`,
        group: "Logs, Temp & Cache Files",
        label: node.name,
        path: node.path,
        sizeBytes: node.size,
        fileCount: 1,
        safety: "safe",
        reason: node.riskReason,
        contentsOnly: false,
        defaultChecked: true,
      });
      return;
    }
    if (node.kind === "file" && node.category === "archive" && node.size >= 10 * 1024 * 1024) {
      seen.add(node.path);
      rows.push({
        id: `local-arch-${node.path}`,
        group: "Large Installers & Archives (Review)",
        label: node.name,
        path: node.path,
        sizeBytes: node.size,
        fileCount: 1,
        safety: "review",
        reason: L("Large archive or installer image. Check you no longer need it."),
        contentsOnly: false,
        defaultChecked: false,
      });
      return;
    }
    if (node.children) {
      for (const c of node.children) walk(c);
    }
  }

  walk(tree);
  rows.sort((a, b) => b.sizeBytes - a.sizeBytes);
  return rows;
}

export const QuickCleanView: React.FC<QuickCleanViewProps> = ({
  lang,
  source,
  tree,
  demoPresets,
  customFolders,
  exclusions,
  loading,
  onRefreshDemoPresets,
  onAddCustomFolder,
  onRemoveCustomFolder,
  onAskAdvisor,
  onToggleExclusion,
  onQueueCleanup,
}) => {
  const [search, setSearch] = useState("");
  const [safetyFilter, setSafetyFilter] = useState<"all" | "safe" | "review">("all");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [hasInitializedSelection, setHasInitializedSelection] = useState<string>("");
  const [showAddForm, setShowAddForm] = useState(false);
  const [customName, setCustomName] = useState("");
  const [customPath, setCustomPath] = useState("");
  const [customContentsOnly, setCustomContentsOnly] = useState(true);

  const rows = useMemo<UnifiedPresetRow[]>(() => {
    const base: UnifiedPresetRow[] = demoPresets.map((p) => ({
      id: p.id,
      group: p.group,
      label: p.label,
      path: p.path,
      sizeBytes: p.size_bytes,
      fileCount: p.file_count,
      safety: p.risk_level === "critical" ? "protected" : p.risk_level === "caution" ? "review" : "safe",
      reason: p.safety_note || p.risk_reason,
      runningApp: p.running_app,
      contentsOnly: p.contents_only,
      defaultChecked: p.default_checked,
      isDockerPrune: p.is_docker_prune,
      isCustom: p.is_custom,
    }));

    for (const cf of customFolders) {
      if (!base.some((r) => r.path.toLowerCase() === cf.path.toLowerCase())) {
        base.push({
          id: cf.id,
          group: "Custom Folders",
          label: cf.name,
          path: cf.path,
          sizeBytes: 0,
          fileCount: 0,
          safety: "review",
          reason: L("Custom folder rule saved in DriveSweep settings. Re-scan to measure size."),
          contentsOnly: cf.contentsOnly,
          defaultChecked: false,
          isCustom: true,
        });
      }
    }
    return base;
  }, [demoPresets, customFolders]);

  // Initialize recommended selection when source changes
  const selectionKey = `${source.id}:${rows.length}`;
  if (hasInitializedSelection !== selectionKey && rows.length > 0) {
    const initial = new Set<string>();
    for (const r of rows) {
      if (r.defaultChecked && !isPathExcluded(r.path, exclusions)) {
        initial.add(r.id);
      }
    }
    setSelectedIds(initial);
    setHasInitializedSelection(selectionKey);
  }

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (safetyFilter !== "all" && r.safety !== safetyFilter) return false;
      if (q && !r.label.toLowerCase().includes(q) && !r.path.toLowerCase().includes(q) && !r.group.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [rows, search, safetyFilter]);

  const grouped = useMemo(() => {
    const map = new Map<string, UnifiedPresetRow[]>();
    for (const r of filteredRows) {
      const arr = map.get(r.group) || [];
      arr.push(r);
      map.set(r.group, arr);
    }
    return Array.from(map.entries());
  }, [filteredRows]);

  const selectedTargets = useMemo<CleanupTarget[]>(() => {
    return rows
      .filter((r) => selectedIds.has(r.id) && !isPathExcluded(r.path, exclusions))
      .map((r) => ({
        id: r.id,
        label: r.label,
        path: r.path,
        sizeBytes: r.sizeBytes,
        contentsOnly: r.contentsOnly,
        safety: r.safety,
        reason: r.reason,
        isDockerPrune: r.isDockerPrune,
      }));
  }, [rows, selectedIds, exclusions]);

  const selectedBytes = selectedTargets.reduce((acc, t) => acc + t.sizeBytes, 0);

  const toggleRow = (id: string, excluded: boolean) => {
    if (excluded) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectRecommended = () => {
    const next = new Set<string>();
    for (const r of rows) {
      if (r.safety === "safe" && !isPathExcluded(r.path, exclusions)) {
        next.add(r.id);
      }
    }
    setSelectedIds(next);
  };

  const handleAddCustomSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customPath.trim()) return;
    onAddCustomFolder(
      customName.trim() || customPath.split(/[\\/]/).filter(Boolean).pop() || customPath.trim(),
      customPath.trim(),
      customContentsOnly
    );
    setCustomName("");
    setCustomPath("");
    setShowAddForm(false);
  };

  return (
    <div className="space-y-4 pb-20">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {t(lang, "quickCleanTitle")}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {L("Clean Windows temporary files, browser caches, app caches, and dev packages without touching personal folders.")}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            {t(lang, "addCustomFolder")}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={onRefreshDemoPresets}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            {t(lang, "rescan")}
          </button>
        </div>
      </div>

      {showAddForm && (
        <form
          onSubmit={handleAddCustomSubmit}
          className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
        >
          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              {L("Label")}
            </label>
            <input
              type="text"
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              placeholder={L("e.g. Render Scratch")}
              className="w-full px-3 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
            />
          </div>
          <div className="md:col-span-5">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              {L("Folder Path")}
            </label>
            <input
              type="text"
              required
              value={customPath}
              onChange={(e) => setCustomPath(e.target.value)}
              placeholder={"C:\\Users\\Alex\\Scratch or project/tmp"}
              className="w-full px-3 py-1.5 text-xs font-mono rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
            />
          </div>
          <div className="md:col-span-2 flex items-center gap-2 py-1.5">
            <input
              id="custom-contents-only"
              type="checkbox"
              checked={customContentsOnly}
              onChange={(e) => setCustomContentsOnly(e.target.checked)}
              className="accent-blue-600"
            />
            <label htmlFor="custom-contents-only" className="text-xs text-slate-600 dark:text-slate-300">
              {L("Contents only")}
            </label>
          </div>
          <div className="md:col-span-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="px-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
            >
              {L("Cancel")}
            </button>
            <button
              type="submit"
              className="px-3 py-1.5 text-xs font-medium rounded bg-blue-600 text-white hover:bg-blue-700"
            >
              {L("Save Rule")}
            </button>
          </div>
        </form>
      )}

      {/* Search & Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] px-3 py-2.5">
        <div className="flex items-center gap-2 flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={L("Filter presets, paths, or categories...")}
            className="w-full bg-transparent text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-900/60">
            {(
              [
                ["all", "All"],
                ["safe", "Safe Only"],
                ["review", "Review"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setSafetyFilter(k)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors ${
                  safetyFilter === k
                    ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs"
                    : "text-slate-600 dark:text-slate-400"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={selectRecommended}
            className="px-2.5 py-1 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            {L("Select Safe")}
          </button>
          <button
            type="button"
            onClick={() => setSelectedIds(new Set())}
            className="px-2.5 py-1 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            {L("Clear")}
          </button>
        </div>
      </div>

      {/* Grouped Preset Tables */}
      {loading && grouped.length === 0 ? (
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] p-10 text-center space-y-2">
          <RefreshCw className="w-5 h-5 mx-auto text-blue-500 animate-spin" />
          <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
            {L("Scanning this PC for safe temporary files and app caches...")}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {L("Personal folders (Downloads, Documents, Desktop, OneDrive) are never auto-selected.")}
          </p>
        </div>
      ) : grouped.length === 0 ? (
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] p-10 text-center space-y-3">
          <div>
            <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
              {L("No cleanable cache or build items match this filter.")}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {L("Try clearing the search query, rescanning targets, or switching to Explorer & Bloat to inspect large files directly.")}
            </p>
          </div>
          <button
            type="button"
            onClick={onRefreshDemoPresets}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            {t(lang, "rescan")}
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {grouped.map(([groupName, groupRows]) => {
            const groupTotal = groupRows.reduce((acc, r) => acc + r.sizeBytes, 0);
            return (
              <div
                key={groupName}
                className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] overflow-hidden"
              >
                <div className="flex items-center justify-between px-4 py-2.5 bg-slate-50/70 dark:bg-slate-900/40 border-b border-slate-200 dark:border-slate-800 text-xs">
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    {groupName} · {groupRows.length} {groupRows.length === 1 ? "target" : "targets"}
                  </span>
                  <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                    {formatBytes(groupTotal)}
                  </span>
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {groupRows.map((row) => {
                    const excluded = isPathExcluded(row.path, exclusions);
                    const checked = !excluded && selectedIds.has(row.id);

                    return (
                      <div
                        key={row.id}
                        className={`flex items-center justify-between gap-3 px-4 py-2.5 text-[13px] transition-colors ${
                          excluded
                            ? "opacity-60 bg-slate-50/50 dark:bg-slate-900/20"
                            : "hover:bg-slate-50 dark:hover:bg-slate-800/40"
                        }`}
                      >
                        <div className="flex items-start gap-3 min-w-0 flex-1">
                          <button
                            type="button"
                            disabled={excluded}
                            onClick={() => toggleRow(row.id, excluded)}
                            className="mt-0.5 text-slate-500 dark:text-slate-400 hover:text-blue-600 disabled:opacity-40"
                            aria-label={L("Select {label}", { label: row.label })}
                          >
                            {checked ? (
                              <CheckSquare className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                            ) : (
                              <Square className="w-4 h-4" />
                            )}
                          </button>

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span className="font-medium text-slate-900 dark:text-slate-100">
                                {L(row.label)}
                              </span>
                              <span className={`text-xs font-medium ${SAFETY_META[row.safety].textClass}`}>
                                · {SAFETY_META[row.safety].shortLabel}
                              </span>
                              {row.runningApp && (
                                <span className="inline-flex items-center gap-1 text-xs text-amber-600 dark:text-amber-400">
                                  <AlertTriangle className="w-3 h-3" />
                                  {L("{runningApp} running", { runningApp: row.runningApp })}
                                </span>
                              )}
                              {excluded && (
                                <span className="text-xs text-amber-600 dark:text-amber-400">
                                  {L("· Protected by Always Keep")}
                                </span>
                              )}
                            </div>
                            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                              {middleTruncatePath(row.path, 72)}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                              {L(row.reason)}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          <div className="text-right">
                            <div className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                              {row.isDockerPrune ? "Docker CLI" : formatBytes(row.sizeBytes)}
                            </div>
                            {row.fileCount > 0 && (
                              <div className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                                {L("{fileCount} files", { fileCount: formatNumber(row.fileCount) })}
                              </div>
                            )}
                          </div>

                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                onAskAdvisor({
                                  path: row.path,
                                  name: row.label,
                                  kind: "preset",
                                  sizeBytes: row.sizeBytes,
                                  itemCount: row.fileCount,
                                  sourceType: source.kind,
                                  existingNote: row.reason,
                                })
                              }
                              className="p-1.5 rounded text-slate-500 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 transition-colors"
                              title={L("Ask AI Cleanup Advisor")}
                            >
                              <Sparkles className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onToggleExclusion(row.path)}
                              className={`p-1.5 rounded transition-colors ${
                                excluded
                                  ? "text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40"
                                  : "text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
                              }`}
                              title={excluded ? L("Remove from Always Keep") : L("Protect in Always Keep")}
                            >
                              <Shield className="w-3.5 h-3.5" />
                            </button>
                            {row.isCustom && (
                              <button
                                type="button"
                                onClick={() => onRemoveCustomFolder(row.id)}
                                className="p-1.5 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                                title={L("Remove Custom Rule")}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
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
        </div>
      )}

      {/* Sticky Cleanup Summary Bar */}
      <div className="fixed bottom-4 left-4 right-4 lg:left-[276px] z-20 flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-[#111827]/95 backdrop-blur-sm shadow-lg">
        <div className="text-xs">
          <span className="font-semibold text-slate-900 dark:text-slate-100 font-mono tabular-nums">
            {L("{length} selected", { length: selectedTargets.length })}
          </span>
          <span className="mx-2 text-slate-300 dark:text-slate-700">·</span>
          <span className="font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
            {L("{selectedBytes} reclaimable", { selectedBytes: formatBytes(selectedBytes) })}
          </span>
        </div>
        <button
          type="button"
          disabled={selectedTargets.length === 0}
          onClick={() => onQueueCleanup(selectedTargets)}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          <Trash2 className="w-3.5 h-3.5" />
          {L("Review & Clean Selected")}
        </button>
      </div>
    </div>
  );
};
