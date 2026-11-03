import { useEffect } from "react";
/** Trap keyboard focus in the topmost modal and return it to its trigger. */
export function useModalFocus() {
  useEffect(() => {
    const trigger =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const trap = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const modal = [
        ...document.querySelectorAll<HTMLElement>('[aria-modal="true"]'),
      ].at(-1);
      if (!modal) return;
      const elements = [
        ...modal.querySelectorAll<HTMLElement>(
          'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), summary, [tabindex="0"]',
        ),
      ].filter((el) => el.getClientRects().length);
      const first = elements[0],
        last = elements.at(-1);
      if (
        e.shiftKey &&
        (document.activeElement === first ||
          !modal.contains(document.activeElement))
      ) {
        e.preventDefault();
        last?.focus();
      } else if (
        !e.shiftKey &&
        (document.activeElement === last ||
          !modal.contains(document.activeElement))
      ) {
        e.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener("keydown", trap);
    const original = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", trap);
      document.body.style.overflow = original;
      trigger?.focus();
    };
  }, []);
}
