import React from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { callNative } from "../lib/api";
import { L } from "../lib/i18n";

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || "Unexpected interface error",
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    const stack = [error?.stack || "", info?.componentStack || ""].filter(Boolean).join("\n");
    callNative("report_ui_error", error?.message || String(error), "ErrorBoundary", stack).catch(
      () => {}
    );
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] dark:bg-[#0B1120] p-6 text-slate-900 dark:text-slate-100">
        <div
          role="alert"
          className="max-w-md w-full border border-rose-200 dark:border-rose-900 rounded-lg bg-white dark:bg-[#111827] p-6 space-y-4 shadow-lg"
        >
          <div className="flex items-center gap-2.5 text-rose-600 dark:text-rose-400">
            <AlertTriangle className="w-5 h-5 shrink-0" />
            <h1 className="text-base font-semibold">{L("Something went wrong")}</h1>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            {L("DriveSweep hit an unexpected display error and saved the details to your local diagnostics log. No files were changed.")}
          </p>
          {this.state.message && (
            <div className="p-2.5 rounded bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono text-[11px] text-slate-600 dark:text-slate-300 break-words">
              {this.state.message}
            </div>
          )}
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded bg-blue-600 text-white hover:bg-blue-700"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {L("Reload Interface")}
            </button>
          </div>
        </div>
      </div>
    );
  }
}
