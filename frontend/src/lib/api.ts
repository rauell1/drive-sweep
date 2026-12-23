import type {
  AiAdviceRecord,
  CleanupTarget,
  DriveInfo,
  FollowUpTurn,
  MemoryStatus,
  QuickCleanItem,
  StartupItem,
  StorageCategory,
  StorageNode,
  StorageSnapshot,
  SystemSpaceInfo,
  AdvisorTarget,
} from "../types";
import { translateServerResult } from "./i18n";
import type { DetectedProject } from "./projectDetector";
import type { FuzzyDuplicateGroup } from "./fuzzyDuplicates";

export interface BatchPlanCandidate {
  path: string;
  name: string;
  kind: "dir" | "file" | "preset";
  sizeBytes: number;
  ageDays?: number;
  category?: string;
  safety?: string;
  deltaBytes?: number;
}

export interface BatchPlanRecommendation {
  path: string;
  name: string;
  sizeBytes: number;
  tier: "quick_win" | "stale_cache" | "review";
  reason: string;
  rebuildHint: string;
}

export interface BatchCleanupPlan {
  executiveSummary: string;
  estimatedSafeSavingsBytes: number;
  anomalyHighlight?: string;
  recommendations: BatchPlanRecommendation[];
  model: string;
  analyzedAt: string;
}

export interface AppInfoPayload {
  version: string;
  os: string;
  home: string;
  drives: DriveInfo[];
  is_admin: boolean;
  exclusions: string[];
  custom_presets: Array<{
    id: string;
    name: string;
    path: string;
    contents_only: boolean;
  }>;
  history_count: number;
  lifetime_stats: {
    total_runs: number;
    lifetime_freed_bytes: number;
    lifetime_freed_human: string;
  };
  theme: "dark" | "light";
  language: "en" | "es" | "fr" | "de" | "pt";
  auto_check_updates: boolean;
  disclaimer_accepted: boolean;
  reminder_enabled: boolean;
  reminder_frequency: "daily" | "weekly" | "monthly";
  reminder_threshold_pct: number;
  low_disk_alerts: {
    has_alerts: boolean;
    alerts: Array<{
      drive: string;
      free_human: string;
      free_pct: number;
      used_pct: number;
    }>;
  };
  install_kind: string;
  data_dir: string;
  ai_advisor_enabled: boolean;
  ai_provider: "nvidia" | "ollama";
  ai_api_key_set: boolean;
  ai_model: string;
  ai_ollama_url: string;
  ai_ollama_model: string;
}

/** Totals for the whole scan, counted by the scanner (the map itself only holds its largest items). */
export interface TreeSummary {
  totalBytes: number;
  byCategory: Record<StorageCategory, number>;
  reclaimableBytes: number;
}

export interface CleanupStatus {
  status: string;
  done: number;
  total: number;
  current_path: string;
  freed_bytes: number;
  freed_human: string;
  error?: string | null;
  result?: {
    freed_bytes: number;
    deleted_count: number;
    failed?: Array<{ path: string; error?: string }>;
    docker_result?: { ok: boolean; message?: string } | null;
    lifetime_stats?: { lifetime_freed_bytes: number };
    drives_after?: DriveInfo[];
  } | null;
}

export interface SnapshotSaveResult {
  ok: boolean;
  snapshot?: StorageSnapshot;
  snapshots?: StorageSnapshot[];
  error?: string;
}

type PyWebViewApi = Record<string, (...args: unknown[]) => Promise<unknown>>;

declare global {
  interface Window {
    pywebview?: {
      api?: PyWebViewApi;
    };
  }
}

function getReadyNativeApi(): PyWebViewApi | null {
  if (typeof window === "undefined") return null;
  const api = window.pywebview?.api;
  if (api && typeof api === "object" && typeof api.get_app_info === "function") {
    return api;
  }
  return null;
}

let readyPromise: Promise<PyWebViewApi> | null = null;

export function waitForPyWebViewApi(timeoutMs = 15000): Promise<PyWebViewApi> {
  const existing = getReadyNativeApi();
  if (existing) {
    return Promise.resolve(existing);
  }
  if (!readyPromise) {
    readyPromise = new Promise<PyWebViewApi>((resolve, reject) => {
      const start = Date.now();
      let settled = false;

      const finish = (api: PyWebViewApi) => {
        if (settled) return;
        settled = true;
        clearInterval(timer);
        window.removeEventListener("pywebviewready", onReady);
        resolve(api);
      };

      const checkNow = () => {
        const api = getReadyNativeApi();
        if (api) {
          finish(api);
          return true;
        }
        return false;
      };

      const onReady = () => {
        // Defer one tick in case pywebview finishes attaching methods right after dispatching event
        window.setTimeout(checkNow, 0);
      };

      window.addEventListener("pywebviewready", onReady);
      const timer = window.setInterval(() => {
        if (checkNow()) return;
        if (Date.now() - start > timeoutMs) {
          if (settled) return;
          settled = true;
          clearInterval(timer);
          window.removeEventListener("pywebviewready", onReady);
          readyPromise = null;
          reject(new Error("PyWebView native bridge did not initialize in time."));
        }
      }, 30);

      checkNow();
    });
  }
  return readyPromise;
}

