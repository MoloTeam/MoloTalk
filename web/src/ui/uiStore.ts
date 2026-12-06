import { createStore as createZustandStore } from "zustand/vanilla";

export const THEME_STORAGE_KEY = "molotalk.theme.v1";
export type ThemePreference = "system" | "light" | "dark";

export interface PreviewKey {
  chatId: string;
  messageId: string;
  fileId: string;
}

export interface UiState {
  theme: ThemePreference;
  preview: PreviewKey | null;
}

export interface UiStore {
  getState(): UiState;
  setTheme(theme: ThemePreference): void;
  openPreview(preview: PreviewKey): void;
  closePreview(): void;
  subscribe(listener: () => void): () => void;
}

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === "system" || value === "light" || value === "dark";
}

function browserStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function readStoredTheme(): ThemePreference {
  try {
    const value = browserStorage()?.getItem(THEME_STORAGE_KEY);
    return isThemePreference(value) ? value : "system";
  } catch {
    return "system";
  }
}

export function writeStoredTheme(theme: ThemePreference): void {
  try {
    browserStorage()?.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Выбор остаётся в памяти, даже если браузер запрещает запись.
  }
}

export function createUiStore(): UiStore {
  const store = createZustandStore<UiState>()(() => ({ theme: readStoredTheme(), preview: null }));

  return {
    getState: store.getState,
    setTheme(theme) {
      store.setState({ theme });
      writeStoredTheme(theme);
    },
    openPreview(preview) {
      store.setState({ preview });
    },
    closePreview() {
      store.setState({ preview: null });
    },
    subscribe(listener) {
      return store.subscribe(() => listener());
    },
  };
}
