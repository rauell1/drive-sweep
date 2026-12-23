export type ProjectEcosystem = "node" | "rust" | "python" | "java" | "go" | "web" | "other";

export interface ProjectCacheFolder {
  id: string;
  name: string;
  path: string;
  sizeBytes: number;
  fileCount: number;
  ageDays: number;
  rebuildCmd: string;
}

export interface DetectedProject {
  id: string;
  name: string;
  path: string;
  ecosystem: ProjectEcosystem;
  ecosystemLabel: string;
  manifestMarker: string;
  totalBytes: number;
  cacheBytes: number;
  sourceBytes: number;
  cacheRatioPct: number;
  idleDays: number;
  lastModified: string;
  caches: ProjectCacheFolder[];
}
