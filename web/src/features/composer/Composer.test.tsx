import { cleanup, createEvent, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AppProvider } from "../../app/AppProvider";
import { createApp } from "../../app/createApp";
import { emptyHistory } from "../../state/store";
import { Composer } from "./Composer";

function renderComposer() {
  const app = createApp({
    initial: {
      drafts: { chat: { text: "hello" } },
      history: { ...emptyHistory("chat"), status: "ready" },
    },
    socket: { connect: () => () => {} },
  });
  app.start = () => {};
  app.dispose = () => {};
  const send = vi.fn(async () => undefined);
  const addFiles = vi.fn();
  app.messageActions.send = send;
  app.messageActions.addFiles = addFiles;
  render(<AppProvider app={app}><Composer chatId="chat" /></AppProvider>);
  return { send, addFiles };
}

afterEach(cleanup);

describe("Composer", () => {
  it("sends on Enter once, keeps Shift+Enter for a newline and ignores IME confirmation", async () => {
    const { send } = renderComposer();
    const input = screen.getByTestId("composer-input");

    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(send).not.toHaveBeenCalled();
    fireEvent.compositionStart(input);
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    fireEvent.compositionEnd(input);
    expect(send).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(send).toHaveBeenCalledOnce());
  });

  it("uses the same upload path for file selection and drop", () => {
    const { addFiles } = renderComposer();
    const input = screen.getByLabelText("Прикрепить файлы");
    const first = new File(["one"], "one.png", { type: "image/png" });
    fireEvent.change(input, { target: { files: [first] } });
    expect(addFiles).toHaveBeenCalledWith("chat", [first]);

    const second = new File(["two"], "two.png", { type: "image/png" });
    fireEvent.drop(screen.getByTestId("composer"), { dataTransfer: { files: [second], types: ["Files"] } });
    expect(addFiles).toHaveBeenLastCalledWith("chat", [second]);
  });

  it("preserves native drops of text and links in the editor", () => {
    const { addFiles } = renderComposer();
    const input = screen.getByRole("textbox", { name: "Текст сообщения" });

    const drop = createEvent.drop(input, {
      cancelable: true, dataTransfer: { files: [], types: ["text/plain", "text/uri-list"] },
    });
    fireEvent(input, drop);

    expect(drop.defaultPrevented).toBe(false);
    expect(addFiles).not.toHaveBeenCalled();
  });

  it("shows an indeterminate uploading chip without a percentage", () => {
    const app = createApp({
      initial: {
        drafts: { chat: { text: "", files: [{ key: "f", name: "photo.png", status: "uploading" }] } },
        history: { ...emptyHistory("chat"), status: "ready" },
      },
      socket: { connect: () => () => {} },
    });
    app.start = () => {};
    app.dispose = () => {};
    render(<AppProvider app={app}><Composer chatId="chat" /></AppProvider>);

    expect(screen.getByTestId("draft-file").textContent).toContain("Загрузка…");
    expect(screen.getByTestId("draft-file").textContent).not.toMatch(/%/u);
  });
});
