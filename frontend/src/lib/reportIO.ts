import { L } from "./i18n";
import type { CleanupTarget, SafetyTier, StorageCategory, StorageNode } from "../types";
import { csvSafeCell, formatBytes } from "./format";

function classifyLocalCategory(path: string, ext: string, isDir: boolean): StorageCategory {
  const low = path.toLowerCase();
  if (low.includes("\\windows\\") || low.includes("\\system32\\")) return "system";
  if (isDir && /(^|[\\/])(node_modules|\.venv|venv|target|\.next|dist|build|\.gradle)$/.test(low)) return "dev";
  if (/\.(log|tmp|temp|cache|bak|dmp|old)$/.test(ext)) return "cache";
  if (/\.(zip|7z|rar|tar|gz|iso|img|vhdx|msi|exe)$/.test(ext)) return "archive";
  if (/\.(mp4|mkv|mov|avi|mp3|wav|png|jpg|jpeg|webp|gif|psd)$/.test(ext)) return "media";
  if (/\.(pdf|docx|xlsx|pptx|csv|json|db|sqlite|sql)$/.test(ext)) return "documents";
  if (/\.(js|ts|tsx|py|rs|go|java|cs|cpp|c|h)$/.test(ext)) return "dev";
  return "other";
}

function classifyLocalSafety(path: string, ext: string, isDir: boolean): { safety: SafetyTier; reason: string; isDevBloat: boolean } {
  const low = path.toLowerCase();
  if (low.includes("\\windows\\") || low.includes("\\program files")) {
    return { safety: "protected", reason: L("System folder"), isDevBloat: false };
  }
  if (isDir && /(^|[\\/])(node_modules|\.venv|venv|target|\.next|__pycache__|\.pytest_cache)$/.test(low)) {
    return { safety: "safe", reason: L("Rebuildable dev cache"), isDevBloat: true };
  }
  if (/\.(tmp|temp|log|cache|bak)$/.test(ext)) {
    return { safety: "safe", reason: L("Temporary or cache file"), isDevBloat: false };
  }
  return { safety: "review", reason: L("Review before deleting"), isDevBloat: false };
}

function getExt(name: string): string {
  const idx = name.lastIndexOf(".");
  return idx > 0 && idx < name.length - 1 ? name.slice(idx).toLowerCase() : "";
}

function parseCsvRows(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
      cell = "";
    } else if (ch !== "\r") {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    if (row.some((c) => c.trim() !== "")) rows.push(row);
  }
  return rows;
}

function buildTreeFromFlatItems(
  rootLabel: string,
  items: Array<{ path: string; size: number; kind?: "dir" | "file"; ageDays?: number; modifiedAt?: string }>
): StorageNode {
  const root: StorageNode = {
    id: rootLabel,
    name: rootLabel,
    path: rootLabel,
    kind: "dir",
    size: 0,
    itemCount: 0,
    modifiedAt: new Date().toISOString().slice(0, 10),
    ageDays: 0,
    ext: "",
    category: "other",
    safety: "review",
    riskReason: "Imported storage inventory report.",
    children: [],
  };

  const dirIndex = new Map<string, StorageNode>();
  dirIndex.set(rootLabel, root);

  const ensureDir = (segments: string[], sep: string): StorageNode => {
    let curKey = rootLabel;
    let cur = root;
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      if (!seg) continue;
      const nextKey = `${curKey}${sep}${seg}`;
      let next = dirIndex.get(nextKey);
      if (!next) {
        const isDevBloat = [
          "node_modules", ".venv", "venv", "target", ".next", "dist", "__pycache__",
        ].includes(seg.toLowerCase());
        const { safety, reason } = classifyLocalSafety("", nextKey, isDevBloat);
        next = {
          id: nextKey,
          name: seg,
          path: nextKey,
          kind: "dir",
          size: 0,
          itemCount: 0,
          modifiedAt: root.modifiedAt,
          ageDays: 0,
          ext: "",
          category: isDevBloat ? "dev" : "other",
          safety,
          riskReason: reason,
          isDevBloat,
          children: [],
        };
        dirIndex.set(nextKey, next);
        cur.children!.push(next);
      }
      curKey = nextKey;
      cur = next;
    }
    return cur;
  };

  for (const item of items) {
    const rawPath = String(item.path || "").trim();
    const size = Math.max(0, Number(item.size || 0));
    if (!rawPath || size <= 0) continue;

    const sep = rawPath.includes("\\") ? "\\" : "/";
    const parts = rawPath.split(/[\\/]+/).filter(Boolean);
    if (parts.length === 0) continue;

    const leafName = parts[parts.length - 1];
    const parentParts = parts.slice(0, -1);
    const parent = ensureDir(parentParts, sep);
    const ext = item.kind === "dir" ? "" : getExt(leafName);
    const isDevBloat = Boolean(parent.isDevBloat);
    const category = classifyLocalCategory(ext, rawPath, isDevBloat);
    const { safety, reason } = classifyLocalSafety(ext, rawPath, isDevBloat);

    const existing = parent.children!.find((c) => c.path === rawPath);
    if (existing) {
      if (size > existing.size) existing.size = size;
      continue;
    }

    parent.children!.push({
      id: rawPath,
      name: leafName,
      path: rawPath,
      kind: item.kind === "dir" && !ext ? "dir" : "file",
      size,
      itemCount: 1,
      modifiedAt: item.modifiedAt || root.modifiedAt,
      ageDays: item.ageDays ?? 30,
      ext,
      category,
      safety,
      riskReason: reason,
      isDevBloat,
    });
  }

  function rollup(node: StorageNode): void {
    if (node.kind === "file") return;
    let sum = 0;
    let count = 0;
    const catSizes: Record<string, number> = {};
    for (const c of node.children || []) {
      rollup(c);
      sum += c.size;
      count += c.itemCount;
      catSizes[c.category] = (catSizes[c.category] || 0) + c.size;
    }
    node.children?.sort((a, b) => b.size - a.size);
    if (sum > 0) {
      node.size = sum;
      node.itemCount = count;
    }
    let bestCat = node.category;
    let bestBytes = -1;
    for (const [k, v] of Object.entries(catSizes)) {
      if (v > bestBytes) {
        bestBytes = v;
        bestCat = k as StorageNode["category"];
      }
    }
    if (!node.isDevBloat) node.category = bestCat;
  }

  rollup(root);
  return root;
}

