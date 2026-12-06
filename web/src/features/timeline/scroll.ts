import type { ChatMessage } from "../../state/store";

export const TAIL_THRESHOLD = 48;

export function distanceFromTail(element: Pick<HTMLElement, "scrollTop" | "scrollHeight" | "clientHeight">): number {
  return Math.max(0, element.scrollHeight - element.clientHeight - element.scrollTop);
}

export function isAtTail(element: Pick<HTMLElement, "scrollTop" | "scrollHeight" | "clientHeight">): boolean {
  return distanceFromTail(element) <= TAIL_THRESHOLD;
}

export function visibleRowOffsets(viewport: HTMLElement): Map<string, number> {
  const { top, bottom } = viewport.getBoundingClientRect();
  const offsets = new Map<string, number>();
  for (const row of viewport.querySelectorAll<HTMLElement>("[data-message-id]")) {
    const id = row.dataset.messageId;
    if (!id) continue;
    const bounds = row.getBoundingClientRect();
    if (bounds.top >= bottom) break;
    if (bounds.bottom > top) offsets.set(id, bounds.top - top);
  }
  return offsets;
}

export function restoreRowOffset(viewport: HTMLElement, offsets: ReadonlyMap<string, number>) {
  for (const row of viewport.querySelectorAll<HTMLElement>("[data-message-id]")) {
    const offset = offsets.get(row.dataset.messageId ?? "");
    if (offset === undefined) continue;
    const currentOffset = row.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
    viewport.scrollTop += currentOffset - offset;
    return;
  }
}

export function newMessageIds(known: Set<string>, items: ChatMessage[]): string[] {
  return items.filter((item) => !item.deleted && !known.has(item.id)).map((item) => item.id);
}
