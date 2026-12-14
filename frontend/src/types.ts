export type StorageCategory =
  | "dev"
  | "cache"
  | "media"
  | "archive"
  | "system"
  | "documents"
  | "other";

export type SafetyTier = "safe" | "review" | "protected";

export type TreemapColorMode = "category" | "age" | "safety";

export type MapVisualMode = "treemap" | "sunburst";

export type DataSourceKind = "demo" | "local" | "import";

export type WorkspaceTab =
  | "overview"
  | "quick-clean"
  | "projects"
  | "explorer"
  | "trends"
  | "system"
  | "exclusions"
  | "history"
  | "settings";

export type AppLanguage = "en" | "es" | "fr" | "de" | "pt";

export interface StorageNode {
  id: string;
  name: string;
  path: string;
  kind: "dir" | "file";
  size: number;
  itemCount: number;
  modifiedAt: string;
  ageDays: number;
  ext: string;
  category: StorageCategory;
  safety: SafetyTier;
  riskReason: string;
  isDevBloat?: boolean;
  hash?: string;
  children?: StorageNode[];
}

export interface SnapshotNodeSummary {
  name: string;
  kind: "dir" | "file";
  size: number;
  category: StorageCategory;
  safety: SafetyTier;
}

export interface StorageSnapshot {
  id: string;
  sourceId: string;
  sourceLabel: string;
  label: string;
  capturedAt: string;
  totalBytes: number;
  fileCount: number;
  categoryTotals: Record<StorageCategory, number>;
  topNodes: Record<string, SnapshotNodeSummary>;
}

export type DiffStatus = "growing" | "new" | "reclaimed" | "removed";

export interface SnapshotDiffEntry {
  path: string;
  name: string;
  kind: "dir" | "file";
  category: StorageCategory;
  safety: SafetyTier;
  beforeBytes: number;
  afterBytes: number;
  deltaBytes: number;
  deltaPercent: number | null;
  status: DiffStatus;
}

export interface SnapshotDiffResult {
  baseline: StorageSnapshot;
  target: StorageSnapshot;
  netDeltaBytes: number;
  totalGrowthBytes: number;
  totalReclaimedBytes: number;
  categoryDeltas: Array<{
    category: StorageCategory;
    beforeBytes: number;
    afterBytes: number;
    deltaBytes: number;
  }>;
  entries: SnapshotDiffEntry[];
}

export interface DriveInfo {
  path: string;
  name: string;
  fstype: string;
  opts: string;
  total_bytes: number;
  used_bytes: number;
  free_bytes: number;
  total_human: string;
  used_human: string;
  free_human: string;
  used_percent: number;
}

export interface QuickCleanItem {
  id: string;
  group: string;
  label: string;
  path: string;
  contents_only: boolean;
  size_bytes: number;
  size_human: string;
  file_count: number;
  safety_note: string;
  default_checked: boolean;
  excluded: boolean;
  risk_level: "safe" | "caution" | "critical";
  risk_reason: string;
  running_app: string | null;
  is_docker_prune: boolean;
  is_custom: boolean;
}

export interface DuplicateCopy {
  path: string;
  name: string;
  dirPath: string;
  sizeBytes: number;
  modifiedAt: string;
  keepRecommended: boolean;
  excluded: boolean;
  safety: SafetyTier;
}

export interface DuplicateGroup {
  hashShort: string;
  name: string;
  sizeBytes: number;
  copyCount: number;
  reclaimableBytes: number;
  copies: DuplicateCopy[];
}

export interface MemoryAppInfo {
  name: string;
  display_name: string;
  process_count: number;
  private_bytes: number;
  private_human: string;
  share_pct: number;
  kind: "mine" | "windows";
  can_close: boolean;
}

