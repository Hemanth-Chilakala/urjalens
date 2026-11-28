import { useSyncExternalStore } from "react";
/** True while the media query matches; updates on resize. */
export function useMediaQuery(query: string) {
  return useSyncExternalStore(
    (notify) => {
      const m = window.matchMedia(query);
      m.addEventListener("change", notify);
      return () => m.removeEventListener("change", notify);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}
export const PHONE = "(max-width: 760px)";
