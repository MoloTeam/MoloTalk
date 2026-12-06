import { act, cleanup, render } from "@testing-library/react";
import { StrictMode, useEffect } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { useShallow } from "zustand/react/shallow";

import { AppProvider, useAppSelector } from "./AppProvider";
import { createApp } from "./createApp";

let draftRenders = 0;
let presenceRenders = 0;
let compositeRenders = 0;

function DraftProbe() {
  const text = useAppSelector((state) => state.drafts.chat?.text ?? "");
  useEffect(() => { draftRenders += 1; });
  return <output aria-label="draft">{text}</output>;
}

function PresenceProbe() {
  const presence = useAppSelector((state) => state.presence.peer ?? "offline");
  useEffect(() => { presenceRenders += 1; });
  return <output aria-label="presence">{presence}</output>;
}

function CompositeProbe() {
  const slice = useAppSelector(useShallow((state) => ({
    selectedChatId: state.selectedChatId,
    draft: state.drafts.chat?.text ?? "",
  })));
  useEffect(() => { compositeRenders += 1; });
  return <output aria-label="composite">{slice.selectedChatId}:{slice.draft}</output>;
}

afterEach(cleanup);

describe("selectors", () => {
  it("rerenders only the consumer of the changed value", () => {
    const app = createApp({
      initial: {
        drafts: { chat: { text: "first" } },
        presence: { peer: "offline" },
        selectedChatId: "chat",
      },
      socket: { connect: () => () => {} },
    });
    // The provider lifecycle would start real timers and session work here.
    app.start = () => {};
    app.dispose = () => {};
    render(
      <StrictMode>
        <AppProvider app={app}>
          <DraftProbe />
          <PresenceProbe />
          <CompositeProbe />
        </AppProvider>
      </StrictMode>,
    );
    draftRenders = 0;
    presenceRenders = 0;
    compositeRenders = 0;

    act(() => {
      app.store.update((state) => ({ drafts: { ...state.drafts, chat: { text: "second" } } }));
    });

    expect(draftRenders).toBe(1);
    expect(presenceRenders).toBe(0);
    expect(compositeRenders).toBe(1);

    act(() => {
      app.store.update({ presence: { peer: "online" } });
    });

    expect(draftRenders).toBe(1);
    expect(presenceRenders).toBe(1);
  });

  it("keeps a shallow composite slice stable for an unrelated update", () => {
    const app = createApp({
      initial: { drafts: { chat: { text: "steady" } }, selectedChatId: "chat" },
      socket: { connect: () => () => {} },
    });
    app.start = () => {};
    app.dispose = () => {};
    render(
      <AppProvider app={app}>
        <CompositeProbe />
      </AppProvider>,
    );
    compositeRenders = 0;

    act(() => {
      app.store.update({ unreadCounts: { other: 3 } });
    });
    expect(compositeRenders).toBe(0);

    act(() => {
      app.store.update({ selectedChatId: "other" });
    });
    expect(compositeRenders).toBe(1);
  });
});
