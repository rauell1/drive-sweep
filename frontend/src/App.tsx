import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { t } from "./lib/i18n";
import { detectDevProjects, type DetectedProject } from "./lib/projectDetector";
import type { FuzzyDuplicateGroup } from "./lib/fuzzyDuplicates";
import {
  callNative,
  deleteNativeSnapshot,
  fetchAiCache,
  fetchAppInfo,
  fetchDevProjects,
  fetchFuzzyDuplicates,
  fetchQuickCleanPresets,
  fetchSnapshots,
  fetchStorageTree,
  fetchSystemSnapshot,
  saveNativeSnapshot,
  targetsToNativePayload,
  type AppInfoPayload,
  type BatchPlanCandidate,
} from "./lib/api";
import { exportTreeReport } from "./lib/reportIO";
import { OverviewView } from "./components/OverviewView";
import { QuickCleanView } from "./components/QuickCleanView";
import { DevProjectsView } from "./components/DevProjectsView";
import { ExplorerBloatView } from "./components/ExplorerBloatView";
import { TrendsDiffView } from "./components/TrendsDiffView";
import { SystemRamView } from "./components/SystemRamView";
import {
  ExclusionsView,
  HistoryView,
  SettingsView,
  type AiAdvisorConfig,
  type AvailableUpdateInfo,
  type UpdateInstallProgress,
} from "./components/SafetyAuditViews";
import { AiAdvisorDrawer } from "./components/AiAdvisorDrawer";
import { CleanupPreviewDrawer } from "./components/CleanupPreviewDrawer";
import { CommandPalette } from "./components/CommandPalette";
import { BatchAiPlanDrawer } from "./components/BatchAiPlanDrawer";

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