export async function callNative<T = unknown>(
  method: string,
  ...args: unknown[]
): Promise<T> {
  const api = await waitForPyWebViewApi();
  const fn = api[method];
  if (typeof fn !== "function") {
    throw new Error(`Native method '${method}' is not available.`);
  }
  return translateServerResult((await fn(...args)) as T);
}

export async function fetchAppInfo(): Promise<AppInfoPayload> {
  return callNative<AppInfoPayload>("get_app_info");
}

export async function fetchQuickCleanPresets(): Promise<{
  items: QuickCleanItem[];
  total_bytes: number;
  recommended_bytes: number;
  is_admin: boolean;
}> {
  return callNative("scan_smart_presets");
}

export async function fetchStorageTree(
  folderPath?: string | null,
  maxDepth = 4,
  maxChildren = 80
): Promise<{ root_path?: string; scan_engine?: string; tree?: StorageNode; summary?: TreeSummary; error?: string }> {
  return callNative("get_storage_tree", folderPath ?? null, maxDepth, maxChildren);
}

export async function fetchDevProjects(): Promise<DetectedProject[]> {
  return callNative("get_dev_projects", 200);
}

export async function fetchExplorerItems(): Promise<{ files: StorageNode[]; bloatDirs: StorageNode[] }> {
  return callNative("get_explorer_items", 1500, 500);
}

export async function fetchFuzzyDuplicates(minSizeMb = 1): Promise<FuzzyDuplicateGroup[]> {
  return callNative("get_fuzzy_duplicates", minSizeMb, 120);
}

/** Each part is independent, so one that cannot be read does not hide the others. */
export async function fetchSystemSnapshot(maxAgeDays = 30): Promise<{
  memory?: MemoryStatus;
  startup?: StartupItem[];
  systemSpace?: SystemSpaceInfo;
  error?: string;
}> {
  const [memory, startup, systemSpace] = await Promise.allSettled([
    callNative<MemoryStatus>("get_memory_status"),
    callNative<StartupItem[]>("get_startup_items"),
    callNative<SystemSpaceInfo>("inspect_system_space", maxAgeDays),
  ]);
  const failed = [memory, startup, systemSpace].find((r) => r.status === "rejected");
  return {
    memory: memory.status === "fulfilled" ? memory.value : undefined,
    startup: startup.status === "fulfilled" ? startup.value : undefined,
    systemSpace: systemSpace.status === "fulfilled" ? systemSpace.value : undefined,
    error: failed ? String(failed.reason instanceof Error ? failed.reason.message : failed.reason) : undefined,
  };
}

export async function fetchSnapshots(): Promise<StorageSnapshot[]> {
  return callNative<StorageSnapshot[]>("get_snapshots");
}

export async function saveNativeSnapshot(label = ""): Promise<SnapshotSaveResult> {
  return callNative("save_snapshot", label);
}

export async function deleteNativeSnapshot(
  id: string
): Promise<{ ok: boolean; snapshots: StorageSnapshot[] }> {
  return callNative("delete_snapshot", id);
}

export async function fetchAiCache(): Promise<Record<string, AiAdviceRecord>> {
  return callNative<Record<string, AiAdviceRecord>>("get_ai_cache");
}

export async function requestAiAdvice(target: AdvisorTarget): Promise<AiAdviceRecord> {
  const res = await callNative<{ ok: boolean; advice?: AiAdviceRecord; error?: string }>(
    "ai_advise_item",
    target
  );
  if (!res.ok || !res.advice) {
    throw new Error(res.error || "AI Advisor request failed.");
  }
  return res.advice;
}

export async function requestAiFollowUp(
  target: AdvisorTarget,
  previousAdvice: AiAdviceRecord | null,
  history: FollowUpTurn[],
  question: string
): Promise<{ answer: string; model: string; answeredAt: string }> {
  const res = await callNative<{
    ok: boolean;
    answer?: string;
    model?: string;
    answeredAt?: string;
    error?: string;
  }>("ai_followup_item", target, previousAdvice, history, question);
  if (!res.ok || !res.answer) {
    throw new Error(res.error || "AI follow-up failed.");
  }
  return {
    answer: res.answer,
    model: res.model || "",
    answeredAt: res.answeredAt || new Date().toISOString(),
  };
}

export async function requestBatchCleanupPlan(
  candidates: BatchPlanCandidate[],
  opts: { sourceLabel: string; mode: "scan" | "diff" }
): Promise<BatchCleanupPlan> {
  const res = await callNative<{ ok: boolean; plan?: BatchCleanupPlan; error?: string }>(
    "ai_batch_plan",
    candidates,
    opts.sourceLabel,
    opts.mode
  );
  if (!res.ok || !res.plan) {
    throw new Error(res.error || "AI Cleanup Plan request failed.");
  }
  return res.plan;
}

export function targetsToNativePayload(targets: CleanupTarget[]) {
  return targets.map((t) => ({
    path: t.path,
    contents_only: Boolean(t.contentsOnly),
    is_docker_prune: Boolean(t.isDockerPrune),
    label: t.label,
  }));
}
