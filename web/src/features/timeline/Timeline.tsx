import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as ContextMenu from "@radix-ui/react-context-menu";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { MoreHorizontal, Pencil, Trash2, Check, CheckCheck } from "lucide-react";

import { useAppPreview, useAppSelector, useAppUi, useMessageActions, useReceiptActions } from "../../app/AppProvider";
import type { ChatMessage, MessageAttachment, ReceiptSummary } from "../../state/store";
import { validEditText } from "../../sync/messageActions";
import { Avatar } from "../access/Avatar";
import { IconButton, Modal, Sheet } from "../../ui/primitives";
import { useCoarsePointer } from "../../ui/useMobile";
import { MessageFile } from "./MessageFile";
import { groupMessages } from "./grouping";
import { createLongPress } from "./longPress";
import { distanceFromTail, isAtTail, newMessageIds, restoreRowOffset, TAIL_THRESHOLD, visibleRowOffsets } from "./scroll";

const timeLabel = new Intl.DateTimeFormat("ru", { hour: "2-digit", minute: "2-digit" });

interface EditDraft {
  text: string;
  revision: number;
  problem?: "conflict" | "failed";
}

function statusLabel(summary: ReceiptSummary | undefined) {
  if (summary?.recipients) {
    if (summary.read === summary.recipients) return "Прочитано";
    if (summary.delivered === summary.recipients) return "Доставлено";
  }
  return "Отправлено";
}

function DeliveryMark({ summary }: { summary: ReceiptSummary | undefined }) {
  const label = statusLabel(summary);
  const read = label === "Прочитано";
  return (
    <span className="receipt-status inline-flex items-center" role="status" data-testid="receipt-status" aria-label={label} title={label}>
      <span className="sr-only">{label}</span>
      {read ? <CheckCheck aria-hidden="true" className="size-3.5" /> : <Check aria-hidden="true" className="size-3.5" />}
    </span>
  );
}

