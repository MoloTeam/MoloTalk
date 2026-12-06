import { useEffect, useRef, useState } from "react";

import { useMessageActions } from "../../app/AppProvider";
import type { MessageAttachment } from "../../state/store";

export function MessageFile({ chatId, messageId, file, linked, onPreview }: {
  chatId: string;
  messageId: string;
  file: MessageAttachment;
  linked: boolean;
  onPreview?: () => void;
}) {
  const actions = useMessageActions();
  const [preview, setPreview] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const downloadRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!linked || !file.hasThumbnail) return;
    const request = new AbortController();
    let url: string | undefined;
    void actions.loadFile(chatId, messageId, file.id, true, request.signal).then((content) => {
      if (request.signal.aborted) return;
      url = URL.createObjectURL(content);
      setPreview(url);
    }).catch(() => undefined);
    return () => {
      request.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [actions, chatId, file.id, file.hasThumbnail, linked, messageId]);

  useEffect(() => () => downloadRequest.current?.abort(), [chatId, messageId, file.id, linked]);

  async function download() {
    if (!linked || loading) return;
    const request = new AbortController();
    downloadRequest.current = request;
    setFailed(false);
    setLoading(true);
    try {
      const content = await actions.loadFile(chatId, messageId, file.id, false, request.signal);
      if (request.signal.aborted) return;
      const link = document.createElement("a");
      const url = URL.createObjectURL(content);
      link.href = url;
      link.download = file.filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      if (!request.signal.aborted) setFailed(true);
    } finally {
      if (!request.signal.aborted) setLoading(false);
    }
  }

  const image = linked && preview && file.contentType.startsWith("image/");
  return (
    <li className="message-file flex min-w-0 flex-wrap items-center gap-2 rounded-md border border-border/70 bg-surface/60 p-2" data-testid="message-file">
      {image ? (
        <button
          type="button"
          className="shrink-0 rounded-sm focus-visible:outline-2"
          aria-label={`Открыть ${file.filename}`}
          data-preview-id={`${chatId}/${messageId}/${file.id}`}
          onClick={onPreview}
        >
          <img src={preview} alt={file.filename} className="max-h-48 max-w-full rounded-sm object-contain" />
        </button>
      ) : null}
      <span className="min-w-0 flex-1 break-words text-sm">{file.filename}</span>
      {linked ? (
        <button type="button" className="text-sm underline disabled:opacity-50" disabled={loading} onClick={() => void download()}
          aria-label={`Скачать ${file.filename}`}>{loading ? "Загрузка…" : "Скачать"}</button>
      ) : <small role="status" className="text-xs text-muted">Ожидает привязки</small>}
      {loading ? <small role="status" className="text-xs text-muted">Загрузка файла…</small> : null}
      {failed && <small role="status" className="text-xs text-error">Файл недоступен. Попробуйте ещё раз.</small>}
    </li>
  );
}
