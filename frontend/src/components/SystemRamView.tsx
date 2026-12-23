import { L } from "../lib/i18n";
import React, { useState } from "react";
import {
  Cpu,
  FolderOpen,
  HardDrive,
  Package,
  Power,
  RefreshCw,
  Trash2,
  Wrench,
  XCircle,
} from "lucide-react";
import type {
  ActiveSource,
  AppLanguage,
  CleanupTarget,
  MemoryStatus,
  StartupItem,
  SystemSpaceInfo,
} from "../types";
import { formatBytes } from "../lib/format";
import { t } from "../lib/i18n";

interface SystemRamViewProps {
  lang: AppLanguage;
  source: ActiveSource;
  memory: MemoryStatus | null;
  startup: StartupItem[];
  systemSpace: SystemSpaceInfo | null;
  winsxsReport: {
    component_store_size: string;
    reclaimable_packages: string;
    backups_and_disabled: string;
    cleanup_recommended: boolean;
  } | null;
  loading: boolean;
  /** The maintenance tool that is running, or an empty string. */
  busyTool: string;
  installerAgeDays: number;
  onInstallerAgeChange: (days: number) => void;
  onRefresh: () => void;
  onCloseApp: (processName: string, displayName: string) => void;
  onToggleStartup: (id: string, enabled: boolean) => void;
  onEmptyRecycleBin: () => void;
  onCleanWindowsOld: () => void;
  onToggleHibernation: (enable: boolean) => void;
  onCompactVirtualDisk: (vhdxPath: string) => void;
  onAnalyzeWinSxS: () => void;
  onRunWinSxSCleanup: () => void;
  onQueueCleanup: (targets: CleanupTarget[]) => void;
  onOpenInExplorer: (path: string) => void;
}

