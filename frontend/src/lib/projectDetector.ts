import type { StorageNode } from "../types";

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

const CACHE_DIR_HINTS: Record<string, { ecosystem: ProjectEcosystem; rebuildCmd: string }> = {
  node_modules: { ecosystem: "node", rebuildCmd: "npm install / pnpm install" },
  ".next": { ecosystem: "node", rebuildCmd: "npm run build" },
  ".nuxt": { ecosystem: "node", rebuildCmd: "npm run build" },
  ".svelte-kit": { ecosystem: "node", rebuildCmd: "npm run build" },
  ".angular": { ecosystem: "node", rebuildCmd: "ng build" },
  ".turbo": { ecosystem: "node", rebuildCmd: "turbo run build" },
  ".parcel-cache": { ecosystem: "node", rebuildCmd: "parcel build" },
  target: { ecosystem: "rust", rebuildCmd: "cargo build" },
  ".venv": { ecosystem: "python", rebuildCmd: "python -m venv .venv && pip install -r requirements.txt" },
  venv: { ecosystem: "python", rebuildCmd: "python -m venv venv && pip install -r requirements.txt" },
  __pycache__: { ecosystem: "python", rebuildCmd: "Rebuilt automatically by Python" },
  ".pytest_cache": { ecosystem: "python", rebuildCmd: "Rebuilt on next pytest run" },
  ".mypy_cache": { ecosystem: "python", rebuildCmd: "Rebuilt on next mypy run" },
  ".ruff_cache": { ecosystem: "python", rebuildCmd: "Rebuilt on next ruff check" },
  ".gradle": { ecosystem: "java", rebuildCmd: "./gradlew build" },
  dist: { ecosystem: "web", rebuildCmd: "Rebuild via project build script" },
  build: { ecosystem: "web", rebuildCmd: "Rebuild via project build script" },
  coverage: { ecosystem: "web", rebuildCmd: "Rebuilt on next test coverage run" },
  ".cache": { ecosystem: "other", rebuildCmd: "Rebuilt automatically by tool" },
};

const MANIFEST_FILES: Record<string, { ecosystem: ProjectEcosystem; label: string }> = {
  "package.json": { ecosystem: "node", label: "Node.js / JS" },
  "package-lock.json": { ecosystem: "node", label: "Node.js / JS" },
  "pnpm-lock.yaml": { ecosystem: "node", label: "Node.js / JS" },
  "yarn.lock": { ecosystem: "node", label: "Node.js / JS" },
  "cargo.toml": { ecosystem: "rust", label: "Rust" },
  "pyproject.toml": { ecosystem: "python", label: "Python" },
  "requirements.txt": { ecosystem: "python", label: "Python" },
  "go.mod": { ecosystem: "go", label: "Go" },
  "pom.xml": { ecosystem: "java", label: "Java / Maven" },
  "build.gradle": { ecosystem: "java", label: "Java / Gradle" },
  "build.gradle.kts": { ecosystem: "java", label: "Kotlin / Gradle" },
};

const ECOSYSTEM_LABELS: Record<ProjectEcosystem, string> = {
  node: "Node.js / TypeScript",
  rust: "Rust / Cargo",
  python: "Python",
  java: "Java / Gradle",
  go: "Go",
  web: "Web Build",
  other: "Dev Workspace",
};

/**
 * Walks any StorageNode tree and groups software projects with their
 * rebuildable build/dependency cache folders and idle activity age.
 */
export function detectDevProjects(root: StorageNode): DetectedProject[] {
  const projects: DetectedProject[] = [];
  const visitedProjectRoots = new Set<string>();

  function walk(node: StorageNode) {
    if (node.kind !== "dir" || !node.children || node.children.length === 0) return;
    const lowName = node.name.toLowerCase();
    // Never treat a cache folder itself as a parent project
    if (CACHE_DIR_HINTS[lowName]) return;

    let manifestEco: ProjectEcosystem | null = null;
    let manifestLabel = "";
    let manifestMarker = "";
    const directCaches: ProjectCacheFolder[] = [];
    let newestSourceAge = Infinity;
    let newestSourceMod = node.modifiedAt;

    for (const child of node.children) {
      const cname = child.name.toLowerCase();
      if (child.kind === "file") {
        if (!manifestEco && MANIFEST_FILES[cname]) {
          manifestEco = MANIFEST_FILES[cname].ecosystem;
          manifestLabel = MANIFEST_FILES[cname].label;
          manifestMarker = child.name;
        }
        if (child.ageDays < newestSourceAge) {
          newestSourceAge = child.ageDays;
          newestSourceMod = child.modifiedAt;
        }
      } else if (child.kind === "dir" && CACHE_DIR_HINTS[cname] && child.size > 0) {
        directCaches.push({
          id: child.id,
          name: child.name,
          path: child.path,
          sizeBytes: child.size,
          fileCount: child.itemCount,
          ageDays: child.ageDays,
          rebuildCmd: CACHE_DIR_HINTS[cname].rebuildCmd,
        });
      }
    }

    const isProject =
      node.path !== root.path &&
      (Boolean(manifestEco) || directCaches.length > 0) &&
      (directCaches.length > 0 || node.size > 0);

    // Also allow the scanned root itself if user scanned a single project folder directly
    const isRootProject =
      node.path === root.path && (Boolean(manifestEco) || directCaches.length > 0);

    if ((isProject || isRootProject) && !visitedProjectRoots.has(node.path)) {
      const cacheBytes = directCaches.reduce((acc, c) => acc + c.sizeBytes, 0);
      // Only surface projects that have meaningful cache bloat or an explicit manifest
      if (cacheBytes > 0 || manifestEco) {
        visitedProjectRoots.add(node.path);
        const inferredEco: ProjectEcosystem =
          manifestEco ||
          (directCaches[0] ? CACHE_DIR_HINTS[directCaches[0].name.toLowerCase()]?.ecosystem || "other" : "other");

        const idleDays =
          newestSourceAge !== Infinity
            ? newestSourceAge
            : directCaches.length > 0
              ? Math.min(...directCaches.map((c) => c.ageDays))
              : node.ageDays;

        const sourceBytes = Math.max(0, node.size - cacheBytes);
        const cacheRatioPct = node.size > 0 ? Number(((cacheBytes / node.size) * 100).toFixed(1)) : 0;

        projects.push({
          id: node.id,
          name: node.name,
          path: node.path,
          ecosystem: inferredEco,
          ecosystemLabel: manifestLabel || ECOSYSTEM_LABELS[inferredEco],
          manifestMarker: manifestMarker || (directCaches[0]?.name ? `Detected via ${directCaches[0].name}/` : "Project"),
          totalBytes: node.size,
          cacheBytes,
          sourceBytes,
          cacheRatioPct,
          idleDays,
          lastModified: newestSourceMod,
          caches: directCaches.sort((a, b) => b.sizeBytes - a.sizeBytes),
        });
      }
    }

    // Continue walking non-cache subdirectories to find nested monorepo packages or projects inside workspace roots
    for (const child of node.children) {
      if (child.kind === "dir" && !CACHE_DIR_HINTS[child.name.toLowerCase()]) {
        walk(child);
      }
    }
  }

  walk(root);
  projects.sort((a, b) => b.cacheBytes - a.cacheBytes || b.totalBytes - a.totalBytes);
  return projects;
}
