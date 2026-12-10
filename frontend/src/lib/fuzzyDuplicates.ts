import type { SafetyTier, StorageNode } from "../types";
import { isPathExcluded } from "./format";

export interface FuzzyDuplicateItem {
  path: string;
  name: string;
  sizeBytes: number;
  ageDays: number;
  modifiedAt: string;
  keepRecommended: boolean;
  excluded: boolean;
  safety: SafetyTier;
  matchTag: string;
}

export interface FuzzyDuplicateGroup {
  id: string;
  baseLabel: string;
  ext: string;
  reason: string;
  reclaimableBytes: number;
  items: FuzzyDuplicateItem[];
}

/**
 * Normalizes filenames to detect versioned installers, browser "(1)" duplicates,
 * and "_Copy" / "_backup" / "_old" clones without requiring raw file bytes.
 */
function normalizeFuzzyKey(name: string): { key: string; ext: string; tag: string } | null {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return null;
  const stem = name.slice(0, dot);
  const ext = name.slice(dot).toLowerCase();

  let cleaned = stem.toLowerCase();
  let tag = "Original";

  // Browser copy suffix: "file (1)", "file (2)"
  if (/\s*\(\d+\)\s*$/.test(cleaned)) {
    cleaned = cleaned.replace(/\s*\(\d+\)\s*$/, "");
    tag = "Copy suffix";
  }

  // "_copy", "- copy", "_backup", "_archive", "_final", "_old"
  if (/[\s._-]+(copy|backup|bak|archive|old|duplicate)(\s*\d*)?$/i.test(cleaned)) {
    cleaned = cleaned.replace(/[\s._-]+(copy|backup|bak|archive|old|duplicate)(\s*\d*)?$/gi, "");
    tag = "Backup / Copy";
  }

  // Version suffix: "_v11.0.2", "-v3", " v2.1", "_2025"
  const verMatch = cleaned.match(/([\s._-]?v\d+(?:\.\d+)*)$/i);
  if (verMatch) {
    cleaned = cleaned.slice(0, cleaned.length - verMatch[1].length);
    tag = verMatch[1].replace(/^[\s._-]+/, "").toUpperCase();
  }

  cleaned = cleaned.replace(/[\s._-]+$/g, "").replace(/[\s._-]+/g, " ").trim();
  if (cleaned.length < 3) return null;

  return { key: `${cleaned}|${ext}`, ext, tag };
}

const COPY_TAGS = new Set(["Copy suffix", "Backup / Copy"]);
const DEV_CACHE_NAMES = new Set([
  "node_modules", ".venv", "venv", "__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache",
  ".next", ".nuxt", ".svelte-kit", ".angular", ".turbo", ".gradle", "target", ".parcel-cache",
]);
const isVersionTag = (tag: string) => /^V\d/.test(tag);
const inDevCache = (path: string) =>
  path.split(/[\\/]/).some((part) => DEV_CACHE_NAMES.has(part.toLowerCase()));

/**
 * Same rules as the engine (app/scanner.py group_fuzzy_duplicates): files that only share a
 * name must also match in size; several versions of one installer are grouped by name; files in
 * rebuildable caches are left out. Used for imported reports, where the engine has no file list.
 */
export function findFuzzyDuplicates(
  root: StorageNode,
  exclusions: string[],
  minBytes = 1024 * 1024
): FuzzyDuplicateGroup[] {
  const buckets = new Map<string, { baseLabel: string; ext: string; entries: Array<{ node: StorageNode; tag: string }> }>();

  function walk(node: StorageNode) {
    if (node.kind === "file") {
      if (node.size >= minBytes && node.safety !== "protected" && !inDevCache(node.path)) {
        const parsed = normalizeFuzzyKey(node.name);
        if (parsed) {
          const bucket = buckets.get(parsed.key);
          if (bucket) bucket.entries.push({ node, tag: parsed.tag });
          else buckets.set(parsed.key, { baseLabel: parsed.key.split("|")[0], ext: parsed.ext, entries: [{ node, tag: parsed.tag }] });
        }
      }
      return;
    }
    if (node.isDevBloat) return;
    if (node.children) for (const c of node.children) walk(c);
  }
  walk(root);

  const groups: FuzzyDuplicateGroup[] = [];
  const addGroup = (id: string, baseLabel: string, ext: string, reason: string, entries: Array<{ node: StorageNode; tag: string }>) => {
    const ordered = [...entries].sort((a, b) =>
      reason.startsWith("Multiple versions")
        ? a.node.ageDays - b.node.ageDays
        : Number(COPY_TAGS.has(a.tag)) - Number(COPY_TAGS.has(b.tag)) ||
          b.node.ageDays - a.node.ageDays ||
          a.node.name.length - b.node.name.length
    );
    groups.push({
      id,
      baseLabel,
      ext,
      reason,
      reclaimableBytes: ordered.slice(1).reduce((acc, e) => acc + e.node.size, 0),
      items: ordered.map((e, idx) => ({
        path: e.node.path,
        name: e.node.name,
        sizeBytes: e.node.size,
        ageDays: e.node.ageDays,
        modifiedAt: e.node.modifiedAt,
        keepRecommended: idx === 0,
        excluded: isPathExcluded(e.node.path, exclusions),
        safety: e.node.safety,
        matchTag: e.tag,
      })),
    });
  };

  for (const [key, bucket] of buckets.entries()) {
    if (bucket.entries.length < 2) continue;
    const versions = bucket.entries.filter((e) => isVersionTag(e.tag));
    if (new Set(versions.map((e) => e.tag)).size >= 2) {
      addGroup(key, bucket.baseLabel, bucket.ext, "Multiple versions of the same installer or archive", versions);
    }
    const bySize = new Map<number, Array<{ node: StorageNode; tag: string }>>();
    for (const e of bucket.entries) {
      if (isVersionTag(e.tag)) continue;
      const list = bySize.get(e.node.size);
      if (list) list.push(e);
      else bySize.set(e.node.size, [e]);
    }
    for (const [size, same] of bySize.entries()) {
      if (same.length < 2) continue;
      const reason = same.some((e) => COPY_TAGS.has(e.tag))
        ? "Duplicate download or backup copy"
        : "Same name and size in different folders";
      addGroup(`${key}|${size}`, bucket.baseLabel, bucket.ext, reason, same);
    }
  }

  groups.sort((a, b) => b.reclaimableBytes - a.reclaimableBytes);
  return groups;
}