function MessageRow({
  item,
  own,
  showAuthor,
  firstInRun,
  lastInRun,
}: {
  item: ChatMessage;
  own: boolean;
  showAuthor: boolean;
  firstInRun: boolean;
  lastInRun: boolean;
}) {
  const summary = useAppSelector((state) => own ? state.receiptSummaries[item.id] : undefined);
  const messages = useMessageActions();
  const ui = useAppUi();
  const coarse = useCoarsePointer();
  const [draft, setDraft] = useState<EditDraft>();
  const [pending, setPending] = useState(false);
  const [removeFailed, setRemoveFailed] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  const actionButton = useRef<HTMLButtonElement>(null);
  const touchTarget = useRef<HTMLDivElement>(null);
  const conflict = draft?.problem === "conflict";

  const gesture = useMemo(() => createLongPress({
    onLongPress: () => {
      if (own) setSheetOpen(true);
    },
  }), [own]);

  useEffect(() => {
    if (!own) return;
    const cancel = () => gesture.cancel();
    const down = (event: PointerEvent) => {
      if (event.pointerType === "touch" && !event.isPrimary) gesture.cancel();
    };
    const move = (event: PointerEvent) => gesture.pointerMove(event);
    const up = (event: PointerEvent) => gesture.pointerUp(event);
    const pointerCancel = () => gesture.cancel();
    window.addEventListener("scroll", cancel, true);
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", pointerCancel, true);
    return () => {
      window.removeEventListener("scroll", cancel, true);
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", pointerCancel, true);
      gesture.cancel();
    };
  }, [gesture, own]);

  useEffect(() => {
    if (!draft) return;
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => editor.current?.focus());
    });
    return () => {
      cancelAnimationFrame(first);
      if (second) cancelAnimationFrame(second);
    };
  }, [draft]);

  async function save() {
    if (!draft || pending || !validEditText(draft.text)) return;
    if (conflict && item.revision <= draft.revision) return;
    const revision = conflict ? item.revision : draft.revision;
    setPending(true);
    const result = await messages.edit(item.chatId, item.id, revision, draft.text);
    setDraft(result === "saved" ? undefined : { ...draft, revision, problem: result });
    setPending(false);
  }

  async function remove() {
    if (pending) return;
    setPending(true);
    setRemoveFailed(!await messages.remove(item.chatId, item.id));
    setPending(false);
  }

  function startEdit() {
    setRemoveFailed(false);
    setDraft({ text: item.text ?? "", revision: item.revision });
  }

  function choose(action: "edit" | "delete") {
    setSheetOpen(false);
    requestAnimationFrame(() => {
      if (action === "edit") startEdit();
      else void remove();
      if (actionButton.current) actionButton.current.focus();
    });
  }

  function pointerDown(event: React.PointerEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement;
    if (!own || target.closest("a,button,input,textarea,select")) return;
    touchTarget.current = event.currentTarget;
    gesture.pointerDown(event);
  }

  const bubble = (
    <div
      className={[
        "group relative max-w-full rounded-2xl border px-3 py-2 text-sm shadow-sm",
        own ? "rounded-br-md border-accent/30 bg-accent/10" : "rounded-bl-md border-border bg-surface",
        firstInRun ? "mt-3" : "mt-1",
      ].join(" ")}
      onPointerDown={pointerDown}
      onPointerMove={(event) => gesture.pointerMove(event)}
      onPointerUp={(event) => gesture.pointerUp(event)}
      onPointerCancel={() => gesture.cancel()}
      onContextMenu={(event) => { if (coarse) event.preventDefault(); }}
      data-testid="message-bubble"
      tabIndex={-1}
    >
      {showAuthor ? <p className="mb-1 truncate text-xs font-semibold text-muted">{item.authorName}</p> : null}
      {item.text ? <p data-testid="message-text" className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{item.text}</p> : null}
      {item.attachments?.length ? (
        <ul className="mt-2 list-none space-y-1 p-0" aria-label="Вложения сообщения">
          {item.attachments.map((file) => (
            <MessageFile key={file.id} chatId={item.chatId} messageId={item.id} file={file}
              linked={item.attachmentsLinked === true}
              onPreview={() => ui.openPreview({ chatId: item.chatId, messageId: item.id, fileId: file.id })}
            />
          ))}
        </ul>
      ) : null}
      <div className={["mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted", own ? "justify-end" : "justify-start"].join(" ")}>
        <time dateTime={new Date(item.createdAt).toISOString()}>{timeLabel.format(item.createdAt)}</time>
        {item.editedAt !== undefined && <span>изменено</span>}
        {own ? <DeliveryMark summary={summary} /> : null}
      </div>
      {own ? (
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <IconButton
              ref={actionButton}
              label="Действия сообщения"
              className="absolute -right-1 -top-3 size-8 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100"
              onClick={(event) => event.stopPropagation()}
            >
              <MoreHorizontal aria-hidden="true" className="size-4" />
            </IconButton>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content align="end" className="z-[60] min-w-40 rounded-md border border-border bg-surface p-1.5 text-text shadow-panel" onCloseAutoFocus={(event) => { if (draft) event.preventDefault(); }}>
              <DropdownMenu.Item className="flex cursor-pointer items-center gap-2 rounded-sm px-2.5 py-2 text-sm outline-none data-[highlighted]:bg-hover" onSelect={startEdit}>
                <Pencil aria-hidden="true" className="size-4" /> Редактировать
              </DropdownMenu.Item>
              <DropdownMenu.Item className="flex cursor-pointer items-center gap-2 rounded-sm px-2.5 py-2 text-sm text-error outline-none data-[highlighted]:bg-error/10" onSelect={() => void remove()}>
                <Trash2 aria-hidden="true" className="size-4" /> Удалить
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      ) : null}
    </div>
  );

  return (
    <li
      data-message-id={item.id}
      data-testid="message-row"
      className={[
        "flex w-full min-w-0 items-end gap-2",
        own ? "justify-end" : "justify-start",
        lastInRun ? "mb-1.5" : "mb-0.5",
      ].join(" ")}
    >
      {!own ? (
        <span className="flex size-8 shrink-0 items-end justify-center">
          {lastInRun ? <Avatar id={item.authorAvatarId} name={item.authorName || "Автор"} size="sm" testId="message-author-avatar" /> : null}
        </span>
      ) : null}
      <div className={["flex min-w-0 max-w-[min(85%,42rem)] flex-col", own ? "items-end" : "items-start"].join(" ")}>
        {coarse || !own ? bubble : (
          <ContextMenu.Root>
            <ContextMenu.Trigger asChild>{bubble}</ContextMenu.Trigger>
            <ContextMenu.Portal>
              <ContextMenu.Content className="z-[60] min-w-40 rounded-md border border-border bg-surface p-1.5 text-text shadow-panel" onCloseAutoFocus={(event) => { if (draft) event.preventDefault(); }}>
                <ContextMenu.Item className="flex cursor-pointer items-center gap-2 rounded-sm px-2.5 py-2 text-sm outline-none data-[highlighted]:bg-hover" onSelect={startEdit}>
                  <Pencil aria-hidden="true" className="size-4" /> Редактировать
                </ContextMenu.Item>
                <ContextMenu.Item className="flex cursor-pointer items-center gap-2 rounded-sm px-2.5 py-2 text-sm text-error outline-none data-[highlighted]:bg-error/10" onSelect={() => void remove()}>
                  <Trash2 aria-hidden="true" className="size-4" /> Удалить
                </ContextMenu.Item>
              </ContextMenu.Content>
            </ContextMenu.Portal>
          </ContextMenu.Root>
        )}
        {own && (draft ? (
          <form className="message-editor mt-1 w-full" aria-label="Правка сообщения" onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}>
            <textarea ref={editor} aria-label="Текст правки" value={draft.text} disabled={pending}
              className="w-full rounded-md border border-border bg-surface p-2 text-sm"
              onChange={(event) => setDraft({ ...draft, text: event.target.value })} />
            {conflict && <p role="alert" className="text-xs text-error">Сообщение уже изменилось. Текущая версия показана над полем правки.</p>}
            {draft.problem === "failed" && <p role="alert" className="text-xs text-error">Правку не удалось сохранить.</p>}
            {!validEditText(draft.text) && <p role="status" className="text-xs text-muted">Текст должен содержать до 4096 символов без нулевого символа.</p>}
            <div className="message-actions mt-1 flex flex-wrap gap-2">
              <button type="submit" className="text-sm underline" disabled={pending || !validEditText(draft.text) || (conflict && item.revision <= draft.revision)}>
                {conflict ? "Повторить с новой версией" : "Сохранить"}
              </button>
              <button type="button" className="text-sm underline" disabled={pending} onClick={() => setDraft(undefined)}>Отмена</button>
            </div>
          </form>
        ) : null)}
        {removeFailed && <p role="alert" className="mt-1 text-xs text-error">Сообщение не удалось удалить.</p>}
      </div>
      {sheetOpen ? (
        <Sheet open onOpenChange={(open) => { if (!open) { setSheetOpen(false); requestAnimationFrame(() => touchTarget.current?.focus()); } }} title="Действия с сообщением">
          <div className="grid gap-2">
            <button type="button" className="rounded-md border border-border px-3 py-2 text-left" onClick={() => choose("edit")}>Редактировать</button>
            <button type="button" className="rounded-md border border-border px-3 py-2 text-left text-error" onClick={() => choose("delete")}>Удалить</button>
          </div>
        </Sheet>
      ) : null}
    </li>
  );
}

