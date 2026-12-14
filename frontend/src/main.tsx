import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { callNative } from "./lib/api";
import "./index.css";

window.addEventListener("error", (event) => {
  const msg = event.message || "Unhandled window error";
  const src = event.filename ? `${event.filename}:${event.lineno}:${event.colno}` : "window";
  const stack = event.error?.stack || "";
  callNative("report_ui_error", msg, src, stack).catch(() => {});
});

window.addEventListener("unhandledrejection", (event) => {
  const reason = event.reason;
  const msg = reason instanceof Error ? reason.message : String(reason || "Unhandled promise rejection");
  const stack = reason instanceof Error ? reason.stack || "" : "";
  callNative("report_ui_error", msg, "unhandledrejection", stack).catch(() => {});
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
