import type { ChatMessage } from "../../state/store";

export const TAIL_THRESHOLD = 48;

export function distanceFromTail(element: Pick<HTMLElement, "scrollTop" | "scrollHeight" | "clientHeight">): number {
  return Math.max(0, element.scrollHeight - element.clientHeight - element.scrollTop);
}

export function isAtTail(element: Pick<HTMLElement, "scrollTop" | "scrollHeight" | "clientHeight">): boolean {
  return distanceFromTail(element) <= TAIL_THRESHOLD;
}

export function firstVisibleRow(
  rows: ArrayLike<HTMLElement>,
  viewportTop: number,
): { id: string; top: number } | null {
  for (const row of Array.from(rows)) {
    const id = row.dataset.messageId;
    if (!id) continue;
    const bounds = row.getBoundingClientRect();
    if (bounds.bottom > viewportTop) return { id, top: bounds.top };
  }
  return null;
}

export function newMessageIds(known: Set<string>, items: ChatMessage[]): string[] {
  return items.filter((item) => !item.deleted && !known.has(item.id)).map((item) => item.id);
}
