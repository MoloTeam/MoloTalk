import type { ChatMessage } from "../../state/store";

export type TimelineRow =
  | { kind: "day"; key: string; day: string; label: string }
  | {
    kind: "message";
    key: string;
    item: ChatMessage;
    firstInRun: boolean;
    lastInRun: boolean;
    showAuthor: boolean;
  };

export interface GroupOptions {
  viewerId?: string;
  chatKind: "direct" | "group";
  timeZone?: string;
  now?: number;
  locale?: string;
}

function dayKey(value: number, timeZone: string | undefined): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(value);
}

function dayLabel(value: number, timeZone: string | undefined, now: number, locale: string): string {
  const key = dayKey(value, timeZone);
  const today = dayKey(now, timeZone);
  const yesterday = dayKey(now - 86_400_000, timeZone);
  if (key === today) return "Сегодня";
  if (key === yesterday) return "Вчера";
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    day: "numeric",
    month: "long",
    ...(new Date(value).getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }),
  }).format(value);
}

export function groupMessages(items: ChatMessage[], options: GroupOptions): TimelineRow[] {
  const timeZone = options.timeZone;
  const now = options.now ?? Date.now();
  const locale = options.locale ?? "ru";
  const rows: TimelineRow[] = [];
  let previousDay: string | null = null;
  let previousAuthor: string | null = null;

  for (const item of items) {
    if (item.deleted) continue;
    const day = dayKey(item.createdAt, timeZone);
    if (day !== previousDay) {
      rows.push({ kind: "day", key: `day:${day}`, day, label: dayLabel(item.createdAt, timeZone, now, locale) });
      previousDay = day;
      previousAuthor = null;
    }
    const firstInRun = item.authorId !== previousAuthor;
    const row: Extract<TimelineRow, { kind: "message" }> = {
      kind: "message",
      key: item.id,
      item,
      firstInRun,
      lastInRun: true,
      showAuthor: firstInRun && options.chatKind === "group" && item.authorId !== options.viewerId,
    };
    if (!firstInRun) {
      const prior = rows[rows.length - 1];
      if (prior?.kind === "message") prior.lastInRun = false;
    }
    rows.push(row);
    previousAuthor = item.authorId;
  }
  return rows;
}