/**
 * Parses DriveSweep JSON reports, generic JSON path/size inventories, or CSV exports
 * into a normalized StorageNode tree.
 */
export function parseImportedReport(filename: string, rawText: string): {
  label: string;
  tree: StorageNode;
  itemCount: number;
} {
  const lower = filename.toLowerCase();
  const baseLabel = filename.replace(/\.(json|csv)$/i, "") || "Imported Report";

  if (lower.endsWith(".json") || rawText.trim().startsWith("{") || rawText.trim().startsWith("[")) {
    let data: unknown;
    try {
      data = JSON.parse(rawText);
    } catch {
      throw new Error("The selected JSON file could not be parsed. Please check its formatting.");
    }

    // Direct StorageNode tree export
    if (
      data &&
      typeof data === "object" &&
      !Array.isArray(data) &&
      "children" in data &&
      "path" in data &&
      "size" in data
    ) {
      const node = data as StorageNode;
      return {
        label: node.name || baseLabel,
        tree: node,
        itemCount: node.itemCount || 1,
      };
    }

    const flat: Array<{ path: string; size: number; kind?: "dir" | "file"; ageDays?: number; modifiedAt?: string }> = [];

    if (Array.isArray(data)) {
      for (const row of data) {
        if (!row || typeof row !== "object") continue;
        const r = row as Record<string, unknown>;
        const p = String(r.path || r.Path || r.name || r.Name || "");
        const sz = Number(r.size_bytes ?? r.size ?? r.total_bytes ?? r.bytes ?? 0);
        if (p && sz > 0) {
          flat.push({
            path: p,
            size: sz,
            kind: r.kind === "dir" || r.is_dir ? "dir" : "file",
            ageDays: r.age_days != null ? Number(r.age_days) : undefined,
          });
        }
      }
    } else if (data && typeof data === "object") {
      const obj = data as Record<string, unknown>;
      const largest = Array.isArray(obj.largest_files) ? obj.largest_files : [];
      const dev = Array.isArray(obj.dev_artifacts) ? obj.dev_artifacts : [];
      const folders = Array.isArray(obj.top_folders) ? obj.top_folders : [];
      const items = Array.isArray(obj.items) ? obj.items : [];

      for (const list of [largest, dev, items]) {
        for (const row of list) {
          const r = row as Record<string, unknown>;
          const p = String(r.path || r.Path || r.name || "");
          const sz = Number(r.size_bytes ?? r.total_bytes ?? r.size ?? 0);
          if (p && sz > 0) {
            flat.push({
              path: p,
              size: sz,
              kind: r.kind === "dir" || r.is_dir ? "dir" : "file",
              ageDays: r.age_days != null ? Number(r.age_days) : undefined,
            });
          }
        }
      }

      if (flat.length === 0) {
        for (const row of folders) {
          const r = row as Record<string, unknown>;
          const p = String(r.path || r.name || "");
          const sz = Number(r.total_bytes ?? r.size_bytes ?? r.size ?? 0);
          if (p && sz > 0) flat.push({ path: p, size: sz, kind: "dir" });
        }
      }
    }

    if (flat.length === 0) {
      throw new Error("No valid path and size entries were found in this JSON report.");
    }

    const tree = buildTreeFromFlatItems(baseLabel, flat);
    return { label: baseLabel, tree, itemCount: flat.length };
  }

  // CSV parsing
  const rows = parseCsvRows(rawText);
  if (rows.length < 2) {
    throw new Error("CSV report must include a header row and at least one data row.");
  }

  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const pathCol = headers.findIndex((h) => h.includes("path") || h === "file" || h === "location");
  const nameCol = headers.findIndex((h) => h === "name" || h === "label");
  const bytesCol = headers.findIndex(
    (h) => h.includes("bytes") || h === "size_bytes" || h === "size (bytes)" || h === "size"
  );
  const typeCol = headers.findIndex((h) => h === "type" || h === "kind");

  if (pathCol === -1 && nameCol === -1) {
    throw new Error("CSV report is missing a Path or Name column.");
  }
  if (bytesCol === -1) {
    throw new Error("CSV report is missing a Size (Bytes) column.");
  }

  const flat: Array<{ path: string; size: number; kind?: "dir" | "file" }> = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const rawPath = (pathCol >= 0 ? r[pathCol] : r[nameCol] || "").replace(/^'/, "").trim();
    const rawBytes = (r[bytesCol] || "").replace(/[^0-9.]/g, "");
    const size = Number(rawBytes || 0);
    const kindStr = typeCol >= 0 ? (r[typeCol] || "").toLowerCase() : "";
    if (!rawPath || size <= 0) continue;
    // Skip aggregate Folder rows if Largest File rows exist later, or include everything cleanly
    flat.push({
      path: rawPath,
      size,
      kind: kindStr.includes("folder") || kindStr === "dir" ? "dir" : "file",
    });
  }

  if (flat.length === 0) {
    throw new Error("No rows with positive byte sizes were found in this CSV report.");
  }

  // Prefer file entries if both folders and files were exported in the same DriveSweep CSV
  const filesOnly = flat.filter((x) => x.kind === "file");
  const chosen = filesOnly.length > 0 ? filesOnly : flat;
  const tree = buildTreeFromFlatItems(baseLabel, chosen);
  return { label: baseLabel, tree, itemCount: chosen.length };
}

