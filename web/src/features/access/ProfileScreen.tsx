import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";

import { useAppActions, useAppSelector, useAppUi, useThemePreference } from "../../app/AppProvider";
import { AvatarForm } from "./AvatarForm";
import { AuthError } from "../../sync/authError";
import { checkPassword, passwordMessages } from "../../sync/passwordPolicy";
import type { PasswordChange } from "../../sync/ports";
import { Button, Input } from "../../ui/primitives";
import type { ThemePreference } from "../../ui/uiStore";
import { FieldError, PasswordField } from "./AuthFields";

const invalidName = "Введите отображаемое имя от 1 до 64 символов, включая хотя бы один непробельный символ.";

const themeLabels: Record<ThemePreference, string> = {
  system: "Системная",
  light: "Светлая",
  dark: "Тёмная",
};

function DisplayNameForm({ displayName }: { displayName: string }) {
  const { updateProfile } = useAppActions();
  const errorId = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);
  const sending = useRef(false);
  const value = draft ?? displayName;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    setSaved(false);
    if (/^\p{White_Space}*$/u.test(value) || [...value].length > 64) {
      setError(invalidName);
      return;
    }
    sending.current = true;
    setPending(true);
    setError("");
    try {
      await updateProfile(value);
      setDraft(null);
      setSaved(true);
    } catch (failure) {
      setError(failure instanceof AuthError && failure.reason === "invalid_display_name"
        ? invalidName : "Не удалось сохранить имя. Попробуйте ещё раз.");
    } finally {
      sending.current = false;
      setPending(false);
    }
  }

  return (
    <form className="grid min-w-0 gap-3" aria-label="Изменение имени" aria-busy={pending} noValidate onSubmit={(event) => void submit(event)}>
      <div className="grid gap-1.5">
        <label htmlFor="profile-name" className="text-sm font-medium">Отображаемое имя</label>
        <Input
          id="profile-name"
          name="displayName"
          autoComplete="nickname"
          required
          value={value}
          disabled={pending}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          onChange={(event) => { setDraft(event.target.value); setError(""); setSaved(false); }}
        />
        {error ? <FieldError id={errorId} messages={[error]} /> : null}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending}>Сохранить имя</Button>
        {saved && <p role="status" className="text-sm text-success">Имя сохранено.</p>}
      </div>
    </form>
  );
}

const passwordFields = [
  { field: "currentPassword", label: "Текущий пароль", visibilityTarget: "текущий пароль", autocomplete: "current-password" },
  { field: "newPassword", label: "Новый пароль", visibilityTarget: "новый пароль", autocomplete: "new-password" },
  { field: "newPasswordConfirmation", label: "Повтор нового пароля", visibilityTarget: "подтверждение нового пароля", autocomplete: "new-password" },
] as const;

const emptyPasswords: PasswordChange = { currentPassword: "", newPassword: "", newPasswordConfirmation: "" };

interface PasswordError {
  field?: keyof PasswordChange;
  messages: string[];
}

function checkFields(input: PasswordChange): PasswordError | null {
  if (!input.currentPassword) return { field: "currentPassword", messages: ["Введите текущий пароль."] };
  const currentLength = [...input.currentPassword].length;
  if (currentLength < 6 || currentLength > 64) {
    return { field: "currentPassword", messages: ["Текущий пароль неверен."] };
  }
  if (input.newPassword !== input.newPasswordConfirmation) {
    return { field: "newPasswordConfirmation", messages: ["Новый пароль и подтверждение не совпадают."] };
  }
  if (input.newPassword === input.currentPassword) {
    return { field: "newPassword", messages: ["Новый пароль должен отличаться от текущего."] };
  }
  const rules = checkPassword(input.newPassword);
  return rules.length ? { field: "newPassword", messages: rules.map((rule) => passwordMessages[rule]) } : null;
}

function passwordError(failure: unknown): PasswordError {
  if (failure instanceof AuthError) {
    switch (failure.reason) {
      case "incorrect_current_password":
        return { field: "currentPassword", messages: ["Текущий пароль неверен."] };
      case "password_confirmation_mismatch":
        return { field: "newPasswordConfirmation", messages: ["Новый пароль и подтверждение не совпадают."] };
      case "same_password":
        return { field: "newPassword", messages: ["Новый пароль должен отличаться от текущего."] };
      case "invalid_password":
        return { field: "newPassword", messages: failure.rules.map((rule) => passwordMessages[rule]) };
    }
  }
  return { messages: ["Не удалось подтвердить смену пароля. Проверьте данные и повторите попытку."] };
}

