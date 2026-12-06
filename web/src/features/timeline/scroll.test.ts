import { describe, expect, it } from "vitest";

import type { ChatMessage } from "../../state/store";
import { distanceFromTail, isAtTail, newMessageIds, TAIL_THRESHOLD } from "./scroll";

describe("history tail", () => {
  it.each([
    [47, true],
    [48, true],
    [49, false],
  ])("treats %i px from the bottom as tail=%s", (distance, expected) => {
    const geometry = { scrollTop: 0, scrollHeight: 200 + distance, clientHeight: 200 };
    expect(distanceFromTail(geometry)).toBe(distance);
    expect(isAtTail(geometry)).toBe(expected);
  });

  it("uses the exported threshold", () => {
    expect(TAIL_THRESHOLD).toBe(48);
  });

  it("returns only saved IDs that were not known", () => {
    const base = { chatId: "chat", clientId: "id", authorId: "a", authorName: "A", revision: 1, deleted: false, createdAt: 1 };
    const known = new Set(["a"]);
    expect(newMessageIds(known, [
      { ...base, id: "a" },
      { ...base, id: "b" },
      { ...base, id: "gone", deleted: true },
      { ...base, id: "c" },
    ] as ChatMessage[])).toEqual(["b", "c"]);
  });
});
