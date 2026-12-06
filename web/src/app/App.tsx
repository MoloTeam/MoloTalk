import { useCallback, useEffect, useMemo, useRef } from "react";
import {
  Link, Navigate, NavLink, Outlet, Route, Routes, useLocation, useNavigate, useParams,
} from "react-router-dom";
import { ArrowLeft, Users } from "lucide-react";

import { LoginScreen } from "../features/access/LoginScreen";
import { NotFoundScreen } from "../features/access/NotFoundScreen";
import { ProfileScreen } from "../features/access/ProfileScreen";
import { Composer } from "../features/composer/Composer";
import { UnreadCount } from "../features/dialogs/DialogsScreen";
import { PresenceLabel } from "../features/dialogs/PresenceLabel";
import { Avatar } from "../features/access/Avatar";
import { Timeline } from "../features/timeline/Timeline";
import type { SessionNotice } from "../state/store";
import { AccountMenu } from "../ui/AccountMenu";
import { IconButton } from "../ui/primitives";
import { useAppActions, useAppSelector, useDialogActions, useMessageActions } from "./AppProvider";
import { ChatPlaceholder, ChatsLayout } from "./ChatsLayout";
import { AppErrorBoundary } from "./ErrorBoundary";
import {
  ShellPanelHost, ShellPanelProvider, panelFromState, stateWithoutPanel, useShellPanel, type ShellPanel,
} from "./ShellPanel";

const sessionMessages: Record<SessionNotice, string> = {
  session_expired: "Сеанс завершён. Войдите снова.",
  session_unavailable: "Не удалось восстановить сеанс. Попробуйте ещё раз.",
  logout_failed: "Не удалось завершить сеанс. Попробуйте выйти ещё раз.",
  logout_unconfirmed: "Не удалось подтвердить завершение сеанса. Войдите снова.",
};

function stateObject(state: unknown): Record<string, unknown> {
  return state && typeof state === "object" ? state as Record<string, unknown> : {};
}

function AppLayout() {
  const session = useAppSelector((state) => state.session);
  const sessionNotice = useAppSelector((state) => state.sessionNotice);
  const actions = useAppActions();
  const location = useLocation();
  const navigate = useNavigate();
  const panel = panelFromState(location.state);
  const panelTrigger = useRef<HTMLElement | null>(null);

  const openPanel = useCallback((next: ShellPanel, trigger: HTMLElement) => {
    panelTrigger.current = trigger;
    if (panel === next) return;
    navigate(
      { pathname: location.pathname, search: location.search },
      { state: { ...stateObject(location.state), panel: next } },
    );
  }, [location.pathname, location.search, location.state, navigate, panel]);

  const closePanel = useCallback(() => {
    if (!panel) return;
    if (location.key !== "default") {
      navigate(-1);
    } else {
      navigate(
        { pathname: location.pathname, search: location.search },
        { replace: true, state: stateWithoutPanel(location.state) },
      );
    }
  }, [location.key, location.pathname, location.search, location.state, navigate, panel]);

  useEffect(() => {
    if (panel || !panelTrigger.current) return;
    const trigger = panelTrigger.current;
    panelTrigger.current = null;
    requestAnimationFrame(() => {
      if (trigger.isConnected) trigger.focus();
    });
  }, [panel]);

  const openProfile = (trigger: HTMLElement) => {
    if (location.pathname.startsWith("/chats")) openPanel("profile", trigger);
    else navigate("/profile");
  };

  const chatting = location.pathname.startsWith("/chats");
  return (
    <ShellPanelProvider value={{ panel, openPanel, closePanel }}>
      <div className="safe-area flex h-dvh min-h-0 flex-col overflow-hidden bg-base text-text">
        <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border bg-surface px-3">
          <NavLink to="/chats" className="truncate text-base font-semibold text-text no-underline">MoloTalk</NavLink>
          {session === "authenticated" ? <AccountMenu onProfile={openProfile} /> : null}
        </header>
        <main className={chatting ? "flex min-h-0 flex-1 flex-col overflow-hidden" : "min-h-0 flex-1 overflow-y-auto"}>
          {sessionNotice ? (
            <div className="shrink-0 border-b border-border bg-surface" data-testid="session-banner">
              <p className="m-0 px-4 py-3 text-sm text-error" role="alert">{sessionMessages[sessionNotice]}</p>
              {sessionNotice === "session_unavailable" ? (
                <button type="button" className="mx-4 mb-3 text-sm underline" onClick={() => void actions.loadProfile()}>
                  Повторить
                </button>
              ) : sessionNotice === "session_expired" ? (
                <Link to="/login" className="mx-4 mb-3 inline-block text-sm underline">Войти снова</Link>
              ) : null}
            </div>
          ) : null}
          <Outlet />
        </main>
        <ShellPanelHost panel={panel} onClose={closePanel} />
      </div>
    </ShellPanelProvider>
  );
}