export const SystemRamView: React.FC<SystemRamViewProps> = ({
  lang,
  source,
  memory,
  startup,
  systemSpace,
  winsxsReport,
  loading,
  busyTool,
  installerAgeDays,
  onInstallerAgeChange,
  onRefresh,
  onCloseApp,
  onToggleStartup,
  onEmptyRecycleBin,
  onCleanWindowsOld,
  onToggleHibernation,
  onCompactVirtualDisk,
  onAnalyzeWinSxS,
  onRunWinSxSCleanup,
  onQueueCleanup,
  onOpenInExplorer,
}) => {
  const [confirmRecycle, setConfirmRecycle] = useState(false);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {t(lang, "systemTitle")}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {L("Live Windows RAM utilization, startup programs, Recycle Bin, virtual disks, and system maintenance tools.")}
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          {L("Refresh Telemetry")}
        </button>
      </div>

      {!memory && !systemSpace && loading && (
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] p-10 text-center text-xs text-slate-500 dark:text-slate-400" role="status">
          <RefreshCw className="w-5 h-5 mx-auto mb-2 text-blue-500 animate-spin" aria-hidden="true" />
          {L("Reading memory, startup programs and Windows folders...")}
        </div>
      )}

      {/* Memory Telemetry Section */}
      {memory && (
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
              <Cpu className="w-4 h-4 text-blue-500" />
              {L("RAM Utilization · {title}", { title: memory.verdict.title })}
            </div>
            <div className="font-mono tabular-nums text-xs text-slate-600 dark:text-slate-300">
              {L("{usedHuman} / {totalHuman} ({usedPct}%) · {processCount} processes", { usedHuman: memory.used_human, totalHuman: memory.total_human, usedPct: memory.used_pct, processCount: memory.process_count })}
            </div>
          </div>

          <div className="p-4 space-y-3">
            <div className="w-full h-3 rounded bg-slate-100 dark:bg-slate-800 overflow-hidden flex" role="img" aria-label={L("{pct}% of memory in use", { pct: memory.used_pct })}>
              <div
                className="bg-blue-600 h-full transition-all"
                style={{ width: `${memory.used_pct}%` }}
                title={L("Active: {usedHuman}", { usedHuman: memory.used_human })}
              />
              <div
                className="bg-cyan-500/70 h-full transition-all"
                style={{
                  width: `${Math.max(0, Math.min(100 - memory.used_pct, (memory.cached_bytes / Math.max(1, memory.total_bytes)) * 100))}%`,
                }}
                title={L("Cached: {cachedHuman}", { cachedHuman: memory.cached_human })}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
              <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono tabular-nums">
                <span>{L("Active {usedHuman}", { usedHuman: memory.used_human })}</span>
                <span>{L("· Cached {cachedHuman}", { cachedHuman: memory.cached_human })}</span>
                <span>{L("· Free {freeHuman}", { freeHuman: memory.free_human })}</span>
                {memory.commit_pct != null && <span>{L("· Commit {commitPct}%", { commitPct: memory.commit_pct })}</span>}
              </div>
              <p className="text-slate-500 dark:text-slate-400 max-w-xl">{memory.verdict.advice}</p>
            </div>
          </div>

          <div className="border-t border-slate-200 dark:border-slate-800 overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <th className="py-2 pl-4 pr-2 font-medium">{L("Application")}</th>
                  <th className="py-2 px-2 font-medium text-right">{L("Processes")}</th>
                  <th className="py-2 px-2 font-medium text-right">{L("Share")}</th>
                  <th className="py-2 px-2 font-medium text-right">{L("Memory")}</th>
                  <th className="py-2 pl-2 pr-4 font-medium text-right">{L("Control")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-[13px]">
                {memory.top_apps.map((app) => (
                  <tr key={app.name} className="h-10 hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-1.5 pl-4 pr-2">
                      <span className="font-medium text-slate-900 dark:text-slate-100">
                        {app.display_name}
                      </span>
                      <span className="ml-2 font-mono text-[11px] text-slate-500 dark:text-slate-400">{app.name}</span>
                    </td>
                    <td className="py-1.5 px-2 text-right font-mono tabular-nums text-xs text-slate-500">
                      {app.process_count}
                    </td>
                    <td className="py-1.5 px-2 text-right font-mono tabular-nums text-xs text-slate-500">
                      {app.share_pct}%
                    </td>
                    <td className="py-1.5 px-2 whitespace-nowrap text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                      {app.private_human}
                    </td>
                    <td className="py-1.5 pl-2 pr-4 text-right">
                      {app.can_close ? (
                        <button
                          type="button"
                          onClick={() => onCloseApp(app.name, app.display_name)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-rose-300 hover:text-rose-600 dark:hover:text-rose-400 transition-colors"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          {L("Close App")}
                        </button>
                      ) : (
                        <span className="text-xs text-slate-500 dark:text-slate-400">{L("System")}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* System Storage Maintenance Tools */}
      {systemSpace && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Recycle Bin & Windows.old & Hibernation */}
          <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] divide-y divide-slate-200 dark:divide-slate-800">
            <div className="px-4 py-3 flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
              <Wrench className="w-4 h-4 text-blue-500" />
              {L("System Storage Maintenance")}
            </div>

            <div className="p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  {L("Recycle Bin")}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  {L("{itemCount} items · {sizeHuman}", { itemCount: systemSpace.recycle_bin.item_count, sizeHuman: systemSpace.recycle_bin.size_human })}
                </div>
                {systemSpace.recycle_bin_drives && systemSpace.recycle_bin_drives.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {systemSpace.recycle_bin_drives.map((d) => (
                      <span
                        key={d.drive}
                        className="inline-flex items-center px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[11px] font-mono tabular-nums text-slate-700 dark:text-slate-300"
                      >
                        {`${d.drive} ${d.size_human}`}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              {confirmRecycle ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setConfirmRecycle(false)}
                    className="px-2.5 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                  >
                    {L("Cancel")}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmRecycle(false);
                      onEmptyRecycleBin();
                    }}
                    className="px-2.5 py-1 text-xs font-medium rounded bg-rose-600 text-white hover:bg-rose-700"
                  >
                    {L("Confirm Empty")}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={systemSpace.recycle_bin.item_count === 0}
                  onClick={() => setConfirmRecycle(true)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {L("Empty Bin")}
                </button>
              )}
            </div>

            <div className="p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  {L("Previous Windows Install (Windows.old)")}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  {systemSpace.windows_old.present
                    ? `${systemSpace.windows_old.path} · ${systemSpace.windows_old.size_human}`
                    : L("Not present (cleaned)")}
                </div>
              </div>
              <button
                type="button"
                disabled={!systemSpace.windows_old.present}
                onClick={onCleanWindowsOld}
                className="px-3 py-1.5 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
              >
                {L("Remove")}
              </button>
            </div>

            <div className="p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  {L("Hibernation File (hiberfil.sys)")}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  {systemSpace.hibernation.present
                    ? L("Enabled · {sizeHuman}", { sizeHuman: systemSpace.hibernation.size_human })
                    : L("Disabled · 0 B")}
                </div>
              </div>
              <button
                type="button"
                disabled={Boolean(busyTool)}
                onClick={() => onToggleHibernation(!systemSpace.hibernation.present)}
                className="disabled:opacity-40 px-3 py-1.5 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {systemSpace.hibernation.present ? L("Disable") : L("Enable")}
              </button>
            </div>

            <div className="p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  {L("WinSxS Component Store (DISM)")}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  {winsxsReport
                    ? L("{componentStoreSize} total · {backupsAndDisabled} reclaimable", { componentStoreSize: winsxsReport.component_store_size, backupsAndDisabled: winsxsReport.backups_and_disabled })
                    : L("Analyze superseded update packages")}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={Boolean(busyTool)}
                  onClick={onAnalyzeWinSxS}
                  className="disabled:opacity-40 px-2.5 py-1.5 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {busyTool === "winsxs-analyze" ? L("Analyzing...") : L("Analyze")}
                </button>
                {winsxsReport?.cleanup_recommended && (
                  <button
                    type="button"
                    disabled={Boolean(busyTool)}
                    onClick={onRunWinSxSCleanup}
                    className="disabled:opacity-40 px-2.5 py-1.5 text-xs font-medium rounded bg-blue-600 text-white hover:bg-blue-700"
                  >
                    {busyTool === "winsxs-clean" ? L("Cleaning...") : L("Clean")}
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Virtual Disks & Startup Apps */}
          <div className="space-y-4">
            <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] divide-y divide-slate-200 dark:divide-slate-800">
              <div className="px-4 py-3 flex items-center justify-between text-xs font-semibold text-slate-900 dark:text-slate-100">
                <span className="inline-flex items-center gap-2">
                  <HardDrive className="w-4 h-4 text-blue-500" />
                  {L("WSL2 & Docker Virtual Disks (.vhdx)")}
                </span>
                <span className="font-mono tabular-nums text-slate-500">
                  {systemSpace.virtual_disks.total_human}
                </span>
              </div>
              {systemSpace.virtual_disks.items.length === 0 && (
                <div className="p-4 text-xs text-slate-500 dark:text-slate-400">{L("No virtual disks found.")}</div>
              )}
              {systemSpace.virtual_disks.items.map((disk) => (
                <div key={disk.path} className="p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {disk.name}
                    </div>
                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {disk.path}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-mono tabular-nums text-xs font-semibold text-slate-800 dark:text-slate-200">
                      {formatBytes(disk.size_bytes)}
                    </span>
                    <button
                      type="button"
                      disabled={Boolean(busyTool)}
                      onClick={() => onCompactVirtualDisk(disk.path)}
                      className="disabled:opacity-40 px-2.5 py-1.5 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      {busyTool === disk.path ? L("Shrinking...") : L("Compact")}
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] divide-y divide-slate-200 dark:divide-slate-800">
              <div className="px-4 py-3 flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                <Power className="w-4 h-4 text-blue-500" />
                {L("Startup Applications")}
              </div>
              {startup.length === 0 && (
                <div className="p-4 text-xs text-slate-500 dark:text-slate-400">
                  {loading ? L("Loading...") : L("No startup programs found.")}
                </div>
              )}
              {startup.map((item) => (
                <div key={item.id} className="px-4 py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                      {item.name} ·{" "}
                      <span className="text-slate-500 font-normal">{item.scope_label}</span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {item.command}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={item.enabled}
                    aria-label={L("Start {name} with Windows", { name: item.name })}
                    onClick={() => onToggleStartup(item.id, !item.enabled)}
                    className={`px-2.5 py-1 text-xs font-medium rounded border shrink-0 transition-colors ${
                      item.enabled
                        ? "border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300"
                        : "border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400"
                    }`}
                  >
                    {item.enabled ? L("Enabled") : L("Disabled")}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Old Download Installers */}
      {systemSpace?.old_installers && (
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
              <Package className="w-4 h-4 text-blue-500" />
              {L("Old Download Installers")}
              <span className="font-mono tabular-nums font-normal text-slate-500 dark:text-slate-400">
                {`· ${systemSpace.old_installers.count} · ${systemSpace.old_installers.total_human}`}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={installerAgeDays}
                onChange={(e) => onInstallerAgeChange(Number(e.target.value))}
                aria-label={L("Show installers older than")}
                className="px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200"
              >
                <option value={14}>{L("Installers > 14 days")}</option>
                <option value={30}>{L("Installers > 30 days")}</option>
                <option value={90}>{L("Installers > 90 days")}</option>
              </select>
              {systemSpace.old_installers.items.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    onQueueCleanup(
                      systemSpace.old_installers!.items.map((it) => ({
                        id: it.path,
                        label: it.name,
                        path: it.path,
                        sizeBytes: it.size_bytes,
                        safety: "review",
                        reason: L("Old installer in Downloads ({ageDays} days old)", { ageDays: it.age_days }),
                      }))
                    )
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded bg-blue-600 text-white hover:bg-blue-700"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {L("Clean All")}
                </button>
              )}
            </div>
          </div>

          {systemSpace.old_installers.items.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
              {L("No old installers found in Downloads for this age threshold.")}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800/70 max-h-72 overflow-y-auto">
              {systemSpace.old_installers.items.map((item) => (
                <div
                  key={item.path}
                  className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/40"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                      {item.name}
                    </div>
                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {L("{ageDays} days old · {path}", { ageDays: item.age_days, path: item.path })}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono tabular-nums font-medium text-slate-800 dark:text-slate-200">
                      {item.size_human}
                    </span>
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
                        onQueueCleanup([
                          {
                            id: item.path,
                            label: item.name,
                            path: item.path,
                            sizeBytes: item.size_bytes,
                            safety: "review",
                            reason: L("Old installer in Downloads ({ageDays} days old)", { ageDays: item.age_days }),
                          },
                        ])
                      }
                      className="px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      {L("Clean")}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
