import type { StorageNode } from "../types";

export interface TreemapRect {
  node: StorageNode;
  x: number;
  y: number;
  width: number;
  height: number;
  sharePct: number;
  isAggregate?: boolean;
  aggregateCount?: number;
}

interface LayoutItem {
  node: StorageNode;
  area: number;
  isAggregate?: boolean;
  aggregateCount?: number;
}

function worstAspectRatio(row: LayoutItem[], shortSide: number): number {
  if (row.length === 0 || shortSide <= 0) return Infinity;
  let sum = 0;
  let maxArea = 0;
  let minArea = Infinity;
  for (const item of row) {
    sum += item.area;
    if (item.area > maxArea) maxArea = item.area;
    if (item.area < minArea) minArea = item.area;
  }
  if (sum <= 0 || minArea <= 0) return Infinity;
  const s2 = shortSide * shortSide;
  const sum2 = sum * sum;
  return Math.max((s2 * maxArea) / sum2, sum2 / (s2 * minArea));
}

/**
 * Bruls-Huizing-van Wijk squarified treemap layout.
 * Produces clean, near-square tiles with zero overlaps and crisp typography space.
 */
export function computeSquarifiedTreemap(
  root: StorageNode,
  containerWidth: number,
  containerHeight: number,
  minSharePct = 0.4,
  maxTiles = 36
): TreemapRect[] {
  const width = Math.max(0, containerWidth);
  const height = Math.max(0, containerHeight);
  if (width < 8 || height < 8) return [];

  const rawChildren = (root.children || []).filter((c) => c.size > 0);
  if (rawChildren.length === 0) {
    if (root.size <= 0) return [];
    return [
      {
        node: root,
        x: 0,
        y: 0,
        width,
        height,
        sharePct: 100,
      },
    ];
  }

  const sorted = [...rawChildren].sort((a, b) => b.size - a.size);
  const totalBytes = sorted.reduce((acc, c) => acc + c.size, 0);
  if (totalBytes <= 0) return [];

  // Aggregate tiny tail entries so the treemap stays crisp and readable
  const visible: Array<{ node: StorageNode; isAggregate?: boolean; aggregateCount?: number }> = [];
  const tail: StorageNode[] = [];

  for (let i = 0; i < sorted.length; i++) {
    const item = sorted[i];
    const pct = (item.size / totalBytes) * 100;
    if (visible.length < maxTiles - 1 && (pct >= minSharePct || visible.length < 6)) {
      visible.push({ node: item });
    } else {
      tail.push(item);
    }
  }

  if (tail.length === 1) {
    visible.push({ node: tail[0] });
  } else if (tail.length > 1) {
    const tailBytes = tail.reduce((acc, t) => acc + t.size, 0);
    const tailItems = tail.reduce((acc, t) => acc + t.itemCount, 0);
    visible.push({
      node: {
        id: `${root.path}::other`,
        name: `${tail.length} smaller items`,
        path: root.path,
        kind: "dir",
        size: tailBytes,
        itemCount: tailItems,
        modifiedAt: root.modifiedAt,
        ageDays: root.ageDays,
        ext: "",
        category: "other",
        safety: "review",
        riskReason: "Grouped smaller entries in this directory.",
        children: tail,
      },
      isAggregate: true,
      aggregateCount: tail.length,
    });
  }

  const totalArea = width * height;
  const remaining: LayoutItem[] = visible.map((v) => ({
    node: v.node,
    area: (v.node.size / totalBytes) * totalArea,
    isAggregate: v.isAggregate,
    aggregateCount: v.aggregateCount,
  }));

  const rects: TreemapRect[] = [];
  let rx = 0;
  let ry = 0;
  let rw = width;
  let rh = height;

  const commitRow = (row: LayoutItem[]) => {
    const rowArea = row.reduce((acc, it) => acc + it.area, 0);
    if (rowArea <= 0) return;

    const horizontalLayout = rw >= rh;
    if (horizontalLayout) {
      // Lay out a vertical strip along the left side of width = rowArea / rh
      const stripW = rh > 0 ? rowArea / rh : 0;
      let cursorY = ry;
      for (const item of row) {
        const itemH = stripW > 0 ? item.area / stripW : 0;
        rects.push({
          node: item.node,
          x: rx,
          y: cursorY,
          width: Math.max(0, stripW),
          height: Math.max(0, itemH),
          sharePct: (item.node.size / totalBytes) * 100,
          isAggregate: item.isAggregate,
          aggregateCount: item.aggregateCount,
        });
        cursorY += itemH;
      }
      rx += stripW;
      rw = Math.max(0, rw - stripW);
    } else {
      // Lay out a horizontal strip along the top of height = rowArea / rw
      const stripH = rw > 0 ? rowArea / rw : 0;
      let cursorX = rx;
      for (const item of row) {
        const itemW = stripH > 0 ? item.area / stripH : 0;
        rects.push({
          node: item.node,
          x: cursorX,
          y: ry,
          width: Math.max(0, itemW),
          height: Math.max(0, stripH),
          sharePct: (item.node.size / totalBytes) * 100,
          isAggregate: item.isAggregate,
          aggregateCount: item.aggregateCount,
        });
        cursorX += itemW;
      }
      ry += stripH;
      rh = Math.max(0, rh - stripH);
    }
  };

  let currentRow: LayoutItem[] = [];
  for (const item of remaining) {
    const shortSide = Math.min(rw, rh);
    if (currentRow.length === 0) {
      currentRow.push(item);
      continue;
    }
    const prevWorst = worstAspectRatio(currentRow, shortSide);
    const nextRow = [...currentRow, item];
    const nextWorst = worstAspectRatio(nextRow, shortSide);

    if (nextWorst <= prevWorst) {
      currentRow = nextRow;
    } else {
      commitRow(currentRow);
      currentRow = [item];
    }
  }
  if (currentRow.length > 0) {
    commitRow(currentRow);
  }

  return rects;
}
