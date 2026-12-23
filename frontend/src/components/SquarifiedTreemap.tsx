import { L } from "../lib/i18n";
import { isDialogOpen } from "../lib/useDialog";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  CheckSquare,
  ChevronRight,
  Disc,
  File as FileIcon,
  Folder,
  LayoutGrid,
  Shield,
  Sparkles,
  Square,
  Trash2,
  ZoomOut,
} from "lucide-react";
import type {
  AdvisorTarget,
  CleanupTarget,
  DataSourceKind,
  MapVisualMode,
  StorageNode,
  TreemapColorMode,
} from "../types";
import {
  CATEGORY_META,
  SAFETY_META,
  ageBucketLabel,
  ageColor,
  formatBytes,
  formatNumber,
  formatPercent,
  isPathExcluded,
  middleTruncatePath,
  normPath,
} from "../lib/format";
import { computeSquarifiedTreemap, type TreemapRect } from "../lib/treemap";

interface SquarifiedTreemapProps {
  rootTree: StorageNode;
  zoomNode: StorageNode;
  breadcrumbs: StorageNode[];
  colorMode: TreemapColorMode;
  onColorModeChange: (mode: TreemapColorMode) => void;
  minTilePct: number;
  onMinTilePctChange: (pct: number) => void;
  isDark: boolean;
  sourceKind: DataSourceKind;
  exclusions: string[];
  stagedPaths: Set<string>;
  onZoomTo: (node: StorageNode) => void;
  onAskAdvisor: (target: AdvisorTarget) => void;
  onToggleExclusion: (path: string) => void;
  onToggleStageTarget: (target: CleanupTarget) => void;
  onQueueCleanup: (targets: CleanupTarget[]) => void;
}

const ROWS = 16;

interface SunburstArc {
  id: string;
  node: StorageNode;
  depth: number;
  startAngle: number;
  endAngle: number;
  innerR: number;
  outerR: number;
  sharePct: number;
}

/** A folder with something in it, whether or not its contents have been loaded yet. */
const canOpen = (node: StorageNode) => node.kind === "dir" && Boolean(node.children?.length || node.hasMore);

function polarToCartesian(cx: number, cy: number, r: number, angleRad: number) {
  return {
    x: cx + r * Math.cos(angleRad),
    y: cy + r * Math.sin(angleRad),
  };
}

function describeArcWedge(
  cx: number,
  cy: number,
  innerR: number,
  outerR: number,
  startAngle: number,
  endAngle: number
): string {
  const sweep = Math.min(Math.PI * 1.999, Math.max(0.002, endAngle - startAngle));
  const end = startAngle + sweep;
  const largeArc = sweep > Math.PI ? 1 : 0;

  const p1 = polarToCartesian(cx, cy, outerR, startAngle);
  const p2 = polarToCartesian(cx, cy, outerR, end);
  const p3 = polarToCartesian(cx, cy, innerR, end);
  const p4 = polarToCartesian(cx, cy, innerR, startAngle);

  return [
    `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`,
    `A ${outerR.toFixed(2)} ${outerR.toFixed(2)} 0 ${largeArc} 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`,
    `L ${p3.x.toFixed(2)} ${p3.y.toFixed(2)}`,
    `A ${innerR.toFixed(2)} ${innerR.toFixed(2)} 0 ${largeArc} 0 ${p4.x.toFixed(2)} ${p4.y.toFixed(2)}`,
    "Z",
  ].join(" ");
}

function computeSunburstArcs(root: StorageNode, maxRadius: number): SunburstArc[] {
  const arcs: SunburstArc[] = [];
  const total = root.size;
  if (total <= 0) return arcs;

  const centerR = maxRadius * 0.28;
  const ringW = (maxRadius - centerR) / 3;
  const minAngle = 0.028;

  function recurse(
    node: StorageNode,
    depth: number,
    startAngle: number,
    endAngle: number
  ) {
    if (depth > 3 || !node.children || node.children.length === 0) return;
    const span = endAngle - startAngle;
    if (span < minAngle) return;

    const children = [...node.children].filter((c) => c.size > 0).sort((a, b) => b.size - a.size);
    const parentSize = children.reduce((acc, c) => acc + c.size, 0);
    if (parentSize <= 0) return;

    let cursor = startAngle;
    const innerR = centerR + (depth - 1) * ringW + 2;
    const outerR = centerR + depth * ringW - 1.5;

    for (const child of children) {
      const childSpan = (child.size / parentSize) * span;
      if (childSpan < minAngle) {
        cursor += childSpan;
        continue;
      }
      arcs.push({
        id: `${depth}:${child.id}`,
        node: child,
        depth,
        startAngle: cursor,
        endAngle: cursor + childSpan,
        innerR,
        outerR,
        sharePct: (child.size / total) * 100,
      });
      if (child.kind === "dir" && depth < 3) {
        recurse(child, depth + 1, cursor, cursor + childSpan);
      }
      cursor += childSpan;
    }
  }

  recurse(root, 1, -Math.PI / 2, Math.PI * 1.5);
  return arcs;
}