export function triggerBlobDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportTreeReport(tree: StorageNode, format: "csv" | "json"): void {
  const ts = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 15);
  if (format === "json") {
    triggerBlobDownload(
      `DriveSweep-${tree.name.replace(/[^a-zA-Z0-9_-]/g, "_")}-${ts}.json`,
      JSON.stringify(tree, null, 2),
      "application/json"
    );
    return;
  }

  const esc = (v: unknown) => {
    const safe = csvSafeCell(v);
    return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };

  const rows: string[][] = [
    ["Type", "Name", "Path", "Size (Bytes)", "Size", "Category", "Safety", "Modified"],
  ];

  function collect(node: StorageNode) {
    if (node.path !== tree.path) {
      rows.push([
        node.kind === "dir" ? "Folder" : "File",
        node.name,
        node.path,
        String(node.size),
        formatBytes(node.size),
        node.category,
        node.safety,
        node.modifiedAt,
      ]);
    }
    if (node.children) {
      for (const c of node.children) collect(c);
    }
  }
  collect(tree);

  const csv = "\uFEFF" + rows.slice(0, 2500).map((r) => r.map(esc).join(",")).join("\r\n");
  triggerBlobDownload(
    `DriveSweep-${tree.name.replace(/[^a-zA-Z0-9_-]/g, "_")}-${ts}.csv`,
    csv,
    "text/csv; charset=utf-8"
  );
}

export function exportCleanupPlanCsv(targets: CleanupTarget[]): void {
  const esc = (v: unknown) => {
    const safe = csvSafeCell(v);
    return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const rows: string[][] = [["Label", "Path", "Size (Bytes)", "Size", "Safety", "Reason"]];
  for (const t of targets) {
    rows.push([t.label, t.path, String(t.sizeBytes), formatBytes(t.sizeBytes), t.safety, t.reason || ""]);
  }
  const ts = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 15);
  const csv = "\uFEFF" + rows.map((r) => r.map(esc).join(",")).join("\r\n");
  triggerBlobDownload(`DriveSweep-Cleanup-Preview-${ts}.csv`, csv, "text/csv; charset=utf-8");
}
