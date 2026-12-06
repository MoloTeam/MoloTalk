import { useEffect, useRef } from "react";
import { Outlet, useMatch } from "react-router-dom";
import { MessageSquare } from "lucide-react";

import { useAppActions } from "./AppProvider";
import { DialogsScreen } from "../features/dialogs/DialogsScreen";
import { cn } from "../ui/primitives";
import { useMobile } from "../ui/useMobile";

export function ChatsLayout() {
  const mobile = useMobile();
  const match = useMatch("/chats/:chatId");
  const activeChatId = match?.params.chatId ?? null;
  const { observeProfile } = useAppActions();
  const list = useRef<HTMLElement>(null);
  const savedScroll = useRef(0);
  const previousChatId = useRef<string | null>(activeChatId);

  useEffect(() => observeProfile(), [observeProfile]);

  useEffect(() => {
    const wasChat = Boolean(previousChatId.current);
    previousChatId.current = activeChatId;
    if (!wasChat || activeChatId) return;
    const frame = requestAnimationFrame(() => {
      if (list.current) list.current.scrollTop = savedScroll.current;
    });
    return () => cancelAnimationFrame(frame);
  }, [activeChatId]);

  return (
    <div
      className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[minmax(280px,340px)_minmax(0,1fr)]"
      data-testid="chats-layout"
      data-mobile={mobile}
    >
      <aside
        ref={list}
        aria-label="Диалоги"
        onScroll={(event) => { savedScroll.current = event.currentTarget.scrollTop; }}
        className={cn(
          "min-h-0 min-w-0 flex-col overflow-y-auto border-border bg-surface",
          "md:flex md:border-r",
          activeChatId ? "hidden" : "flex",
        )}
      >
        <DialogsScreen />
      </aside>
      <section
        className={cn(
          "min-h-0 min-w-0 flex-col",
          activeChatId ? "flex" : "hidden md:flex",
        )}
      >
        <Outlet />
      </section>
    </div>
  );
}

export function ChatPlaceholder() {
  return (
    <div className="grid h-full place-items-center p-6 text-center text-muted">
      <div>
        <MessageSquare aria-hidden="true" className="mx-auto mb-3 size-10 opacity-60" />
        <p className="font-medium text-text">Выберите диалог</p>
        <p className="mt-1 text-sm">Список диалогов остаётся открытым на широком экране.</p>
      </div>
    </div>
  );
}
