import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { AppProvider } from "../../app/AppProvider";
import { createApp } from "../../app/createApp";
import { emptyHistory, type ChatMessage } from "../../state/store";
import { deferred } from "../../sync/test/authFixtures";
import { Timeline } from "./Timeline";

const message = (id: string): ChatMessage => ({
  id, chatId: "chat", clientId: id, authorId: "author", authorName: "Автор",
  text: id, revision: 1, deleted: false, createdAt: 10,
});

function createTestApp(items: ChatMessage[]) {
  const app = createApp({
    initial: {
      history: { ...emptyHistory("chat"), status: "ready", items, hasEarlier: true },
    },
    socket: { connect: () => () => {} },
  });
  app.start = () => {};
  app.dispose = () => {};
  return app;
}

function renderTimeline(app: ReturnType<typeof createTestApp>) {
  render(<AppProvider app={app}><Timeline chatId="chat" /></AppProvider>);
  return screen.getByTestId("message-scroll");
}

function setViewportGeometry(scroller: HTMLElement) {
  Object.defineProperties(scroller, {
    clientHeight: { value: 100 },
    scrollHeight: { value: 500 },
  });
  scroller.getBoundingClientRect = () => new DOMRect(0, 0, 200, 100);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("requests an earlier page near the top and waits for a pending page", () => {
  const app = createTestApp([message("row")]);
  const loadEarlier = vi.fn(async () => {
    app.store.update((state) => ({ history: { ...state.history, paging: true } }));
  });
  app.messageActions.loadEarlier = loadEarlier;
  const scroller = renderTimeline(app);
  setViewportGeometry(scroller);

  scroller.scrollTop = 48;
  fireEvent.scroll(scroller);
  expect(loadEarlier).not.toHaveBeenCalled();

  scroller.scrollTop = 47;
  fireEvent.scroll(scroller);
  fireEvent.scroll(scroller);
  expect(loadEarlier).toHaveBeenCalledOnce();
});

it("preserves the previous position of the closest surviving visible row", () => {
  const app = createTestApp([message("one"), message("two")]);
  const scroller = renderTimeline(app);
  setViewportGeometry(scroller);
  scroller.scrollTop = 100;
  const [first, second] = screen.getAllByTestId("message-row");
  first.getBoundingClientRect = () => new DOMRect(0, 90 - scroller.scrollTop, 180, 40);
  let removed = false;
  second.getBoundingClientRect = () => new DOMRect(0, (removed ? 90 : 130) - scroller.scrollTop, 180, 40);
  fireEvent.scroll(scroller);
  const top = second.getBoundingClientRect().top;

  removed = true;
  act(() => app.store.update((state) => ({ history: { ...state.history, items: [message("two")] } })));

  expect(second.getBoundingClientRect().top).toBe(top);
});

it.each(["close", "revocation"] as const)("cancels a download on %s and ignores its late result", async (ending) => {
  const revoke = vi.fn();
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL() { return "blob:test-image"; }
    static revokeObjectURL = revoke;
  });
  const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  const download = deferred<Blob>();
  let downloadSignal: AbortSignal | undefined;
  let originalReads = 0;
  const app = createTestApp([{
    ...message("image"), attachmentsLinked: true,
    attachments: [{ id: "file", filename: "image.png", contentType: "image/png", sizeBytes: 40, hasThumbnail: true }],
  }]);
  app.messageActions.loadFile = async (_chatId, _messageId, _file, thumbnail, signal) => {
    if (thumbnail) return new Blob();
    originalReads += 1;
    if (originalReads === 1) return new Blob(["original image"], { type: "image/png" });
    downloadSignal = signal;
    return download.promise;
  };
  renderTimeline(app);
  fireEvent.click(await screen.findByRole("button", { name: "Открыть image.png" }));
  const dialog = await screen.findByRole("dialog", { name: "image.png" });
  await within(dialog).findByRole("img");
  expect(originalReads).toBe(1);
  fireEvent.click(within(dialog).getByRole("button", { name: "Скачать" }));
  expect(originalReads).toBe(2);
  expect(downloadSignal?.aborted).toBe(false);

  if (ending === "close") {
    fireEvent.click(within(dialog).getByRole("button", { name: "Закрыть панель" }));
  } else {
    act(() => app.store.update((state) => ({
      history: { ...state.history, items: [{ ...state.history.items[0]!, attachmentsLinked: false }] },
    })));
  }

  expect(screen.queryByRole("dialog", { name: "image.png" })).toBeNull();
  expect(app.ui.getState().preview).toBeNull();
  expect(downloadSignal?.aborted).toBe(true);
  expect(revoke).toHaveBeenCalledWith("blob:test-image");
  await act(async () => download.resolve(new Blob()));
  expect(anchorClick).not.toHaveBeenCalled();
});
