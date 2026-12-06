import { useEffect, useRef, useState, type FormEvent } from "react";
import { Code, ConnectError } from "@connectrpc/connect";
import { useAvatarActions } from "../../app/AppProvider";
import { AuthError } from "../../sync/authError";
import { maxAvatarBytes, type AvatarDraft } from "../../sync/avatarActions";
import { Button } from "../../ui/primitives";
import { Avatar } from "./Avatar";

export function AvatarForm({ id, name }: { id?: string; name: string }) {
  const actions = useAvatarActions();
  const request = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<AvatarDraft>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => () => request.current?.abort(), []);

  function choose(file?: File) {
    setNotice("");
    setError("");
    setDraft(undefined);
    if (!file) return;
    if (file.type !== "image/jpeg" && file.type !== "image/png") {
      setError("Выберите изображение JPEG или PNG.");
    } else if (file.size === 0 || file.size > maxAvatarBytes) {
      setError("Размер изображения должен быть от 1 байта до 5 МиБ.");
    } else {
      setDraft({ file });
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (draft) await run((signal) => actions.upload(draft, signal), "Аватар сохранён.");
  }

  async function run(apply: (signal: AbortSignal) => Promise<void>, success: string) {
    if (request.current) return;
    const operation = new AbortController();
    request.current = operation;
    setPending(true);
    setError("");
    setNotice("");
    try {
      await apply(operation.signal);
      if (operation.signal.aborted) return;
      setDraft(undefined);
      if (input.current) input.current.value = "";
      setNotice(success);
    } catch (failure) {
      if (operation.signal.aborted) return;
      if (ConnectError.from(failure).code === Code.InvalidArgument) {
        setError("Файл не прошёл проверку. Выберите другое изображение JPEG или PNG.");
      } else if (failure instanceof AuthError && failure.reason === "invalid_avatar") {
        setDraft(undefined);
        if (input.current) input.current.value = "";
        setError("Загрузка больше недоступна. Выберите файл заново.");
      } else {
        setError("Не удалось обновить аватар. Попробуйте ещё раз.");
      }
    } finally {
      request.current = null;
      if (!operation.signal.aborted) setPending(false);
    }
  }

  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center gap-4">
        <Avatar id={id} name={name} large />
        <div className="grid min-w-0 gap-1 text-sm text-muted">
          <span className="break-words">JPG или PNG, до 5 МиБ</span>
        </div>
      </div>
      <form className="grid min-w-0 gap-3" aria-label="Изменение аватара" aria-busy={pending} onSubmit={(event) => void submit(event)}>
        <div className="grid gap-1.5">
          <label htmlFor="avatar-file" className="text-sm font-medium">Изображение аватара</label>
          <input
            ref={input}
            id="avatar-file"
            type="file"
            accept="image/jpeg,image/png"
            disabled={pending}
            className="min-w-0 text-sm file:mr-3 file:rounded-md file:border-0 file:bg-hover file:px-3 file:py-2 file:text-sm file:text-text"
            onChange={(event) => choose(event.target.files?.[0])}
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={!draft || pending}>Сохранить аватар</Button>
          {id && <Button type="button" variant="secondary" disabled={pending} onClick={() =>
            void run(actions.clear, "Аватар снят.")}>Снять аватар</Button>}
        </div>
        {error && <p className="text-sm text-error" role="alert">{error}</p>}
        {notice && <p role="status" className="text-sm text-success">{notice}</p>}
      </form>
    </div>
  );
}
