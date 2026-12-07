import { useEffect, useRef, useState } from "react";
import { Code, ConnectError } from "@connectrpc/connect";
import { Upload } from "lucide-react";
import { useAvatarActions } from "../../app/AppProvider";
import { AuthError } from "../../sync/authError";
import { maxAvatarBytes, type AvatarDraft } from "../../sync/avatarActions";
import { Button } from "../../ui/primitives";
import { Avatar } from "./Avatar";

export function AvatarForm({ id, name }: { id?: string; name: string }) {
  const actions = useAvatarActions();
  const request = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const [retryDraft, setRetryDraft] = useState<AvatarDraft>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => () => request.current?.abort(), []);

  function choose(file?: File) {
    setNotice("");
    setError("");
    setRetryDraft(undefined);
    if (!file) return;
    if (file.type !== "image/jpeg" && file.type !== "image/png") {
      setError("Выберите изображение JPEG или PNG.");
      return;
    }
    if (file.size === 0 || file.size > maxAvatarBytes) {
      setError("Размер изображения должен быть от 1 байта до 5 МиБ.");
      return;
    }
    void upload({ file });
  }

  function upload(draft: AvatarDraft) {
    return run((signal) => actions.upload(draft, signal), "Аватар сохранён.", draft);
  }

  async function run(apply: (signal: AbortSignal) => Promise<void>, success: string, retryOnFailure?: AvatarDraft) {
    if (request.current) return;
    const operation = new AbortController();
    request.current = operation;
    setPending(true);
    setRetryDraft(undefined);
    setError("");
    setNotice("");
    try {
      await apply(operation.signal);
      if (operation.signal.aborted) return;
      if (input.current) input.current.value = "";
      setNotice(success);
    } catch (failure) {
      if (operation.signal.aborted) return;
      if (ConnectError.from(failure).code === Code.InvalidArgument) {
        if (input.current) input.current.value = "";
        setError("Файл не прошёл проверку. Выберите другое изображение JPEG или PNG.");
      } else if (failure instanceof AuthError && failure.reason === "invalid_avatar") {
        if (input.current) input.current.value = "";
        setError("Загрузка больше недоступна. Выберите файл заново.");
      } else {
        setRetryDraft(retryOnFailure);
        setError("Не удалось обновить аватар. Попробуйте ещё раз.");
      }
    } finally {
      request.current = null;
      if (!operation.signal.aborted) setPending(false);
    }
  }

  return (
    <form className="grid min-w-0 gap-4" aria-label="Изменение аватара" aria-busy={pending} onSubmit={(event) => event.preventDefault()}>
      <div className="flex flex-wrap items-center gap-4">
        <Avatar id={id} name={name} large />
        <div className="grid min-w-0 gap-2">
          <input
            ref={input}
            id="avatar-file"
            type="file"
            accept="image/jpeg,image/png"
            aria-label="Изображение аватара"
            disabled={pending}
            className="sr-only"
            onChange={(event) => choose(event.target.files?.[0])}
          />
          <Button type="button" variant="secondary" disabled={pending} onClick={() => input.current?.click()}>
            <Upload aria-hidden="true" className="size-4" />
            {pending ? "Загрузка…" : "Изменить фото"}
          </Button>
          <p className="text-xs text-muted">JPG или PNG, до 5 МиБ</p>
          {id ? (
            <button type="button" disabled={pending} className="justify-self-start text-xs text-muted underline"
              onClick={() => void run(actions.clear, "Аватар снят.")}>Снять аватар</button>
          ) : null}
        </div>
      </div>
      {error && <p className="text-sm text-error" role="alert">{error}</p>}
      {retryDraft && (
        <Button variant="secondary" className="justify-self-start" onClick={() => void upload(retryDraft)}>
          Повторить загрузку
        </Button>
      )}
      {notice && <p role="status" className="text-sm text-success">{notice}</p>}
    </form>
  );
}