function RequireSession() {
  const session = useAppSelector((state) => state.session);
  if (session === "restoring") {
    return <p role="status" className="p-6 text-muted">Восстанавливаем сеанс…</p>;
  }
  return session === "authenticated" ? <Outlet /> : <Navigate to="/login" replace />;
}

function LoginRoute() {
  const session = useAppSelector((state) => state.session);
  if (session === "restoring") {
    return <p role="status" className="p-6 text-muted">Восстанавливаем сеанс…</p>;
  }
  return session === "authenticated" ? <Navigate to="/chats" replace /> : <LoginScreen />;
}

function ChatScreen() {
  const { chatId } = useParams<{ chatId: string }>();
  const dialogActions = useDialogActions();
  const messageActions = useMessageActions();
  const { openPanel, panel } = useShellPanel();
  const navigate = useNavigate();
  const dialogCard = useAppSelector((state) => state.dialogCard);
  const dialogVersion = useAppSelector((state) => state.dialogVersion);
  const selected = useMemo(
    () => (dialogCard.chat?.id === chatId ? dialogCard.chat : null),
    [dialogCard, chatId],
  );
  const peerPresence = useAppSelector((state) =>
    selected?.peerId ? state.presence[selected.peerId] : undefined);
  const selectedId = selected?.id;

  useEffect(() => {
    if (!chatId) return;
    void dialogActions.loadDialog(chatId);
    return () => dialogActions.closeDialog(chatId);
  }, [chatId, dialogActions, dialogVersion]);

  useEffect(() => {
    if (selectedId) return messageActions.open(selectedId);
  }, [selectedId, messageActions, dialogVersion]);

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-base">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border bg-surface px-2 sm:px-3">
        <IconButton label="Назад к диалогам" className="md:hidden" onClick={() => navigate("/chats", { replace: true })}>
          <ArrowLeft aria-hidden="true" className="size-5" />
        </IconButton>
        {selected ? (
          <>
            <Avatar
              id={selected.avatarAttachmentId}
              name={selected.title}
              size="md"
              presence={selected.kind === "direct" ? peerPresence : undefined}
              testId="chat-avatar"
            />
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-base font-semibold text-text" data-testid="chat-title">{selected.title}</h2>
              {selected.kind === "group" ? (
                <p className="truncate text-xs text-muted">
                  {selected.members?.length ?? 0} участников
                </p>
              ) : selected.peerId ? (
                <PresenceLabel userId={selected.peerId} />
              ) : null}
            </div>
            <UnreadCount chatId={selected.id} fallback={selected.unreadCount} />
            {selected.kind === "group" ? (
              <IconButton
                label="Участники группы"
                aria-expanded={panel === "members"}
                onClick={(event) => openPanel("members", event.currentTarget)}
              >
                <Users aria-hidden="true" className="size-5" />
              </IconButton>
            ) : null}
          </>
        ) : (
          <p className="min-w-0 flex-1 truncate text-sm font-medium">Диалог</p>
        )}
      </header>
      <section className="flex min-h-0 flex-1 flex-col" aria-label="Открытый диалог">
        {selected ? (
          <>
            <Timeline chatId={selected.id} />
            <Composer chatId={selected.id} />
          </>
        ) : dialogCard.status === "not_found" ? (
          <p role="status" className="p-6 text-muted">Диалог недоступен.</p>
        ) : dialogCard.status === "unauthenticated" ? (
          <p role="status" className="p-6 text-muted">Войдите, чтобы открыть диалог.</p>
        ) : dialogCard.status === "error" ? (
          <div className="p-6">
            <p role="alert" className="text-error">Не удалось открыть диалог.</p>
            <button type="button" className="underline" onClick={() => chatId && void dialogActions.loadDialog(chatId)}>
              Повторить открытие
            </button>
          </div>
        ) : <p role="status" className="p-6 text-muted">Загрузка диалога…</p>}
      </section>
    </div>
  );
}

export function AppRoutes() {
  return (
    <AppErrorBoundary>
      <Routes>
        <Route element={<AppLayout />}>
          <Route path="/login" element={<LoginRoute />} />
          <Route element={<RequireSession />}>
            <Route path="/" element={<Navigate to="/chats" replace />} />
            <Route path="/profile" element={<ProfileScreen />} />
            <Route path="/chats" element={<ChatsLayout />}>
              <Route index element={<ChatPlaceholder />} />
              <Route path=":chatId" element={<ChatScreen />} />
            </Route>
          </Route>
          <Route path="*" element={<NotFoundScreen />} />
        </Route>
      </Routes>
    </AppErrorBoundary>
  );
}
