import React, { useEffect, useState } from "react";
import { BellRing } from "lucide-react";
import { callNative } from "../lib/api";
import { L } from "../lib/i18n";

interface ReminderStatus {
  enabled: boolean;
  auto_clean_safe: boolean;
  frequency: "daily" | "weekly" | "monthly";
  threshold_pct: number;
}

interface Props {
  onSaved: (thresholdPct: number) => void;
  onMessage: (tone: "success" | "warning" | "error", title: string, detail?: string) => void;
}

/**
 * Low-disk reminder and the optional scheduled Safe-items cleanup. Both run from one Windows
 * scheduled task; saving with both switched off removes the task.
 */
export const ReminderSettings: React.FC<Props> = ({ onSaved, onMessage }) => {
  const [loaded, setLoaded] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [autoClean, setAutoClean] = useState(false);
  const [frequency, setFrequency] = useState<ReminderStatus["frequency"]>("weekly");
  const [threshold, setThreshold] = useState("15");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    callNative<ReminderStatus>("get_reminder_status")
      .then((st) => {
        setEnabled(Boolean(st.enabled));
        setAutoClean(Boolean(st.auto_clean_safe));
        setFrequency(st.frequency || "weekly");
        setThreshold(String(st.threshold_pct || 15));
      })
      .catch(() => undefined)
      .finally(() => setLoaded(true));
  }, []);

  const thresholdPct = () => Math.max(5, Math.min(50, Math.round(Number(threshold)) || 15));

  const save = async () => {
    const pct = thresholdPct();
    setThreshold(String(pct));
    setSaving(true);
    try {
      const res = await callNative<{ ok: boolean; error?: string; message?: string }>(
        "configure_disk_reminder",
        enabled,
        frequency,
        pct,
        autoClean
      );
      if (res.ok) {
        onSaved(pct);
        onMessage("success", L("Reminder settings saved"), res.message);
      } else {
        onMessage("warning", L("Reminder settings were not saved"), res.error);
      }
    } catch (err) {
      onMessage("error", L("Reminder settings were not saved"), err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const testAlert = async () => {
    const res = await callNative<{ ok: boolean; error?: string }>("test_low_disk_notification").catch(() => null);
    if (!res?.ok) onMessage("warning", L("Could not show a test notification"), res?.error);
  };

  const fieldClass =
    "px-2.5 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100";

  return (
    <section
      aria-labelledby="reminder-heading"
      className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] divide-y divide-slate-200 dark:divide-slate-800"
    >
      <div className="px-4 py-3 flex items-center gap-2">
        <BellRing className="w-4 h-4 text-blue-500" aria-hidden="true" />
        <h2 id="reminder-heading" className="text-xs font-semibold text-slate-900 dark:text-slate-100">
          {L("Low disk reminder and scheduled cleanup")}
        </h2>
      </div>

      <div className="p-4 space-y-3 text-xs text-slate-700 dark:text-slate-300">
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={enabled}
            disabled={!loaded}
            onChange={(e) => setEnabled(e.target.checked)}
          />
          <span>{L("Warn me when a drive is running low on space")}</span>
        </label>

        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={autoClean}
            disabled={!loaded}
            onChange={(e) => setAutoClean(e.target.checked)}
          />
          <span>
            {L("Also clean Safe items automatically")}
            <span className="block text-slate-600 dark:text-slate-400">
              {L("Only items marked Safe in Quick Clean are moved to the Recycle Bin, so each run can be undone from the Cleanup Log.")}
            </span>
          </span>
        </label>

        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2">
            <span>{L("How often to check")}</span>
            <select
              className={fieldClass}
              value={frequency}
              disabled={!loaded}
              onChange={(e) => setFrequency(e.target.value as ReminderStatus["frequency"])}
            >
              <option value="daily">{L("Daily")}</option>
              <option value="weekly">{L("Weekly")}</option>
              <option value="monthly">{L("Monthly")}</option>
            </select>
          </label>
          <label className="flex items-center gap-2">
            <span>{L("Warn below this % of free space")}</span>
            <input
              type="number"
              min={5}
              max={50}
              className={`${fieldClass} w-16`}
              value={threshold}
              disabled={!loaded}
              onChange={(e) => setThreshold(e.target.value)}
              onBlur={() => setThreshold(String(thresholdPct()))}
            />
          </label>
        </div>

        <div className="flex flex-wrap gap-2 pt-1">
          <button
            type="button"
            onClick={save}
            disabled={!loaded || saving}
            className="px-3 py-1.5 text-xs font-semibold rounded bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-40"
          >
            {saving ? L("Saving...") : L("Save")}
          </button>
          <button
            type="button"
            onClick={testAlert}
            className="px-3 py-1.5 text-xs font-medium rounded border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200"
          >
            {L("Send a Test Notification")}
          </button>
        </div>
      </div>
    </section>
  );
};