function ImageViewer({ chatId }: { chatId: string }) {
  const preview = useAppPreview();
  const ui = useAppUi();
  const file = useAppSelector((state) => {
    if (preview?.chatId !== chatId || state.history.chatId !== chatId) return undefined;
    const message = state.history.items.find((item) => item.id === preview.messageId);
    if (!message || message.deleted || !message.attachmentsLinked) return undefined;
    return message.attachments?.find((item) => item.id === preview.fileId);
  });

  useEffect(() => {
    if (preview && !file && ui.getState().preview === preview) ui.closePreview();
  }, [file, preview, ui]);

  useLayoutEffect(() => () => {
    if (ui.getState().preview?.chatId === chatId) ui.closePreview();
  }, [chatId, ui]);

  if (!preview || !file) return null;
  return (
    <ImagePreview
      key={`${chatId}/${preview.messageId}/${file.id}`}
      chatId={chatId}
      messageId={preview.messageId}
      file={file}
    />
  );
}

function ImagePreview({ chatId, messageId, file }: {
  chatId: string; messageId: string; file: MessageAttachment;
}) {
  const ui = useAppUi();
  const actions = useMessageActions();
  const [url, setUrl] = useState<string>();
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  const [downloading, setDownloading] = useState(false);
  const downloadRequest = useRef<AbortController | null>(null);
  const fileId = file.id;

  useLayoutEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | undefined;
    void actions.loadFile(chatId, messageId, fileId, false, controller.signal).then((content) => {
      if (controller.signal.aborted) return;
      objectUrl = URL.createObjectURL(content);
      setUrl(objectUrl);
      setState("ready");
    }).catch(() => {
      if (!controller.signal.aborted) {
        setUrl(undefined);
        setState("error");
      }
    });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [actions, attempt, chatId, fileId, messageId]);

  useLayoutEffect(() => () => downloadRequest.current?.abort(), []);

  async function download() {
    if (downloadRequest.current) return;
    const request = new AbortController();
    downloadRequest.current = request;
    setDownloading(true);
    try {
      const content = await actions.loadFile(chatId, messageId, fileId, false, request.signal);
      if (request.signal.aborted) return;
      const anchor = document.createElement("a");
      const href = URL.createObjectURL(content);
      anchor.href = href;
      anchor.download = file.filename;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
    } catch {
      // Ошибка скачивания не закрывает просмотр и не блокирует историю.
    } finally {
      downloadRequest.current = null;
      if (!request.signal.aborted) setDownloading(false);
    }
  }

  function close() {
    const key = `${chatId}/${messageId}/${fileId}`;
    downloadRequest.current?.abort();
    ui.closePreview();
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>(`[data-preview-id="${key}"]`)?.focus();
    });
  }

  return (
    <Modal open full onOpenChange={(open) => { if (!open) close(); }} title={file.filename} description="Просмотр изображения">
      <div className="grid min-h-0 gap-3" data-testid="image-viewer">
        {state === "loading" ? <p role="status" className="text-sm text-muted">Загрузка изображения…</p> : null}
        {state === "error" ? (
          <div role="alert" className="text-sm text-error">
            Изображение недоступно.{" "}
            <button type="button" className="underline" onClick={() => { setState("loading"); setAttempt((value) => value + 1); }}>Повторить</button>
          </div>
        ) : null}
        {url ? <div className="grid min-h-0 flex-1 place-items-center overflow-hidden rounded-lg bg-black/20 p-2"><img src={url} alt={file.filename} className="max-h-[76dvh] max-w-full object-contain" /></div> : null}
        <button type="button" className="justify-self-start text-sm underline disabled:opacity-50" disabled={downloading} onClick={() => void download()}>
          {downloading ? "Скачиваем…" : "Скачать"}
        </button>
      </div>
    </Modal>
  );
}


