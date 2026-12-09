import type {
  SnapshotDiffEntry,
  SnapshotDiffResult,
  SnapshotNodeSummary,
  StorageCategory,
  StorageNode,
  StorageSnapshot,
} from "../types";

const MAX_NODES_PER_SNAPSHOT = 280;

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
 * Builds a compact, pruned StorageSnapshot suitable for localStorage persistence
 * and fast scan-to-scan diffing.
 */
export function createSnapshotFromTree(
  tree: StorageNode,
  sourceId: string,
  sourceLabel: string,
  label?: string
): StorageSnapshot {
  const categoryTotals = emptyCategoryTotals();
  const candidates: Array<{ path: string; summary: SnapshotNodeSummary }> = [];

  function walk(node: StorageNode) {
    if (node.kind === "file") {
      categoryTotals[node.category] += node.size;
    }
    if (node.path !== tree.path && node.size > 0) {
      candidates.push({
        path: node.path,
        summary: {
          name: node.name,
          kind: node.kind,
          size: node.size,
          category: node.category,
          safety: node.safety,
        },
      });
    }
    if (node.children) {
      for (const child of node.children) walk(child);
    }
  }

  walk(tree);
  candidates.sort((a, b) => b.summary.size - a.summary.size);

  const topNodes: Record<string, SnapshotNodeSummary> = {};
  for (const item of candidates.slice(0, MAX_NODES_PER_SNAPSHOT)) {
    topNodes[item.path] = item.summary;
  }

  const now = new Date();
  const defaultLabel = `Scan ${now.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  })} · ${now.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}`;

  return {
    id: `snap-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    sourceId,
    sourceLabel,
    label: label || defaultLabel,
    capturedAt: now.toISOString(),
    totalBytes: tree.size,
    fileCount: tree.itemCount,
    categoryTotals,
    topNodes,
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

  const entries: SnapshotDiffEntry[] = [];
  let totalGrowthBytes = 0;
  let totalReclaimedBytes = 0;

  for (const itemPath of allPaths) {
    const before = baseline.topNodes[itemPath];
    const after = target.topNodes[itemPath];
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

  // Fallback totals if snapshot only had directories (e.g., imported folder-only report)
  if (totalGrowthBytes === 0 && totalReclaimedBytes === 0) {
    for (const e of entries) {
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
