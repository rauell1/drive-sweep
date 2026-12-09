import React, { useState } from "react";
import {
  Cpu,
  HardDrive,
  Power,
  RefreshCw,
  Trash2,
  Wrench,
  XCircle,
} from "lucide-react";
import type {
  ActiveSource,
  AppLanguage,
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
  onRefresh: () => void;
  onCloseApp: (processName: string, displayName: string) => void;
  onToggleStartup: (id: string, enabled: boolean) => void;
  onEmptyRecycleBin: () => void;
  onCleanWindowsOld: () => void;
  onToggleHibernation: (enable: boolean) => void;
  onCompactVirtualDisk: (vhdxPath: string) => void;
  onAnalyzeWinSxS: () => void;
  onRunWinSxSCleanup: () => void;
}

export const SystemRamView: React.FC<SystemRamViewProps> = ({
  lang,
  source,
  memory,
  startup,
  systemSpace,
  winsxsReport,
  loading,
  onRefresh,
  onCloseApp,
  onToggleStartup,
  onEmptyRecycleBin,
  onCleanWindowsOld,
  onToggleHibernation,
  onCompactVirtualDisk,
  onAnalyzeWinSxS,
  onRunWinSxSCleanup,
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
            Live Windows RAM utilization, startup programs, Recycle Bin, virtual disks, and system maintenance tools.
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh Telemetry
        </button>
      </div>

      {/* Memory Telemetry Section */}
      {memory && (
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
              <Cpu className="w-4 h-4 text-blue-500" />
              RAM Utilization · {memory.verdict.title}
            </div>
            <div className="font-mono tabular-nums text-xs text-slate-600 dark:text-slate-300">
              {memory.used_human} / {memory.total_human} ({memory.used_pct}%) · {memory.process_count} processes
            </div>
          </div>

          <div className="p-4 space-y-3">
            <div className="w-full h-3 rounded bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
              <div
                className="bg-blue-600 h-full transition-all"
                style={{ width: `${memory.used_pct}%` }}
                title={`Active: ${memory.used_human}`}
              />
              <div
                className="bg-cyan-500/70 h-full transition-all"
                style={{
                  width: `${Math.max(0, Math.min(100 - memory.used_pct, (memory.cached_bytes / memory.total_bytes) * 100))}%`,
                }}
                title={`Cached: ${memory.cached_human}`}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
              <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono tabular-nums">
                <span>Active {memory.used_human}</span>
                <span>· Cached {memory.cached_human}</span>
                <span>· Free {memory.free_human}</span>
                <span>· Commit {memory.commit_pct}%</span>
              </div>
              <p className="text-slate-500 dark:text-slate-400 max-w-xl">{memory.verdict.advice}</p>
            </div>
          </div>

          <div className="border-t border-slate-200 dark:border-slate-800 overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <th className="py-2 pl-4 pr-2 font-medium">Application</th>
                  <th className="py-2 px-2 font-medium text-right">Processes</th>
                  <th className="py-2 px-2 font-medium text-right">Share</th>
                  <th className="py-2 px-2 font-medium text-right">Memory</th>
                  <th className="py-2 pl-2 pr-4 font-medium text-right">Control</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-[13px]">
                {memory.top_apps.map((app) => (
                  <tr key={app.name} className="h-10 hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-1.5 pl-4 pr-2">
                      <span className="font-medium text-slate-900 dark:text-slate-100">
                        {app.display_name}
                      </span>
                      <span className="ml-2 font-mono text-[11px] text-slate-400">{app.name}</span>
                    </td>
                    <td className="py-1.5 px-2 text-right font-mono tabular-nums text-xs text-slate-500">
                      {app.process_count}
                    </td>
                    <td className="py-1.5 px-2 text-right font-mono tabular-nums text-xs text-slate-500">
                      {app.share_pct}%
                    </td>
                    <td className="py-1.5 px-2 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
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
                          Close App
                        </button>
                      ) : (
                        <span className="text-xs text-slate-400">System</span>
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
              System Storage Maintenance
            </div>

            <div className="p-4 flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  Recycle Bin
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  {systemSpace.recycle_bin.item_count} items · {systemSpace.recycle_bin.size_human}
                </div>
              </div>
              {confirmRecycle ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setConfirmRecycle(false)}
                    className="px-2.5 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmRecycle(false);
                      onEmptyRecycleBin();
                    }}
                    className="px-2.5 py-1 text-xs font-medium rounded bg-rose-600 text-white hover:bg-rose-700"
                  >
                    Confirm Empty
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
                  Empty Bin
                </button>
              )}
            </div>

            <div className="p-4 flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  Previous Windows Install (Windows.old)
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  {systemSpace.windows_old.present
                    ? `${systemSpace.windows_old.path} · ${systemSpace.windows_old.size_human}`
                    : "Not present (cleaned)"}
                </div>
              </div>
              <button
                type="button"
                disabled={!systemSpace.windows_old.present}
                onClick={onCleanWindowsOld}
                className="px-3 py-1.5 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
              >
                Remove
              </button>
            </div>

            <div className="p-4 flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  Hibernation File (hiberfil.sys)
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  {systemSpace.hibernation.present
                    ? `Enabled · ${systemSpace.hibernation.size_human}`
                    : "Disabled · 0 B"}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onToggleHibernation(!systemSpace.hibernation.present)}
                className="px-3 py-1.5 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {systemSpace.hibernation.present ? "Disable" : "Enable"}
              </button>
            </div>

            <div className="p-4 flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  WinSxS Component Store (DISM)
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  {winsxsReport
                    ? `${winsxsReport.component_store_size} total · ${winsxsReport.backups_and_disabled} reclaimable`
                    : "Analyze superseded update packages"}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onAnalyzeWinSxS}
                  className="px-2.5 py-1.5 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Analyze
                </button>
                {winsxsReport?.cleanup_recommended && (
                  <button
                    type="button"
                    onClick={onRunWinSxSCleanup}
                    className="px-2.5 py-1.5 text-xs font-medium rounded bg-blue-600 text-white hover:bg-blue-700"
                  >
                    Clean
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
                  WSL2 &amp; Docker Virtual Disks (.vhdx)
                </span>
                <span className="font-mono tabular-nums text-slate-500">
                  {systemSpace.virtual_disks.total_human}
                </span>
              </div>
              {systemSpace.virtual_disks.items.map((disk) => (
                <div key={disk.path} className="p-4 flex items-center justify-between gap-3">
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
                      onClick={() => onCompactVirtualDisk(disk.path)}
                      className="px-2.5 py-1.5 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      Compact
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] divide-y divide-slate-200 dark:divide-slate-800">
              <div className="px-4 py-3 flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                <Power className="w-4 h-4 text-blue-500" />
                Startup Applications
              </div>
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
                    onClick={() => onToggleStartup(item.id, !item.enabled)}
                    className={`px-2.5 py-1 text-xs font-medium rounded border shrink-0 transition-colors ${
                      item.enabled
                        ? "border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300"
                        : "border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400"
                    }`}
                  >
                    {item.enabled ? "Enabled" : "Disabled"}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