export function Timeline({ chatId }: { chatId: string }) {
  const history = useAppSelector((state) => state.history);
  const profileId = useAppSelector((state) => state.profile?.id);
  const chatKind = useAppSelector((state) => {
    const chat = state.chats.find((item) => item.id === chatId) ?? state.dialogCard.chat;
    return chat?.kind ?? "direct";
  });
  const receiptActions = useReceiptActions();
  const messages = useMessageActions();
  const scroller = useRef<HTMLDivElement>(null);
  const anchor = useRef<ReadonlyMap<string, number> | null>(null);
  const followTail = useRef(true);
  const knownIds = useRef<Set<string>>(new Set());
  const knownTail = useRef<string | null>(null);
  const activeChat = useRef<string | null>(null);
  const [atTail, setAtTail] = useState(true);
  const [newCount, setNewCount] = useState(0);
  const active = history.chatId === chatId;
  const canLoadEarlier = active && history.hasEarlier && !history.paging;
  const rows = useMemo(
    () => groupMessages(active ? history.items : [], { viewerId: profileId, chatKind }),
    [active, chatKind, history.items, profileId],
  );

  function moveToAnchor() {
    const view = scroller.current;
    if (view && anchor.current) restoreRowOffset(view, anchor.current);
  }

  useLayoutEffect(() => {
    const view = scroller.current;
    if (!view || !active) return;
    const ids = new Set(history.items.map((item) => item.id));
    if (activeChat.current !== chatId) {
      activeChat.current = chatId;
      knownIds.current = ids;
      knownTail.current = history.items.at(-1)?.id ?? null;
      anchor.current = null;
      followTail.current = true;
      setAtTail(true);
      setNewCount(0);
      view.scrollTop = view.scrollHeight;
      return;
    }
    const added = newMessageIds(knownIds.current, history.items);
    const previousTail = knownTail.current;
    const tailIndex = previousTail ? history.items.findIndex((item) => item.id === previousTail) : -1;
    const addedAtTail = added.filter((id) => {
      if (tailIndex < 0) return true;
      return history.items.findIndex((item) => item.id === id) > tailIndex;
    });
    knownIds.current = ids;
    knownTail.current = history.items.at(-1)?.id ?? null;
    if (addedAtTail.length > 0 && !atTail) setNewCount((count) => count + addedAtTail.length);
    if (followTail.current) view.scrollTop = view.scrollHeight;
    else moveToAnchor();
  }, [active, atTail, chatId, history.items]);

  useEffect(() => {
    const view = scroller.current;
    if (!view || !active || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (followTail.current) view.scrollTop = view.scrollHeight;
      else moveToAnchor();
    });
    observer.observe(view);
    const content = view.querySelector("[data-testid='message-list']");
    if (content) observer.observe(content);
    return () => observer.disconnect();
  }, [active, chatId]);

  useEffect(() => {
    const viewport = scroller.current;
    const actor = profileId;
    if (!active || !viewport || !actor || typeof IntersectionObserver === "undefined") return;
    const incoming = new Set(history.items.filter((item) => !item.deleted && item.authorId !== actor).map((item) => item.id));
    const inView = new Set<string>();
    const report = () => receiptActions.setVisible(chatId, document.hidden ? [] : [...inView]);
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const id = (entry.target as HTMLElement).dataset.messageId;
        if (!id) continue;
        if (entry.isIntersecting && entry.intersectionRatio > 0) inView.add(id);
        else inView.delete(id);
      }
      report();
    }, { root: viewport });
    for (const row of viewport.querySelectorAll<HTMLElement>("[data-message-id]")) {
      if (row.dataset.messageId && incoming.has(row.dataset.messageId)) observer.observe(row);
    }
    document.addEventListener("visibilitychange", report);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", report);
      receiptActions.setVisible(chatId, []);
    };
  }, [active, chatId, history.items, profileId, receiptActions]);

  function onScroll() {
    const view = scroller.current;
    if (!view) return;
    const next = isAtTail(view);
    followTail.current = next;
    setAtTail(next);
    if (next) {
      setNewCount(0);
      anchor.current = null;
      return;
    }
    if (view.scrollTop < TAIL_THRESHOLD && history.status === "ready" && canLoadEarlier) {
      loadEarlier();
      return;
    }
    anchor.current = visibleRowOffsets(view);
  }

  function loadEarlier() {
    const view = scroller.current;
    if (!view || !canLoadEarlier) return;
    anchor.current = visibleRowOffsets(view);
    followTail.current = false;
    setAtTail(false);
    void messages.loadEarlier();
  }

  function scrollToLatest() {
    const view = scroller.current;
    if (!view) return;
    followTail.current = true;
    setAtTail(true);
    setNewCount(0);
    anchor.current = null;
    view.scrollTop = view.scrollHeight;
  }

  return (
    <section className="timeline relative flex min-h-0 flex-1 flex-col" aria-label="История и статусы">
      {active && history.status === "unavailable" ? (
        <p role="status" className="p-4 text-muted">История недоступна.</p>
      ) : (
        <>
          {active && history.hasEarlier && (
            <div className="shrink-0 px-3 pt-3">
              <button type="button" className="text-sm underline" disabled={history.paging} onClick={loadEarlier}>Загрузить более ранние сообщения</button>
            </div>
          )}
          <div
            className="message-scroll flex-1 overflow-y-auto px-3 py-2 [overflow-anchor:none]"
            ref={scroller}
            onScroll={onScroll}
            data-testid="message-scroll"
          >
            {!active || history.status === "loading" ? <p role="status" className="p-2 text-sm text-muted">Загрузка истории…</p> : null}
            {active && history.status === "ready" && rows.length === 0 ? <p className="p-2 text-sm text-muted">В этом диалоге пока нет сообщений.</p> : null}
            <ol className="message-list m-0 flex list-none flex-col gap-0 p-0" data-testid="message-list">
              {rows.map((row) => row.kind === "day" ? (
                <li key={row.key} className="my-3 flex items-center gap-2 text-center text-xs text-muted" data-testid="message-day">
                  <span className="h-px flex-1 bg-border" aria-hidden="true" />
                  <span>{row.label}</span>
                  <span className="h-px flex-1 bg-border" aria-hidden="true" />
                </li>
              ) : (
                <MessageRow
                  key={row.key}
                  item={row.item}
                  own={row.item.authorId === profileId}
                  showAuthor={row.showAuthor}
                  firstInRun={row.firstInRun}
                  lastInRun={row.lastInRun}
                />
              ))}
            </ol>
          </div>
          {!atTail || newCount > 0 ? (
            <button
              type="button"
              className="absolute bottom-4 left-1/2 z-10 -translate-x-1/2 rounded-full border border-border bg-surface px-3 py-2 text-sm shadow-panel"
              onClick={scrollToLatest}
              aria-label={newCount > 0 ? `К последним, ${newCount} новых сообщений` : "К последним"}
            >
              К последним{newCount > 0 ? ` · ${newCount}` : ""}
            </button>
          ) : null}
          {active && history.status === "error" && (
            <div role="alert" className="shrink-0 p-3 text-error">
              Историю не удалось загрузить.{" "}
              <button type="button" className="underline" onClick={() => void messages.refresh()}>Повторить</button>
            </div>
          )}
        </>
      )}
      <ImageViewer chatId={chatId} />
    </section>
  );
}

export { TAIL_THRESHOLD, distanceFromTail };
