import type {
  SnapshotDiffEntry,
  SnapshotDiffResult,
  StorageCategory,
  StorageSnapshot,
} from "../types";

// The same limit as MAX_TOP_NODES in app/snapshots.py.
const MAX_TOP_NODES = 160;

export function emptyCategoryTotals(): Record<StorageCategory, number> {
  return {
    dev: 0,
    cache: 0,
    media: 0,
    archive: 0,
    system: 0,
    documents: 0,
    other: 0,
  };
}

/**
 * Computes path-by-path storage deltas between a baseline snapshot and a target snapshot.
 */
export function computeSnapshotDiff(
  baseline: StorageSnapshot,
  target: StorageSnapshot
): SnapshotDiffResult {
  const allPaths = new Set<string>([
    ...Object.keys(baseline.topNodes || {}),
    ...Object.keys(target.topNodes || {}),
  ]);

  // A snapshot keeps only its largest items. An item missing from one, and smaller than everything
  // that one kept, may simply not have made the list, so it is not called new or removed.
  const cutoff = (snap: StorageSnapshot) => {
    const sizes = Object.values(snap.topNodes || {}).map((n) => n.size);
    return sizes.length >= MAX_TOP_NODES ? Math.min(...sizes) : 0;
  };
  const baselineCutoff = cutoff(baseline);
  const targetCutoff = cutoff(target);

  const entries: SnapshotDiffEntry[] = [];
  let totalGrowthBytes = 0;
  let totalReclaimedBytes = 0;

  for (const itemPath of allPaths) {
    const before = baseline.topNodes?.[itemPath];
    const after = target.topNodes?.[itemPath];
    if (!before && after && after.size <= baselineCutoff) continue;
    if (!after && before && before.size <= targetCutoff) continue;
    const beforeBytes = before?.size ?? 0;
    const afterBytes = after?.size ?? 0;
    const deltaBytes = afterBytes - beforeBytes;
    if (deltaBytes === 0) continue;

    const meta = after || before;
    let status: SnapshotDiffEntry["status"];
    if (!before && after) {
      status = "new";
    } else if (before && !after) {
      status = "removed";
    } else if (deltaBytes > 0) {
      status = "growing";
    } else {
      status = "reclaimed";
    }

    // Count file-level growth/reclaim (or dir-only when tree is dir-summarized)
    if (meta.kind === "file") {
      if (deltaBytes > 0) totalGrowthBytes += deltaBytes;
      else totalReclaimedBytes += Math.abs(deltaBytes);
    }

    const deltaPercent =
      beforeBytes > 0 ? Number(((deltaBytes / beforeBytes) * 100).toFixed(1)) : null;

    entries.push({
      path: itemPath,
      name: meta.name,
      kind: meta.kind,
      category: meta.category,
      safety: meta.safety,
      beforeBytes,
      afterBytes,
      deltaBytes,
      deltaPercent,
      status,
    });
  }

  // Without any changed file on the list, use the folders, counting only the outermost of nested ones.
  if (totalGrowthBytes === 0 && totalReclaimedBytes === 0) {
    const changed = new Set(entries.map((e) => e.path));
    for (const e of entries) {
      const nested = [...changed].some((p) => p !== e.path && e.path.startsWith(p.replace(/[\\/]$/, "") + "\\"));
      if (nested) continue;
      if (e.deltaBytes > 0) totalGrowthBytes += e.deltaBytes;
      else totalReclaimedBytes += Math.abs(e.deltaBytes);
    }
  }

  entries.sort((a, b) => Math.abs(b.deltaBytes) - Math.abs(a.deltaBytes));

  const categories: StorageCategory[] = [
    "dev",
    "cache",
    "archive",
    "media",
    "documents",
    "system",
    "other",
  ];
  const categoryDeltas = categories
    .map((cat) => {
      const beforeBytes = baseline.categoryTotals?.[cat] ?? 0;
      const afterBytes = target.categoryTotals?.[cat] ?? 0;
      return {
        category: cat,
        beforeBytes,
        afterBytes,
        deltaBytes: afterBytes - beforeBytes,
      };
    })
    .filter((c) => c.beforeBytes > 0 || c.afterBytes > 0)
    .sort((a, b) => Math.abs(b.deltaBytes) - Math.abs(a.deltaBytes));

  return {
    baseline,
    target,
    netDeltaBytes: target.totalBytes - baseline.totalBytes,
    totalGrowthBytes,
    totalReclaimedBytes,
    categoryDeltas,
    entries,
  };
}
