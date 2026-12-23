import type { CleanupTarget, SafetyTier, ToastMessage } from "../types";
import { callNative } from "./api";
import { L } from "./i18n";

type Notify = (tone: ToastMessage["tone"], title: string, detail?: string) => void;

interface ExportResult {
  ok: boolean;
  cancelled?: boolean;
  path?: string;
  error?: string;
}

// Reports are written by Python through the Windows save dialog. The app window blocks browser
// downloads, and the scanner knows every file while the page only holds the largest ones.
async function save(request: Promise<ExportResult>, notify: Notify): Promise<void> {
  try {
    const res = await request;
    if (res.ok) notify("success", L("Report saved"), res.path);
    else if (!res.cancelled) notify("error", L("Could not save the report"), res.error);
  } catch (err) {
    notify("error", L("Could not save the report"), err instanceof Error ? err.message : String(err));
  }
}

export function exportScanReport(format: "csv" | "json", notify: Notify): Promise<void> {
  return save(callNative<ExportResult>("export_scan_report", format), notify);
}

const RISK: Record<SafetyTier, string> = { safe: "safe", review: "caution", protected: "critical" };

export function exportCleanupPreview(
  targets: CleanupTarget[],
  mode: "recycle" | "permanent",
  notify: Notify
): Promise<void> {
  const items = targets.map((item) => ({
    path: item.path,
    label: item.label,
    size_bytes: item.sizeBytes,
    contents_only: Boolean(item.contentsOnly),
    risk_level: RISK[item.safety],
    risk_reason: item.reason || "",
  }));
  return save(callNative<ExportResult>("export_cleanup_preview", items, mode, "csv"), notify);
}
