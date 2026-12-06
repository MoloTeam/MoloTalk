import { afterEach, describe, expect, it, vi } from "vitest";

import { createLongPress } from "./longPress";

const point = (overrides: Partial<{ pointerId: number; pointerType: string; isPrimary: boolean; clientX: number; clientY: number }> = {}) => ({
  pointerId: 1, pointerType: "touch", isPrimary: true, clientX: 10, clientY: 10, ...overrides,
});

afterEach(() => vi.useRealTimers());

describe("long press", () => {
  it("opens after 500 ms and not before", () => {
    vi.useFakeTimers();
    const open = vi.fn();
    const gesture = createLongPress({ onLongPress: open });
    gesture.pointerDown(point());
    vi.advanceTimersByTime(499);
    expect(open).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(open).toHaveBeenCalledOnce();
  });

  it("cancels on more than 10 px of movement", () => {
    vi.useFakeTimers();
    const open = vi.fn();
    const gesture = createLongPress({ onLongPress: open });
    gesture.pointerDown(point());
    gesture.pointerMove(point({ clientX: 21, clientY: 10 }));
    vi.advanceTimersByTime(500);
    expect(open).not.toHaveBeenCalled();
  });

  it("cancels on scroll, release and pointer cancel", () => {
    vi.useFakeTimers();
    const open = vi.fn();
    const scroll = createLongPress({ onLongPress: open });
    scroll.pointerDown(point());
    scroll.cancel();
    vi.advanceTimersByTime(500);
    expect(open).not.toHaveBeenCalled();

    const release = createLongPress({ onLongPress: open });
    release.pointerDown(point({ pointerId: 2 }));
    release.pointerUp(point({ pointerId: 2 }));
    vi.advanceTimersByTime(500);
    expect(open).not.toHaveBeenCalled();

    const cancel = createLongPress({ onLongPress: open });
    cancel.pointerDown(point({ pointerId: 3 }));
    cancel.cancel();
    vi.advanceTimersByTime(500);
    expect(open).not.toHaveBeenCalled();
  });

  it("ignores mouse and non-primary pointers", () => {
    vi.useFakeTimers();
    const open = vi.fn();
    const gesture = createLongPress({ onLongPress: open });
    gesture.pointerDown(point({ pointerType: "mouse" }));
    gesture.pointerDown(point({ isPrimary: false }));
    vi.advanceTimersByTime(500);
    expect(open).not.toHaveBeenCalled();
  });

  it("cancels a pending hold when another finger touches the screen", () => {
    vi.useFakeTimers();
    const open = vi.fn();
    const gesture = createLongPress({ onLongPress: open });
    gesture.pointerDown(point());
    vi.advanceTimersByTime(250);
    gesture.pointerDown(point({ pointerId: 2, isPrimary: false }));
    vi.advanceTimersByTime(500);
    expect(open).not.toHaveBeenCalled();
    expect(gesture.active()).toBe(false);
  });
});