export interface MemoryStatus {
  total_bytes: number;
  available_bytes: number;
  used_bytes: number;
  cached_bytes: number;
  free_bytes: number;
  used_pct: number;
  available_pct: number;
  total_human: string;
  available_human: string;
  used_human: string;
  cached_human: string;
  free_human: string;
  commit_human: string;
  commit_limit_human: string;
  commit_pct: number;
  swap_used_human: string;
  swap_total_human: string;
  swap_pct: number;
  process_count: number;
  verdict: {
    level: "ok" | "busy" | "tight";
    title: string;
    advice: string;
  };
  top_apps: MemoryAppInfo[];
}

export interface StartupItem {
  id: string;
  scope: string;
  scope_label: string;
  name: string;
  command: string;
  enabled: boolean;
}

export interface SystemSpaceInfo {
  is_admin: boolean;
  recycle_bin: {
    supported: boolean;
    size_bytes: number;
    size_human: string;
    item_count: number;
    drives?: Array<{
      drive: string;
      size_bytes: number;
      size_human: string;
      item_count: number;
    }>;
  };
  windows_old: {
    present: boolean;
    path: string;
    size_bytes: number;
    size_human: string;
  };
  hibernation: {
    present: boolean;
    path: string;
    size_bytes: number;
    size_human: string;
  };
  virtual_disks: {
    count: number;
    total_bytes: number;
    total_human: string;
    items: Array<{
      path: string;
      name: string;
      parent: string;
      size_bytes: number;
      size_human: string;
    }>;
  };
  old_installers?: {
    max_age_days: number;
    count: number;
    total_bytes: number;
    total_human: string;
    items: Array<{
      path: string;
      name: string;
      size_bytes: number;
      size_human: string;
      age_days: number;
    }>;
  };
}

export interface CleanupTarget {
  id: string;
  label: string;
  path: string;
  sizeBytes: number;
  contentsOnly?: boolean;
  safety: SafetyTier;
  reason?: string;
  isDockerPrune?: boolean;
}

export interface CleanupLogEntry {
  id: string;
  timestamp: string;
  sourceId: string;
  sourceLabel: string;
  action: string;
  mode: "recycle" | "permanent" | "script" | "restore" | "system";
  freedBytes: number;
  deletedCount: number;
  failedCount: number;
  items: string[];
  canUndoDemo?: boolean;
  demoTimestamp?: string;
}

export interface CustomFolderRule {
  id: string;
  name: string;
  path: string;
  contentsOnly: boolean;
  addedAt: string;
}

export interface UserSettings {
  theme: "light" | "dark";
  language: AppLanguage;
  treemapColorMode: TreemapColorMode;
  demoDrive: "C:\\" | "D:\\";
  lowDiskThresholdPct: number;
  minTreemapPct: number;
}

export interface AdvisorTarget {
  path: string;
  name: string;
  kind: "dir" | "file" | "preset";
  sizeBytes: number;
  itemCount?: number;
  modifiedAt?: string;
  ageDays?: number;
  ext?: string;
  parentPath?: string;
  category?: StorageCategory;
  sourceType: DataSourceKind;
  siblingNames?: string[];
  existingNote?: string;
}

export interface FollowUpTurn {
  role: "user" | "assistant";
  text: string;
}

export interface AiAdviceRecord {
  verdict: "safe" | "review" | "keep";
  title: string;
  creator: string;
  whatItIs: string;
  impactIfDeleted: string;
  recommendedAction: string;
  rebuildHint: string;
  confidenceNote: string;
  model: string;
  analyzedAt: string;
  followUps?: FollowUpTurn[];
}

export interface ActiveSource {
  kind: DataSourceKind;
  id: string;
  label: string;
  subtitle: string;
  writableLocal: boolean;
  scannedAt: string;
}

export interface LocalFileEntry {
  path: string;
  name: string;
  size: number;
  lastModified: number;
  file?: File;
  fileHandle?: FileSystemFileHandle;
  parentDirHandle?: FileSystemDirectoryHandle;
}

export interface ToastMessage {
  id: string;
  tone: "info" | "success" | "warning" | "error";
  title: string;
  detail?: string;
}
