import { useEffect, useRef, type RefObject } from "react";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// Open dialogs, the newest last. Only the newest one reacts to the keyboard.
const openDialogs: object[] = [];

/** True while any dialog or drawer is open, so page shortcuts can stay out of its way. */
export const isDialogOpen = () => openDialogs.length > 0;

/**
 * Keyboard behaviour every dialog and drawer shares: Tab stays inside, Escape closes it when it may
 * be dismissed, and focus goes back to whatever opened it. The control marked data-autofocus gets
 * the focus first, otherwise the first field, otherwise the last button (the main action).
 */
export function useDialog(boxRef: RefObject<HTMLElement | null>, onDismiss?: () => void): void {
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;

  useEffect(() => {
    const token = {};
    openDialogs.push(token);
    const opener = document.activeElement as HTMLElement | null;
    const box = boxRef.current;
    const items = () => Array.from(box?.querySelectorAll<HTMLElement>(FOCUSABLE) || []);
    const wanted =
      box?.querySelector<HTMLElement>("[data-autofocus]") ||
      box?.querySelector<HTMLElement>("input, select, textarea") ||
      items().at(-1) ||
      box;
    wanted?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (openDialogs.at(-1) !== token) return;
      if (e.key === "Escape" && dismissRef.current) {
        e.preventDefault();
        e.stopPropagation();
        dismissRef.current();
        return;
      }
      if (e.key !== "Tab" || !box) return;
      const all = items();
      if (!all.length) return;
      const active = document.activeElement;
      const outside = !box.contains(active);
      if (e.shiftKey && (outside || active === all[0])) {
        e.preventDefault();
        all[all.length - 1].focus();
      } else if (!e.shiftKey && (outside || active === all[all.length - 1])) {
        e.preventDefault();
        all[0].focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      openDialogs.splice(openDialogs.indexOf(token), 1);
      document.removeEventListener("keydown", onKey, true);
      if (opener && document.contains(opener)) opener.focus();
    };
  }, [boxRef]);
}