export const SquarifiedTreemap: React.FC<SquarifiedTreemapProps> = ({
  rootTree,
  zoomNode,
  breadcrumbs,
  colorMode,
  onColorModeChange,
  minTilePct,
  onMinTilePctChange,
  isDark,
  sourceKind,
  exclusions,
  stagedPaths,
  onZoomTo,
  onAskAdvisor,
  onToggleExclusion,
  onToggleStageTarget,
  onQueueCleanup,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [dims, setDims] = useState({ width: 800, height: 400 });
  const [visualMode, setVisualMode] = useState<MapVisualMode>("treemap");
  const [hoveredNode, setHoveredNode] = useState<{
    node: StorageNode;
    sharePct: number;
    isAggregate?: boolean;
  } | null>(null);
  const [selectedNode, setSelectedNode] = useState<{
    node: StorageNode;
    sharePct: number;
    isAggregate?: boolean;
  } | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 20 && rect.height > 20) {
        setDims({ width: Math.floor(rect.width), height: Math.floor(rect.height) });
      }
    };
    update();
    const obs = new ResizeObserver(update);
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  // Keyboard Escape zooms up one level when focused in the map
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === "Escape" &&
        !e.defaultPrevented &&
        !isDialogOpen() &&
        breadcrumbs.length > 1 &&
        document.activeElement?.tagName !== "INPUT" &&
        document.activeElement?.tagName !== "TEXTAREA"
      ) {
        onZoomTo(breadcrumbs[breadcrumbs.length - 2]);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [breadcrumbs, onZoomTo]);

  useEffect(() => {
    setSelectedNode(null);
    setHoveredNode(null);
    setRowLimit(ROWS);
  }, [zoomNode.id]);

  const rects = useMemo(
    () => computeSquarifiedTreemap(zoomNode, dims.width, dims.height, minTilePct, 36),
    [zoomNode, dims.width, dims.height, minTilePct]
  );

  // Precompute 2nd-level nested sub-treemaps inside large directory tiles
  const nestedChildrenMap = useMemo(() => {
    const map = new Map<string, TreemapRect[]>();
    for (const r of rects) {
      if (
        !r.isAggregate &&
        r.node.kind === "dir" &&
        (r.node.children?.length || 0) > 1 &&
        r.width >= 118 &&
        r.height >= 84
      ) {
        const innerW = Math.max(0, r.width - 10);
        const innerH = Math.max(0, r.height - 26);
        if (innerW >= 64 && innerH >= 42) {
          const sub = computeSquarifiedTreemap(r.node, innerW, innerH, 3.5, 10);
          if (sub.length > 0) map.set(r.node.id, sub);
        }
      }
    }
    return map;
  }, [rects]);

  const sunburstSize = Math.min(dims.width, dims.height);
  const sunburstRadius = Math.max(90, sunburstSize * 0.45);
  const sunburstArcs = useMemo(
    () => (visualMode === "sunburst" ? computeSunburstArcs(zoomNode, sunburstRadius) : []),
    [visualMode, zoomNode, sunburstRadius]
  );

  const getNodeColor = (node: StorageNode, isAggregate = false): string => {
    if (isAggregate) return isDark ? "#334155" : "#94A3B8";
    if (colorMode === "age") return ageColor(node.ageDays, isDark);
    if (colorMode === "safety") {
      return isDark ? SAFETY_META[node.safety].darkFill : SAFETY_META[node.safety].lightFill;
    }
    return isDark ? CATEGORY_META[node.category].darkFill : CATEGORY_META[node.category].lightFill;
  };

  const isStaged = (p: string): boolean => {
    const n = normPath(p);
    if (stagedPaths.has(n)) return true;
    for (const sp of stagedPaths) {
      if (n.startsWith(sp + "\\") || n.startsWith(sp + "/")) return true;
    }
    return false;
  };

  const [rowLimit, setRowLimit] = useState(ROWS);
  const activeInspect = hoveredNode || selectedNode;
  const canZoomOut = breadcrumbs.length > 1;
  const siblingNames = useMemo(
    () => (zoomNode.children || []).slice(0, 10).map((c) => c.name),
    [zoomNode]
  );

  const triggerAdvisor = (node: StorageNode) => {
    onAskAdvisor({
      path: node.path,
      name: node.name,
      kind: node.kind,
      sizeBytes: node.size,
      itemCount: node.itemCount,
      modifiedAt: node.modifiedAt,
      ageDays: node.ageDays,
      ext: node.ext,
      parentPath: zoomNode.path,
      category: node.category,
      sourceType: sourceKind,
      siblingNames,
      existingNote: node.riskReason,
    });
  };

  const toCleanupTarget = (node: StorageNode): CleanupTarget => ({
    id: node.id,
    label: node.name,
    path: node.path,
    sizeBytes: node.size,
    safety: node.safety,
    reason: node.riskReason,
  });

  const sortedChildren = useMemo(
    () => [...(zoomNode.children || [])].sort((a, b) => b.size - a.size).slice(0, rowLimit),
    [zoomNode, rowLimit]
  );

  return (
    <div className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] rounded-lg overflow-hidden">
      {/* Map Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-1.5 min-w-0 overflow-x-auto">
          {canZoomOut && (
            <button
              type="button"
              onClick={() => onZoomTo(breadcrumbs[breadcrumbs.length - 2])}
              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
              title={L("Zoom up one folder (Esc)")}
            >
              <ZoomOut className="w-3.5 h-3.5" />
              {L("Up")}
            </button>
          )}
          <nav aria-label={L("Disk map folder path")} className="flex items-center gap-1 text-xs min-w-0">
            {breadcrumbs.map((crumb, idx) => {
              const isLast = idx === breadcrumbs.length - 1;
              return (
                <React.Fragment key={crumb.id}>
                  {idx > 0 && <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />}
                  <button
                    type="button"
                    onClick={() => onZoomTo(crumb)}
                    className={`px-1.5 py-0.5 rounded truncate max-w-[160px] transition-colors ${
                      isLast
                        ? "font-semibold text-slate-900 dark:text-slate-100 bg-slate-100 dark:bg-slate-800"
                        : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                    }`}
                  >
                    {crumb.name}
                  </button>
                </React.Fragment>
              );
            })}
          </nav>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {/* Treemap vs Sunburst Toggle */}
          <div
            role="group"
            aria-label={L("Visualization mode")}
            className="inline-flex rounded-md border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-900/60"
          >
            <button
              type="button"
              aria-pressed={visualMode === "treemap"}
              onClick={() => setVisualMode("treemap")}
              className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded transition-colors ${
                visualMode === "treemap"
                  ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs"
                  : "text-slate-600 dark:text-slate-400"
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              {L("Treemap")}
            </button>
            <button
              type="button"
              aria-pressed={visualMode === "sunburst"}
              onClick={() => setVisualMode("sunburst")}
              className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded transition-colors ${
                visualMode === "sunburst"
                  ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs"
                  : "text-slate-600 dark:text-slate-400"
              }`}
            >
              <Disc className="w-3.5 h-3.5" />
              {L("Sunburst")}
            </button>
          </div>

          {/* Threshold slider (Treemap mode) */}
          {visualMode === "treemap" && (
            <label className="hidden md:flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>{L("Min")}</span>
              <input
                type="range"
                min={0.1}
                max={3.0}
                step={0.1}
                value={minTilePct}
                onChange={(e) => onMinTilePctChange(Number(e.target.value))}
                className="w-16 accent-blue-600 cursor-pointer"
              />
              <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300 w-9">
                {minTilePct.toFixed(1)}%
              </span>
            </label>
          )}

          {/* Color-by segmented control */}
          <div
            role="group"
            aria-label={L("Disk map color mode")}
            className="inline-flex rounded-md border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-900/60"
          >
            {(
              [
                ["category", L("Category")],
                ["age", L("Age")],
                ["safety", L("Safety")],
              ] as Array<[TreemapColorMode, string]>
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                aria-pressed={colorMode === mode}
                onClick={() => onColorModeChange(mode)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors ${
                  colorMode === mode
                    ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Main Visualization Canvas */}
      <div className="p-3 bg-slate-50/70 dark:bg-[#0B1120]/60">
        <div
          ref={containerRef}
          className="relative w-full h-[clamp(260px,52vh,640px)] select-none rounded overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950"
        >
          {zoomNode.size <= 0 ? (
            <div className="flex flex-col items-center justify-center h-full text-sm text-slate-500 dark:text-slate-400 gap-2">
              <p>{L("This folder has no measurable files to display.")}</p>
              {canZoomOut && (
                <button
                  type="button"
                  onClick={() => onZoomTo(rootTree)}
                  className="px-3 py-1.5 text-xs font-medium rounded bg-blue-600 text-white hover:bg-blue-700"
                >
                  {L("Return to Root")}
                </button>
              )}
            </div>
          ) : visualMode === "treemap" ? (
            <svg
              width={dims.width}
              height={dims.height}
              className="block w-full h-full"
              role="img"
              aria-label={L("Nested cushion-shaded disk map for {path}", { path: zoomNode.path })}
            >
              <defs>
                {/* Cushion-shading sheen overlay for tactile depth */}
                <linearGradient id="dsCushionOverlay" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.18" />
                  <stop offset="35%" stopColor="#FFFFFF" stopOpacity="0.02" />
                  <stop offset="100%" stopColor="#000000" stopOpacity="0.22" />
                </linearGradient>
                {/* Diagonal What-If Staged Cleanup Hatch Pattern */}
                <pattern
                  id="dsWhatIfHatch"
                  width="8"
                  height="8"
                  patternUnits="userSpaceOnUse"
                  patternTransform="rotate(45)"
                >
                  <rect width="8" height="8" fill="rgba(15, 23, 42, 0.32)" />
                  <line x1="0" y1="0" x2="0" y2="8" stroke="rgba(255, 255, 255, 0.45)" strokeWidth="2.5" />
                </pattern>
              </defs>

              {rects.map((r) => {
                const subRects = nestedChildrenMap.get(r.node.id);
                const hasNested = Boolean(subRects && subRects.length > 0);
                const isHovered = hoveredNode?.node.id === r.node.id;
                const isSelected = selectedNode?.node.id === r.node.id;
                const fill = getNodeColor(r.node, r.isAggregate);
                const pad = 1.5;
                const w = Math.max(0, r.width - pad * 2);
                const h = Math.max(0, r.height - pad * 2);
                const canDrill = canOpen(r.node);
                const excluded = !r.isAggregate && isPathExcluded(r.node.path, exclusions);
                const staged = !r.isAggregate && isStaged(r.node.path);

                if (hasNested && subRects) {
                  // 2-Level Nested Cushion Parent Container
                  return (
                    <g key={r.node.id} transform={`translate(${r.x + pad}, ${r.y + pad})`}>
                      <rect
                        width={w}
                        height={h}
                        rx={3}
                        fill={isDark ? "#1E293B" : "#E2E8F0"}
                        stroke={
                          isHovered || isSelected
                            ? isDark
                              ? "#F8FAFC"
                              : "#0F172A"
                            : isDark
                              ? "#334155"
                              : "#CBD5E1"
                        }
                        strokeWidth={isHovered || isSelected ? 1.8 : 1}
                      />
                      {/* Parent Directory Header Strip */}
                      <g
                        className="cursor-pointer"
                        onMouseEnter={() =>
                          setHoveredNode({ node: r.node, sharePct: r.sharePct, isAggregate: false })
                        }
                        onMouseLeave={() =>
                          setHoveredNode((p) => (p?.node.id === r.node.id ? null : p))
                        }
                        onClick={() => onZoomTo(r.node)}
                      >
                        <rect
                          x={1}
                          y={1}
                          width={Math.max(0, w - 2)}
                          height={20}
                          rx={2}
                          fill={fill}
                          fillOpacity={0.92}
                        />
                        <foreignObject x={5} y={2} width={Math.max(0, w - 10)} height={18}>
                          <div className="flex items-center justify-between gap-1 text-[10px] font-semibold text-white leading-tight truncate pointer-events-none">
                            <span className="truncate">{r.node.name}/</span>
                            <span className="font-mono tabular-nums opacity-90 shrink-0">
                              {formatBytes(r.node.size)}
                            </span>
                          </div>
                        </foreignObject>
                      </g>

                      {/* Nested Child Tiles Inside Parent */}
                      <g transform="translate(4, 23)">
                        {subRects.map((sr) => {
                          const sw = Math.max(0, sr.width - 2);
                          const sh = Math.max(0, sr.height - 2);
                          const sFill = getNodeColor(sr.node, sr.isAggregate);
                          const sHov = hoveredNode?.node.id === sr.node.id;
                          const sSel = selectedNode?.node.id === sr.node.id;
                          const sStaged = staged || (!sr.isAggregate && isStaged(sr.node.path));
                          const sDrill = canOpen(sr.node);
                          const sShareOfZoom =
                            zoomNode.size > 0 ? (sr.node.size / zoomNode.size) * 100 : sr.sharePct;

                          return (
                            <g
                              key={sr.node.id}
                              transform={`translate(${sr.x + 1}, ${sr.y + 1})`}
                              className="cursor-pointer"
                              onMouseEnter={(e) => {
                                e.stopPropagation();
                                setHoveredNode({
                                  node: sr.node,
                                  sharePct: sShareOfZoom,
                                  isAggregate: sr.isAggregate,
                                });
                              }}
                              onMouseLeave={() =>
                                setHoveredNode((p) => (p?.node.id === sr.node.id ? null : p))
                              }
                              onClick={(e) => {
                                e.stopPropagation();
                                if (sDrill) onZoomTo(sr.node);
                                else
                                  setSelectedNode({
                                    node: sr.node,
                                    sharePct: sShareOfZoom,
                                    isAggregate: sr.isAggregate,
                                  });
                              }}
                            >
                              <rect
                                width={sw}
                                height={sh}
                                rx={2}
                                fill={sFill}
                                fillOpacity={sHov || sSel ? 0.98 : 0.86}
                                stroke={
                                  sHov || sSel
                                    ? isDark
                                      ? "#F8FAFC"
                                      : "#0F172A"
                                    : isDark
                                      ? "#0B1120"
                                      : "#F8FAFC"
                                }
                                strokeWidth={sHov || sSel ? 1.6 : 0.8}
                              />
                              <rect
                                width={sw}
                                height={sh}
                                rx={2}
                                fill="url(#dsCushionOverlay)"
                                className="pointer-events-none"
                              />
                              {sStaged && (
                                <rect
                                  width={sw}
                                  height={sh}
                                  rx={2}
                                  fill="url(#dsWhatIfHatch)"
                                  className="pointer-events-none"
                                />
                              )}
                              {sw >= 48 && sh >= 20 && (
                                <foreignObject
                                  x={4}
                                  y={3}
                                  width={Math.max(0, sw - 8)}
                                  height={Math.max(0, sh - 6)}
                                >
                                  <div className="text-white overflow-hidden pointer-events-none">
                                    <div className="text-[10px] font-medium leading-tight truncate">
                                      {sr.node.name}
                                    </div>
                                    {sw >= 58 && sh >= 34 && (
                                      <div className="font-mono tabular-nums text-[9px] text-white/85 truncate">
                                        {formatBytes(sr.node.size)}
                                      </div>
                                    )}
                                  </div>
                                </foreignObject>
                              )}
                            </g>
                          );
                        })}
                      </g>

                      {staged && (
                        <rect
                          width={w}
                          height={h}
                          rx={3}
                          fill="url(#dsWhatIfHatch)"
                          className="pointer-events-none"
                        />
                      )}
                      {excluded && (
                        <rect
                          width={w}
                          height={h}
                          rx={3}
                          fill="none"
                          stroke="#FACC15"
                          strokeWidth={2}
                          strokeDasharray="4 3"
                          className="pointer-events-none"
                        />
                      )}
                    </g>
                  );
                }

                // Standard Cushion-Shaded Leaf/Compact Tile
                const showName = w >= 60 && h >= 22;
                const showSize = w >= 70 && h >= 40;
                const showShare = w >= 120 && h >= 60;

                return (
                  <g
                    key={r.node.id}
                    transform={`translate(${r.x + pad}, ${r.y + pad})`}
                    onMouseEnter={() =>
                      setHoveredNode({
                        node: r.node,
                        sharePct: r.sharePct,
                        isAggregate: r.isAggregate,
                      })
                    }
                    onMouseLeave={() =>
                      setHoveredNode((prev) => (prev?.node.id === r.node.id ? null : prev))
                    }
                    onClick={() => {
                      if (canDrill) {
                        onZoomTo(r.node);
                      } else {
                        setSelectedNode({
                          node: r.node,
                          sharePct: r.sharePct,
                          isAggregate: r.isAggregate,
                        });
                      }
                    }}
                    className="cursor-pointer"
                  >
                    <rect
                      width={w}
                      height={h}
                      rx={3}
                      fill={fill}
                      fillOpacity={isHovered || isSelected ? 0.98 : 0.86}
                      stroke={
                        isHovered || isSelected
                          ? isDark
                            ? "#F8FAFC"
                            : "#0F172A"
                          : isDark
                            ? "#0B1120"
                            : "#F8FAFC"
                      }
                      strokeWidth={isHovered || isSelected ? 2 : 1}
                    />
                    <rect
                      width={w}
                      height={h}
                      rx={3}
                      fill="url(#dsCushionOverlay)"
                      className="pointer-events-none"
                    />
                    {staged && (
                      <rect
                        width={w}
                        height={h}
                        rx={3}
                        fill="url(#dsWhatIfHatch)"
                        className="pointer-events-none"
                      />
                    )}
                    {excluded && w > 24 && h > 18 && (
                      <rect
                        width={w}
                        height={h}
                        rx={3}
                        fill="none"
                        stroke="#FACC15"
                        strokeWidth={2}
                        strokeDasharray="4 3"
                        className="pointer-events-none"
                      />
                    )}
                    {showName && (
                      <foreignObject
                        x={6}
                        y={5}
                        width={Math.max(0, w - 12)}
                        height={Math.max(0, h - 10)}
                      >
                        <div className="flex flex-col h-full justify-between overflow-hidden pointer-events-none text-white">
                          <div className="min-w-0">
                            <div className="text-[11px] font-semibold leading-tight truncate drop-shadow-xs">
                              {r.node.kind === "dir" && !r.isAggregate ? `${r.node.name}/` : r.node.name}
                            </div>
                            {showSize && (
                              <div className="font-mono tabular-nums text-[11px] text-white/90 leading-tight mt-0.5 truncate">
                                {formatBytes(r.node.size)}
                              </div>
                            )}
                          </div>
                          {showShare && (
                            <div className="font-mono tabular-nums text-[10px] text-white/75 truncate">
                              {r.sharePct.toFixed(1)}% · {r.node.itemCount === 1
                                ? L("1 item")
                                : L("{count} items", { count: formatNumber(r.node.itemCount) })}
                            </div>
                          )}
                        </div>
                      </foreignObject>
                    )}
                  </g>
                );
              })}
            </svg>
          ) : (
            /* Multi-Ring Interactive Sunburst Radial View */
            <div className="w-full h-full flex items-center justify-center">
              <svg
                width={dims.width}
                height={dims.height}
                className="block w-full h-full"
                role="img"
                aria-label={L("Sunburst radial disk map for {path}", { path: zoomNode.path })}
              >
                <defs>
                  <pattern
                    id="dsSunburstHatch"
                    width="7"
                    height="7"
                    patternUnits="userSpaceOnUse"
                    patternTransform="rotate(45)"
                  >
                    <rect width="7" height="7" fill="rgba(15, 23, 42, 0.35)" />
                    <line x1="0" y1="0" x2="0" y2="7" stroke="rgba(255, 255, 255, 0.5)" strokeWidth="2" />
                  </pattern>
                </defs>

                {sunburstArcs.map((arc) => {
                  const cx = dims.width / 2;
                  const cy = dims.height / 2;
                  const pathD = describeArcWedge(
                    cx,
                    cy,
                    arc.innerR,
                    arc.outerR,
                    arc.startAngle,
                    arc.endAngle
                  );
                  const isHov = hoveredNode?.node.id === arc.node.id;
                  const isSel = selectedNode?.node.id === arc.node.id;
                  const staged = isStaged(arc.node.path);
                  const canDrill = canOpen(arc.node);
                  const fill = getNodeColor(arc.node, false);

                  return (
                    <g
                      key={arc.id}
                      className="cursor-pointer"
                      onMouseEnter={() =>
                        setHoveredNode({ node: arc.node, sharePct: arc.sharePct, isAggregate: false })
                      }
                      onMouseLeave={() =>
                        setHoveredNode((p) => (p?.node.id === arc.node.id ? null : p))
                      }
                      onClick={() => {
                        if (canDrill) onZoomTo(arc.node);
                        else
                          setSelectedNode({
                            node: arc.node,
                            sharePct: arc.sharePct,
                            isAggregate: false,
                          });
                      }}
                    >
                      <path
                        d={pathD}
                        fill={fill}
                        fillOpacity={
                          isHov || isSel ? 0.98 : Math.max(0.55, 0.9 - (arc.depth - 1) * 0.14)
                        }
                        stroke={
                          isHov || isSel
                            ? isDark
                              ? "#F8FAFC"
                              : "#0F172A"
                            : isDark
                              ? "#0B1120"
                              : "#F8FAFC"
                        }
                        strokeWidth={isHov || isSel ? 1.8 : 1}
                      />
                      {staged && (
                        <path
                          d={pathD}
                          fill="url(#dsSunburstHatch)"
                          className="pointer-events-none"
                        />
                      )}
                    </g>
                  );
                })}

                {/* Interactive Center Hub */}
                <g
                  className={canZoomOut ? "cursor-pointer" : ""}
                  onClick={() => {
                    if (canZoomOut) onZoomTo(breadcrumbs[breadcrumbs.length - 2]);
                  }}
                >
                  <circle
                    cx={dims.width / 2}
                    cy={dims.height / 2}
                    r={sunburstRadius * 0.27}
                    fill={isDark ? "#111827" : "#FFFFFF"}
                    stroke={isDark ? "#334155" : "#CBD5E1"}
                    strokeWidth={1.2}
                  />
                  <text
                    x={dims.width / 2}
                    y={dims.height / 2 - 8}
                    textAnchor="middle"
                    className="fill-slate-900 dark:fill-slate-100 text-xs font-semibold"
                  >
                    {(activeInspect?.node.name || zoomNode.name).slice(0, 14)}
                  </text>
                  <text
                    x={dims.width / 2}
                    y={dims.height / 2 + 10}
                    textAnchor="middle"
                    className="fill-blue-600 dark:fill-blue-400 font-mono text-xs font-semibold"
                  >
                    {formatBytes(activeInspect?.node.size ?? zoomNode.size)}
                  </text>
                  {canZoomOut && (
                    <text
                      x={dims.width / 2}
                      y={dims.height / 2 + 25}
                      textAnchor="middle"
                      className="fill-slate-400 text-[10px]"
                    >
                      {L("Click to zoom up")}
                    </text>
                  )}
                </g>
              </svg>
            </div>
          )}
        </div>

        {/* Precision Hover / Selection Inspector Strip */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] min-h-[44px]">
          {activeInspect ? (
            <>
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs min-w-0">
                <span className="font-semibold text-slate-900 dark:text-slate-100 truncate max-w-[220px]">
                  {activeInspect.node.name}
                </span>
                <span className="text-slate-300 dark:text-slate-700">·</span>
                <span className="font-mono tabular-nums font-medium text-slate-800 dark:text-slate-200">
                  {formatBytes(activeInspect.node.size)} ({activeInspect.sharePct.toFixed(1)}%)
                </span>
                <span className="text-slate-300 dark:text-slate-700">·</span>
                <span className="text-slate-500 dark:text-slate-400">
                  {CATEGORY_META[activeInspect.node.category].label}
                </span>
                <span className="text-slate-300 dark:text-slate-700">·</span>
                <span className="text-slate-500 dark:text-slate-400">
                  {ageBucketLabel(activeInspect.node.ageDays)}
                </span>
                <span className="text-slate-300 dark:text-slate-700 hidden lg:inline">·</span>
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[260px] hidden lg:inline">
                  {middleTruncatePath(activeInspect.node.path, 48)}
                </span>
              </div>
              {!activeInspect.isAggregate && (
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => triggerAdvisor(activeInspect.node)}
                    className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60 transition-colors"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {L("Ask AI")}
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleExclusion(activeInspect.node.path)}
                    className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  >
                    <Shield className="w-3.5 h-3.5" />
                    {isPathExcluded(activeInspect.node.path, exclusions) ? L("Protected") : L("Keep")}
                  </button>
                  {activeInspect.node.safety !== "protected" &&
                    !isPathExcluded(activeInspect.node.path, exclusions) && (
                      <>
                        <button
                          type="button"
                          onClick={() => onToggleStageTarget(toCleanupTarget(activeInspect.node))}
                          className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border transition-colors ${
                            isStaged(activeInspect.node.path)
                              ? "border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300"
                              : "border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                          }`}
                        >
                          {isStaged(activeInspect.node.path) ? L("Staged") : L("Stage What-If")}
                        </button>
                        <button
                          type="button"
                          onClick={() => onQueueCleanup([toCleanupTarget(activeInspect.node)])}
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border border-rose-200 dark:border-rose-900/60 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          {L("Clean")}
                        </button>
                      </>
                    )}
                </div>
              )}
            </>
          ) : (
            <div className="flex flex-wrap items-center justify-between w-full gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>
                {L("Click any folder block or ring to zoom in (Esc to zoom out). Stage items to preview What-If space savings live.")}
              </span>
              <div className="flex flex-wrap items-center gap-3">
                {colorMode === "category" &&
                  (["dev", "cache", "archive", "media", "documents", "system"] as const).map((cat) => (
                    <span key={cat} className="inline-flex items-center gap-1.5 text-[11px]">
                      <span
                        className="w-2.5 h-2.5 rounded-xs shrink-0"
                        style={{ backgroundColor: CATEGORY_META[cat].swatch }}
                      />
                      {CATEGORY_META[cat].label}
                    </span>
                  ))}
                {colorMode === "age" && (
                  <>
                    <span className="inline-flex items-center gap-1.5 text-[11px]">
                      <span className="w-2.5 h-2.5 rounded-xs bg-blue-500" />
                      {L("Active <30d")}
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-[11px]">
                      <span className="w-2.5 h-2.5 rounded-xs bg-cyan-500" />
                      {L("Aging 30 to 180d")}
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-[11px]">
                      <span className="w-2.5 h-2.5 rounded-xs bg-amber-500" />
                      {L("Stale >180d")}
                    </span>
                  </>
                )}
                {colorMode === "safety" &&
                  (["safe", "review", "protected"] as const).map((tier) => (
                    <span key={tier} className="inline-flex items-center gap-1.5 text-[11px]">
                      <span
                        className="w-2.5 h-2.5 rounded-xs shrink-0"
                        style={{ backgroundColor: SAFETY_META[tier].lightFill }}
                      />
                      {SAFETY_META[tier].label}
                    </span>
                  ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Synchronized Ranked Breakdown Table with Live What-If Staging */}
      <div className="border-t border-slate-200 dark:border-slate-800">
        <div className="px-4 py-2.5 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 bg-slate-50/50 dark:bg-slate-900/30 border-b border-slate-200 dark:border-slate-800">
          <span className="font-medium text-slate-700 dark:text-slate-300">
            {L("Contents of {name} ({count} items directly inside)", { name: zoomNode.name, count: formatNumber(zoomNode.children?.length || 0) })}
          </span>
          <span className="font-mono tabular-nums">{L("Total {size}", { size: formatBytes(zoomNode.size) })}</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <th className="py-2 pl-4 pr-1 w-8"><span className="sr-only">{L("Select")}</span></th>
                <th className="py-2 px-2 font-medium">{L("Name")}</th>
                <th className="py-2 px-2 font-medium hidden md:table-cell">{L("Category · Safety")}</th>
                <th className="py-2 px-2 font-medium text-right">{L("Share")}</th>
                <th className="py-2 px-2 font-medium text-right">{L("Size")}</th>
                <th className="py-2 pl-2 pr-4 font-medium text-right">{L("Actions")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-[13px]">
              {sortedChildren.map((child) => {
                const canDrill = canOpen(child);
                const excluded = isPathExcluded(child.path, exclusions);
                const disabledStage = excluded || child.safety === "protected";
                const staged = !disabledStage && stagedPaths.has(normPath(child.path));
                const share = zoomNode.size > 0 ? (child.size / zoomNode.size) * 100 : 0;

                return (
                  <tr
                    key={child.id}
                    className={`h-10 transition-colors ${
                      staged
                        ? "bg-amber-50/50 dark:bg-amber-950/20"
                        : "hover:bg-slate-50 dark:hover:bg-slate-800/50"
                    }`}
                  >
                    <td className="pl-4 pr-1">
                      <button
                        type="button"
                        disabled={disabledStage}
                        aria-pressed={staged}
                        aria-label={L("Stage {name}", { name: child.name })}
                        onClick={() => onToggleStageTarget(toCleanupTarget(child))}
                        className="text-slate-500 dark:text-slate-400 hover:text-blue-600 disabled:opacity-25"
                        title={staged ? L("Remove from What-If preview") : L("Stage for What-If space preview")}
                      >
                        {staged ? (
                          <CheckSquare className="w-4 h-4 text-amber-700 dark:text-amber-400" />
                        ) : (
                          <Square className="w-4 h-4" />
                        )}
                      </button>
                    </td>
                    <td className="py-1.5 px-2 max-w-[280px]">
                      <div className="flex items-center gap-2 min-w-0">
                        {child.kind === "dir" ? (
                          <Folder className="w-4 h-4 text-blue-500 shrink-0" />
                        ) : (
                          <FileIcon className="w-4 h-4 text-slate-400 shrink-0" />
                        )}
                        {canDrill ? (
                          <button
                            type="button"
                            onClick={() => onZoomTo(child)}
                            className="font-medium text-slate-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400 truncate text-left"
                          >
                            {child.name}
                          </button>
                        ) : (
                          <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                            {child.name}
                          </span>
                        )}
                        {excluded && (
                          <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400 shrink-0">
                            {L("· Protected")}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-1.5 px-2 text-xs text-slate-500 dark:text-slate-400 hidden md:table-cell whitespace-nowrap">
                      <span>{CATEGORY_META[child.category].label}</span>
                      <span className="mx-1.5 text-slate-300 dark:text-slate-700">·</span>
                      <span className={SAFETY_META[child.safety].textClass}>
                        {SAFETY_META[child.safety].shortLabel}
                      </span>
                    </td>
                    <td className="py-1.5 px-2 text-right font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      <div className="inline-flex items-center gap-2 justify-end">
                        <div className="w-12 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden hidden sm:block">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${Math.max(2, Math.min(100, share))}%`,
                              backgroundColor: CATEGORY_META[child.category].swatch,
                            }}
                          />
                        </div>
                        <span>{formatPercent(child.size, zoomNode.size)}</span>
                      </div>
                    </td>
                    <td className="py-1.5 px-2 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {formatBytes(child.size)}
                    </td>
                    <td className="py-1.5 pl-2 pr-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => triggerAdvisor(child)}
                          className="p-1.5 rounded text-slate-500 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 transition-colors"
                          title={L("Ask AI Cleanup Advisor")}
                          aria-label={L("Ask AI about {name}", { name: child.name })}
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onToggleExclusion(child.path)}
                          className={`p-1.5 rounded transition-colors ${
                            excluded
                              ? "text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40"
                              : "text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
                          }`}
                          title={excluded ? L("Remove from Always Keep") : L("Protect in Always Keep")}
                        >
                          <Shield className="w-3.5 h-3.5" />
                        </button>
                        {!disabledStage && (
                          <button
                            type="button"
                            onClick={() => onQueueCleanup([toCleanupTarget(child)])}
                            className="p-1.5 rounded text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                            title={L("Queue for Cleanup Preview")}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {(zoomNode.children?.length || 0) > rowLimit && (
          <button
            type="button"
            onClick={() => setRowLimit((n) => n + 50)}
            className="w-full py-2.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-slate-50 dark:hover:bg-slate-800/50 border-t border-slate-200 dark:border-slate-800"
          >
            {L("Show more")}
          </button>
        )}
      </div>
    </div>
  );
};
