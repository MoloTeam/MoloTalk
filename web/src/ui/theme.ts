import type { ThemePreference, UiStore } from "./uiStore";

export const THEME_COLORS = {
  light: "#f6f6f7",
  dark: "#121212",
} as const;

type SystemTheme = Pick<MediaQueryList, "matches"> | null;

function systemMedia(): MediaQueryList | null {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return null;
  try {
    return window.matchMedia("(prefers-color-scheme: light)");
  } catch {
    return null;
  }
}

export function resolveTheme(preference: ThemePreference, media: SystemTheme): "light" | "dark" {
  if (preference === "light") return "light";
  if (preference === "dark") return "dark";
  return media?.matches ? "light" : "dark";
}

export function applyDocumentTheme(
  preference: ThemePreference,
  media: SystemTheme = systemMedia(),
): "light" | "dark" {
  const theme = resolveTheme(preference, media);
  const dark = theme === "dark";
  const background = dark ? THEME_COLORS.dark : THEME_COLORS.light;

  if (typeof document !== "undefined") {
    const root = document.documentElement;
    root.classList.toggle("dark", dark);
    root.style.backgroundColor = background;
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (meta) meta.content = background;
  }
  return theme;
}

export function bindDocumentTheme(ui: UiStore): () => void {
  const media = systemMedia();
  const apply = () => {
    applyDocumentTheme(ui.getState().theme, media);
  };
  apply();

  const unsubscribe = ui.subscribe(apply);
  const onSystemChange = () => {
    if (ui.getState().theme === "system") apply();
  };
  media?.addEventListener?.("change", onSystemChange);

  return () => {
    unsubscribe();
    media?.removeEventListener?.("change", onSystemChange);
  };
}
