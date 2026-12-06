import { useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { Paperclip, Send } from "lucide-react";

import { useAppSelector, useMessageActions } from "../../app/AppProvider";
import { MESSAGE_FILE_ACCEPT } from "../../sync/avatarApi";
import { canSendDraft } from "../../sync/messageActions";

const fileErrors = {
  format: "Поддерживаемые форматы: JPG, JPEG, PNG, GIF, PDF и DOCX.",
  size: "Выберите непустой файл размером до 20 МиБ.",
  count: "К одному сообщению можно прикрепить до пяти файлов.",
};

const maxRows = 8;

export function Composer({ chatId }: { chatId: string }) {
  const draft = useAppSelector((state) => state.drafts[chatId]);
  const available = useAppSelector((state) =>
    state.history.chatId === chatId && state.history.status !== "unavailable");
  const actions = useMessageActions();
  const input = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  const [dragging, setDragging] = useState(false);
  const value = draft?.text ?? "";
  const sending = draft?.pending?.status === "sending";
  const failed = draft?.pending?.status === "failed";
  const tooLong = [...value].length > 4096;
  const sendable = Boolean(draft && canSendDraft(draft) && available && !sending && !tooLong);

  useLayoutEffect(() => {
    const element = input.current;
    if (!element) return;
    element.style.height = "auto";
    const line = Number.parseFloat(getComputedStyle(element).lineHeight) || 20;
    const max = line * maxRows + 16;
    element.style.height = `${Math.min(element.scrollHeight, max)}px`;
    element.style.overflowY = element.scrollHeight > max ? "auto" : "hidden";
  }, [value]);

  function send() {
    if (!sendable) return;
    void actions.send(chatId);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey) return;
    if (composing.current || event.nativeEvent.isComposing) return;
    event.preventDefault();
    send();
  }

  function addFiles(files: File[]) {
    if (!available || sending || files.length === 0) return;
    actions.addFiles(chatId, files);
  }

  function drop(event: DragEvent<HTMLFormElement>) {
    setDragging(false);
    const files = Array.from(event.dataTransfer.files);
    if (files.length === 0 && !event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    addFiles(files);
  }

  return (
    <form
      className={[
        "composer relative shrink-0 border-t bg-surface p-3 transition-colors",
        dragging ? "border-accent bg-accent/5" : "border-border",
      ].join(" ")}
      aria-label="Редактор"
      data-testid="composer"
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) {
          event.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={drop}
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      {dragging ? <p role="status" className="pointer-events-none absolute inset-0 z-10 grid place-items-center bg-accent/10 text-sm text-accent">Отпустите файлы, чтобы прикрепить</p> : null}
      <div className="flex items-end gap-2">
        <div className="flex min-w-0 flex-1 items-end gap-1 rounded-3xl border border-border bg-surface px-2 py-1.5 focus-within:border-focus focus-within:ring-1 focus-within:ring-focus/30">
          <label title="Прикрепить файлы"
            className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted hover:bg-hover hover:text-text">
            <Paperclip aria-hidden="true" className="size-5" />
            <input type="file" multiple accept={MESSAGE_FILE_ACCEPT} aria-label="Прикрепить файлы"
              className="sr-only"
              disabled={sending || !available} onChange={(event) => {
                addFiles(Array.from(event.target.files ?? []));
                event.target.value = "";
              }} />
          </label>
          <textarea
            ref={input}
            aria-label="Текст сообщения"
            data-testid="composer-input"
            placeholder="Сообщение"
            value={value}
            rows={1}
            className="max-h-[min(40dvh,14rem)] min-h-9 min-w-0 flex-1 resize-none border-0 bg-transparent px-1 py-1.5 text-base text-text outline-none placeholder:text-subtle md:text-sm"
            onChange={(event) => actions.draft(chatId, event.target.value)}
            onKeyDown={onKeyDown}
            onCompositionStart={() => { composing.current = true; }}
            onCompositionEnd={() => { composing.current = false; }}
            disabled={sending || !available}
          />
        </div>
        <button type="submit" data-testid="composer-send" aria-label={sending ? "Отправляем…" : failed ? "Повторить отправку" : "Отправить"}
          className="inline-grid size-10 shrink-0 place-items-center rounded-full bg-accent text-accent-contrast transition-colors hover:bg-accent-hover disabled:opacity-50"
          disabled={!sendable}>
          <Send aria-hidden="true" className="size-5" />
        </button>
      </div>
      {tooLong && <p className="mt-1 text-xs text-error" role="alert">Максимум 4096 символов.</p>}
      {failed && <p className="mt-1 text-xs text-error" role="status">Не отправлено</p>}
      {draft?.files?.length ? (
        <ul className="composer-files mt-2 flex list-none flex-wrap gap-2 p-0" aria-label="Файлы черновика">
          {draft.files.map((file) => (
            <li key={file.key} className="flex min-w-0 items-center gap-2 rounded-md border border-border bg-surface px-2 py-1 text-xs" data-testid="draft-file">
              <span className="max-w-48 truncate">{file.name}</span>
              {file.status === "uploading" && (
                <span role="status" className="flex items-center gap-1 text-muted">
                  <span className="size-2 animate-pulse rounded-full bg-accent" aria-hidden="true" /> Загрузка…
                </span>
              )}
              {file.status === "failed" && <>
                <small role="status" className="text-error">Не загружен</small>
                <button type="button" className="underline" onClick={() => void actions.retryFile(chatId, file.key)}
                  disabled={!available || sending}>Повторить загрузку</button>
              </>}
              <button type="button" className="underline" aria-label={`Убрать ${file.name}`} disabled={sending || !available}
                onClick={() => actions.removeFile(chatId, file.key)}>Убрать</button>
            </li>
          ))}
        </ul>
      ) : null}
      {draft?.fileError && <p className="mt-1 text-xs text-error" role="alert">{fileErrors[draft.fileError]}</p>}
    </form>
  );
}
