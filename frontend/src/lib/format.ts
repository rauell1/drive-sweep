import { L } from "./i18n";
import type { SafetyTier, StorageCategory } from "../types";

export function formatBytes(bytes: number): string {
  const safe = Math.max(0, Number(bytes || 0));
  const units = ["B", "KB", "MB", "GB", "TB"];
  let val = safe;
  for (let i = 0; i < units.length; i++) {
    if (val < 1024 || i === units.length - 1) {
      if (i === 0) return `${Math.round(val)} B`;
      return `${val >= 100 ? val.toFixed(1) : val.toFixed(2)} ${units[i]}`;
    }
    val /= 1024;
  }
  return "0 B";
}

export function formatSignedBytes(deltaBytes: number): string {
  if (deltaBytes === 0) return "0 B";
  const sign = deltaBytes > 0 ? "+" : "-";
  return `${sign}${formatBytes(Math.abs(deltaBytes))}`;
}

export function formatNumber(n: number): string {
  return Math.round(Number(n || 0)).toLocaleString();
}

export function formatPercent(part: number, total: number): string {
  if (!total || total <= 0) return "0.0%";
  const pct = (part / total) * 100;
  return `${pct >= 10 ? pct.toFixed(1) : pct.toFixed(1)}%`;
}

export function formatDateShort(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export function formatDateTime(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function normPath(p: string): string {
  return String(p || "")
    .trim()
    .replace(/[\\/]+$/, "")
    .toLowerCase();
}

export function isPathExcluded(targetPath: string, exclusions: string[]): boolean {
  const t = normPath(targetPath);
  if (!t) return false;
  return exclusions.some((ex) => {
    const e = normPath(ex);
    if (!e) return false;
    return t === e || t.startsWith(e + "\\") || t.startsWith(e + "/");
  });
}

export function middleTruncatePath(rawPath: string, maxLen = 58): string {
  if (!rawPath || rawPath.length <= maxLen) return rawPath;
  const keepStart = Math.floor(maxLen * 0.42);
  const keepEnd = maxLen - keepStart - 3;
  return `${rawPath.slice(0, keepStart)}...${rawPath.slice(rawPath.length - keepEnd)}`;
}

export function csvSafeCell(value: unknown): string {
  const s = String(value ?? "");
  if (/^[=+\-@\t\r\uff1d\uff0b\uff0d\uff20]/.test(s)) {
    return "'" + s;
  }
  return s;
}

export const CATEGORY_META: Record<
  StorageCategory,
  { label: string; lightFill: string; darkFill: string; stroke: string; swatch: string }
> = {
  dev: {
    get label() {
      return L("Dev & Build");
    },
    lightFill: "#3B82F6",
    darkFill: "#2563EB",
    stroke: "#1D4ED8",
    swatch: "#3B82F6",
  },
  cache: {
    get label() {
      return L("Cache & Temp");
    },
    lightFill: "#10B981",
    darkFill: "#059669",
    stroke: "#047857",
    swatch: "#10B981",
  },
  archive: {
    get label() {
      return L("Archives & Images");
    },
    lightFill: "#8B5CF6",
    darkFill: "#7C3AED",
    stroke: "#6D28D9",
    swatch: "#8B5CF6",
  },
  media: {
    get label() {
      return L("Media & Assets");
    },
    lightFill: "#F59E0B",
    darkFill: "#D97706",
    stroke: "#B45309",
    swatch: "#F59E0B",
  },
  documents: {
    get label() {
      return L("Data & Docs");
    },
    lightFill: "#06B6D4",
    darkFill: "#0891B2",
    stroke: "#0E7490",
    swatch: "#06B6D4",
  },
  system: {
    get label() {
      return L("System & Runtime");
    },
    lightFill: "#64748B",
    darkFill: "#475569",
    stroke: "#334155",
    swatch: "#64748B",
  },
  other: {
    get label() {
      return L("Other Files");
    },
    lightFill: "#94A3B8",
    darkFill: "#334155",
    stroke: "#475569",
    swatch: "#94A3B8",
  },
};

export const SAFETY_META: Record<
  SafetyTier,
  { label: string; shortLabel: string; lightFill: string; darkFill: string; textClass: string }
> = {
  safe: {
    get label() {
      return L("Safe to Clean");
    },
    get shortLabel() {
      return L("Safe");
    },
    lightFill: "#16A34A",
    darkFill: "#15803D",
    textClass: "text-emerald-700 dark:text-emerald-400",
  },
  review: {
    get label() {
      return L("Review First");
    },
    get shortLabel() {
      return L("Review");
    },
    lightFill: "#D97706",
    darkFill: "#B45309",
    textClass: "text-amber-700 dark:text-amber-400",
  },
  protected: {
    get label() {
      return L("Protected System");
    },
    get shortLabel() {
      return L("Protected");
    },
    lightFill: "#DC2626",
    darkFill: "#B91C1C",
    textClass: "text-rose-700 dark:text-rose-400",
  },
};

export function ageColor(ageDays: number, isDark: boolean): string {
  if (ageDays < 30) return isDark ? "#2563EB" : "#3B82F6"; // Active
  if (ageDays < 180) return isDark ? "#0891B2" : "#06B6D4"; // Aging
  return isDark ? "#D97706" : "#F59E0B"; // Stale (> 180d)
}

export function ageBucketLabel(ageDays: number): string {
  if (ageDays < 30) return L("Active (<30d)");
  if (ageDays < 180) return L("Aging (30 to 180d)");
  return L("Stale (>180d)");
}