function findDirIdForPath(root: StorageNode, targetPath: string): string | null {
  const targetNorm = normPath(targetPath);
  if (normPath(root.path) === targetNorm) return root.id;
  if (root.children) {
    for (const c of root.children) {
      if (normPath(c.path) === targetNorm) {
        return c.kind === "dir" ? c.id : root.id;
      }
      const nested = findDirIdForPath(c, targetPath);
      if (nested) return nested;
    }
  }
  return null;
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
      demoTimestamp: ts,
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
  const [appVersion, setAppVersion] = useState("0.9.0");
  const [isAdmin, setIsAdmin] = useState(false);
  const [dataDir, setDataDir] = useState("");
  const [autoCheckUpdates, setAutoCheckUpdates] = useState(false);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [updateStatusText, setUpdateStatusText] = useState("");
  const [availableUpdate, setAvailableUpdate] = useState<AvailableUpdateInfo | null>(null);
  const [updateProgress, setUpdateProgress] = useState<UpdateInstallProgress | null>(null);
  const [aiConfig, setAiConfig] = useState<AiAdvisorConfig>({
    enabled: false,
    provider: "gemini",
    apiKeySet: false,
    model: "gemini-2.5-flash",
    ollamaUrl: "http://localhost:11434",
    ollamaModel: "llama3.2",
  });

  const [settings, setSettings] = useState<UserSettings>({
    theme: "dark",
    language: "en",
    treemapColorMode: "category",
    demoDrive: "C:\\",
    lowDiskThresholdPct: 15,
    minTreemapPct: 0.4,
  });

  const [exclusions, setExclusions] = useState<string[]>([]);
  const [customFolders, setCustomFolders] = useState<CustomFolderRule[]>([]);
  const [history, setHistory] = useState<CleanupLogEntry[]>([]);
  const [snapshots, setSnapshots] = useState<StorageSnapshot[]>([]);
  const [aiCache, setAiCache] = useState<Record<string, AiAdviceRecord>>({});

  const [activeTab, setActiveTab] = useState<WorkspaceTab>("quick-clean");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [drives, setDrives] = useState<DriveInfo[]>([]);
  const [refreshingDrives, setRefreshingDrives] = useState(false);
  const [elevatingAdmin, setElevatingAdmin] = useState(false);
  const [activeRootPath, setActiveRootPath] = useState<string>("");
  const [source, setSource] = useState<ActiveSource>({
    kind: "local",
    id: "drive:c",
    label: "This PC",
    subtitle: "Select a drive or folder to map disk usage",
    writableLocal: true,
    scannedAt: new Date().toISOString(),
  });

  const [tree, setTree] = useState<StorageNode>(EMPTY_TREE);
  const [zoomNodeId, setZoomNodeId] = useState<string>(EMPTY_TREE.id);
  const [nativeProjects, setNativeProjects] = useState<DetectedProject[]>([]);
  const [nativeFuzzyGroups, setNativeFuzzyGroups] = useState<FuzzyDuplicateGroup[]>([]);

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
    engine: string;
  } | null>(null);
  const scanPollRef = useRef<number | null>(null);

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
  const [cleanupProgressText, setCleanupProgressText] = useState("");
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [batchPlanState, setBatchPlanState] = useState<{
    open: boolean;
    mode: "scan" | "diff";
    candidates: BatchPlanCandidate[];
  }>({ open: false, mode: "scan", candidates: [] });
  const [stagedMap, setStagedMap] = useState<Record<string, CleanupTarget>>({});
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const pushToast = useCallback(
    (tone: ToastMessage["tone"], title: string, detail?: string) => {
      const id = `t-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-3), { id, tone, title, detail }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, 4200);
    },
    []
  );

  // Sync theme & language to document root
  useEffect(() => {
    document.documentElement.lang = settings.language;
    if (settings.theme === "dark") {
      document.documentElement.classList.add("dark");
    } else {
      document.documentElement.classList.remove("dark");
    }
  }, [settings.theme, settings.language]);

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

  const loadPresets = useCallback(async () => {
    setPresetsLoading(true);
    try {
      const data = await fetchQuickCleanPresets();
      setPresets(data.items || []);
    } catch (err) {
      pushToast(
        "error",
        "Could not scan Quick Clean targets",
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setPresetsLoading(false);
    }
  }, [pushToast]);

  const loadSystemTelemetry = useCallback(async () => {
    setSystemLoading(true);
    try {
      const data = await fetchSystemSnapshot();
      setMemory(data.memory);
      setStartup(data.startup || []);
      setSystemSpace(data.systemSpace);
    } catch (err) {
      pushToast(
        "error",
        "Unable to load System Telemetry",
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setSystemLoading(false);
    }
  }, [pushToast]);

  const loadScannedTree = useCallback(
    async (rootPath: string, autoSnapshot = false) => {
      const [treeRes, projList, fuzzyList] = await Promise.all([
        fetchStorageTree(null, 4, 80),
        fetchDevProjects().catch(() => [] as DetectedProject[]),
        fetchFuzzyDuplicates(1).catch(() => [] as FuzzyDuplicateGroup[]),
      ]);
      if (treeRes.tree) {
        const sid = normalizeSourceId(rootPath);
        const engineLabel = treeRes.scan_engine || "Standard";
        setTree(treeRes.tree);
        setZoomNodeId(treeRes.tree.id);
        setNativeProjects(projList);
        setNativeFuzzyGroups(fuzzyList);
        setActiveRootPath(rootPath);
        setSource({
          kind: "local",
          id: sid,
          label: rootPath,
          subtitle: `${engineLabel} · ${formatNumber(treeRes.tree.itemCount)} files`,
          writableLocal: true,
          scannedAt: new Date().toISOString(),
        });
        setDuplicates([]);
        setStagedMap({});

        if (autoSnapshot) {
          const snapRes = await saveNativeSnapshot("").catch(() => null);
          if (snapRes?.ok && snapRes.snapshots) {
            setSnapshots(snapRes.snapshots);
          }
        }
      }
    },
    []
  );

  const startNativeDriveScan = useCallback(
    async (targetPath: string, force = false) => {
      if (!targetPath) return;
      if (scanPollRef.current) {
        window.clearInterval(scanPollRef.current);
        scanPollRef.current = null;
      }
      setScanProgress({
        filesScanned: 0,
        dirsScanned: 0,
        bytesScanned: 0,
        currentPath: targetPath,
        engine: "Starting...",
      });
      try {
        await callNative("start_drive_scan", targetPath, force);
        const poll = async () => {
          const st = await callNative<{
            status: string;
            files_scanned: number;
            dirs_scanned: number;
            bytes_scanned: number;
            current_path: string;
            scan_engine: string;
            error_message?: string;
          }>("get_scan_status");

          if (st.status === "scanning") {
            setScanProgress({
              filesScanned: st.files_scanned || 0,
              dirsScanned: st.dirs_scanned || 0,
              bytesScanned: st.bytes_scanned || 0,
              currentPath: st.current_path || targetPath,
              engine: st.scan_engine || "Scanning",
            });
            return;
          }

          if (scanPollRef.current) {
            window.clearInterval(scanPollRef.current);
            scanPollRef.current = null;
          }
          setScanProgress(null);

          if (st.status === "done") {
            await loadScannedTree(targetPath, true);
            setActiveTab("overview");
            pushToast(
              "success",
              `Scanned ${targetPath}`,
              `${formatNumber(st.files_scanned || 0)} files · ${formatBytes(st.bytes_scanned || 0)}`
            );
          } else if (st.status === "error") {
            pushToast("error", "Drive scan failed", st.error_message || "Unknown error");
          }
        };
        await poll();
        scanPollRef.current = window.setInterval(poll, 250);
      } catch (err) {
        setScanProgress(null);
        pushToast("error", "Unable to start scan", err instanceof Error ? err.message : String(err));
      }
    },
    [loadScannedTree, pushToast]
  );

  const handleCancelScan = useCallback(async () => {
    try {
      await callNative("cancel_drive_scan");
    } catch {
      // ignore
    }
    if (scanPollRef.current) {
      window.clearInterval(scanPollRef.current);
      scanPollRef.current = null;
    }
    setScanProgress(null);
  }, []);

  const handlePickAndScanFolder = useCallback(async () => {
    try {
      const picked = await callNative<string | null>("pick_folder");
      if (picked) {
        await startNativeDriveScan(picked, true);
      }
    } catch (err) {
      pushToast("error", "Folder picker failed", err instanceof Error ? err.message : String(err));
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
        setAppVersion(info.version || "0.8.7");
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
          provider: info.ai_provider === "ollama" ? "ollama" : "gemini",
          apiKeySet: Boolean(info.ai_api_key_set),
          model: info.ai_model || "gemini-2.5-flash",
          ollamaUrl: info.ai_ollama_url || "http://localhost:11434",
          ollamaModel: info.ai_ollama_model || "llama3.2",
        });
        setSnapshots(snaps);
        setAiCache(cache);
      } catch (err) {
        pushToast(
          "error",
          "Could not initialize DriveSweep",
          err instanceof Error ? err.message : String(err)
        );
      }

      loadPresets();
      loadSystemTelemetry();
      refreshHistoryAndUndo();
    })();

    return () => {
      mounted = false;
      if (scanPollRef.current) window.clearInterval(scanPollRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-refresh RAM telemetry every 10s while System & RAM tab is active
  useEffect(() => {
    if (activeTab !== "system") return;
    const id = window.setInterval(() => {
      loadSystemTelemetry();
    }, 10000);
    return () => window.clearInterval(id);
  }, [activeTab, loadSystemTelemetry]);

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
    () => (nativeProjects.length > 0 ? nativeProjects.length : tree.id === "empty" ? 0 : detectDevProjects(tree).length),
    [nativeProjects, tree]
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
        `Staged ${eligible.length} ${eligible.length === 1 ? "item" : "items"} in What-If Preview`,
        `${formatBytes(bytes)} projected savings`
      );
    },
    [exclusions, pushToast]
  );

  const handleJumpToPathInMap = useCallback(
    (targetPath: string) => {
      const targetId = findDirIdForPath(tree, targetPath);
      if (targetId) setZoomNodeId(targetId);
      setActiveTab("overview");
    },
    [tree]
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
        pushToast("info", exists ? "Removed from Always Keep" : "Protected in Always Keep", rawPath);
      } catch (err) {
        pushToast("error", "Could not update exclusion", err instanceof Error ? err.message : String(err));
      }
    },
    [exclusions, pushToast]
  );

  const handleAddExclusion = useCallback(
    async (rawPath: string) => {
      try {
        const updated = await callNative<string[]>("add_exclusion", rawPath);
        setExclusions(updated);
        pushToast("success", "Path protected in Always Keep", rawPath);
      } catch (err) {
        pushToast("error", "Could not add exclusion", err instanceof Error ? err.message : String(err));
      }
    },
    [pushToast]
  );

  const handleRemoveExclusion = useCallback(
    async (rawPath: string) => {
      try {
        const updated = await callNative<string[]>("remove_exclusion", rawPath);
        setExclusions(updated);
        pushToast("info", "Removed exclusion", rawPath);
      } catch (err) {
        pushToast("error", "Could not remove exclusion", err instanceof Error ? err.message : String(err));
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
          pushToast("error", "Could not add custom folder", res.error || "Path blocked or invalid.");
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
        pushToast("success", "Custom folder saved", path);
        loadPresets();
      } catch (err) {
        pushToast("error", "Could not add custom folder", err instanceof Error ? err.message : String(err));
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
        pushToast("info", "Custom folder removed");
        loadPresets();
      } catch (err) {
        pushToast("error", "Could not remove custom folder", err instanceof Error ? err.message : String(err));
      }
    },
    [loadPresets, pushToast]
  );

  // Snapshots
  const handleSaveSnapshot = useCallback(
    async (customLabel?: string) => {
      const res = await saveNativeSnapshot(customLabel || "");
      if (!res.ok || !res.snapshot) {
        pushToast("warning", "Snapshot not saved", res.error || "Scan a drive first.");
        return;
      }
      if (res.snapshots) setSnapshots(res.snapshots);
      pushToast(
        "success",
        "Snapshot saved",
        `${res.snapshot.label} (${formatBytes(res.snapshot.totalBytes)})`
      );
    },
    [pushToast]
  );

  const handleDeleteSnapshot = useCallback(
    async (id: string) => {
      const res = await deleteNativeSnapshot(id);
      if (res.snapshots) setSnapshots(res.snapshots);
      pushToast("info", "Snapshot deleted");
    },
    [pushToast]
  );

  // Duplicates
  const handleScanDuplicates = useCallback(
    async (minSizeKb: number) => {
      if (tree.id === "empty") {
        pushToast("warning", "Scan a drive first", "Pick a drive or folder in the sidebar before scanning for duplicates.");
        return;
      }
      setDuplicatesScanning(true);
      setDuplicatesProgress(null);
      try {
        await callNative("start_duplicate_scan", minSizeKb);
        while (true) {
          const st = await callNative<{
            status: string;
            done?: number;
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
            setDuplicatesProgress({ hashed: st.done || 0, total: st.total || 0 });
            await new Promise((r) => window.setTimeout(r, 250));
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
              "SHA-256 duplicate scan complete",
              `${mapped.length} exact duplicate ${mapped.length === 1 ? "group" : "groups"} found`
            );
          } else if (st.status === "error") {
            pushToast("error", "Duplicate scan failed", st.error || "Unknown error");
          }
          break;
        }
      } catch (err) {
        pushToast("error", "Duplicate scan failed", err instanceof Error ? err.message : String(err));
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
      setCleanupProgressText("Starting cleanup...");
      try {
        const payload = targetsToNativePayload(targets);
        await callNative("start_cleanup", payload, mode, mode === "permanent");
        while (true) {
          const st = await callNative<{
            status: string;
            done: number;
            total: number;
            current_path: string;
            freed_bytes: number;
            freed_human: string;
            result?: { freed_bytes: number; deleted_count: number; failed_count: number };
            error?: string;
          }>("get_cleanup_status");

          if (st.status === "running") {
            setCleanupProgressText(
              `Cleaning ${st.done}/${st.total} (${st.freed_human}) · ${st.current_path}`
            );
            await new Promise((r) => window.setTimeout(r, 200));
            continue;
          }

          if (st.status === "completed" || st.status === "cancelled") {
            const freed = st.result?.freed_bytes ?? st.freed_bytes ?? 0;
            const deletedCount = st.result?.deleted_count ?? st.done ?? 0;
            pushToast(
              "success",
              `Reclaimed ${formatBytes(freed)}`,
              `${deletedCount} items ${mode === "recycle" ? "moved to Recycle Bin" : "deleted permanently"}`
            );
            setCleanupQueue(null);
            setStagedMap({});
            const freshDrives = await callNative<DriveInfo[]>("refresh_drives").catch(() => null);
            if (freshDrives) setDrives(freshDrives);
            await Promise.all([
              loadPresets(),
              refreshHistoryAndUndo(),
              activeRootPath ? loadScannedTree(activeRootPath, true) : Promise.resolve(),
            ]);
          } else if (st.status === "error") {
            pushToast("error", "Cleanup failed", st.error || "Unknown error");
          }
          break;
        }
      } catch (err) {
        pushToast("error", "Cleanup failed", err instanceof Error ? err.message : String(err));
      } finally {
        setCleanupExecuting(false);
        setCleanupProgressText("");
      }
    },
    [activeRootPath, loadPresets, loadScannedTree, pushToast, refreshHistoryAndUndo]
  );

  const handleUndoCleanup = useCallback(
    async (timestamp: string) => {
      try {
        const res = await callNative<{ ok: boolean; restored_count?: number; error?: string }>(
          "undo_last_cleanup",
          true,
          timestamp
        );
        if (!res.ok) {
          pushToast("warning", "Unable to undo cleanup", res.error || "Items may no longer be in Recycle Bin.");
          return;
        }
        pushToast("success", "Restored from Recycle Bin", `${res.restored_count || 0} items restored.`);
        await Promise.all([loadPresets(), refreshHistoryAndUndo()]);
      } catch (err) {
        pushToast("error", "Undo failed", err instanceof Error ? err.message : String(err));
      }
    },
    [loadPresets, pushToast, refreshHistoryAndUndo]
  );

  // System & RAM handlers
  const handleCloseApp = useCallback(
    async (processName: string, displayName: string) => {
      try {
        const res = await callNative<{ ok: boolean; message?: string; error?: string }>(
          "close_app_group",
          processName,
          true
        );
        if (res.ok) {
          pushToast("success", `Requested ${displayName} to close`, res.message);
          loadSystemTelemetry();
        } else {
          pushToast("warning", `Could not close ${displayName}`, res.error);
        }
      } catch (err) {
        pushToast("error", "Close app failed", err instanceof Error ? err.message : String(err));
      }
    },
    [loadSystemTelemetry, pushToast]
  );

  const handleToggleStartup = useCallback(
    async (id: string, enabled: boolean) => {
      try {
        const res = await callNative<{ ok: boolean; error?: string }>("set_startup_item_enabled", id, enabled);
        if (!res.ok) {
          pushToast("warning", "Startup change failed", res.error || "Administrator rights may be required.");
          return;
        }
        setStartup((prev) => prev.map((s) => (s.id === id ? { ...s, enabled } : s)));
        pushToast("info", enabled ? "Startup entry enabled" : "Startup entry disabled");
      } catch (err) {
        pushToast("error", "Startup change failed", err instanceof Error ? err.message : String(err));
      }
    },
    [pushToast]
  );

  const handleEmptyRecycleBin = useCallback(async () => {
    try {
      const res = await callNative<{ ok: boolean; error?: string }>("empty_recycle_bin", null, true);
      if (!res.ok) {
        pushToast("error", "Could not empty Recycle Bin", res.error);
        return;
      }
      pushToast("success", "Recycle Bin emptied");
      await Promise.all([loadSystemTelemetry(), refreshHistoryAndUndo()]);
    } catch (err) {
      pushToast("error", "Could not empty Recycle Bin", err instanceof Error ? err.message : String(err));
    }
  }, [loadSystemTelemetry, pushToast, refreshHistoryAndUndo]);

  const handleCleanWindowsOld = useCallback(() => {
    if (!systemSpace?.windows_old.present) return;
    setCleanupQueue([
      {
        id: "windows-old",
        label: "Previous Windows Installation (Windows.old)",
        path: systemSpace.windows_old.path,
        sizeBytes: systemSpace.windows_old.size_bytes,
        safety: "review",
        reason: "Old Windows upgrade backup folder.",
      },
    ]);
  }, [systemSpace]);

  const handleToggleHibernation = useCallback(
    async (enable: boolean) => {
      try {
        const res = await callNative<{ ok: boolean; error?: string }>("set_hibernation_enabled", enable);
        if (!res.ok) {
          pushToast("warning", "Hibernation change failed", res.error || "Requires Administrator mode.");
          return;
        }
        pushToast("success", enable ? "Hibernation enabled" : "Hibernation disabled");
        loadSystemTelemetry();
      } catch (err) {
        pushToast("error", "Hibernation action failed", err instanceof Error ? err.message : String(err));
      }
    },
    [loadSystemTelemetry, pushToast]
  );

  const handleCompactVirtualDisk = useCallback(
    async (vhdxPath: string) => {
      try {
        const res = await callNative<{ ok: boolean; freed_human?: string; error?: string }>(
          "compact_virtual_disk",
          vhdxPath
        );
        if (!res.ok) {
          pushToast("warning", "Virtual disk shrink failed", res.error || "Requires Administrator mode.");
          return;
        }
        pushToast("success", "Virtual disk compacted", res.freed_human ? `Reclaimed ${res.freed_human}` : vhdxPath);
        loadSystemTelemetry();
      } catch (err) {
        pushToast("error", "Virtual disk shrink failed", err instanceof Error ? err.message : String(err));
      }
    },
    [loadSystemTelemetry, pushToast]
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
        pushToast("warning", "WinSxS analysis failed", res.error || "Requires Administrator mode.");
        return;
      }
      setWinsxsReport({
        component_store_size: res.component_store_size || "Unknown",
        reclaimable_packages: res.reclaimable_packages || "0 B",
        backups_and_disabled: res.backups_and_disabled || "0 B",
        cleanup_recommended: Boolean(res.cleanup_recommended),
      });
    } catch (err) {
      pushToast("error", "WinSxS analysis failed", err instanceof Error ? err.message : String(err));
    }
  }, [pushToast]);

  const handleRunWinSxSCleanup = useCallback(async () => {
    try {
      const res = await callNative<{ ok: boolean; error?: string }>("run_winsxs_cleanup");
      if (!res.ok) {
        pushToast("warning", "WinSxS cleanup failed", res.error || "Requires Administrator mode.");
        return;
      }
      pushToast("success", "WinSxS component store trimmed");
      handleAnalyzeWinSxS();
    } catch (err) {
      pushToast("error", "WinSxS cleanup failed", err instanceof Error ? err.message : String(err));
    }
  }, [handleAnalyzeWinSxS, pushToast]);

  // Settings handlers
  const handleSaveAiConfig = useCallback(
    async (cfg: {
      enabled: boolean;
      provider: "gemini" | "ollama";
      apiKey: string;
      model: string;
      ollamaUrl: string;
      ollamaModel: string;
    }) => {
      try {
        const res = await callNative<{
          ok: boolean;
          ai_advisor_enabled: boolean;
          ai_provider: "gemini" | "ollama";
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
          pushToast("success", "AI Advisor settings saved");
        }
      } catch (err) {
        pushToast("error", "Could not save AI settings", err instanceof Error ? err.message : String(err));
      }
    },
    [pushToast]
  );

  const handleCheckUpdates = useCallback(async () => {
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
        setUpdateStatusText(`Update available: v${res.latest_version} (${res.asset_name})`);
        pushToast("info", `DriveSweep v${res.latest_version} available`);
      } else {
        setAvailableUpdate(null);
        setUpdateStatusText(`Up to date (v${appVersion})`);
        pushToast("success", "DriveSweep is up to date");
      }
    } catch (err) {
      setUpdateStatusText(err instanceof Error ? err.message : String(err));
    } finally {
      setCheckingUpdates(false);
    }
  }, [appVersion, pushToast]);

  const handleInstallUpdate = useCallback(async () => {
    if (!availableUpdate) return;
    setUpdateProgress({ status: "downloading", percent: 0, message: "Starting update download..." });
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
          await new Promise((r) => window.setTimeout(r, 300));
          continue;
        }
        if (st.status === "error") {
          pushToast("error", "Update failed", st.error || st.message);
        } else {
          pushToast("success", "Update installer launched", st.message);
        }
        break;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setUpdateProgress({ status: "error", percent: 0, message: msg, error: msg });
      pushToast("error", "Update failed", msg);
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
    { id: "settings", label: t(settings.language, "navSettings"), icon: Settings, section: "safety" },
  ];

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
              DriveSweep
            </div>
            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
              v{appVersion} · Windows
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          className="lg:hidden p-1 text-slate-500 hover:text-slate-900 dark:text-slate-400"
          aria-label="Close navigation"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Real Windows Drives & Folder Scanner */}
      <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2 shrink-0">
        <div className="flex items-center justify-between">
          <span className="text-[10px] uppercase tracking-wider font-semibold text-slate-400 dark:text-slate-500">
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
                  pushToast("info", "Drives refreshed", `${fresh.length} volumes ready`);
                }
              } catch (err) {
                pushToast("error", "Could not refresh drives", err instanceof Error ? err.message : String(err));
              } finally {
                setRefreshingDrives(false);
              }
            }}
            className="text-[11px] text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 inline-flex items-center gap-1 disabled:opacity-40"
            title="Refresh drives"
            aria-label="Refresh drives"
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
                    {d.free_human} free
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
      <div className="flex-1 overflow-y-auto p-2.5 space-y-4">
        <nav aria-label="Workspace" className="space-y-0.5">
          <div className="px-2.5 pb-1 text-[10px] uppercase tracking-wider font-semibold text-slate-400 dark:text-slate-500">
            Workspace
          </div>
          {navItems
            .filter((i) => i.section === "workspace")
            .map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(item.id);
                    setMobileNavOpen(false);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-md text-xs font-medium transition-colors ${
                    isActive
                      ? "bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300"
                      : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200"
                  }`}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.badge && (
                    <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
        </nav>

        <nav aria-label="Safety and Audit" className="space-y-0.5">
          <div className="px-2.5 pb-1 text-[10px] uppercase tracking-wider font-semibold text-slate-400 dark:text-slate-500">
            Safety &amp; Audit
          </div>
          {navItems
            .filter((i) => i.section === "safety")
            .map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(item.id);
                    setMobileNavOpen(false);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-md text-xs font-medium transition-colors ${
                    isActive
                      ? "bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300"
                      : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200"
                  }`}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.badge && (
                    <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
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
                    pushToast("warning", "Admin elevation declined", res.error || "Continuing in Standard Mode.");
                  } else if (res?.launching) {
                    pushToast("info", "Relaunching as Administrator...");
                  }
                } catch (err) {
                  pushToast("error", "Could not relaunch as Admin", err instanceof Error ? err.message : String(err));
                } finally {
                  setElevatingAdmin(false);
                }
              }}
              className="px-2 py-1 text-[11px] font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 shrink-0"
            >
              Admin
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] dark:bg-[#0B1120] text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex w-64 shrink-0 flex-col border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer Sidebar */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex bg-slate-950/40 backdrop-blur-[1px]">
          <aside className="w-64 bg-white dark:bg-[#111827] border-r border-slate-200 dark:border-slate-800 h-full shadow-xl">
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
              className="lg:hidden p-1.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Open navigation menu"
            >
              <Menu className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-1 text-xs min-w-0 overflow-hidden whitespace-nowrap">
              <span className="font-semibold text-slate-800 dark:text-slate-200 shrink-0">
                {source.label}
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
              <span>Quick Jump...</span>
              <kbd className="font-mono text-[10px] px-1 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                Ctrl+K
              </kbd>
            </button>

            {tree.id !== "empty" && (
              <button
                type="button"
                onClick={() => handleSaveSnapshot()}
                className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Camera className="w-3.5 h-3.5 text-blue-500" />
                Snapshot
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                updateSettings({ theme: settings.theme === "dark" ? "light" : "dark" })
              }
              className="p-2 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              aria-label="Toggle Light or Dark theme"
              title="Toggle Light / Dark theme"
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
                  Scanning ({scanProgress.engine}) · {formatNumber(scanProgress.filesScanned)} files ·{" "}
                  {formatBytes(scanProgress.bytesScanned)}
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
              Cancel Scan
            </button>
          </div>
        )}

        {/* Active View Content */}
        <main className="flex-1 p-4 lg:p-6 max-w-[1600px] w-full mx-auto">
          {activeTab === "overview" &&
            (tree.id === "empty" ? (
              <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] p-10 text-center space-y-4 max-w-2xl mx-auto mt-8">
                <div className="w-12 h-12 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto">
                  <HardDrive className="w-6 h-6" />
                </div>
                <div>
                  <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                    Choose a Drive or Folder to Map
                  </h1>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">
                    DriveSweep builds an interactive squarified treemap, radial sunburst, Dev Projects breakdown, and snapshot history for any drive or folder on your PC.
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
                      Scan {d.name} ({d.used_human})
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={handlePickAndScanFolder}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-blue-500" />
                    Scan Custom Folder...
                  </button>
                </div>
              </div>
            ) : (
              <OverviewView
                lang={settings.language}
                source={source}
                tree={tree}
                zoomNode={zoomNode}
                breadcrumbs={breadcrumbs}
                sourceSnapshots={sourceSnapshots}
                quickCleanReclaimableBytes={quickCleanReclaimableBytes}
                stagedSavingsBytes={stagedSavingsBytes}
                stagedPaths={stagedPaths}
                colorMode={settings.treemapColorMode}
                onColorModeChange={(mode) => updateSettings({ treemapColorMode: mode })}
                minTilePct={settings.minTreemapPct}
                onMinTilePctChange={(pct) => updateSettings({ minTreemapPct: pct })}
                isDark={settings.theme === "dark"}
                exclusions={exclusions}
                onZoomTo={(node) => setZoomNodeId(node.id)}
                onAskAdvisor={setAdvisorTarget}
                onToggleExclusion={handleToggleExclusion}
                onToggleStageTarget={handleToggleStageTarget}
                onQueueCleanup={setCleanupQueue}
                onSaveSnapshot={() => handleSaveSnapshot()}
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
              source={source}
              tree={tree}
              demoPresets={presets}
              customFolders={customFolders}
              exclusions={exclusions}
              loading={presetsLoading}
              onRefreshDemoPresets={loadPresets}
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
              source={source}
              tree={tree}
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
              source={source}
              tree={tree}
              nativeFuzzyGroups={nativeFuzzyGroups}
              exclusions={exclusions}
              stagedPaths={stagedPaths}
              duplicates={duplicates}
              duplicatesScanning={duplicatesScanning}
              duplicatesProgress={duplicatesProgress}
              onScanDuplicates={handleScanDuplicates}
              onAskAdvisor={setAdvisorTarget}
              onToggleExclusion={handleToggleExclusion}
              onToggleStageTarget={handleToggleStageTarget}
              onQueueCleanup={setCleanupQueue}
            />
          )}

          {activeTab === "trends" && (
            <TrendsDiffView
              lang={settings.language}
              source={source}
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
              source={source}
              memory={memory}
              startup={startup}
              systemSpace={systemSpace}
              winsxsReport={winsxsReport}
              loading={systemLoading}
              onRefresh={loadSystemTelemetry}
              onCloseApp={handleCloseApp}
              onToggleStartup={handleToggleStartup}
              onEmptyRecycleBin={handleEmptyRecycleBin}
              onCleanWindowsOld={handleCleanWindowsOld}
              onToggleHibernation={handleToggleHibernation}
              onCompactVirtualDisk={handleCompactVirtualDisk}
              onAnalyzeWinSxS={handleAnalyzeWinSxS}
              onRunWinSxSCleanup={handleRunWinSxSCleanup}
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
              undoCandidates={undoCandidates}
              onUndoCleanup={handleUndoCleanup}
              onClearHistory={async () => {
                await callNative("clear_history").catch(() => {});
                setHistory([]);
                pushToast("info", "Cleanup log cleared");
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
              onCheckForUpdates={handleCheckUpdates}
              onInstallUpdate={handleInstallUpdate}
              onOpenDataDir={() => callNative("open_data_dir").catch(() => {})}
              onSaveAiConfig={handleSaveAiConfig}
            />
          )}
        </main>

        {/* Floating What-If Space Preview Bar */}
        {stagedTargets.length > 0 && (
          <div className="sticky bottom-3 z-30 px-4 lg:px-6 pointer-events-none">
            <div className="max-w-3xl mx-auto pointer-events-auto border border-blue-200 dark:border-blue-800 bg-white/95 dark:bg-[#111827]/95 backdrop-blur-md shadow-xl rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-xs">
                <Layers className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                <div>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    What-If Space Preview
                  </span>
                  <span className="ml-2 font-mono tabular-nums text-emerald-600 dark:text-emerald-400 font-semibold">
                    -{formatBytes(stagedSavingsBytes)}
                  </span>
                  <span className="ml-1.5 text-slate-500 dark:text-slate-400">
                    ({stagedTargets.length} staged)
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setStagedMap({})}
                  className="px-2.5 py-1 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={() => setCleanupQueue(stagedTargets)}
                  className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded bg-blue-600 text-white hover:bg-blue-700"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Review &amp; Clean
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Contextual Drawers & Command Palette */}
      <AiAdvisorDrawer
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
      />

      <BatchAiPlanDrawer
        open={batchPlanState.open}
        lang={settings.language}
        sourceLabel={source.label}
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
      />

      <CleanupPreviewDrawer
        targets={cleanupQueue}
        source={source}
        exclusions={exclusions}
        executing={cleanupExecuting}
        progressText={cleanupProgressText}
        onClose={() => setCleanupQueue(null)}
        onExecuteCleanup={handleExecuteCleanup}
      />

      <CommandPalette
        open={commandPaletteOpen}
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
        onExportTree={(fmt) => exportTreeReport(tree, fmt)}
      />

      {/* Toasts */}
      <div
        className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm pointer-events-none"
        aria-live="polite"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`pointer-events-auto border rounded-lg px-3.5 py-2.5 shadow-lg text-xs bg-white dark:bg-[#111827] ${
              toast.tone === "error"
                ? "border-rose-300 dark:border-rose-800"
                : toast.tone === "warning"
                  ? "border-amber-300 dark:border-amber-800"
                  : toast.tone === "success"
                    ? "border-emerald-300 dark:border-emerald-800"
                    : "border-slate-200 dark:border-slate-700"
            }`}
          >
            <div className="font-semibold text-slate-900 dark:text-slate-100">{toast.title}</div>
            {toast.detail && (
              <div className="text-slate-500 dark:text-slate-400 mt-0.5 truncate">{toast.detail}</div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
