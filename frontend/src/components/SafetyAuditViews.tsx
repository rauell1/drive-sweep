import { ReminderSettings } from "./ReminderSettings";
import { L } from "../lib/i18n";
import React, { useState } from "react";
import {
  Download,
  FileText,
  FolderOpen,
  History,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  Sliders,
  Sparkles,
  Trash2,
} from "lucide-react";
import type { AppLanguage, CleanupLogEntry, UserSettings } from "../types";
import { formatBytes, formatDateTime } from "../lib/format";
import { t } from "../lib/i18n";

interface ExclusionsViewProps {
  lang: AppLanguage;
  exclusions: string[];
  onAddExclusion: (path: string) => void;
  onRemoveExclusion: (path: string) => void;
  onPickFolder?: () => Promise<string | null>;
}

export const ExclusionsView: React.FC<ExclusionsViewProps> = ({
  lang,
  exclusions,
  onAddExclusion,
  onRemoveExclusion,
  onPickFolder,
}) => {
  const [newPath, setNewPath] = useState("");

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPath.trim()) return;
    onAddExclusion(newPath.trim());
    setNewPath("");
  };

  const handleBrowse = async () => {
    if (!onPickFolder) return;
    const picked = await onPickFolder();
    if (picked) onAddExclusion(picked);
  };

  return (
    <div className="space-y-5 max-w-4xl">
      <div>
        <h1 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          {t(lang, "exclusionsTitle")}
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          {L("Any file or folder matching these paths is automatically blocked from Quick Clean, Explorer, Treemap, Dev Projects, and duplicate cleanups.")}
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        className="flex flex-wrap gap-2 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] p-3"
      >
        <input
          type="text"
          value={newPath}
          onChange={(e) => setNewPath(e.target.value)}
          aria-label={L("Folder or file path to protect")}
          placeholder={L("Add a protected folder or file path (e.g. C:\\Users\\You\\Videos)...")}
          className="flex-1 min-w-[220px] px-3 py-1.5 text-xs font-mono rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
        />
        {onPickFolder && (
          <button
            type="button"
            onClick={handleBrowse}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            {L("Browse...")}
          </button>
        )}
        <button
          type="submit"
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded bg-blue-600 text-white hover:bg-blue-700 transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
          {L("Protect Path")}
        </button>
      </form>

      <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] overflow-hidden">
        <div className="px-4 py-2.5 bg-slate-50/70 dark:bg-slate-900/40 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200">
          {L("Protected Paths ({length})", { length: exclusions.length })}
        </div>

        {exclusions.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400">
            <Shield className="w-6 h-6 mx-auto mb-2 text-slate-400" />
            {L("No custom exclusions added yet. Click the shield icon on any file, folder, or treemap tile to protect it.")}
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {exclusions.map((p) => (
              <div
                key={p}
                className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/40"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Shield className="w-4 h-4 text-amber-500 shrink-0" />
                  <span className="font-mono text-xs text-slate-800 dark:text-slate-200 truncate">
                    {p}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onRemoveExclusion(p)}
                  className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {L("Remove")}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

interface HistoryViewProps {
  lang: AppLanguage;
  history: CleanupLogEntry[];
  /** Space reclaimed by every cleanup ever made, kept by the app even when the log is trimmed. */
  lifetimeFreedBytes: number;
  undoCandidates: Record<string, { item_count: number; size_human: string }>;
  onUndoCleanup: (timestamp: string) => void;
  onClearHistory: () => void;
  onOpenRecycleBin?: () => void;
}

export const HistoryView: React.FC<HistoryViewProps> = ({
  lang,
  history,
  lifetimeFreedBytes,
  undoCandidates,
  onUndoCleanup,
  onClearHistory,
  onOpenRecycleBin,
}) => {
  const [shown, setShown] = useState(50);
  const modeLabel: Record<CleanupLogEntry["mode"], string> = {
    recycle: L("Recycle Bin"),
    permanent: L("Deleted Forever"),
    restore: L("Restored"),
    system: L("Windows tool"),
  };

  return (
    <div className="space-y-5 max-w-5xl">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {t(lang, "historyTitle")}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {L("Every cleanup is logged on this PC.")}{" "}
            <span className="font-mono tabular-nums font-medium text-emerald-700 dark:text-emerald-400">
              {L("{lifetimeFreed} total reclaimed", { lifetimeFreed: formatBytes(lifetimeFreedBytes) })}
            </span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          {onOpenRecycleBin && (
            <button
              type="button"
              onClick={onOpenRecycleBin}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              {L("Open Recycle Bin")}
            </button>
          )}
          {history.length > 0 && (
            <button
              type="button"
              onClick={onClearHistory}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {L("Clear Log")}
            </button>
          )}
        </div>
      </div>

      <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] overflow-hidden">
        {history.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400">
            <History className="w-6 h-6 mx-auto mb-2 text-slate-400" />
            {L("No cleanup activity recorded yet. Run Quick Clean or remove items from the Treemap or Explorer to log them here.")}
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {history.slice(0, shown).map((entry) => {
              const undoInfo = undoCandidates[entry.timestamp];
              return (
                <div key={entry.id} className="px-4 py-3 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {L(entry.action)}
                      </span>
                      <span className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="text-slate-600 dark:text-slate-300">{entry.sourceLabel}</span>
                      <span className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="font-mono text-slate-500 dark:text-slate-400 text-[11px]">
                        {modeLabel[entry.mode]}
                      </span>
                      <span className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {formatDateTime(entry.timestamp)}
                      </span>
                    </div>

                    <div className="flex items-center gap-2.5">
                      <span className="font-mono tabular-nums text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                        {entry.mode === "restore" ? L("Restored") : formatBytes(entry.freedBytes)}
                      </span>
                      {entry.failedCount > 0 && (
                        <span className="text-xs text-amber-700 dark:text-amber-400">
                          {L("{count} left in place", { count: entry.failedCount })}
                        </span>
                      )}
                      {undoInfo && (
                        <button
                          type="button"
                          onClick={() => onUndoCleanup(entry.timestamp)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60"
                        >
                          <RotateCcw className="w-3 h-3" />
                          {L("Undo ({sizeHuman})", { sizeHuman: undoInfo.size_human })}
                        </button>
                      )}
                    </div>
                  </div>
                  {entry.items.length > 0 && (
                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {entry.items.slice(0, 3).join(" · ")}
                      {entry.items.length > 3 ? ` · ${L("+{count} more", { count: entry.items.length - 3 })}` : ""}
                    </div>
                  )}
                </div>
              );
            })}
            {history.length > shown && (
              <button
                type="button"
                onClick={() => setShown((n) => n + 50)}
                className="w-full py-2.5 text-xs font-medium text-blue-600 dark:text-blue-400"
              >
                {L("Show more")}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export interface AiAdvisorConfig {
  enabled: boolean;
  provider: "nvidia" | "ollama";
  apiKeySet: boolean;
  model: string;
  ollamaUrl: string;
  ollamaModel: string;
}

export interface AvailableUpdateInfo {
  latestVersion: string;
  assetName: string;
  assetUrl: string;
  sha256Url: string;
  assetSize: number;
}

export interface UpdateInstallProgress {
  status: string;
  percent: number;
  message: string;
  error?: string | null;
}

interface SettingsViewProps {
  settings: UserSettings;
  appVersion: string;
  dataDir: string;
  autoCheckUpdates: boolean;
  snapshotCount: number;
  aiCacheCount: number;
  aiConfig: AiAdvisorConfig;
  updateStatusText: string;
  checkingUpdates: boolean;
  availableUpdate: AvailableUpdateInfo | null;
  updateProgress: UpdateInstallProgress | null;
  onUpdateSettings: (patch: Partial<UserSettings>) => void;
  onToggleAutoUpdates: (enabled: boolean) => void;
  onCheckForUpdates: () => void;
  onInstallUpdate: () => void;
  onOpenDataDir: () => void;
  onOpenLog: () => void;
  onClearLog: () => void;
  onMessage: (tone: "success" | "warning" | "error", title: string, detail?: string) => void;
  onSaveAiConfig: (cfg: {
    enabled: boolean;
    provider: "nvidia" | "ollama";
    apiKey: string;
    model: string;
    ollamaUrl: string;
    ollamaModel: string;
  }) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  appVersion,
  dataDir,
  autoCheckUpdates,
  snapshotCount,
  aiCacheCount,
  aiConfig,
  updateStatusText,
  checkingUpdates,
  availableUpdate,
  updateProgress,
  onUpdateSettings,
  onToggleAutoUpdates,
  onCheckForUpdates,
  onInstallUpdate,
  onOpenDataDir,
  onOpenLog,
  onClearLog,
  onMessage,
  onSaveAiConfig,
}) => {
  const [aiEnabled, setAiEnabled] = useState(aiConfig.enabled);
  const [aiProvider, setAiProvider] = useState<"nvidia" | "ollama">(aiConfig.provider);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [aiModel, setAiModel] = useState(aiConfig.model || "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning");
  const [ollamaUrl, setOllamaUrl] = useState(aiConfig.ollamaUrl || "http://localhost:11434");
  const [ollamaModel, setOllamaModel] = useState(aiConfig.ollamaModel || "llama3.2");

  const saveAi = (apiKey: string) => {
    onSaveAiConfig({
      enabled: aiEnabled,
      provider: aiProvider,
      apiKey,
      model: aiModel.trim() || "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
      ollamaUrl: ollamaUrl.trim() || "http://localhost:11434",
      ollamaModel: ollamaModel.trim() || "llama3.2",
    });
    setApiKeyInput("");
  };

  const handleSaveAi = (e: React.FormEvent) => {
    e.preventDefault();
    saveAi(apiKeyInput.trim() || "__KEEP__");
  };

  return (
    <div className="space-y-5 max-w-3xl">
      <div>
        <h1 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          {t(settings.language, "settingsTitle")}
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          {L("DriveSweep v{appVersion} · All preferences, exclusions, cleanup logs, and snapshots stay privately on your PC.", { appVersion: appVersion })}
        </p>
      </div>

      {/* Workspace Preferences */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] divide-y divide-slate-200 dark:divide-slate-800">
        <div className="px-4 py-3 flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
          <Sliders className="w-4 h-4 text-blue-500" />
          {L("Workspace Preferences")}
        </div>

        <div className="p-4 flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
              {t(settings.language, "appearance")}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {L("Switch between high-contrast Light and Dark themes.")}
            </div>
          </div>
          <div className="inline-flex rounded border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-900">
            {(["light", "dark"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={settings.theme === mode}
                onClick={() => onUpdateSettings({ theme: mode })}
                className={`px-3 py-1 text-xs font-medium rounded transition-colors ${
                  settings.theme === mode
                    ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs"
                    : "text-slate-500 dark:text-slate-400"
                }`}
              >
                {mode === "light" ? L("Light") : L("Dark")}
              </button>
            ))}
          </div>
        </div>

        <div className="p-4 flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
              {t(settings.language, "language")}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {L("Switches workspace navigation and controls across 5 languages.")}
            </div>
          </div>
          <select
            aria-label={L("Language")}
            value={settings.language}
            onChange={(e) => onUpdateSettings({ language: e.target.value as AppLanguage })}
            className="px-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100"
          >
            <option value="en">{"English (EN)"}</option>
            <option value="es">{"Español (ES)"}</option>
            <option value="fr">{"Français (FR)"}</option>
            <option value="de">{"Deutsch (DE)"}</option>
            <option value="pt">{"Português (PT)"}</option>
          </select>
        </div>

      </div>

      <ReminderSettings onSaved={(pct) => onUpdateSettings({ lowDiskThresholdPct: pct })} onMessage={onMessage} />

      {/* Opt-in AI Cleanup Advisor */}
      <form
        onSubmit={handleSaveAi}
        className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] divide-y divide-slate-200 dark:divide-slate-800"
      >
        <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
            <Sparkles className="w-4 h-4 text-blue-500" />
            {L("AI Cleanup Advisor (Optional, Off by Default)")}
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200">
            <input
              type="checkbox"
              checked={aiEnabled}
              onChange={(e) => setAiEnabled(e.target.checked)}
              className="accent-blue-600"
            />
            {L("Enable Advisor")}
          </label>
        </div>

        <div className="p-4 space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                {L("Provider")}
              </label>
              <select
                aria-label={L("AI Provider")}
                value={aiProvider}
                onChange={(e) => setAiProvider(e.target.value as "nvidia" | "ollama")}
                className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              >
                <option value="nvidia">{L("NVIDIA NIM API (Free Tier / BYOK)")}</option>
                <option value="ollama">{L("Local Ollama (100% Offline)")}</option>
              </select>
            </div>

            {aiProvider === "nvidia" ? (
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L("NVIDIA Model")}
                </label>
                <input
                  type="text"
                  value={aiModel}
                  aria-label={L("NVIDIA Model")}
                  onChange={(e) => setAiModel(e.target.value)}
                  className="w-full px-2.5 py-1.5 font-mono rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                />
              </div>
            ) : (
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L("Ollama Model")}
                </label>
                <input
                  type="text"
                  value={ollamaModel}
                  aria-label={L("Ollama Model")}
                  onChange={(e) => setOllamaModel(e.target.value)}
                  className="w-full px-2.5 py-1.5 font-mono rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                />
              </div>
            )}
          </div>

          {aiProvider === "nvidia" ? (
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                {L("NVIDIA API Key")} {aiConfig.apiKeySet ? L("(saved on this PC; leave blank to keep it)") : ""}
              </label>
              <input
                type="password"
                value={apiKeyInput}
                aria-label={L("NVIDIA API Key")}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder={aiConfig.apiKeySet ? "••••••••••••••••" : "nvapi-..."}
                autoComplete="off"
                spellCheck={false}
                className="w-full px-2.5 py-1.5 font-mono rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              />
              {aiConfig.apiKeySet && (
                <button
                  type="button"
                  onClick={() => saveAi("")}
                  className="mt-1.5 text-xs font-medium text-rose-700 dark:text-rose-300 hover:underline"
                >
                  {L("Remove the saved key")}
                </button>
              )}
            </div>
          ) : (
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                {L("Local Ollama URL (localhost only)")}
              </label>
              <input
                type="text"
                value={ollamaUrl}
                aria-label={L("Local Ollama URL (localhost only)")}
                onChange={(e) => setOllamaUrl(e.target.value)}
                className="w-full px-2.5 py-1.5 font-mono rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              />
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              {L("Only the path, name, size, age, category and the names of nearby items are sent when you click Ask AI. Your Windows user folder is sent as %USERPROFILE%.")}
            </span>
            <button
              type="submit"
              className="px-3.5 py-1.5 text-xs font-semibold rounded bg-blue-600 text-white hover:bg-blue-700"
            >
              {L("Save AI Settings")}
            </button>
          </div>
        </div>
      </form>

      {/* Updates & Local Data */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] divide-y divide-slate-200 dark:divide-slate-800">
        <div className="p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
              {L("Updates & Local Storage")}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
              {L("{snapshotCount} snapshots · {aiCacheCount} cached AI explanations", { snapshotCount: snapshotCount, aiCacheCount: aiCacheCount })}
            </div>
            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5 truncate max-w-md" title={dataDir}>
              {dataDir}
            </div>
            {updateStatusText && (
              <div className="text-xs text-blue-600 dark:text-blue-400 mt-1">{updateStatusText}</div>
            )}
            {updateProgress && (
              <div className="mt-2 max-w-md space-y-1">
                <div className="flex items-center justify-between text-[11px] font-mono text-slate-600 dark:text-slate-300">
                  <span className="truncate">{updateProgress.message}</span>
                  <span className="tabular-nums ml-2">{updateProgress.percent}%</span>
                </div>
                <div
                  role="progressbar"
                  aria-label={L("Update progress")}
                  aria-valuenow={updateProgress.percent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className="w-full h-1.5 rounded bg-slate-200 dark:bg-slate-800 overflow-hidden"
                >
                  <div
                    className="h-full bg-emerald-500 transition-all"
                    style={{ width: `${Math.min(100, Math.max(0, updateProgress.percent))}%` }}
                  />
                </div>
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 mr-2">
              <input
                type="checkbox"
                checked={autoCheckUpdates}
                onChange={(e) => onToggleAutoUpdates(e.target.checked)}
                className="accent-blue-600"
              />
              {L("Auto-check updates")}
            </label>
            <button
              type="button"
              onClick={onOpenDataDir}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              {L("Open Data Folder")}
            </button>
            <button
              type="button"
              onClick={onOpenLog}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <FileText className="w-3.5 h-3.5" aria-hidden="true" />
              {L("Open Diagnostics Log")}
            </button>
            <button
              type="button"
              onClick={onClearLog}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              {L("Clear Diagnostics Log")}
            </button>
            <button
              type="button"
              disabled={checkingUpdates || Boolean(updateProgress && ["downloading", "verifying", "launching"].includes(updateProgress.status))}
              onClick={onCheckForUpdates}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdates ? "animate-spin" : ""}`} />
              {L("Check for Updates")}
            </button>
            {availableUpdate && (
              <button
                type="button"
                disabled={Boolean(updateProgress && ["downloading", "verifying", "launching"].includes(updateProgress.status))}
                onClick={onInstallUpdate}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40"
              >
                <Download className="w-3.5 h-3.5" />
                {L("Download & Install v{latestVersion}", { latestVersion: availableUpdate.latestVersion })}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
