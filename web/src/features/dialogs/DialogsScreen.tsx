import { useEffect } from "react";
import { Link, useMatch, useNavigate } from "react-router-dom";
import { Plus, Search } from "lucide-react";
import { useShallow } from "zustand/react/shallow";

import { useAppActions, useAppSelector, useDialogActions } from "../../app/AppProvider";
import { PresenceLabel } from "./PresenceLabel";
import { CreateGroup } from "./GroupControls";
import { Avatar } from "../access/Avatar";
import { Badge, Button, Input, Skeleton, cn } from "../../ui/primitives";

export function DialogsScreen() {
  const match = useMatch("/chats/:chatId");
  const activeChatId = match?.params.chatId ?? null;
  const {
    chats, dialogList, dialogSearch, directChatStatus, dialogVersion,
  } = useAppSelector(useShallow((state) => ({
    chats: state.chats,
    dialogList: state.dialogList,
    dialogSearch: state.dialogSearch,
    directChatStatus: state.directChatStatus,
    dialogVersion: state.dialogVersion,
  })));
  const actions = useAppActions();
  const dialogActions = useDialogActions();
  const navigate = useNavigate();

  useEffect(() => {
    const stop = dialogActions.observeDialogs();
    void dialogActions.loadDialogs();
    return stop;
  }, [dialogActions, dialogVersion]);

  async function openDirectChat(peerId: string) {
    const chatId = await dialogActions.openDirectChat(peerId);
    if (chatId) navigate(`/chats/${chatId}`);
  }

  const signedOut = dialogList.status === "unauthenticated";
  const loading = dialogList.status === "loading";

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="dialogs-panel">
      <div className="flex min-h-14 shrink-0 items-center justify-between gap-2 border-b border-border px-4">
        <h2 className="text-base font-semibold">Диалоги</h2>
        <CreateGroup />
      </div>

      {signedOut ? (
        <p role="status" className="p-4 text-sm text-muted">Войдите, чтобы увидеть диалоги.</p>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="border-b border-border p-3">
            <label className="relative block">
              <span className="sr-only">Найти собеседника</span>
              <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle" />
              <Input
                type="search"
                maxLength={100}
                value={dialogSearch.query}
                placeholder="Найти собеседника"
                aria-label="Найти собеседника"
                className="pl-9"
                onChange={(event) => void dialogActions.searchDialogUsers(event.target.value)}
              />
            </label>
            {dialogSearch.status === "loading" && <p role="status" className="mt-2 text-sm text-muted">Поиск…</p>}
            {dialogSearch.status === "ready" && dialogSearch.users.length === 0 && (
              <p className="mt-2 text-sm text-muted">Никого не нашли.</p>
            )}
            {dialogSearch.status === "error" && (
              <p role="alert" className="mt-2 text-sm text-error">
                Не удалось найти пользователей.{" "}
                <Button compact variant="secondary" onClick={() => void dialogActions.searchDialogUsers(dialogSearch.query)}>
                  Повторить поиск
                </Button>
              </p>
            )}
            {dialogSearch.status === "unauthenticated" && (
              <p role="status" className="mt-2 text-sm text-muted">Войдите, чтобы искать собеседника.</p>
            )}
            {dialogSearch.users.length > 0 && (
              <section className="mt-3" aria-label="Результаты поиска">
                <ul aria-label="Результаты поиска" className="space-y-1">
                  {dialogSearch.users.map((user) => (
                    <li key={user.id}>
                      <button
                        type="button"
                        className="flex min-h-11 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-hover disabled:opacity-50"
                        disabled={directChatStatus === "loading"}
                        onClick={() => void openDirectChat(user.id)}
                      >
                        <Avatar id={user.avatarAttachmentId} name={user.displayName} size="sm" />
                        <span className="min-w-0 truncate">{user.displayName}{user.username ? ` (@${user.username})` : ""}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {(directChatStatus === "error" || directChatStatus === "not_found") && (
              <p role="alert" className="mt-2 text-sm text-error">Не удалось создать диалог. Выбери собеседника ещё раз.</p>
            )}
            {directChatStatus === "unauthenticated" && (
              <p role="status" className="mt-2 text-sm text-muted">Войдите, чтобы создать диалог.</p>
            )}
          </div>

          <div className="p-2">
            {loading && chats.length === 0 ? (
              <div aria-hidden="true" className="space-y-2 p-2" data-testid="dialog-skeletons">
                {[0, 1, 2].map((item) => (
                  <div key={item} className="flex items-center gap-3 rounded-md p-2">
                    <Skeleton className="size-10 rounded-full" />
                    <div className="flex-1 space-y-2">
                      <Skeleton className="h-3 w-1/2" />
                      <Skeleton className="h-2.5 w-1/3" />
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
            {loading && chats.length === 0 ? <p role="status" className="px-2 text-sm text-muted">Загрузка списка…</p> : null}
            {dialogList.status === "error" && (
              <p role="alert" className="p-2 text-sm text-error">
                Не удалось загрузить диалоги.{" "}
                <Button compact variant="secondary" onClick={() => void dialogActions.loadDialogs(Boolean(dialogList.cursor))}>
                  Повторить загрузку
                </Button>
              </p>
            )}
            {dialogList.status === "ready" && chats.length === 0 && (
              <p className="p-2 text-sm text-muted">Диалогов пока нет.</p>
            )}
            {chats.length > 0 && (
              <ul aria-label="Список диалогов" className="space-y-0.5">
                {chats.map((chat) => {
                  const active = chat.id === activeChatId;
                  return (
                    <li
                      key={chat.id}
                      className={cn("rounded-md", active ? "bg-hover" : "hover:bg-hover/70")}
                    >
                      <div className="flex items-center gap-2 p-1">
                        <Link
                          to={`/chats/${chat.id}`}
                          onClick={() => actions.selectChat(chat.id)}
                          aria-current={active ? "page" : undefined}
                          aria-label={chat.title}
                          className="flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-md px-2 py-1"
                          data-testid="dialog-row"
                        >
                          <DialogAvatar chat={chat} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">{chat.title}</span>
                          </span>
                        </Link>
                        {chat.peerId ? <PresenceLabel userId={chat.peerId} testId="dialog-presence" /> : null}
                        <UnreadCount chatId={chat.id} fallback={chat.unreadCount} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            {dialogList.cursor && dialogList.status !== "error" && (
              <Button
                compact
                variant="secondary"
                className="mt-2 w-full"
                disabled={loading}
                onClick={() => void dialogActions.loadDialogs(true)}
              >
                <Plus aria-hidden="true" className="size-4" /> Загрузить ещё
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function UnreadCount({ chatId, fallback = 0 }: { chatId: string; fallback?: number }) {
  const count = useAppSelector((state) => state.unreadCounts[chatId] ?? fallback);
  return <Badge count={count} />;
}

function DialogAvatar({ chat }: { chat: import("../../state/store").ChatSummary }) {
  const presence = useAppSelector((state) => chat.peerId ? state.presence[chat.peerId] : undefined);
  return <Avatar id={chat.avatarAttachmentId} name={chat.title} size="md" presence={presence} testId="dialog-avatar" />;
}
