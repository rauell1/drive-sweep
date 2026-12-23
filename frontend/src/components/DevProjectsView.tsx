import { L } from "../lib/i18n";
import React, { useMemo, useState } from "react";
import {
  CheckSquare,
  Code2,
  FolderOpen,
  Search,
  Sparkles,
  Square,
  Trash2,
} from "lucide-react";
import type {
  ActiveSource,
  AdvisorTarget,
  AppLanguage,
  CleanupTarget,
} from "../types";
import { formatBytes, formatNumber, isPathExcluded, middleTruncatePath, normPath } from "../lib/format";
import type { DetectedProject, ProjectEcosystem } from "../lib/projectDetector";
import { t } from "../lib/i18n";

interface DevProjectsViewProps {
  lang: AppLanguage;
  source: ActiveSource;
  /** False until a drive or folder has been scanned. */
  scanned: boolean;
  /** Null while the projects are still being looked up. */
  nativeProjects: DetectedProject[] | null;
  exclusions: string[];
  stagedPaths: Set<string>;
  onToggleStageTarget: (target: CleanupTarget) => void;
  onStageManyTargets: (targets: CleanupTarget[]) => void;
  onQueueCleanup: (targets: CleanupTarget[]) => void;
  onJumpToPathInMap: (path: string) => void;
  onAskAdvisor: (target: AdvisorTarget) => void;
}

