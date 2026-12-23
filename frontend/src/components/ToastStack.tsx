import React, { useEffect, useRef } from "react";
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";
import type { ToastMessage } from "../types";
import { L } from "../lib/i18n";

const TONES = {
  info: { icon: Info, border: "border-slate-200 dark:border-slate-700", color: "text-blue-600 dark:text-blue-400", ms: 5000 },
  success: { icon: CheckCircle2, border: "border-emerald-300 dark:border-emerald-800", color: "text-emerald-700 dark:text-emerald-400", ms: 5000 },
  warning: { icon: AlertTriangle, border: "border-amber-300 dark:border-amber-800", color: "text-amber-700 dark:text-amber-400", ms: 12000 },
  // Errors stay until they are closed, so there is time to read them.
  error: { icon: XCircle, border: "border-rose-300 dark:border-rose-800", color: "text-rose-600 dark:text-rose-400", ms: 0 },
} as const;

const Toast: React.FC<{ toast: ToastMessage; onDismiss: (id: string) => void }> = ({ toast, onDismiss }) => {
  const tone = TONES[toast.tone];
  const Icon = tone.icon;
  const timer = useRef<number | undefined>(undefined);
  const start = () => {
    if (tone.ms) timer.current = window.setTimeout(() => onDismiss(toast.id), tone.ms);
  };
  const stop = () => window.clearTimeout(timer.current);
  useEffect(() => {
    start();
    return stop;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toast.id]);

  return (
    <div
      role={toast.tone === "error" ? "alert" : "status"}
      onMouseEnter={stop}
      onMouseLeave={start}
      onFocus={stop}
      onBlur={start}
      className={`pointer-events-auto flex items-start gap-2.5 border rounded-lg pl-3.5 pr-2 py-2.5 shadow-lg text-xs bg-white dark:bg-[#111827] ${tone.border}`}
    >
      <Icon className={`w-4 h-4 mt-px shrink-0 ${tone.color}`} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <div className="font-semibold text-slate-900 dark:text-slate-100 break-words">{toast.title}</div>
        {toast.detail && (
          <div className="text-slate-600 dark:text-slate-400 mt-0.5 line-clamp-4 break-words" title={toast.detail}>
            {toast.detail}
          </div>
        )}
      </div>
      <button
        type="button"
        onClick={() => onDismiss(toast.id)}
        className="p-1 rounded shrink-0 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
        aria-label={L("Dismiss message")}
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};

export const ToastStack: React.FC<{ toasts: ToastMessage[]; onDismiss: (id: string) => void }> = ({ toasts, onDismiss }) => (
  <div className="fixed bottom-[calc(5.5rem+var(--ds-bar,0rem))] right-4 left-4 sm:left-auto z-[90] flex flex-col gap-2 sm:w-96 pointer-events-none">
    {toasts.map((toast) => (
      <Toast key={toast.id} toast={toast} onDismiss={onDismiss} />
    ))}
  </div>
);
