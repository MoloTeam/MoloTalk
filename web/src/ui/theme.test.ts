import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { applyDocumentTheme, bindDocumentTheme, resolveTheme, THEME_COLORS } from "./theme";
import { createUiStore, THEME_STORAGE_KEY } from "./uiStore";
import { createApp } from "../app/createApp";

function cssColor(hex: string): string {
  const value = hex.replace("#", "");
  return `rgb(${Number.parseInt(value.slice(0, 2), 16)}, ${Number.parseInt(value.slice(2, 4), 16)}, ${Number.parseInt(value.slice(4, 6), 16)})`;
}

function media(matches: boolean) {
  const listeners = new Set<() => void>();
  const query = {
    matches,
    addEventListener: vi.fn((_type: string, listener: () => void) => { listeners.add(listener); }),
    removeEventListener: vi.fn((_type: string, listener: () => void) => { listeners.delete(listener); }),
    setMatches(next: boolean) {
      query.matches = next;
      listeners.forEach((listener) => listener());
    },
    listenerCount: () => listeners.size,
  };
  return query as MediaQueryList & typeof query;
}

function resetDocument() {
  document.documentElement.className = "";
  document.documentElement.removeAttribute("style");
  document.body.removeAttribute("style");
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement("meta");
    meta.name = "theme-color";
    document.head.append(meta);
  }
  meta.content = THEME_COLORS.light;
  localStorage.clear();
}

function inlineThemeScript() {
  const html = readFileSync(resolve(process.cwd(), "index.html"), "utf8");
  const head = html.match(/<head>([\s\S]*?)<\/head>/u)?.[1];
  const match = head?.match(/<script>\s*([\s\S]*?)<\/script>/u);
  if (!match) throw new Error("inline theme script is missing");
  return match[1];
}

beforeEach(() => {
  resetDocument();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetDocument();
});

describe("ui store", () => {
  it("reads a saved preference and keeps instances independent", () => {
    localStorage.setItem(THEME_STORAGE_KEY, "dark");
    const first = createUiStore();
    const second = createUiStore();

    first.setTheme("light");

    expect(first.getState().theme).toBe("light");
    expect(second.getState().theme).toBe("dark");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
  });

  it("falls back to system for an invalid value and a blocked read", () => {
    localStorage.setItem(THEME_STORAGE_KEY, "sepia");
    expect(createUiStore().getState().theme).toBe("system");

    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(createUiStore().getState().theme).toBe("system");
  });

  it("keeps the in-memory choice when storage writes are blocked", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const ui = createUiStore();

    expect(() => ui.setTheme("dark")).not.toThrow();
    expect(ui.getState().theme).toBe("dark");
  });

  it("keeps UI preference isolated from the domain snapshot and other apps", () => {
    const app = createApp({ socket: { connect: () => () => {} } });
    const other = createApp({ socket: { connect: () => () => {} } });
    const domain = app.store.getState();

    app.ui.setTheme("dark");
    app.ui.openPreview({ chatId: "chat", messageId: "message", fileId: "file" });

    expect(app.ui.getState()).toMatchObject({
      theme: "dark",
      preview: { chatId: "chat", messageId: "message", fileId: "file" },
    });
    expect(other.ui.getState().theme).toBe("system");
    expect(other.ui.getState().preview).toBeNull();
    expect(app.store.getState()).toBe(domain);

    app.ui.closePreview();
    expect(app.ui.getState().preview).toBeNull();
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
  });
});

describe("theme document binding", () => {
  it("resolves explicit and system preferences, including missing matchMedia", () => {
    expect(resolveTheme("light", media(false))).toBe("light");
    expect(resolveTheme("dark", media(true))).toBe("dark");
    expect(resolveTheme("system", media(true))).toBe("light");
    expect(resolveTheme("system", media(false))).toBe("dark");
    expect(resolveTheme("system", null)).toBe("dark");
  });

  it("applies the class, background and theme-color", () => {
    applyDocumentTheme("dark", media(false));

    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.style.backgroundColor).toBe(cssColor(THEME_COLORS.dark));
    expect(document.body.style.backgroundColor).toBe("");
    expect(document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content)
      .toBe(THEME_COLORS.dark);

    applyDocumentTheme("light", media(true));

    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(document.documentElement.style.backgroundColor).toBe(cssColor(THEME_COLORS.light));
    expect(document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content)
      .toBe(THEME_COLORS.light);
  });

  it("reacts to system changes and preference changes, then cleans up", () => {
    const query = media(true);
    vi.stubGlobal("matchMedia", vi.fn(() => query));
    const ui = createUiStore();
    const unbind = bindDocumentTheme(ui);

    expect(document.documentElement.classList.contains("dark")).toBe(false);

    query.setMatches(false);
    expect(document.documentElement.classList.contains("dark")).toBe(true);

    ui.setTheme("light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);

    ui.setTheme("system");
    expect(document.documentElement.classList.contains("dark")).toBe(true);

    unbind();
    expect(query.listenerCount()).toBe(0);
  });

  it("executes the pre-mount HTML script with the same result as runtime", () => {
    const script = inlineThemeScript();
    localStorage.setItem(THEME_STORAGE_KEY, "dark");
    vi.stubGlobal("matchMedia", vi.fn(() => media(true)));

    const earlyDocument = document.implementation.createHTMLDocument();
    earlyDocument.head.append(document.querySelector('meta[name="theme-color"]')!.cloneNode());
    earlyDocument.body.remove();
    new Function("document", script)(earlyDocument);

    expect(earlyDocument.documentElement.classList.contains("dark")).toBe(true);
    expect(earlyDocument.documentElement.style.backgroundColor).toBe(cssColor(THEME_COLORS.dark));
    expect(earlyDocument.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content)
      .toBe(THEME_COLORS.dark);

    resetDocument();
    localStorage.removeItem(THEME_STORAGE_KEY);
    vi.stubGlobal("matchMedia", undefined);
    new Function(script)();

    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.style.backgroundColor).toBe(cssColor(THEME_COLORS.dark));
  });
});
