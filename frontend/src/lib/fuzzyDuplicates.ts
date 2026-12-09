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

export function findFuzzyDuplicates(
  root: StorageNode,
  exclusions: string[],
  minBytes = 1024 * 1024
): FuzzyDuplicateGroup[] {
  const buckets = new Map<
    string,
    { baseLabel: string; ext: string; entries: Array<{ node: StorageNode; tag: string }> }
  >();

  function walk(node: StorageNode) {
    if (node.kind === "file") {
      if (node.size >= minBytes && node.safety !== "protected") {
        const parsed = normalizeFuzzyKey(node.name);
        if (parsed) {
          const existing = buckets.get(parsed.key);
          if (existing) {
            existing.entries.push({ node, tag: parsed.tag });
          } else {
            buckets.set(parsed.key, {
              baseLabel: parsed.key.split("|")[0],
              ext: parsed.ext,
              entries: [{ node, tag: parsed.tag }],
            });
          }
        }
      }
      return;
    }
    if (node.children) {
      for (const c of node.children) walk(c);
    }
  }

  walk(root);

  const groups: FuzzyDuplicateGroup[] = [];
  for (const [key, bucket] of buckets.entries()) {
    if (bucket.entries.length < 2) continue;

    // Sort newest first (lowest ageDays), then prefer cleaner shorter names without Copy/(1)
    const ordered = [...bucket.entries].sort((a, b) => {
      if (a.node.ageDays !== b.node.ageDays) return a.node.ageDays - b.node.ageDays;
      return a.node.name.length - b.node.name.length;
    });

    const reclaimable = ordered
      .slice(1)
      .reduce((acc, e) => acc + e.node.size, 0);

    const hasVersion = ordered.some((e) => /^V\d/.test(e.tag));
    const hasCopy = ordered.some((e) => e.tag === "Copy suffix" || e.tag === "Backup / Copy");
    const reason = hasVersion
      ? "Multiple versions of the same installer or archive"
      : hasCopy
        ? "Duplicate download or backup copy"
        : "Same filename pattern across folders";

    groups.push({
      id: key,
      baseLabel: bucket.baseLabel,
      ext: bucket.ext,
      reason,
      reclaimableBytes: reclaimable,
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
  }

  groups.sort((a, b) => b.reclaimableBytes - a.reclaimableBytes);
  return groups;
}
