import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  Camera,
  ChevronRight,
  Code2,
  Cpu,
  FolderOpen,
  HardDrive,
  History,
  Layers,
  LayoutGrid,
  Menu,
  Moon,
  RefreshCw,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  Sparkles,
  Sun,
  Trash2,
  TrendingUp,
  X,
} from "lucide-react";
import type {
  ActiveSource,
  AdvisorTarget,
  AiAdviceRecord,
  CleanupLogEntry,
  CleanupTarget,
  CustomFolderRule,
  DriveInfo,
  DuplicateGroup,
  MemoryStatus,
  QuickCleanItem,
  StartupItem,
  StorageNode,
  StorageSnapshot,
  SystemSpaceInfo,
  ToastMessage,
  UserSettings,
  WorkspaceTab,
} from "./types";
import { formatBytes, formatNumber, isPathExcluded, normPath } from "./lib/format";
import { L, setPhraseLanguage, t } from "./lib/i18n";
import type { DetectedProject } from "./lib/projectDetector";
import type { FuzzyDuplicateGroup } from "./lib/fuzzyDuplicates";
import {
  callNative,
  deleteNativeSnapshot,
  fetchAiCache,
  fetchAppInfo,
  fetchDevProjects,
  fetchExplorerItems,
  fetchFuzzyDuplicates,
  fetchQuickCleanPresets,
  fetchSnapshots,
  fetchStorageTree,
  fetchSystemSnapshot,
  saveNativeSnapshot,
  targetsToNativePayload,
  type AppInfoPayload,
  type CleanupStatus,
  type SnapshotSaveResult,
  type TreeSummary,
  type BatchPlanCandidate,
} from "./lib/api";
import { exportScanReport } from "./lib/reportIO";
import { QuickCleanView } from "./components/QuickCleanView";
import type { AiAdvisorConfig, AvailableUpdateInfo, UpdateInstallProgress } from "./components/SafetyAuditViews";
import { CleanupPreviewDrawer, type CleanupProgress } from "./components/CleanupPreviewDrawer";
import { ConfirmDialog, type ConfirmRequest } from "./components/Modal";
import { FirstRunNotice } from "./components/FirstRunNotice";
import { ToastStack } from "./components/ToastStack";

// Only the first page is in the main bundle. The others load the first time they are needed, and
// are fetched in the background once the window is idle, so switching pages stays instant.
const loadOverview = () => import("./components/OverviewView");
const loadProjects = () => import("./components/DevProjectsView");
const loadExplorer = () => import("./components/ExplorerBloatView");
const loadTrends = () => import("./components/TrendsDiffView");
const loadSystem = () => import("./components/SystemRamView");
const loadAudit = () => import("./components/SafetyAuditViews");
const loadAdvisor = () => import("./components/AiAdvisorDrawer");
const loadBatchPlan = () => import("./components/BatchAiPlanDrawer");
const loadPalette = () => import("./components/CommandPalette");

const OverviewView = lazy(() => loadOverview().then((m) => ({ default: m.OverviewView })));
const DevProjectsView = lazy(() => loadProjects().then((m) => ({ default: m.DevProjectsView })));
const ExplorerBloatView = lazy(() => loadExplorer().then((m) => ({ default: m.ExplorerBloatView })));
const TrendsDiffView = lazy(() => loadTrends().then((m) => ({ default: m.TrendsDiffView })));
const SystemRamView = lazy(() => loadSystem().then((m) => ({ default: m.SystemRamView })));
const ExclusionsView = lazy(() => loadAudit().then((m) => ({ default: m.ExclusionsView })));
const HistoryView = lazy(() => loadAudit().then((m) => ({ default: m.HistoryView })));
const SettingsView = lazy(() => loadAudit().then((m) => ({ default: m.SettingsView })));
const AiAdvisorDrawer = lazy(() => loadAdvisor().then((m) => ({ default: m.AiAdvisorDrawer })));
const BatchAiPlanDrawer = lazy(() => loadBatchPlan().then((m) => ({ default: m.BatchAiPlanDrawer })));
const CommandPalette = lazy(() => loadPalette().then((m) => ({ default: m.CommandPalette })));

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

/** True when `target` is `parent` or lies inside it. Both must come from normPath. */
function isInside(target: string, parent: string): boolean {
  return target === parent || target.startsWith(parent + "\\") || target.startsWith(parent + "/");
}

function findNodePath(root: StorageNode, targetId: string): StorageNode[] | null {
  if (root.id === targetId) return [root];
  if (root.children) {
    for (const c of root.children) {
      const sub = findNodePath(c, targetId);
      if (sub) return [root, ...sub];
    }
  }
  return null;
}

function mergeSubtreeIntoNode(
  root: StorageNode,
  targetId: string,
  subtree: StorageNode
): StorageNode {
  if (root.id === targetId) {
    return { ...root, children: subtree.children || [], hasMore: subtree.hasMore };
  }
  if (!root.children || root.children.length === 0) return root;
  let changed = false;
  const nextChildren = root.children.map((c) => {
    const updated = mergeSubtreeIntoNode(c, targetId, subtree);
    if (updated !== c) changed = true;
    return updated;
  });
  return changed ? { ...root, children: nextChildren } : root;
}

/** The loaded folder that is, or is closest above, the given path. Null when it is outside the map. */
function findClosestFolder(root: StorageNode, targetPath: string): StorageNode | null {
  const target = normPath(targetPath);
  if (!root.path || !isInside(target, normPath(root.path))) return null;
  let node = root;
  for (;;) {
    const next = node.children?.find((c) => c.kind === "dir" && isInside(target, normPath(c.path)));
    if (!next) return node;
    node = next;
  }
}

function collectBatchScanCandidates(
  root: StorageNode,
  exclusions: string[]
): BatchPlanCandidate[] {
  const byPath = new Map<string, BatchPlanCandidate>();

  function walk(node: StorageNode) {
    if (node.path !== root.path && node.size > 0 && node.safety !== "protected") {
      if (!isPathExcluded(node.path, exclusions)) {
        if (node.kind === "dir" && (node.isDevBloat || node.safety === "safe")) {
          byPath.set(normPath(node.path), {
            path: node.path,
            name: node.name,
            kind: "dir",
            sizeBytes: node.size,
            ageDays: node.ageDays,
            category: node.category,
            safety: node.safety,
          });
          return;
        }
        if (node.kind === "file" && node.size >= 5 * 1024 * 1024) {
          byPath.set(normPath(node.path), {
            path: node.path,
            name: node.name,
            kind: "file",
            sizeBytes: node.size,
            ageDays: node.ageDays,
            category: node.category,
            safety: node.safety,
          });
        }
      }
    }
    if (node.children) {
      for (const c of node.children) walk(c);
    }
  }

  walk(root);
  return Array.from(byPath.values())
    .sort((a, b) => b.sizeBytes - a.sizeBytes)
    .slice(0, 20);
}

const EMPTY_TREE: StorageNode = {
  id: "empty",
  name: "Select a drive or folder to scan",
  path: "",
  kind: "dir",
  size: 0,
  itemCount: 0,
  modifiedAt: new Date().toISOString().slice(0, 10),
  ageDays: 0,
  ext: "",
  category: "other",
  safety: "review",
  riskReason: "",
  children: [],
};

function mapNativeHistory(rawList: Array<Record<string, unknown>>): CleanupLogEntry[] {
  return (rawList || []).map((row, idx) => {
    const ts = String(row.timestamp || new Date().toISOString());
    const rawMode = String(row.mode || "recycle").toLowerCase();
    const mode: CleanupLogEntry["mode"] =
      rawMode === "permanent" || rawMode === "restore" || rawMode === "system"
        ? rawMode
        : "recycle";
    const items = Array.isArray(row.items)
      ? row.items.map((x) =>
          typeof x === "string" ? x : String((x as Record<string, unknown>)?.path || "")
        ).filter(Boolean)
      : [];
    return {
      id: `${ts}-${idx}`,
      timestamp: ts,
      sourceId: "local",
      sourceLabel: String(row.source || "This PC"),
      action: String(row.action || "Cleanup"),
      mode,
      freedBytes: Number(row.freed_bytes || 0),
      deletedCount: Number(row.deleted_count || items.length || 0),
      failedCount: Number(row.failed_count || 0),
      items,
    };
  });
}

function normalizeSourceId(rootPath: string): string {
  const cleaned = rootPath.trim();
  const m = cleaned.match(/^([a-zA-Z]):\\?$/);
  if (m) return `drive:${m[1].toLowerCase()}`;
  return `folder:${cleaned.toLowerCase().replace(/\\+$/, "")}`;
}