export const DevProjectsView: React.FC<DevProjectsViewProps> = ({
  lang,
  source,
  scanned,
  nativeProjects,
  exclusions,
  stagedPaths,
  onToggleStageTarget,
  onStageManyTargets,
  onQueueCleanup,
  onJumpToPathInMap,
  onAskAdvisor,
}) => {
  const [search, setSearch] = useState("");
  const [ecoFilter, setEcoFilter] = useState<ProjectEcosystem | "all">("all");
  const [minIdleDays, setMinIdleDays] = useState<number>(0);

  const projects = useMemo(() => nativeProjects ?? [], [nativeProjects]);
  const loading = scanned && nativeProjects === null;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return projects.filter((p) => {
      if (ecoFilter !== "all" && p.ecosystem !== ecoFilter) return false;
      if (minIdleDays > 0 && p.idleDays < minIdleDays) return false;
      if (
        q &&
        !p.name.toLowerCase().includes(q) &&
        !p.path.toLowerCase().includes(q) &&
        !p.ecosystemLabel.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [projects, search, ecoFilter, minIdleDays]);

  const summary = useMemo(() => {
    let totalCache = 0;
    let stale90Cache = 0;
    const staleTargets: CleanupTarget[] = [];
    for (const p of projects) {
      totalCache += p.cacheBytes;
      if (p.idleDays >= 90) {
        for (const c of p.caches) {
          if (!isPathExcluded(c.path, exclusions)) {
            stale90Cache += c.sizeBytes;
            staleTargets.push({
              id: c.id,
              label: `${p.name}/${c.name}`,
              path: c.path,
              sizeBytes: c.sizeBytes,
              safety: "safe",
              reason: L("Idle {idleDays}d · {rebuildCmd}", { idleDays: p.idleDays, rebuildCmd: c.rebuildCmd }),
            });
          }
        }
      }
    }
    return { totalCache, stale90Cache, staleTargets };
  }, [projects, exclusions]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {t(lang, "projectsTitle")}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {t(lang, "projectsSubtitle")}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={summary.staleTargets.length === 0}
            onClick={() => onStageManyTargets(summary.staleTargets)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
          >
            {t(lang, "selectAllStale")} ({formatBytes(summary.stale90Cache)})
          </button>
          <button
            type="button"
            disabled={summary.staleTargets.length === 0}
            onClick={() => onQueueCleanup(summary.staleTargets)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-40"
          >
            <Trash2 className="w-3.5 h-3.5" />
            {t(lang, "cleanSelectedCaches")}
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800">
        <div className="p-4">
          <div className="text-[11px] uppercase tracking-wider font-medium text-slate-500 dark:text-slate-400">
            {t(lang, "detectedProjects")}
          </div>
          <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {formatNumber(projects.length)}
          </div>
          <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 break-words [overflow-wrap:anywhere]">
            {L("inside {label}", { label: source.label })}
          </div>
        </div>
        <div className="p-4">
          <div className="text-[11px] uppercase tracking-wider font-medium text-slate-500 dark:text-slate-400">
            {t(lang, "rebuildableCaches")}
          </div>
          <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
            {formatBytes(summary.totalCache)}
          </div>
          <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 break-words [overflow-wrap:anywhere]">
            {"node_modules, target, .venv, .next, dist"}
          </div>
        </div>
        <div className="p-4">
          <div className="text-[11px] uppercase tracking-wider font-medium text-slate-500 dark:text-slate-400">
            {t(lang, "staleCaches90d")}
          </div>
          <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-amber-700 dark:text-amber-400">
            {formatBytes(summary.stale90Cache)}
          </div>
          <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 break-words [overflow-wrap:anywhere]">
            {L("{length} idle build folders safe to purge", { length: summary.staleTargets.length })}
          </div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2.5 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] px-3 py-2.5">
        <div className="flex items-center gap-2 flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={L("Filter projects by name, stack, or path...")}
            aria-label={L("Filter projects by name, stack, or path...")}
            className="w-full bg-transparent text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
          />
        </div>

        <select
          value={ecoFilter}
          onChange={(e) => setEcoFilter(e.target.value as ProjectEcosystem | "all")}
          aria-label={L("Filter by technology")}
          className="px-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200"
        >
          <option value="all">{L("All Stacks")}</option>
          <option value="node">{"Node.js / JS"}</option>
          <option value="rust">{"Rust / Cargo"}</option>
          <option value="python">{"Python"}</option>
          <option value="java">{"Java / Gradle"}</option>
          <option value="go">{L("Go")}</option>
        </select>

        <select
          value={minIdleDays}
          onChange={(e) => setMinIdleDays(Number(e.target.value))}
          aria-label={L("Filter by age")}
          className="px-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200"
        >
          <option value={0}>{L("Any Activity Age")}</option>
          <option value={30}>{L("Idle > 30 days")}</option>
          <option value={90}>{L("Idle > 90 days")}</option>
          <option value={180}>{L("Idle > 180 days")}</option>
        </select>
      </div>

      {/* Detected Projects List */}
      {filtered.length === 0 ? (
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] p-10 text-center space-y-2">
          <Code2 className="w-6 h-6 mx-auto text-slate-400" />
          <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
            {loading ? L("Looking for coding projects...") : L("No coding projects found here")}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            {L("Scan a drive or folder that holds your code. Projects are recognised by files such as package.json, Cargo.toml or pyproject.toml.")}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((proj) => {
            const cacheTargets: CleanupTarget[] = proj.caches
              .filter((c) => !isPathExcluded(c.path, exclusions))
              .map((c) => ({
                id: c.id,
                label: `${proj.name}/${c.name}`,
                path: c.path,
                sizeBytes: c.sizeBytes,
                safety: "safe",
                reason: c.rebuildCmd,
              }));

            return (
              <div
                key={proj.id}
                className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] overflow-hidden"
              >
                {/* Project Header */}
                <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800/80">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {proj.name}
                      </span>
                      <span className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="text-xs font-medium text-blue-600 dark:text-blue-400">
                        {proj.ecosystemLabel}
                      </span>
                      <span className="text-slate-300 dark:text-slate-700">·</span>
                      <span
                        className={`text-xs font-mono tabular-nums ${
                          proj.idleDays >= 90
                            ? "text-amber-700 dark:text-amber-400 font-medium"
                            : "text-slate-500 dark:text-slate-400"
                        }`}
                      >
                        {L("Idle {idleDays}d", { idleDays: proj.idleDays })}
                      </span>
                      <span className="text-slate-300 dark:text-slate-700 hidden sm:inline">·</span>
                      <span className="text-xs text-slate-500 dark:text-slate-400 hidden sm:inline">
                        {proj.manifestMarker}
                      </span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5" title={proj.path}>
                      {middleTruncatePath(proj.path, 76)}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onJumpToPathInMap(proj.path)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      {L("Map")}
                    </button>
                    {cacheTargets.length > 0 && (
                      <button
                        type="button"
                        onClick={() => onQueueCleanup(cacheTargets)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded bg-blue-600 text-white hover:bg-blue-700"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        {L("Clean {cacheBytes}", { cacheBytes: formatBytes(cacheTargets.reduce((sum, c) => sum + c.sizeBytes, 0)) })}
                      </button>
                    )}
                  </div>
                </div>

                {/* Source vs Rebuildable Cache Ratio Bar */}
                <div className="px-4 py-2.5 bg-slate-50/50 dark:bg-slate-900/30 border-b border-slate-100 dark:border-slate-800/70">
                  <div className="flex items-center justify-between text-[11px] font-mono tabular-nums mb-1.5">
                    <span className="text-slate-600 dark:text-slate-400">
                      {L("Source & Data: {sourceBytes}", { sourceBytes: formatBytes(proj.sourceBytes) })}
                    </span>
                    <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                      {L("Rebuildable Cache: {cacheBytes} ({cacheRatioPct}%)", { cacheBytes: formatBytes(proj.cacheBytes), cacheRatioPct: proj.cacheRatioPct })}
                    </span>
                  </div>
                  <div className="w-full h-2 rounded bg-slate-200 dark:bg-slate-800 overflow-hidden flex">
                    <div
                      className="bg-slate-500 dark:bg-slate-500 h-full"
                      style={{ width: `${Math.max(0, 100 - proj.cacheRatioPct)}%` }}
                    />
                    <div
                      className="bg-emerald-500 h-full"
                      style={{ width: `${proj.cacheRatioPct}%` }}
                    />
                  </div>
                </div>

                {/* Individual Rebuildable Artifact Folders */}
                {proj.caches.length > 0 && (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/60">
                    {proj.caches.map((cache) => {
                      const excluded = isPathExcluded(cache.path, exclusions);
                      const staged = !excluded && stagedPaths.has(normPath(cache.path));
                      const target: CleanupTarget = {
                        id: cache.id,
                        label: `${proj.name}/${cache.name}`,
                        path: cache.path,
                        sizeBytes: cache.sizeBytes,
                        safety: "safe",
                        reason: cache.rebuildCmd,
                      };
                      return (
                        <div
                          key={cache.id}
                          className="px-4 py-2 flex items-center justify-between gap-3 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/40"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <button
                              type="button"
                              disabled={excluded}
                              onClick={() => onToggleStageTarget(target)}
                              className="text-slate-500 dark:text-slate-400 hover:text-blue-600 disabled:opacity-30"
                              title={L("Stage in What-If Space Preview")}
                              aria-pressed={staged}
                              aria-label={L("Stage {name}", { name: `${proj.name}/${cache.name}` })}
                            >
                              {staged ? (
                                <CheckSquare className="w-4 h-4 text-amber-700 dark:text-amber-400" />
                              ) : (
                                <Square className="w-4 h-4" />
                              )}
                            </button>
                            <div className="min-w-0">
                              <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                                {cache.name}/
                              </span>
                              <span className="mx-1.5 text-slate-300 dark:text-slate-700">·</span>
                              <span className="text-slate-500 dark:text-slate-400">
                                {cache.rebuildCmd}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-2.5 shrink-0">
                            <span className="font-mono tabular-nums font-medium text-slate-800 dark:text-slate-200">
                              {formatBytes(cache.sizeBytes)}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                onAskAdvisor({
                                  path: cache.path,
                                  name: `${proj.name}/${cache.name}`,
                                  kind: "dir",
                                  sizeBytes: cache.sizeBytes,
                                  itemCount: cache.fileCount,
                                  ageDays: cache.ageDays,
                                  parentPath: proj.path,
                                  category: "dev",
                                  sourceType: source.kind,
                                  existingNote: `${proj.ecosystemLabel} project cache. Rebuild: ${cache.rebuildCmd}`,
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
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
