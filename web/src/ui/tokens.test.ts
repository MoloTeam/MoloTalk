import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

function variables(block: string): Record<string, string> {
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/giu)]
    .map((match) => [match[1], match[2]]));
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255)
    .map((value) => value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrast(first: string, second: string): number {
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const css = readFileSync(resolve(process.cwd(), "src/index.css"), "utf8");
const light = variables(css.match(/:root\s*\{([^}]+)\}/u)?.[1] ?? "");
const dark = variables(css.match(/html\.dark\s*\{([^}]+)\}/u)?.[1] ?? "");

describe("shell colour tokens", () => {
  it.each([
    ["text on base", light.text, light.base],
    ["text on surface", light.text, light.surface],
    ["muted on surface", light.muted, light.surface],
    ["subtle on surface", light.subtle, light.surface],
    ["accent contrast", light["accent-contrast"], light.accent],
    ["focus on surface", light.focus, light.surface],
    ["error on surface", light.error, light.surface],
    ["border on surface", light.border, light.surface],
  ])("light %s is at least 3:1", (_name, foreground, background) => {
    expect(contrast(foreground, background)).toBeGreaterThanOrEqual(3);
  });

  it.each([
    ["text on base", dark.text, dark.base],
    ["text on surface", dark.text, dark.surface],
    ["muted on surface", dark.muted, dark.surface],
    ["subtle on surface", dark.subtle, dark.surface],
    ["accent contrast", dark["accent-contrast"], dark.accent],
    ["focus on surface", dark.focus, dark.surface],
    ["error on surface", dark.error, dark.surface],
    ["border on surface", dark.border, dark.surface],
  ])("dark %s is at least 3:1", (_name, foreground, background) => {
    expect(contrast(foreground, background)).toBeGreaterThanOrEqual(3);
  });

  it("keeps normal text and muted text at WCAG AA 4.5:1 in both themes", () => {
    for (const tokens of [light, dark]) {
      expect(contrast(tokens.text, tokens.base)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(tokens.text, tokens.surface)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(tokens.muted, tokens.surface)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(tokens.subtle, tokens.surface)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
