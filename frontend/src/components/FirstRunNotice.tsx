import React, { useState } from "react";
import { Modal } from "./Modal";
import { tk } from "../lib/i18n";

/** One-time notice: what DriveSweep does, its limits, and an opt-in for update checks. */
export const FirstRunNotice: React.FC<{ onAccept: (checkUpdates: boolean) => void }> = ({ onAccept }) => {
  const [updates, setUpdates] = useState(false);
  const point = (bold: string, text: string) => (
    <li>
      <strong className="text-slate-900 dark:text-slate-100">{tk(bold)}</strong> {tk(text)}
    </li>
  );
  return (
    <Modal
      title={tk("fr_title", "Before you start")}
      actions={
        <button
          type="button"
          onClick={() => onAccept(updates)}
          className="px-4 py-1.5 text-sm font-semibold rounded text-white bg-blue-600 hover:bg-blue-700"
        >
          {tk("fr_ok", "I Understand")}
        </button>
      }
    >
      <p>{tk("fr_intro")}</p>
      <ul className="list-disc pl-5 space-y-1.5">
        {point("fr_backup_b", "fr_backup")}
        {point("fr_recycle_b", "fr_recycle")}
        {point("fr_protect_b", "fr_protect")}
        {point("fr_local_b", "fr_local")}
      </ul>
      <label className="flex items-start gap-2 pt-1">
        <input type="checkbox" className="mt-1" checked={updates} onChange={(e) => setUpdates(e.target.checked)} />
        <span>{tk("fr_updates_opt")}</span>
      </label>
      <p className="text-xs text-slate-600 dark:text-slate-400">{tk("fr_affiliation")}</p>
    </Modal>
  );
};
