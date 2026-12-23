import React, { useId, useRef } from "react";
import { useDialog } from "../lib/useDialog";

interface ModalProps {
  title: string;
  children: React.ReactNode;
  /** Buttons, last one is the main action. */
  actions: React.ReactNode;
  /** Escape and the backdrop call this. Leave it out for a dialog that must be answered. */
  onDismiss?: () => void;
  tone?: "default" | "danger";
}

/**
 * An accessible dialog: announced by its title, Tab stays inside it, Escape closes it when it
 * may be dismissed, and focus goes back to whatever opened it.
 */
export const Modal: React.FC<ModalProps> = ({ title, children, actions, onDismiss, tone = "default" }) => {
  const titleId = useId();
  const boxRef = useRef<HTMLDivElement>(null);
  useDialog(boxRef, onDismiss);

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-950/60" aria-hidden="true" onClick={onDismiss} />
      <div
        ref={boxRef}
        role={tone === "danger" ? "alertdialog" : "dialog"}
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="relative w-full max-w-lg rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] shadow-xl focus:outline-none max-h-full flex flex-col"
      >
        <div className="px-5 pt-4 pb-2">
          <h2 id={titleId} className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {title}
          </h2>
        </div>
        <div className="px-5 pb-4 text-sm text-slate-700 dark:text-slate-300 space-y-2 overflow-y-auto">{children}</div>
        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap justify-end gap-2">
          {actions}
        </div>
      </div>
    </div>
  );
};

export interface ConfirmRequest {
  title: string;
  body: React.ReactNode;
  confirmLabel: string;
  tone?: "default" | "danger";
}

export const ConfirmDialog: React.FC<{
  request: ConfirmRequest;
  cancelLabel: string;
  onAnswer: (ok: boolean) => void;
}> = ({ request, cancelLabel, onAnswer }) => (
  <Modal
    title={request.title}
    tone={request.tone}
    onDismiss={() => onAnswer(false)}
    actions={
      <>
        <button
          type="button"
          // A dangerous action must be chosen on purpose, so Enter alone cancels.
          data-autofocus={request.tone === "danger" ? "" : undefined}
          onClick={() => onAnswer(false)}
          className="px-3 py-1.5 text-sm font-medium rounded border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200"
        >
          {cancelLabel}
        </button>
        <button
          type="button"
          onClick={() => onAnswer(true)}
          className={`px-4 py-1.5 text-sm font-semibold rounded text-white ${
            request.tone === "danger" ? "bg-rose-600 hover:bg-rose-700" : "bg-blue-600 hover:bg-blue-700"
          }`}
        >
          {request.confirmLabel}
        </button>
      </>
    }
  >
    {request.body}
  </Modal>
);
