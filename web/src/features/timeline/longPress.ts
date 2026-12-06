export const LONG_PRESS_MS = 500;
export const LONG_PRESS_MOVE_PX = 10;

export interface PressPoint {
  pointerId: number;
  pointerType: string;
  isPrimary: boolean;
  clientX: number;
  clientY: number;
}

export interface LongPressOptions {
  delay?: number;
  distance?: number;
  onLongPress(): void;
}

export function createLongPress(options: LongPressOptions) {
  const delay = options.delay ?? LONG_PRESS_MS;
  const distance = options.distance ?? LONG_PRESS_MOVE_PX;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let start: { pointerId: number; x: number; y: number } | undefined;

  function cancel() {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    start = undefined;
  }

  return {
    pointerDown(event: PressPoint) {
      if (event.pointerType !== "touch") return;
      cancel();
      if (!event.isPrimary) return;
      start = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
      timer = setTimeout(() => {
        timer = undefined;
        if (!start) return;
        start = undefined;
        options.onLongPress();
      }, delay);
    },
    pointerMove(event: PressPoint) {
      if (!start || event.pointerId !== start.pointerId) return;
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > distance) cancel();
    },
    pointerUp(event: PressPoint) {
      if (!start || event.pointerId !== start.pointerId) return;
      cancel();
    },
    cancel,
    active: () => start !== undefined,
  };
}