function PasswordForm() {
  const { changePassword } = useAppActions();
  const errorId = useId();
  const [input, setInput] = useState(emptyPasswords);
  const [error, setError] = useState<PasswordError | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);
  const sending = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    setSaved(false);
    const invalid = checkFields(input);
    setError(invalid);
    if (invalid) return;
    sending.current = true;
    setPending(true);
    try {
      await changePassword(input);
      setSaved(true);
      setInput(emptyPasswords);
    } catch (failure) {
      setError(passwordError(failure));
    } finally {
      sending.current = false;
      setPending(false);
    }
  }

  return (
    <form className="grid min-w-0 gap-3" aria-label="Смена пароля" aria-busy={pending} noValidate onSubmit={(event) => void submit(event)}>
      {passwordFields.map(({ field, label, visibilityTarget, autocomplete }) => (
        <PasswordField
          key={field}
          id={field}
          label={label}
          visibilityTarget={visibilityTarget}
          autoComplete={autocomplete}
          value={input[field]}
          disabled={pending}
          error={error?.field === field ? error.messages : undefined}
          onChange={(value) => {
            setInput((current) => ({ ...current, [field]: value }));
            setSaved(false);
            setError(null);
          }}
        />
      ))}
      {error && !error.field ? <FieldError id={errorId} messages={error.messages} /> : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending}>Сменить пароль</Button>
        {saved && <p role="status" className="text-sm text-success">Пароль изменён.</p>}
      </div>
    </form>
  );
}

function ThemeSection() {
  const ui = useAppUi();
  const theme = useThemePreference();
  const name = useId();
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Тема">
      {(Object.keys(themeLabels) as ThemePreference[]).map((value) => (
        <label key={value} className="cursor-pointer">
          <input
            type="radio"
            name={name}
            value={value}
            checked={theme === value}
            onChange={() => ui.setTheme(value)}
            className="peer sr-only"
          />
          <span className="inline-flex min-h-9 items-center rounded-md border border-border px-3 text-sm hover:bg-hover peer-checked:border-accent peer-checked:bg-accent/10 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus">
            {themeLabels[value]}
          </span>
        </label>
      ))}
    </div>
  );
}

function Card({ title, children, label }: { title: string; children: ReactNode; label?: string }) {
  return (
    <section aria-label={label ?? title} className="grid min-w-0 gap-3 rounded-lg border border-border bg-surface p-4">
      <h2 className="text-base font-semibold text-text">{title}</h2>
      {children}
    </section>
  );
}

export function ProfileContent({ compact = false }: { compact?: boolean }) {
  const profile = useAppSelector((state) => state.profile);
  const error = useAppSelector((state) => state.error);
  const { loadProfile } = useAppActions();

  return (
    <div className="mx-auto grid w-full min-w-0 max-w-2xl gap-4">
      <h1 className={compact ? "sr-only text-text" : "text-xl font-semibold text-text"}>Профиль</h1>
      {profile ? (
        <div key={profile.id} className="grid min-w-0 gap-4">
          <Card title="Аватар">
            <AvatarForm id={profile.avatarAttachmentId} name={profile.displayName} />
          </Card>
          <Card title="Имя">
            <DisplayNameForm displayName={profile.displayName} />
          </Card>
          <Card title="Username" label="Username">
            <p className="break-all text-sm text-muted" data-testid="profile-username">
              {profile.username ? `@${profile.username}` : "Username не задан"}
            </p>          </Card>
          <Card title="Пароль">
            <PasswordForm />
          </Card>
          <Card title="Тема">
            <ThemeSection />
          </Card>
        </div>
      ) : null}
      {error === "profile_request_failed" && (
        <div role="alert" className="grid gap-3 rounded-lg border border-border bg-surface p-4 text-sm text-error">
          Не удалось загрузить профиль.
          <Button variant="secondary" onClick={() => void loadProfile()}>Повторить загрузку</Button>
        </div>
      )}
    </div>
  );
}

export function ProfileScreen() {
  const { observeProfile } = useAppActions();
  useEffect(() => observeProfile(), [observeProfile]);

  return (
    <section aria-label="Профиль" className="mx-auto w-full max-w-3xl p-4">
      <ProfileContent />
    </section>
  );
}
