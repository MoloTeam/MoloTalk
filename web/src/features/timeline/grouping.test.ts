import { describe, expect, it } from "vitest";

import type { ChatMessage } from "../../state/store";
import { groupMessages } from "./grouping";

function message(id: string, createdAt: number, authorId = "a", deleted = false): ChatMessage {
  return {
    id, chatId: "chat", clientId: id, authorId, authorName: authorId,
    revision: 1, text: id, deleted, createdAt,
  };
}

describe("groupMessages", () => {
  it("splits runs at midnight in the requested timezone", () => {
    const before = Date.parse("2026-12-06T20:30:00Z"); // 23:30 MSK
    const after = Date.parse("2026-12-06T21:30:00Z"); // 00:30 MSK next day
    const rows = groupMessages([message("a", before, "alice"), message("b", after, "alice")], {
      viewerId: "me", chatKind: "group", timeZone: "Europe/Moscow", now: after,
    });

    expect(rows.map((row) => row.kind)).toEqual(["day", "message", "day", "message"]);
    expect(rows[0].kind === "day" && rows[0].label).toBe("Вчера");
    expect(rows[2].kind === "day" && rows[2].label).toBe("Сегодня");
    expect(rows[1].kind === "message" && rows[1].firstInRun).toBe(true);
    expect(rows[3].kind === "message" && rows[3].firstInRun).toBe(true);
  });

  it("keeps chronological order and marks author runs and only the last tail", () => {
    const base = Date.parse("2026-12-06T10:00:00Z");
    const rows = groupMessages([
      message("a", base, "alice"), message("b", base + 1, "alice"),
      message("c", base + 2, "bob"), message("d", base + 3, "bob"),
    ], { viewerId: "me", chatKind: "group", timeZone: "UTC", now: base });

    const messages = rows.filter((row) => row.kind === "message");
    expect(messages.map((row) => row.key)).toEqual(["a", "b", "c", "d"]);
    expect(messages[0]).toMatchObject({ firstInRun: true, lastInRun: false, showAuthor: true });
    expect(messages[1]).toMatchObject({ firstInRun: false, lastInRun: true, showAuthor: false });
    expect(messages[2]).toMatchObject({ firstInRun: true, lastInRun: false, showAuthor: true });
    expect(messages[3]).toMatchObject({ firstInRun: false, lastInRun: true });
  });

  it("hides deleted messages and omits author names in a direct dialog", () => {
    const base = Date.parse("2026-12-06T10:00:00Z");
    const rows = groupMessages([
      message("a", base, "other"), message("gone", base + 1, "other", true),
      message("b", base + 2, "other"),
    ], { viewerId: "me", chatKind: "direct", timeZone: "UTC", now: base });

    expect(rows.filter((row) => row.kind === "message").map((row) => row.key)).toEqual(["a", "b"]);
    expect(rows.filter((row) => row.kind === "message").every((row) => row.kind === "message" && !row.showAuthor)).toBe(true);
  });
});
