import { useSyncExternalStore } from "react";

export const MOBILE_QUERY = "(max-width: 767px)";

function subscribe(listener: () => void) {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  const media = window.matchMedia(MOBILE_QUERY);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

function snapshot() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia(MOBILE_QUERY).matches;
}

export function useMobile(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => false);
}