export function App() {
  const [appVersion, setAppVersion] = useState("0.10.0");
  const [isAdmin, setIsAdmin] = useState(false);
  const [dataDir, setDataDir] = useState("");
  const [autoCheckUpdates, setAutoCheckUpdates] = useState(false);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [updateStatusText, setUpdateStatusText] = useState("");
  const [availableUpdate, setAvailableUpdate] = useState<AvailableUpdateInfo | null>(null);
  const [updateProgress, setUpdateProgress] = useState<UpdateInstallProgress | null>(null);
  const [aiConfig, setAiConfig] = useState<AiAdvisorConfig>({
    enabled: false,
    provider: "nvidia",
    apiKeySet: false,
    model: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
    ollamaUrl: "http://localhost:11434",
    ollamaModel: "llama3.2",
  });

  const [settings, setSettings] = useState<UserSettings>({
    theme: "dark",
    language: "en",
    treemapColorMode: "category",
    lowDiskThresholdPct: 15,
    minTreemapPct: 0.4,
  });

  const [exclusions, setExclusions] = useState<string[]>([]);
  const [customFolders, setCustomFolders] = useState<CustomFolderRule[]>([]);
  const [history, setHistory] = useState<CleanupLogEntry[]>([]);
  const [snapshots, setSnapshots] = useState<StorageSnapshot[]>([]);
  const [aiCache, setAiCache] = useState<Record<string, AiAdviceRecord>>({});

  const [activeTab, setActiveTab] = useState<WorkspaceTab>("quick-clean");
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [drives, setDrives] = useState<DriveInfo[]>([]);
  const [refreshingDrives, setRefreshingDrives] = useState(false);
  const [elevatingAdmin, setElevatingAdmin] = useState(false);
  const [activeRootPath, setActiveRootPath] = useState<string>("");
  const [source, setSource] = useState<ActiveSource>({
    kind: "local",
    id: "drive:c",
    label: L("This PC"),
    subtitle: L("Select a drive or folder to map disk usage"),
    scannedAt: new Date().toISOString(),
  });

  const [tree, setTree] = useState<StorageNode>(EMPTY_TREE);
  const [treeSummary, setTreeSummary] = useState<TreeSummary | null>(null);
  const [zoomNodeId, setZoomNodeId] = useState<string>(EMPTY_TREE.id);
  const [nativeProjects, setNativeProjects] = useState<DetectedProject[] | null>(null);
  const [nativeExplorer, setNativeExplorer] = useState<{ files: StorageNode[]; bloatDirs: StorageNode[] } | null>(null);
  const [nativeFuzzyGroups, setNativeFuzzyGroups] = useState<FuzzyDuplicateGroup[] | null>(null);

  const [presets, setPresets] = useState<QuickCleanItem[]>([]);
  const [presetsLoading, setPresetsLoading] = useState(true);
  const [undoCandidates, setUndoCandidates] = useState<
    Record<string, { item_count: number; size_human: string }>
  >({});

  // Scan progress
  const [scanProgress, setScanProgress] = useState<{
    filesScanned: number;
    dirsScanned: number;
    bytesScanned: number;
    currentPath: string;
  } | null>(null);
  // Goes up with every scan started or cancelled. A loop whose number is no longer current stops,
  // so an earlier scan can never overwrite the one the user asked for last.
  const scanRunRef = useRef(0);
  const loadRunRef = useRef(0);
  const systemRunRef = useRef(0);
  const expandedRef = useRef<Set<string>>(new Set());

  // System & RAM state
  const [memory, setMemory] = useState<MemoryStatus | null>(null);
  const [startup, setStartup] = useState<StartupItem[]>([]);
  const [systemSpace, setSystemSpace] = useState<SystemSpaceInfo | null>(null);
  const [winsxsReport, setWinsxsReport] = useState<{
    component_store_size: string;
    reclaimable_packages: string;
    backups_and_disabled: string;
    cleanup_recommended: boolean;
  } | null>(null);
  const [systemLoading, setSystemLoading] = useState(false);
  const [busyTool, setBusyTool] = useState("");
  const [installerAgeDays, setInstallerAgeDays] = useState(30);

  // Duplicates state
  const [duplicates, setDuplicates] = useState<DuplicateGroup[]>([]);
  const [duplicatesScanning, setDuplicatesScanning] = useState(false);
  const [duplicatesProgress, setDuplicatesProgress] = useState<{
    hashed: number;
    total: number;
  } | null>(null);

  // Drawers, Modals, What-If Basket & Toasts
  const [advisorTarget, setAdvisorTarget] = useState<AdvisorTarget | null>(null);
  const [cleanupQueue, setCleanupQueue] = useState<CleanupTarget[] | null>(null);
  const [cleanupExecuting, setCleanupExecuting] = useState(false);
  const [cleanupProgress, setCleanupProgress] = useState<CleanupProgress | null>(null);
  const [lifetimeFreedBytes, setLifetimeFreedBytes] = useState(0);
  const [startupChecksDone, setStartupChecksDone] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [batchPlanState, setBatchPlanState] = useState<{
    open: boolean;
    mode: "scan" | "diff";
    candidates: BatchPlanCandidate[];
  }>({ open: false, mode: "scan", candidates: [] });
  const [cleanedPaths, setCleanedPaths] = useState<string[]>([]);
  const [stagedMap, setStagedMap] = useState<Record<string, CleanupTarget>>({});
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  // Confirmation dialog: askConfirm resolves true only when the user picks the main action.
  const [confirmState, setConfirmState] = useState<{ request: ConfirmRequest; resolve: (ok: boolean) => void } | null>(null);
  const askConfirm = useCallback(
    (request: ConfirmRequest) => new Promise<boolean>((resolve) => setConfirmState({ request, resolve })),
    []
  );
  const answerConfirm = useCallback(
    (ok: boolean) => {
      confirmState?.resolve(ok);
      setConfirmState(null);
    },
    [confirmState]
  );
  const [firstRunOpen, setFirstRunOpen] = useState(false);

  const pushToast = useCallback(
    (tone: ToastMessage["tone"], title: string, detail?: string) => {
      const id = `t-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-3), { id, tone, title, detail }]);
    },
    []
  );
  const dismissToast = useCallback((id: string) => setToasts((prev) => prev.filter((item) => item.id !== id)), []);

  // Phrases are looked up while rendering, so switch the phrase table before children render.
  if (typeof window !== "undefined" && window.DriveSweepI18n?.getLanguage() !== settings.language) {
    setPhraseLanguage(settings.language);
  }

  // Sync theme & language to document root
  useEffect(() => {
    document.documentElement.lang = settings.language;
    if (settings.theme === "dark") {
      document.documentElement.classList.add("dark");
    } else {
      document.documentElement.classList.remove("dark");
    }
  }, [settings.theme, settings.language]);

  useEffect(() => {
    if (!mobileNavOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileNavOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileNavOpen]);

  // Global Cmd+K / Ctrl+K shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const updateSettings = useCallback((patch: Partial<UserSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      if (patch.theme && patch.theme !== prev.theme) {
        callNative("set_theme", patch.theme).catch(() => {});
      }
      if (patch.language && patch.language !== prev.language) {
        callNative("set_language", patch.language).catch(() => {});
      }
      return next;
    });
  }, []);

  const refreshHistoryAndUndo = useCallback(async () => {
    try {
      const [rawHist, undoRes] = await Promise.all([
        callNative<Array<Record<string, unknown>>>("get_history", 100),
        callNative<{ ok?: boolean; candidates?: Record<string, { item_count: number; size_human: string }> }>(
          "get_undo_candidates"
        ),
      ]);
      setHistory(mapNativeHistory(rawHist));
      setUndoCandidates(undoRes?.candidates || {});
    } catch {
      // ignore transient errors
    }
  }, []);

  const refreshDrives = useCallback(async () => {
    const fresh = await callNative<DriveInfo[]>("refresh_drives").catch(() => null);
    if (Array.isArray(fresh)) setDrives(fresh);
  }, []);

  const loadPresets = useCallback(async () => {
    setPresetsLoading(true);
    try {
      const data = await fetchQuickCleanPresets();
      setPresets(data.items || []);
    } catch (err) {
      pushToast(
        "error",
        L("Could not scan Quick Clean targets"),
        errorText(err)
      );
    } finally {
      setPresetsLoading(false);
    }
  }, [pushToast]);

  // Memory alone is cheap, so it is read at startup (for the sidebar figure) and every 10 seconds
  // on System & RAM. Startup programs and the Windows folder sizes are read only when needed.
  const loadMemoryOnly = useCallback(async () => {
    try {
      setMemory(await callNative<MemoryStatus>("get_memory_status"));
    } catch {
      // the next refresh tries again
    }
  }, []);

  const loadSystemTelemetry = useCallback(async () => {
    const run = ++systemRunRef.current;
    setSystemLoading(true);
    try {
      const data = await fetchSystemSnapshot(installerAgeDays);
      if (run !== systemRunRef.current) return;
      if (data.memory) setMemory(data.memory);
      if (data.startup) setStartup(data.startup);
      if (data.systemSpace) setSystemSpace(data.systemSpace);
      if (data.error) pushToast("warning", L("Some system details could not be read"), data.error);
    } finally {
      if (run === systemRunRef.current) setSystemLoading(false);
    }
  }, [installerAgeDays, pushToast]);

  const loadScannedTree = useCallback(
    async (rootPath: string, { autoSnapshot = false, keepView = false } = {}) => {
      // Show the map as soon as the tree is ready. Dev projects and similar-name copies are
      // filled in afterwards, so a slow search never holds the map back.
      const run = ++loadRunRef.current;
      const ifCurrent = <T,>(apply: (value: T) => void) => (value: T) => {
        if (run === loadRunRef.current) apply(value);
      };
      const treeRes = await fetchStorageTree(null, 4, 80);
      const nextTree = treeRes.tree;
      if (!nextTree || run !== loadRunRef.current) return;
      expandedRef.current = new Set();
      setTree(nextTree);
      setTreeSummary(treeRes.summary ?? null);
      setZoomNodeId((prev) => (keepView && findNodePath(nextTree, prev) ? prev : nextTree.id));
      if (!keepView) {
        setNativeProjects(null);
        setNativeFuzzyGroups(null);
        setNativeExplorer(null);
        setDuplicates([]);
      }
      fetchExplorerItems()
        .then(ifCurrent(setNativeExplorer))
        .catch(() => undefined);
      fetchDevProjects()
        .then(ifCurrent(setNativeProjects))
        .catch(() => ifCurrent(setNativeProjects)([]));
      fetchFuzzyDuplicates(1)
        .then(ifCurrent(setNativeFuzzyGroups))
        .catch(() => ifCurrent(setNativeFuzzyGroups)([]));
      setActiveRootPath(rootPath);
      setSource({
        kind: "local",
        id: normalizeSourceId(rootPath),
        label: rootPath,
        subtitle: L("{fileCount} files", {
          fileCount: formatNumber(nextTree.itemCount),
        }),
        scannedAt: new Date().toISOString(),
      });
      setStagedMap({});

      if (autoSnapshot) {
        const snapRes = await saveNativeSnapshot("").catch(() => null);
        if (snapRes?.ok && snapRes.snapshots) setSnapshots(snapRes.snapshots);
      }
    },
    []
  );

  const startNativeDriveScan = useCallback(
    async (targetPath: string, force = false) => {
      if (!targetPath) return;
      const run = ++scanRunRef.current;
      const isCurrent = () => run === scanRunRef.current;
      const startedOn = activeTabRef.current;
      setScanProgress({ filesScanned: 0, dirsScanned: 0, bytesScanned: 0, currentPath: targetPath });
      try {
        const started = await callNative<{ status: string; error?: string }>("start_drive_scan", targetPath, force);
        if (started?.status === "error") throw new Error(started.error || L("Unknown error"));
        // One request at a time: the next check starts only after the last one answered, so slow
        // answers never pile up while a big drive is being read.
        while (isCurrent()) {
          const st = await callNative<{
            status: string;
            files_scanned: number;
            dirs_scanned: number;
            bytes_scanned: number;
            current_path: string;
            error?: string;
          }>("get_scan_status");
          if (!isCurrent()) return;
          if (st.status === "scanning") {
            setScanProgress({
              filesScanned: st.files_scanned || 0,
              dirsScanned: st.dirs_scanned || 0,
              bytesScanned: st.bytes_scanned || 0,
              currentPath: st.current_path || targetPath,
            });
            await sleep(300);
            continue;
          }
          if (st.status === "done") {
            await loadScannedTree(targetPath, { autoSnapshot: true });
            if (!isCurrent()) return;
            // Show the new map, unless the user moved to another page while the scan ran.
            if (activeTabRef.current === startedOn) setActiveTab("overview");
            pushToast(
              "success",
              L("Scanned {targetPath}", { targetPath }),
              L("{files} files, {size}", { files: formatNumber(st.files_scanned || 0), size: formatBytes(st.bytes_scanned || 0) })
            );
          } else if (st.status === "error") {
            pushToast("error", L("Drive scan failed"), st.error || L("Unknown error"));
          }
          break;
        }
      } catch (err) {
        if (isCurrent()) pushToast("error", L("Unable to start scan"), errorText(err));
      } finally {
        if (isCurrent()) setScanProgress(null);
      }
    },
    [loadScannedTree, pushToast]
  );

  const handleCancelScan = useCallback(() => {
    scanRunRef.current += 1;
    setScanProgress(null);
    callNative("cancel_drive_scan").catch(() => undefined);
  }, []);

  const handlePickAndScanFolder = useCallback(async () => {
    try {
      const picked = await callNative<string | null>("pick_folder");
      if (picked) {
        await startNativeDriveScan(picked, true);
      }
    } catch (err) {
      pushToast("error", L("Folder picker failed"), errorText(err));
    }
  }, [startNativeDriveScan, pushToast]);

  // Initial boot
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const [info, snaps, cache] = await Promise.all([
          fetchAppInfo(),
          fetchSnapshots().catch(() => [] as StorageSnapshot[]),
          fetchAiCache().catch(() => ({} as Record<string, AiAdviceRecord>)),
        ]);
        if (!mounted) return;
        setAppVersion(info.version || "");
        setIsAdmin(Boolean(info.is_admin));
        setDataDir(info.data_dir || "");
        setAutoCheckUpdates(Boolean(info.auto_check_updates));
        setDrives(info.drives || []);
        setExclusions(info.exclusions || []);
        setCustomFolders(
          (info.custom_presets || []).map((cp) => ({
            id: cp.id,
            name: cp.name,
            path: cp.path,
            contentsOnly: cp.contents_only,
            addedAt: new Date().toISOString(),
          }))
        );
        setSettings((prev) => ({
          ...prev,
          theme: info.theme === "light" ? "light" : "dark",
          language: info.language || "en",
          lowDiskThresholdPct: info.reminder_threshold_pct || 15,
        }));
        setAiConfig({
          enabled: Boolean(info.ai_advisor_enabled),
          provider: info.ai_provider === "ollama" ? "ollama" : "nvidia",
          apiKeySet: Boolean(info.ai_api_key_set),
          model: info.ai_model || "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
          ollamaUrl: info.ai_ollama_url || "http://localhost:11434",
          ollamaModel: info.ai_ollama_model || "llama3.2",
        });
        setSnapshots(snaps);
        setAiCache(cache);
        setLifetimeFreedBytes(info.lifetime_stats?.lifetime_freed_bytes || 0);
        if (!info.disclaimer_accepted) setFirstRunOpen(true);
        setStartupChecksDone(true);
      } catch (err) {
        pushToast(
          "error",
          L("Could not initialize DriveSweep"),
          errorText(err)
        );
      }

      loadPresets();
      loadMemoryOnly();
      refreshHistoryAndUndo();
      window.setTimeout(() => {
        for (const load of [loadOverview, loadExplorer, loadProjects, loadSystem, loadAudit, loadTrends, loadPalette, loadAdvisor, loadBatchPlan]) {
          load().catch(() => undefined);
        }
      }, 1200);
    })();

    return () => {
      mounted = false;
      scanRunRef.current += 1;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // System & RAM: read everything when the page opens, then refresh memory every 10 seconds.
  useEffect(() => {
    if (activeTab !== "system") return;
    loadSystemTelemetry();
    const id = window.setInterval(loadMemoryOnly, 10000);
    return () => window.clearInterval(id);
  }, [activeTab, loadSystemTelemetry, loadMemoryOnly]);

  // Derived breadcrumbs & zoomed node
  const breadcrumbs = useMemo(() => {
    const chain = findNodePath(tree, zoomNodeId);
    return chain && chain.length > 0 ? chain : [tree];
  }, [tree, zoomNodeId]);

  const zoomNode = breadcrumbs[breadcrumbs.length - 1] || tree;

  const sourceSnapshots = useMemo(
    () =>
      snapshots
        .filter((s) => s.sourceId === source.id)
        .sort((a, b) => new Date(a.capturedAt).getTime() - new Date(b.capturedAt).getTime()),
    [snapshots, source.id]
  );

  const quickCleanReclaimableBytes = useMemo(
    () =>
      presets.reduce(
        (acc, item) => (item.risk_level === "safe" && !item.excluded ? acc + item.size_bytes : acc),
        0
      ),
    [presets]
  );

  const detectedProjectsCount = useMemo(
    () => (nativeProjects?.length ?? 0),
    [nativeProjects]
  );

  // What-If Space Preview basket
  const stagedTargets = useMemo(
    () =>
      Object.values(stagedMap).filter(
        (item) => item.safety !== "protected" && !isPathExcluded(item.path, exclusions)
      ),
    [stagedMap, exclusions]
  );

  const stagedPaths = useMemo(
    () => new Set(stagedTargets.map((item) => normPath(item.path))),
    [stagedTargets]
  );

  const stagedSavingsBytes = useMemo(
    () => stagedTargets.reduce((acc, item) => acc + item.sizeBytes, 0),
    [stagedTargets]
  );

  const handleToggleStageTarget = useCallback((target: CleanupTarget) => {
    if (target.safety === "protected") return;
    const key = normPath(target.path);
    setStagedMap((prev) => {
      const next = { ...prev };
      if (next[key]) delete next[key];
      else next[key] = target;
      return next;
    });
  }, []);

  const handleStageManyTargets = useCallback(
    (targets: CleanupTarget[]) => {
      const eligible = targets.filter(
        (item) => item.safety !== "protected" && !isPathExcluded(item.path, exclusions)
      );
      if (eligible.length === 0) return;
      setStagedMap((prev) => {
        const next = { ...prev };
        for (const item of eligible) next[normPath(item.path)] = item;
        return next;
      });
      const bytes = eligible.reduce((acc, item) => acc + item.sizeBytes, 0);
      pushToast(
        "info",
        eligible.length === 1
          ? L("Added 1 item to the What-If Preview")
          : L("Added {count} items to the What-If Preview", { count: eligible.length }),
        L("{bytes} projected savings", { bytes: formatBytes(bytes) })
      );
    },
    [exclusions, pushToast]
  );

  // The map arrives a few levels deep. Deeper folders are read from the finished scan on demand.
  const expandFolder = useCallback(async (node: StorageNode): Promise<StorageNode | null> => {
    if (node.kind !== "dir" || expandedRef.current.has(node.id)) return null;
    const run = loadRunRef.current;
    expandedRef.current.add(node.id);
    try {
      const sub = (await fetchStorageTree(node.path, 4, 80)).tree;
      if (!sub || run !== loadRunRef.current) return null;
      setTree((prev) => mergeSubtreeIntoNode(prev, node.id, sub));
      return sub;
    } catch {
      expandedRef.current.delete(node.id); // the next click tries again
      return null;
    }
  }, []);

  const handleZoomTo = useCallback(
    (node: StorageNode) => {
      setZoomNodeId(node.id);
      if (node.size > 0 && (node.hasMore || !node.children?.length)) expandFolder(node);
    },
    [expandFolder]
  );

  const handleJumpToPathInMap = useCallback(
    async (targetPath: string) => {
      setActiveTab("overview");
      let folder = findClosestFolder(tree, targetPath);
      if (!folder) {
        pushToast("info", L("That folder is not on the map"), targetPath);
        return;
      }
      const target = normPath(targetPath);
      for (let depth = 0; depth < 12 && normPath(folder.path) !== target; depth++) {
        const sub: StorageNode | null = await expandFolder(folder);
        const next: StorageNode | null = sub && findClosestFolder({ ...sub, path: folder.path }, targetPath);
        if (!next || next.path === folder.path) break;
        folder = next;
      }
      setZoomNodeId(folder.id);
    },
    [expandFolder, pushToast, tree]
  );

  const handleOpenBatchAiPlan = useCallback(
    (mode: "scan" | "diff" = "scan", overrideCandidates?: BatchPlanCandidate[]) => {
      const candidates =
        overrideCandidates && overrideCandidates.length > 0
          ? overrideCandidates
          : collectBatchScanCandidates(tree, exclusions);
      setBatchPlanState({ open: true, mode, candidates });
    },
    [tree, exclusions]
  );

  // Exclusions
  const handleToggleExclusion = useCallback(
    async (rawPath: string) => {
      const normalized = normPath(rawPath);
      const exists = exclusions.some((e) => normPath(e) === normalized);
      try {
        const updated = await callNative<string[]>(exists ? "remove_exclusion" : "add_exclusion", rawPath);
        setExclusions(updated);
        pushToast("info", exists ? L("Removed from Always Keep") : L("Protected in Always Keep"), rawPath);
      } catch (err) {
        pushToast("error", L("Could not update exclusion"), errorText(err));
      }
    },
    [exclusions, pushToast]
  );

  const handleAddExclusion = useCallback(
    async (rawPath: string) => {
      try {
        const updated = await callNative<string[]>("add_exclusion", rawPath);
        setExclusions(updated);
        pushToast("success", L("Path protected in Always Keep"), rawPath);
      } catch (err) {
        pushToast("error", L("Could not add exclusion"), errorText(err));
      }
    },
    [pushToast]
  );

  const handleRemoveExclusion = useCallback(
    async (rawPath: string) => {
      try {
        const updated = await callNative<string[]>("remove_exclusion", rawPath);
        setExclusions(updated);
        pushToast("info", L("Removed exclusion"), rawPath);
      } catch (err) {
        pushToast("error", L("Could not remove exclusion"), errorText(err));
      }
    },
    [pushToast]
  );

  // Custom Folders
  const handleAddCustomFolder = useCallback(
    async (name: string, path: string, contentsOnly: boolean) => {
      try {
        const res = await callNative<{ ok: boolean; error?: string; custom_presets?: AppInfoPayload["custom_presets"] }>(
          "add_custom_preset",
          path,
          name,
          contentsOnly
        );
        if (!res.ok) {
          pushToast("error", L("Could not add custom folder"), res.error || L("Path blocked or invalid."));
          return;
        }
        if (res.custom_presets) {
          setCustomFolders(
            res.custom_presets.map((cp) => ({
              id: cp.id,
              name: cp.name,
              path: cp.path,
              contentsOnly: cp.contents_only,
              addedAt: new Date().toISOString(),
            }))
          );
        }
        pushToast("success", L("Custom folder saved"), path);
        loadPresets();
      } catch (err) {
        pushToast("error", L("Could not add custom folder"), errorText(err));
      }
    },
    [loadPresets, pushToast]
  );

  const handleRemoveCustomFolder = useCallback(
    async (id: string) => {
      try {
        const res = await callNative<{ ok: boolean; custom_presets?: AppInfoPayload["custom_presets"] }>(
          "remove_custom_preset",
          id
        );
        if (res.custom_presets) {
          setCustomFolders(
            res.custom_presets.map((cp) => ({
              id: cp.id,
              name: cp.name,
              path: cp.path,
              contentsOnly: cp.contents_only,
              addedAt: new Date().toISOString(),
            }))
          );
        }
        pushToast("info", L("Custom folder removed"));
        loadPresets();
      } catch (err) {
        pushToast("error", L("Could not remove custom folder"), errorText(err));
      }
    },
    [loadPresets, pushToast]
  );

  // Snapshots
  const handleSaveSnapshot = useCallback(
    async (customLabel?: string) => {
      const res = await saveNativeSnapshot(customLabel || "").catch((err) => ({ ok: false, error: errorText(err) }) as SnapshotSaveResult);
      if (!res.ok || !res.snapshot) {
        pushToast("warning", L("Snapshot not saved"), res.error || L("Scan a drive first."));
        return;
      }
      if (res.snapshots) setSnapshots(res.snapshots);
      pushToast(
        "success",
        L("Snapshot saved"),
        `${res.snapshot.label} (${formatBytes(res.snapshot.totalBytes)})`
      );
    },
    [pushToast]
  );

  const handleDeleteSnapshot = useCallback(
    async (id: string) => {
      try {
        const res = await deleteNativeSnapshot(id);
        if (res.snapshots) setSnapshots(res.snapshots);
        pushToast("info", L("Snapshot deleted"));
      } catch (err) {
        pushToast("error", L("Could not delete the snapshot"), errorText(err));
      }
    },
    [pushToast]
  );

  // Duplicates
  const handleScanDuplicates = useCallback(
    async (minSizeKb: number) => {
      if (tree.id === "empty") {
        pushToast("warning", L("Scan a drive first"), L("Pick a drive or folder in the sidebar before scanning for duplicates."));
        return;
      }
      setDuplicatesScanning(true);
      setDuplicatesProgress(null);
      try {
        const started = await callNative<{ status: string; error?: string }>("start_duplicate_scan", minSizeKb);
        if (started?.status === "error") throw new Error(started.error || L("Unknown error"));
        while (true) {
          const st = await callNative<{
            status: string;
            progress?: number;
            total?: number;
            result?: {
              groups: Array<{
                sha256_short: string;
                name: string;
                size_bytes: number;
                copy_count: number;
                reclaimable_bytes: number;
                copies: Array<{
                  path: string;
                  name: string;
                  dir_path: string;
                  size_bytes: number;
                  mtime: number;
                  keep_recommended: boolean;
                  excluded: boolean;
                  risk_level: string;
                }>;
              }>;
            };
            error?: string;
          }>("get_duplicate_status");

          if (st.status === "running") {
            setDuplicatesProgress({ hashed: st.progress || 0, total: st.total || 0 });
            await sleep(250);
            continue;
          }
          if (st.status === "done") {
            const mapped: DuplicateGroup[] = (st.result?.groups || []).map((g) => ({
              hashShort: g.sha256_short,
              name: g.name,
              sizeBytes: g.size_bytes,
              copyCount: g.copy_count,
              reclaimableBytes: g.reclaimable_bytes,
              copies: g.copies.map((c) => ({
                path: c.path,
                name: c.name,
                dirPath: c.dir_path,
                sizeBytes: c.size_bytes,
                modifiedAt: new Date(c.mtime * 1000).toISOString().slice(0, 10),
                keepRecommended: c.keep_recommended,
                excluded: c.excluded,
                safety: c.risk_level === "critical" ? "protected" : "review",
              })),
            }));
            setDuplicates(mapped);
            pushToast(
              "info",
              L("SHA-256 duplicate scan complete"),
              mapped.length === 1
                ? L("1 group of exact duplicates found")
                : L("{count} groups of exact duplicates found", { count: mapped.length })
            );
          } else if (st.status === "error") {
            pushToast("error", L("Duplicate scan failed"), st.error || L("Unknown error"));
          }
          break;
        }
      } catch (err) {
        pushToast("error", L("Duplicate scan failed"), errorText(err));
      } finally {
        setDuplicatesScanning(false);
        setDuplicatesProgress(null);
      }
    },
    [tree.id, pushToast]
  );

  // Native Cleanup Execution
  const handleExecuteCleanup = useCallback(
    async (targets: CleanupTarget[], mode: "recycle" | "permanent") => {
      setCleanupExecuting(true);
      setCleanupProgress({ done: 0, total: targets.length, freedHuman: "", path: "" });
      try {
        // Docker's build cache has no folder to delete: Docker itself is asked to clear it, and
        // only when that item was picked.
        const dockerPrune = targets.some((item) => item.isDockerPrune);
        const files = targets.filter((item) => !item.isDockerPrune);
        const started = await callNative<{ status: string; error?: string }>(
          "start_cleanup",
          targetsToNativePayload(files),
          mode,
          dockerPrune,
          true // the preview asked for this, with its own tick box for anything permanent
        );
        if (started?.status === "error") throw new Error(started.error || L("Unknown error"));

        let st: CleanupStatus;
        for (;;) {
          st = await callNative<CleanupStatus>("get_cleanup_status");
          if (st.status !== "running") break;
          setCleanupProgress({ done: st.done, total: st.total, freedHuman: st.freed_human, path: st.current_path });
          await sleep(200);
        }
        if (st.status === "error") throw new Error(st.error || L("Unknown error"));

        const result = st.result;
        const freed = formatBytes(result?.freed_bytes ?? st.freed_bytes ?? 0);
        const deletedCount = result?.deleted_count ?? 0;
        const failed = result?.failed || [];
        const movedText =
          mode === "recycle"
            ? L("{count} items moved to the Recycle Bin", { count: deletedCount })
            : L("{count} items deleted permanently", { count: deletedCount });
        if (st.status === "cancelled") {
          pushToast("info", L("Cleanup stopped. Reclaimed {freed} before stopping.", { freed }), movedText);
        } else if (failed.length) {
          pushToast(
            "warning",
            L("Reclaimed {freed}. {count} items were left in place.", { freed, count: failed.length }),
            `${failed[0].path}: ${failed[0].error || ""}`
          );
        } else {
          pushToast("success", L("Reclaimed {freed}", { freed }), movedText);
        }
        if (result?.docker_result && !result.docker_result.ok) {
          pushToast("warning", L("Docker could not clear its build cache"), result.docker_result.message);
        }

        // Take what is gone out of the lists that are already on screen.
        const left = new Set(failed.map((item) => normPath(item.path)));
        const gone = st.status === "cancelled" ? [] : files.map((item) => normPath(item.path)).filter((path) => !left.has(path));
        if (gone.length) {
          setDuplicates((prev) =>
            prev.flatMap((group) => {
              const copies = group.copies.filter((copy) => !gone.some((path) => isInside(normPath(copy.path), path)));
              if (copies.length === group.copies.length) return [group];
              if (copies.length < 2) return [];
              return [{ ...group, copies, copyCount: copies.length, reclaimableBytes: group.sizeBytes * (copies.length - 1) }];
            })
          );
        }
        setCleanupQueue(null);
        setStagedMap({});
        setCleanedPaths(gone);
        if (result?.lifetime_stats) setLifetimeFreedBytes(result.lifetime_stats.lifetime_freed_bytes || 0);
        if (result?.drives_after) setDrives(result.drives_after);
        await Promise.all([
          loadPresets(),
          refreshHistoryAndUndo(),
          activeRootPath ? loadScannedTree(activeRootPath, { autoSnapshot: true, keepView: true }) : undefined,
          activeTab === "system" ? loadSystemTelemetry() : undefined,
        ]);
      } catch (err) {
        pushToast("error", L("Cleanup failed"), errorText(err));
      } finally {
        setCleanupExecuting(false);
        setCleanupProgress(null);
      }
    },
    [activeRootPath, activeTab, loadPresets, loadScannedTree, loadSystemTelemetry, pushToast, refreshHistoryAndUndo]
  );

  const handleUndoCleanup = useCallback(
    async (timestamp: string) => {
      const info = undoCandidates[timestamp];
      const when = new Date(timestamp).toLocaleString(settings.language);
      const count = info?.item_count ?? 0;
      const size = info?.size_human ?? "";
      const ok = await askConfirm({
        title: L("Undo this cleanup?"),
        body:
          count === 1
            ? L("This puts the 1 item ({size}) from the cleanup of {date} back where it was. If a file with the same name exists again, the old copy stays in the Recycle Bin.", { size, date: when })
            : L("This puts the {count} items ({size}) from the cleanup of {date} back where they were. If a file with the same name exists again, the old copy stays in the Recycle Bin.", { count: count.toLocaleString(settings.language), size, date: when }),
        confirmLabel: L("Undo Cleanup"),
      });
      if (!ok) return;
      try {
        const res = await callNative<{ ok: boolean; restored_count?: number; error?: string }>(
          "undo_last_cleanup",
          true,
          timestamp
        );
        if (!res.ok) {
          pushToast("warning", L("Unable to undo cleanup"), res.error || L("Items may no longer be in Recycle Bin."));
          return;
        }
        pushToast("success", L("Restored from Recycle Bin"), L("{count} items restored.", { count: res.restored_count || 0 }));
        await Promise.all([loadPresets(), refreshHistoryAndUndo(), refreshDrives()]);
      } catch (err) {
        pushToast("error", L("Undo failed"), errorText(err));
      }
    },
    [askConfirm, loadPresets, pushToast, refreshDrives, refreshHistoryAndUndo, settings.language, undoCandidates]
  );

  const handleOpenInExplorer = useCallback(
    async (path: string) => {
      try {
        const res = await callNative<{ ok: boolean; error?: string }>("open_in_explorer", path);
        if (!res.ok) pushToast("warning", L("Could not open the folder"), res.error);
      } catch (err) {
        pushToast("error", L("Could not open the folder"), errorText(err));
      }
    },
    [pushToast]
  );

  // System & RAM handlers
  const handleCloseApp = useCallback(
    async (processName: string, displayName: string) => {
      const ok = await askConfirm({
        title: L("Close {name}?", { name: displayName }),
        body: L("DriveSweep asks every {name} window to close, just like clicking its X button. Save your work first: the app may ask you to save, and anything it does not close stays open.", { name: displayName }),
        confirmLabel: L("Close App"),
        tone: "danger",
      });
      if (!ok) return;
      try {
        const res = await callNative<{ ok: boolean; message?: string; error?: string }>(
          "close_app_group",
          processName,
          true
        );
        if (res.ok) {
          pushToast("success", L("Requested {displayName} to close", { displayName: displayName }), res.message);
          loadSystemTelemetry();
        } else {
          pushToast("warning", L("Could not close {displayName}", { displayName: displayName }), res.error);
        }
      } catch (err) {
        pushToast("error", L("Close app failed"), errorText(err));
      }
    },
    [askConfirm, loadSystemTelemetry, pushToast]
  );

  const handleToggleStartup = useCallback(
    async (id: string, enabled: boolean) => {
      try {
        const res = await callNative<{ ok: boolean; error?: string }>("set_startup_item_enabled", id, enabled);
        if (!res.ok) {
          pushToast("warning", L("Startup change failed"), res.error || L("Administrator rights may be required."));
          return;
        }
        setStartup((prev) => prev.map((s) => (s.id === id ? { ...s, enabled } : s)));
        pushToast("info", enabled ? L("Startup entry enabled") : L("Startup entry disabled"));
      } catch (err) {
        pushToast("error", L("Startup change failed"), errorText(err));
      }
    },
    [pushToast]
  );

  const handleEmptyRecycleBin = useCallback(async () => {
    try {
      const res = await callNative<{ ok: boolean; error?: string }>("empty_recycle_bin", null, true);
      if (!res.ok) {
        pushToast("error", L("Could not empty Recycle Bin"), res.error);
        return;
      }
      pushToast("success", L("Recycle Bin emptied"));
      await Promise.all([loadSystemTelemetry(), refreshHistoryAndUndo(), refreshDrives()]);
    } catch (err) {
      pushToast("error", L("Could not empty Recycle Bin"), errorText(err));
    }
  }, [loadSystemTelemetry, pushToast, refreshDrives, refreshHistoryAndUndo]);

  const handleCleanWindowsOld = useCallback(() => {
    if (!systemSpace?.windows_old.present) return;
    setCleanupQueue([
      {
        id: "windows-old",
        label: L("Previous Windows Installation (Windows.old)"),
        path: systemSpace.windows_old.path,
        sizeBytes: systemSpace.windows_old.size_bytes,
        safety: "review",
        reason: L("Old Windows upgrade backup folder."),
      },
    ]);
  }, [systemSpace]);

  const handleToggleHibernation = useCallback(
    async (enable: boolean) => {
      const confirmed = await askConfirm(
        enable
          ? {
              title: L("Turn hibernation back on?"),
              body: L("Windows creates hiberfil.sys again. It takes several gigabytes on your Windows drive."),
              confirmLabel: L("Turn On"),
            }
          : {
              title: L("Turn off hibernation?"),
              body: L("Windows deletes hiberfil.sys. Hibernate and Fast Startup stop working until you turn hibernation back on here."),
              confirmLabel: L("Turn Off"),
              tone: "danger",
            }
      );
      if (!confirmed) return;
      try {
        const res = await callNative<{ ok: boolean; error?: string }>("set_hibernation_enabled", enable, true);
        if (!res.ok) {
          pushToast("warning", L("Hibernation change failed"), res.error || L("Requires Administrator mode."));
          return;
        }
        pushToast("success", enable ? L("Hibernation enabled") : L("Hibernation disabled"));
        loadSystemTelemetry();
      } catch (err) {
        pushToast("error", L("Hibernation action failed"), errorText(err));
      }
    },
    [askConfirm, loadSystemTelemetry, pushToast]
  );

  const handleCompactVirtualDisk = useCallback(
    async (vhdxPath: string) => {
      const confirmed = await askConfirm({
        title: L("Shrink this virtual disk?"),
        body: L("DriveSweep shuts down WSL and Docker first, so anything running in them stops. Save your work there. The files inside the disk are not changed. This can take several minutes."),
        confirmLabel: L("Shrink Disk"),
        tone: "danger",
      });
      if (!confirmed) return;
      try {
        const res = await callNative<{ ok: boolean; freed_human?: string; error?: string }>(
          "compact_virtual_disk",
          vhdxPath,
          true
        );
        if (!res.ok) {
          pushToast("warning", L("Virtual disk shrink failed"), res.error || L("Requires Administrator mode."));
          return;
        }
        pushToast("success", L("Virtual disk compacted"), res.freed_human ? L("Reclaimed {freedHuman}", { freedHuman: res.freed_human }) : vhdxPath);
        loadSystemTelemetry();
      } catch (err) {
        pushToast("error", L("Virtual disk shrink failed"), errorText(err));
      }
    },
    [askConfirm, loadSystemTelemetry, pushToast]
  );

  const handleAnalyzeWinSxS = useCallback(async () => {
    try {
      const res = await callNative<{
        ok: boolean;
        component_store_size?: string;
        reclaimable_packages?: string;
        backups_and_disabled?: string;
        cleanup_recommended?: boolean;
        error?: string;
      }>("analyze_winsxs");
      if (!res.ok) {
        pushToast("warning", L("WinSxS analysis failed"), res.error || L("Requires Administrator mode."));
        return;
      }
      setWinsxsReport({
        component_store_size: res.component_store_size || "Unknown",
        reclaimable_packages: res.reclaimable_packages || "0 B",
        backups_and_disabled: res.backups_and_disabled || "0 B",
        cleanup_recommended: Boolean(res.cleanup_recommended),
      });
    } catch (err) {
      pushToast("error", L("WinSxS analysis failed"), errorText(err));
    }
  }, [pushToast]);

  const handleRunWinSxSCleanup = useCallback(async () => {
    const confirmed = await askConfirm({
      title: L("Clean up old Windows components?"),
      body: L("Windows removes update files it no longer needs. Updates that are already installed can no longer be uninstalled afterwards. This can take up to 30 minutes."),
      confirmLabel: L("Clean Up"),
      tone: "danger",
    });
    if (!confirmed) return;
    try {
      const res = await callNative<{ ok: boolean; error?: string }>("run_winsxs_cleanup", true);
      if (!res.ok) {
        pushToast("warning", L("WinSxS cleanup failed"), res.error || L("Requires Administrator mode."));
        return;
      }
      pushToast("success", L("WinSxS component store trimmed"));
      handleAnalyzeWinSxS();
    } catch (err) {
      pushToast("error", L("WinSxS cleanup failed"), errorText(err));
    }
  }, [askConfirm, handleAnalyzeWinSxS, pushToast]);

  // Windows tools take minutes. The one that is running is shown, and the others wait for it.
  const runTool = (name: string, work: Promise<void>) => {
    setBusyTool(name);
    work.finally(() => setBusyTool(""));
  };

  // Settings handlers
  const handleSaveAiConfig = useCallback(
    async (cfg: {
      enabled: boolean;
      provider: "nvidia" | "ollama";
      apiKey: string;
      model: string;
      ollamaUrl: string;
      ollamaModel: string;
    }) => {
      try {
        const res = await callNative<{
          ok: boolean;
          ai_advisor_enabled: boolean;
          ai_provider: "nvidia" | "ollama";
          ai_api_key_set: boolean;
          ai_model: string;
          ai_ollama_url: string;
          ai_ollama_model: string;
        }>(
          "set_ai_settings",
          cfg.enabled,
          cfg.provider,
          cfg.apiKey,
          cfg.model,
          cfg.ollamaUrl,
          cfg.ollamaModel
        );
        if (res.ok) {
          setAiConfig({
            enabled: res.ai_advisor_enabled,
            provider: res.ai_provider,
            apiKeySet: res.ai_api_key_set,
            model: res.ai_model,
            ollamaUrl: res.ai_ollama_url,
            ollamaModel: res.ai_ollama_model,
          });
          pushToast("success", L("AI Advisor settings saved"));
        }
      } catch (err) {
        pushToast("error", L("Could not save AI settings"), errorText(err));
      }
    },
    [pushToast]
  );

  const handleCheckUpdates = useCallback(async (quiet = false) => {
    setCheckingUpdates(true);
    try {
      const res = await callNative<{
        ok?: boolean;
        update_available?: boolean;
        latest_version?: string;
        asset_name?: string;
        asset_url?: string;
        sha256_url?: string;
        asset_size?: number;
        error?: string;
      }>("check_for_updates");
      if (res.error) {
        setAvailableUpdate(null);
        setUpdateStatusText(res.error);
      } else if (res.update_available && res.asset_url && res.asset_name) {
        setAvailableUpdate({
          latestVersion: res.latest_version || "",
          assetName: res.asset_name,
          assetUrl: res.asset_url,
          sha256Url: res.sha256_url || "",
          assetSize: Number(res.asset_size || 0),
        });
        setUpdateStatusText(L("Update available: v{version} ({file})", { version: res.latest_version || "", file: res.asset_name }));
        pushToast("info", L("DriveSweep v{latestVersion} available", { latestVersion: res.latest_version || "" }),
          L("Open Settings to install it."));
      } else {
        setAvailableUpdate(null);
        setUpdateStatusText(L("Up to date (v{version})", { version: appVersion }));
        if (!quiet) pushToast("success", L("DriveSweep is up to date"));
      }
    } catch (err) {
      setUpdateStatusText(errorText(err));
    } finally {
      setCheckingUpdates(false);
    }
  }, [appVersion, pushToast]);

  // Only for people who turned automatic update checks on.
  const updateCheckedRef = useRef(false);
  useEffect(() => {
    if (!startupChecksDone || !autoCheckUpdates || updateCheckedRef.current) return;
    updateCheckedRef.current = true;
    const id = window.setTimeout(() => handleCheckUpdates(true), 3000);
    return () => window.clearTimeout(id);
  }, [autoCheckUpdates, handleCheckUpdates, startupChecksDone]);

  const handleInstallUpdate = useCallback(async () => {
    if (!availableUpdate) return;
    setUpdateProgress({ status: "downloading", percent: 0, message: L("Starting update download...") });
    try {
      await callNative(
        "start_update_install",
        availableUpdate.assetUrl,
        availableUpdate.assetName,
        availableUpdate.sha256Url,
        availableUpdate.assetSize
      );
      while (true) {
        const st = await callNative<{
          status: string;
          percent: number;
          message: string;
          error?: string | null;
        }>("get_update_status");
        setUpdateProgress({
          status: st.status,
          percent: st.percent || 0,
          message: st.message || st.status,
          error: st.error,
        });
        if (st.status === "downloading" || st.status === "verifying" || st.status === "launching") {
          await sleep(300);
          continue;
        }
        if (st.status === "error") {
          pushToast("error", L("Update failed"), st.error || st.message);
        } else {
          pushToast("success", L("Update installer launched"), st.message);
        }
        break;
      }
    } catch (err) {
      const msg = errorText(err);
      setUpdateProgress({ status: "error", percent: 0, message: msg, error: msg });
      pushToast("error", L("Update failed"), msg);
    }
  }, [availableUpdate, pushToast]);

  const navItems: Array<{
    id: WorkspaceTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: string;
    section: "workspace" | "safety";
  }> = [
    { id: "overview", label: t(settings.language, "navOverview"), icon: LayoutGrid, section: "workspace" },
    {
      id: "quick-clean",
      label: t(settings.language, "navQuickClean"),
      icon: Sparkles,
      badge: quickCleanReclaimableBytes > 0 ? formatBytes(quickCleanReclaimableBytes) : undefined,
      section: "workspace",
    },
    {
      id: "projects",
      label: t(settings.language, "navProjects"),
      icon: Code2,
      badge: detectedProjectsCount > 0 ? String(detectedProjectsCount) : undefined,
      section: "workspace",
    },
    { id: "explorer", label: t(settings.language, "navExplorer"), icon: Search, section: "workspace" },
    {
      id: "trends",
      label: t(settings.language, "navTrends"),
      icon: TrendingUp,
      badge: sourceSnapshots.length > 0 ? String(sourceSnapshots.length) : undefined,
      section: "workspace",
    },
    {
      id: "system",
      label: t(settings.language, "navSystem"),
      icon: Cpu,
      badge: memory ? `${memory.used_pct}%` : undefined,
      section: "workspace",
    },
    {
      id: "exclusions",
      label: t(settings.language, "navExclusions"),
      icon: Shield,
      badge: exclusions.length > 0 ? String(exclusions.length) : undefined,
      section: "safety",
    },
    {
      id: "history",
      label: t(settings.language, "navHistory"),
      icon: History,
      badge: history.length > 0 ? String(history.length) : undefined,
      section: "safety",
    },
    {
      id: "settings",
      label: t(settings.language, "navSettings"),
      icon: Settings,
      badge: availableUpdate ? `v${availableUpdate.latestVersion}` : undefined,
      section: "safety",
    },
  ];

  // Before the first scan the source is a placeholder; show its name in the chosen language.
  const shownSource = source.label === "This PC" ? { ...source, label: L("This PC") } : source;

  const goTo = (tab: WorkspaceTab) => {
    setActiveTab(tab);
    setMobileNavOpen(false);
  };

  const navButton = (item: (typeof navItems)[number], compact = false) => {
    const Icon = item.icon;
    const isActive = activeTab === item.id;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => goTo(item.id)}
        aria-current={isActive ? "page" : undefined}
        aria-label={compact ? item.label : undefined}
        title={compact ? (item.badge ? `${item.label} (${item.badge})` : item.label) : undefined}
        className={`flex items-center rounded-md text-xs font-medium transition-colors ${
          compact ? "w-10 h-10 justify-center" : "w-full justify-between gap-2 px-2.5 py-2"
        } ${
          isActive
            ? "bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300"
            : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200"
        }`}
      >
        {compact ? (
          <Icon className="w-4 h-4" />
        ) : (
          <>
            <span className="flex items-center gap-2.5 min-w-0">
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </span>
            {item.badge && (
              <span className="font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-400 shrink-0">
                {item.badge}
              </span>
            )}
          </>
        )}
      </button>
    );
  };

  const sidebarContent = (
    <div className="flex flex-col h-full">
      {/* Brand */}
      <div className="h-14 px-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-md bg-blue-600 text-white flex items-center justify-center shadow-xs">
            <HardDrive className="w-4 h-4" />
          </div>
          <div>
            <div className="text-sm font-semibold tracking-tight text-slate-900 dark:text-slate-100 leading-none">
              {"DriveSweep"}
            </div>
            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
              {appVersion ? `v${appVersion}` : ""}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          className="lg:hidden p-1 text-slate-500 hover:text-slate-900 dark:text-slate-400"
          aria-label={L("Close navigation")}
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Real Windows Drives & Folder Scanner */}
      <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2 shrink-0">
        <div className="flex items-center justify-between">
          <span className="text-[10px] uppercase tracking-wider font-semibold text-slate-500 dark:text-slate-400">
            {t(settings.language, "drivesFolders")}
          </span>
          <button
            type="button"
            disabled={refreshingDrives}
            onClick={async () => {
              setRefreshingDrives(true);
              try {
                const fresh = await callNative<DriveInfo[]>("refresh_drives");
                if (Array.isArray(fresh)) {
                  setDrives(fresh);
                  pushToast("info", L("Drives refreshed"), L("{length} volumes ready", { length: fresh.length }));
                }
              } catch (err) {
                pushToast("error", L("Could not refresh drives"), errorText(err));
              } finally {
                setRefreshingDrives(false);
              }
            }}
            className="text-[11px] text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 inline-flex items-center gap-1 disabled:opacity-40"
            title={L("Refresh drives")}
            aria-label={L("Refresh drives")}
          >
            <RefreshCw className={`w-3 h-3 ${refreshingDrives ? "animate-spin" : ""}`} />
          </button>
        </div>

        <div className="space-y-1.5 max-h-36 overflow-y-auto pr-0.5">
          {drives.map((d) => {
            const active = activeRootPath && normPath(activeRootPath) === normPath(d.path);
            const lowSpace = 100 - d.used_percent <= settings.lowDiskThresholdPct;
            return (
              <button
                key={d.path}
                type="button"
                onClick={() => {
                  startNativeDriveScan(d.path, false);
                  setMobileNavOpen(false);
                }}
                className={`w-full px-2.5 py-1.5 rounded text-left border transition-colors ${
                  active
                    ? "border-blue-500 bg-blue-50/70 dark:bg-blue-950/40"
                    : "border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50"
                }`}
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-mono font-semibold text-slate-800 dark:text-slate-100">
                    {d.name}
                  </span>
                  <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                    {L("{freeHuman} free", { freeHuman: d.free_human })}
                  </span>
                </div>
                <div className="mt-1 h-1.5 w-full rounded bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full ${lowSpace ? "bg-amber-500" : "bg-blue-600"}`}
                    style={{ width: `${Math.min(100, d.used_percent)}%` }}
                  />
                </div>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => {
            handlePickAndScanFolder();
            setMobileNavOpen(false);
          }}
          className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
        >
          <FolderOpen className="w-3.5 h-3.5 text-blue-500" />
          {t(settings.language, "scanCustomFolder")}
        </button>
      </div>

      {/* Navigation */}
      <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-4">
        <nav aria-label={L("Workspace")} className="space-y-0.5">
          <div className="px-2.5 pb-1 text-[10px] uppercase tracking-wider font-semibold text-slate-500 dark:text-slate-400">
            {L("Workspace")}
          </div>
          {navItems
            .filter((i) => i.section === "workspace")
            .map((item) => navButton(item))}
        </nav>

        <nav aria-label={L("Safety and Audit")} className="space-y-0.5">
          <div className="px-2.5 pb-1 text-[10px] uppercase tracking-wider font-semibold text-slate-500 dark:text-slate-400">
            {L("Safety & Audit")}
          </div>
          {navItems
            .filter((i) => i.section === "safety")
            .map((item) => navButton(item))}
        </nav>
      </div>

      {/* Privilege Footer */}
      <div className="p-3 border-t border-slate-200 dark:border-slate-800 shrink-0">
        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="min-w-0">
            <div className="font-medium text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
              {isAdmin ? (
                <Shield className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              ) : (
                <ShieldAlert className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              )}
              <span className="truncate">
                {isAdmin ? t(settings.language, "adminMode") : t(settings.language, "standardMode")}
              </span>
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {isAdmin ? t(settings.language, "elevatedAccess") : t(settings.language, "safeUserAccess")}
            </div>
          </div>
          {!isAdmin && (
            <button
              type="button"
              disabled={elevatingAdmin}
              onClick={async () => {
                setElevatingAdmin(true);
                try {
                  const res = await callNative<{ ok?: boolean; launching?: boolean; error?: string }>("relaunch_as_admin");
                  if (res && res.ok === false) {
                    pushToast("warning", L("Admin elevation declined"), res.error || L("Continuing in Standard Mode."));
                  } else if (res?.launching) {
                    pushToast("info", L("Relaunching as Administrator..."));
                  }
                } catch (err) {
                  pushToast("error", L("Could not relaunch as Admin"), errorText(err));
                } finally {
                  setElevatingAdmin(false);
                }
              }}
              className="px-2 py-1 text-[11px] font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 shrink-0"
            >
              {L("Admin")}
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div
      className="min-h-screen flex bg-[#F8FAFC] dark:bg-[#0B1120] text-slate-900 dark:text-slate-100"
      style={{ "--ds-bar": stagedTargets.length > 0 ? "4.25rem" : "0rem" } as React.CSSProperties}
    >
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex w-64 shrink-0 flex-col border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Narrow windows keep every page one click away in a slim strip of icons */}
      <aside className="hidden sm:flex lg:hidden w-14 shrink-0 flex-col items-center gap-1 py-2 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] sticky top-0 h-screen overflow-y-auto">
        <button
          type="button"
          onClick={() => setMobileNavOpen(true)}
          className="w-10 h-10 shrink-0 flex items-center justify-center rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          aria-label={L("Drives and full menu")}
          title={L("Drives and full menu")}
        >
          <Menu className="w-4 h-4" />
        </button>
        <nav aria-label={L("Workspace shortcuts")} className="flex flex-col gap-1">
          {navItems.filter((i) => i.section === "workspace").map((item) => navButton(item, true))}
        </nav>
        <nav aria-label={L("Safety and audit shortcuts")} className="flex flex-col gap-1 pt-2 mt-1 border-t border-slate-200 dark:border-slate-800">
          {navItems.filter((i) => i.section === "safety").map((item) => navButton(item, true))}
        </nav>
      </aside>

      {/* Mobile Drawer Sidebar */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex bg-slate-950/40 backdrop-blur-[1px]">
          <aside className="w-64 max-w-[85vw] bg-white dark:bg-[#111827] border-r border-slate-200 dark:border-slate-800 h-full shadow-xl">
            {sidebarContent}
          </aside>
          <div className="flex-1" onClick={() => setMobileNavOpen(false)} />
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar */}
        <header className="h-14 px-4 lg:px-6 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#111827]/95 backdrop-blur-xs sticky top-0 z-20 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="sm:hidden p-1.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label={L("Open navigation menu")}
            >
              <Menu className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-1 text-xs min-w-0 overflow-hidden whitespace-nowrap">
              <span className="font-semibold text-slate-800 dark:text-slate-200 shrink-0">
                {shownSource.label}
              </span>
              {activeTab === "overview" &&
                breadcrumbs.slice(1).map((node) => (
                  <React.Fragment key={node.id}>
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <button
                      type="button"
                      onClick={() => setZoomNodeId(node.id)}
                      className="text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 truncate max-w-[140px]"
                    >
                      {node.name}
                    </button>
                  </React.Fragment>
                ))}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setCommandPaletteOpen(true)}
              className="hidden sm:inline-flex items-center gap-2 px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
            >
              <Search className="w-3.5 h-3.5" />
              <span>{L("Quick Jump...")}</span>
              <kbd className="font-mono text-[10px] px-1 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                {"Ctrl+K"}
              </kbd>
            </button>

            {tree.id !== "empty" && (
              <button
                type="button"
                onClick={() => handleSaveSnapshot()}
                className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Camera className="w-3.5 h-3.5 text-blue-500" />
                {L("Snapshot")}
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                updateSettings({ theme: settings.theme === "dark" ? "light" : "dark" })
              }
              className="p-2 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              aria-label={L("Toggle Light or Dark theme")}
              title={L("Toggle Light / Dark theme")}
            >
              {settings.theme === "dark" ? (
                <Sun className="w-4 h-4 text-amber-400" />
              ) : (
                <Moon className="w-4 h-4 text-slate-700" />
              )}
            </button>
          </div>
        </header>

        {/* Live Scan Progress Banner */}
        {scanProgress && (
          <div className="px-4 lg:px-6 py-2.5 bg-blue-50 dark:bg-blue-950/40 border-b border-blue-200 dark:border-blue-900 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2.5 min-w-0">
              <Activity className="w-4 h-4 text-blue-600 dark:text-blue-400 animate-pulse shrink-0" />
              <div className="min-w-0">
                <div className="font-semibold text-blue-900 dark:text-blue-200">
                  {L("Scanning: {files} files, {size}", { files: formatNumber(scanProgress.filesScanned), size: formatBytes(scanProgress.bytesScanned) })}
                </div>
                <div className="font-mono text-[11px] text-blue-700/80 dark:text-blue-300/80 truncate max-w-2xl">
                  {scanProgress.currentPath}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={handleCancelScan}
              className="px-2.5 py-1 text-xs font-medium rounded border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/50"
            >
              {L("Cancel Scan")}
            </button>
          </div>
        )}

        {/* Active View Content */}
        <main className="flex-1 p-4 lg:p-6 max-w-[1600px] w-full mx-auto">
          <Suspense fallback={<div className="h-40" aria-busy="true" />}>
          {activeTab === "overview" &&
            (tree.id === "empty" ? (
              <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] p-10 text-center space-y-4 max-w-2xl mx-auto mt-8">
                <div className="w-12 h-12 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto">
                  <HardDrive className="w-6 h-6" />
                </div>
                <div>
                  <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                    {L("Choose a Drive or Folder to Map")}
                  </h1>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">
                    {L("DriveSweep builds an interactive squarified treemap, radial sunburst, Dev Projects breakdown, and snapshot history for any drive or folder on your PC.")}
                  </p>
                </div>
                <div className="flex flex-wrap justify-center gap-2 pt-2">
                  {drives.map((d) => (
                    <button
                      key={d.path}
                      type="button"
                      onClick={() => startNativeDriveScan(d.path, false)}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md bg-blue-600 text-white hover:bg-blue-700 transition-colors"
                    >
                      <HardDrive className="w-3.5 h-3.5" />
                      {L("Scan {name} ({usedHuman})", { name: d.name, usedHuman: d.used_human })}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={handlePickAndScanFolder}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-blue-500" />
                    {L("Scan Custom Folder...")}
                  </button>
                </div>
              </div>
            ) : (
              <OverviewView
                lang={settings.language}
                source={shownSource}
                tree={tree}
                summary={treeSummary}
                zoomNode={zoomNode}
                breadcrumbs={breadcrumbs}
                sourceSnapshots={sourceSnapshots}
                stagedSavingsBytes={stagedSavingsBytes}
                stagedPaths={stagedPaths}
                colorMode={settings.treemapColorMode}
                onColorModeChange={(mode) => updateSettings({ treemapColorMode: mode })}
                minTilePct={settings.minTreemapPct}
                onMinTilePctChange={(pct) => updateSettings({ minTreemapPct: pct })}
                isDark={settings.theme === "dark"}
                exclusions={exclusions}
                onZoomTo={handleZoomTo}
                onAskAdvisor={setAdvisorTarget}
                onToggleExclusion={handleToggleExclusion}
                onToggleStageTarget={handleToggleStageTarget}
                onQueueCleanup={setCleanupQueue}
                onSaveSnapshot={() => handleSaveSnapshot()}
                onExport={(fmt) => exportScanReport(fmt, pushToast)}
                onOpenBatchAiPlan={() => handleOpenBatchAiPlan("scan")}
                onRescanDrive={() =>
                  activeRootPath
                    ? startNativeDriveScan(activeRootPath, true)
                    : handlePickAndScanFolder()
                }
                onNavigateTab={setActiveTab}
                onTriggerLocalScan={handlePickAndScanFolder}
              />
            ))}

          {activeTab === "quick-clean" && (
            <QuickCleanView
              lang={settings.language}
              presets={presets}
              customFolders={customFolders}
              exclusions={exclusions}
              loading={presetsLoading}
              onRefreshPresets={loadPresets}
              onAddCustomFolder={handleAddCustomFolder}
              onRemoveCustomFolder={handleRemoveCustomFolder}
              onAskAdvisor={setAdvisorTarget}
              onToggleExclusion={handleToggleExclusion}
              onQueueCleanup={setCleanupQueue}
            />
          )}

          {activeTab === "projects" && (
            <DevProjectsView
              lang={settings.language}
              source={shownSource}
              scanned={tree.id !== "empty"}
              nativeProjects={nativeProjects}
              exclusions={exclusions}
              stagedPaths={stagedPaths}
              onToggleStageTarget={handleToggleStageTarget}
              onStageManyTargets={handleStageManyTargets}
              onQueueCleanup={setCleanupQueue}
              onJumpToPathInMap={handleJumpToPathInMap}
              onAskAdvisor={setAdvisorTarget}
            />
          )}

          {activeTab === "explorer" && (
            <ExplorerBloatView
              lang={settings.language}
              source={shownSource}
              tree={tree}
              nativeFuzzyGroups={nativeFuzzyGroups}
              nativeExplorer={nativeExplorer}
              exclusions={exclusions}
              stagedPaths={stagedPaths}
              duplicates={duplicates}
              duplicatesScanning={duplicatesScanning}
              duplicatesProgress={duplicatesProgress}
              onScanDuplicates={handleScanDuplicates}
              onCancelDuplicates={() => callNative("cancel_duplicate_scan").catch(() => undefined)}
              onAskAdvisor={setAdvisorTarget}
              onToggleExclusion={handleToggleExclusion}
              onToggleStageTarget={handleToggleStageTarget}
              onQueueCleanup={setCleanupQueue}
              onOpenInExplorer={handleOpenInExplorer}
              onMessage={pushToast}
              cleanedPaths={cleanedPaths}
            />
          )}

          {activeTab === "trends" && (
            <TrendsDiffView
              lang={settings.language}
              source={shownSource}
              snapshots={sourceSnapshots}
              onSaveSnapshot={handleSaveSnapshot}
              onDeleteSnapshot={handleDeleteSnapshot}
              onAskAdvisor={setAdvisorTarget}
              onOpenDiffAiPlan={(candidates) => handleOpenBatchAiPlan("diff", candidates)}
            />
          )}

          {activeTab === "system" && (
            <SystemRamView
              lang={settings.language}
              source={shownSource}
              memory={memory}
              startup={startup}
              systemSpace={systemSpace}
              winsxsReport={winsxsReport}
              loading={systemLoading}
              busyTool={busyTool}
              installerAgeDays={installerAgeDays}
              onInstallerAgeChange={setInstallerAgeDays}
              onRefresh={() => loadSystemTelemetry()}
              onCloseApp={handleCloseApp}
              onToggleStartup={handleToggleStartup}
              onEmptyRecycleBin={handleEmptyRecycleBin}
              onCleanWindowsOld={handleCleanWindowsOld}
              onToggleHibernation={(on) => runTool("hibernation", handleToggleHibernation(on))}
              onCompactVirtualDisk={(path) => runTool(path, handleCompactVirtualDisk(path))}
              onAnalyzeWinSxS={() => runTool("winsxs-analyze", handleAnalyzeWinSxS())}
              onRunWinSxSCleanup={() => runTool("winsxs-clean", handleRunWinSxSCleanup())}
              onQueueCleanup={setCleanupQueue}
              onOpenInExplorer={handleOpenInExplorer}
            />
          )}

          {activeTab === "exclusions" && (
            <ExclusionsView
              lang={settings.language}
              exclusions={exclusions}
              onAddExclusion={handleAddExclusion}
              onRemoveExclusion={handleRemoveExclusion}
              onPickFolder={() => callNative<string | null>("pick_folder")}
            />
          )}

          {activeTab === "history" && (
            <HistoryView
              lang={settings.language}
              history={history}
              lifetimeFreedBytes={lifetimeFreedBytes}
              undoCandidates={undoCandidates}
              onUndoCleanup={handleUndoCleanup}
              onClearHistory={async () => {
                const ok = await askConfirm({
                  title: L("Clear the cleanup log?"),
                  body: L("This removes the list of past cleanups and their Undo buttons. Files already in the Recycle Bin stay there."),
                  confirmLabel: L("Clear Log"),
                  tone: "danger",
                });
                if (!ok) return;
                try {
                  await callNative("clear_history");
                  setHistory([]);
                  setUndoCandidates({});
                  pushToast("info", L("Cleanup log cleared"));
                } catch (err) {
                  pushToast("error", L("Could not clear the cleanup log"), errorText(err));
                }
              }}
              onOpenRecycleBin={() => callNative("open_recycle_bin").catch(() => {})}
            />
          )}

          {activeTab === "settings" && (
            <SettingsView
              settings={settings}
              appVersion={appVersion}
              dataDir={dataDir}
              autoCheckUpdates={autoCheckUpdates}
              snapshotCount={snapshots.length}
              aiCacheCount={Object.keys(aiCache).length}
              aiConfig={aiConfig}
              updateStatusText={updateStatusText}
              checkingUpdates={checkingUpdates}
              availableUpdate={availableUpdate}
              updateProgress={updateProgress}
              onUpdateSettings={updateSettings}
              onToggleAutoUpdates={async (enabled) => {
                setAutoCheckUpdates(enabled);
                await callNative("set_auto_check_updates", enabled).catch(() => {});
              }}
              onCheckForUpdates={() => handleCheckUpdates()}
              onInstallUpdate={handleInstallUpdate}
              onOpenDataDir={() => callNative("open_data_dir").catch(() => {})}
              onOpenLog={() =>
                callNative<{ ok: boolean; error?: string }>("open_log_file")
                  .then((r) => {
                    if (!r?.ok) pushToast("warning", L("Could not open the diagnostics log"), r?.error);
                  })
                  .catch(() => undefined)
              }
              onClearLog={() =>
                callNative<{ ok: boolean; error?: string }>("clear_logs")
                  .then((r) => {
                    if (r?.ok) pushToast("info", L("Diagnostics log cleared"));
                    else pushToast("warning", L("Could not clear diagnostics log"), r?.error);
                  })
                  .catch(() => undefined)
              }
              onMessage={pushToast}
              onSaveAiConfig={handleSaveAiConfig}
            />
          )}
          </Suspense>
        </main>

        {/* Floating What-If Space Preview Bar */}
        {stagedTargets.length > 0 && (
          <div className="sticky bottom-3 z-30 px-4 lg:px-6 pointer-events-none">
            <div className="max-w-3xl mx-auto pointer-events-auto border border-blue-200 dark:border-blue-800 bg-white/95 dark:bg-[#111827]/95 backdrop-blur-md shadow-xl rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-xs">
                <Layers className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                <div>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {L("What-If Space Preview")}
                  </span>
                  <span className="ml-2 font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-semibold">
                    -{formatBytes(stagedSavingsBytes)}
                  </span>
                  <span className="ml-1.5 text-slate-500 dark:text-slate-400">
                    {L("({count} staged)", { count: stagedTargets.length })}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setStagedMap({})}
                  className="px-2.5 py-1 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {L("Clear")}
                </button>
                <button
                  type="button"
                  onClick={() => setCleanupQueue(stagedTargets)}
                  className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded bg-blue-600 text-white hover:bg-blue-700"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {L("Review & Clean")}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Contextual Drawers & Command Palette */}
      <Suspense fallback={null}>
      {advisorTarget && <AiAdvisorDrawer
        target={advisorTarget}
        aiCache={aiCache}
        exclusions={exclusions}
        onClose={() => setAdvisorTarget(null)}
        onAdviceCached={(rawPath, record) =>
          setAiCache((prev) => ({ ...prev, [normPath(rawPath)]: record }))
        }
        onToggleExclusion={handleToggleExclusion}
        onQueueCleanup={(targets) => {
          setAdvisorTarget(null);
          setCleanupQueue(targets);
        }}
      />}

      {batchPlanState.open && <BatchAiPlanDrawer
        lang={settings.language}
        sourceLabel={shownSource.label}
        mode={batchPlanState.mode}
        candidates={batchPlanState.candidates}
        exclusions={exclusions}
        onClose={() => setBatchPlanState((prev) => ({ ...prev, open: false }))}
        onStageTargets={handleStageManyTargets}
        onQueueCleanup={(targets) => {
          setBatchPlanState((prev) => ({ ...prev, open: false }));
          setCleanupQueue(targets);
        }}
        onJumpToPathInMap={handleJumpToPathInMap}
      />}
      </Suspense>

      {cleanupQueue && <CleanupPreviewDrawer
        targets={cleanupQueue}
        exclusions={exclusions}
        executing={cleanupExecuting}
        progress={cleanupProgress}
        onMessage={pushToast}
        onClose={() => setCleanupQueue(null)}
        onStop={() => callNative("cancel_cleanup").catch(() => undefined)}
        onExecuteCleanup={handleExecuteCleanup}
      />}

      {commandPaletteOpen && <Suspense fallback={null}><CommandPalette
        lang={settings.language}
        tree={tree}
        drives={drives}
        sourceKind={source.kind}
        theme={settings.theme}
        onClose={() => setCommandPaletteOpen(false)}
        onNavigateTab={setActiveTab}
        onJumpToPathInMap={handleJumpToPathInMap}
        onAskAdvisor={setAdvisorTarget}
        onTriggerLocalScan={handlePickAndScanFolder}
        onRescanDrive={() =>
          activeRootPath ? startNativeDriveScan(activeRootPath, true) : handlePickAndScanFolder()
        }
        onOpenBatchAiPlan={() => handleOpenBatchAiPlan("scan")}
        onSaveSnapshot={() => handleSaveSnapshot()}
        onToggleTheme={() =>
          updateSettings({ theme: settings.theme === "dark" ? "light" : "dark" })
        }
        onSwitchDrive={(drivePath) => startNativeDriveScan(drivePath, false)}
        onExportTree={(fmt) => exportScanReport(fmt, pushToast)}
      /></Suspense>}

      {confirmState && (
        <ConfirmDialog request={confirmState.request} cancelLabel={L("Cancel")} onAnswer={answerConfirm} />
      )}

      {firstRunOpen && (
        <FirstRunNotice
          onAccept={(checkUpdates) => {
            setFirstRunOpen(false);
            setAutoCheckUpdates(checkUpdates);
            callNative("accept_disclaimer", checkUpdates).catch(() => undefined);
          }}
        />
      )}

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
