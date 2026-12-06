import { useRef, useState, type FormEvent } from "react";

import { useAppActions } from "../../app/AppProvider";
import { AuthError } from "../../sync/authError";
import { checkPassword, passwordMessages } from "../../sync/passwordPolicy";
import { Button } from "../../ui/primitives";
import { FieldError, PasswordField, TextField } from "./AuthFields";

type Mode = "login" | "register";
type Field = "identifier" | "email" | "password" | "confirmation";

const usernameFormat = "От 3 до 32 символов. Начните с латинской буквы. Далее допустимы латинские буквы, цифры и подчёркивание.";
const emailFormat = "Введите корректный e-mail.";

interface FormError {
  field?: Field;
  messages: string[];
}

function formError(error: unknown, mode: Mode): FormError {
  if (error instanceof AuthError) {
    switch (error.reason) {
      case "username_taken":
        return { field: "identifier", messages: ["Этот username уже занят."] };
      case "email_taken":
        return { field: "email", messages: ["Этот e-mail уже занят."] };
      case "invalid_username":
        return { field: "identifier", messages: [usernameFormat] };
      case "invalid_email":
        return { field: "email", messages: [emailFormat] };
      case "invalid_password":
        return { field: "password", messages: error.rules.map((rule) => passwordMessages[rule]) };
      case "login_limited":
        return { messages: ["Слишком много попыток входа. Попробуйте позже."] };
      case "invalid_input":
      case "unauthenticated":
        return { messages: [mode === "login" ? "Неверный username, e-mail или пароль." : "Проверьте данные регистрации."] };
      case "session_unavailable":
        return { messages: ["Браузер не смог сохранить сеанс. Проверьте доступ к хранилищу и откройте защищённое подключение."] };
    }
  }
  return { messages: ["Сервис авторизации временно недоступен. Попробуйте ещё раз."] };
}

export function LoginScreen() {
  const actions = useAppActions();
  const [mode, setMode] = useState<Mode>("login");
  const [identifier, setIdentifier] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState<FormError | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [formVersion, setFormVersion] = useState(0);
  const inFlight = useRef(false);
  const registering = mode === "register";
  const filled = Boolean(identifier.trim() && password
    && (!registering || (displayName.trim() && email.trim() && confirmation.length > 0)));
  const heading = registering ? "Регистрация" : "Вход";

  function clearError() {
    setError(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (registering && !confirmation) {
      setError({ field: "confirmation", messages: ["Повторите пароль."] });
      return;
    }
    if (!filled || inFlight.current) return;
    if (registering) {
      if (password !== confirmation) {
        setError({ field: "confirmation", messages: ["Пароли не совпадают."] });
        return;
      }
      if (!/^[A-Za-z][A-Za-z0-9_]{2,31}$/.test(identifier.trim())) {
        setError({ field: "identifier", messages: [usernameFormat] });
        return;
      }
      const address = email.trim();
      if (address.length > 254 || !/^[!-?A-~]+@[!-?A-~]+$/.test(address)) {
        setError({ field: "email", messages: [emailFormat] });
        return;
      }
      const rules = checkPassword(password);
      if (rules.length > 0) {
        setError({ field: "password", messages: rules.map((rule) => passwordMessages[rule]) });
        return;
      }
    }

    inFlight.current = true;
    setSubmitting(true);
    setError(null);
    try {
      if (registering) {
        await actions.register({ identifier, password, displayName, email });
      } else {
        await actions.login({ identifier, password });
      }
      setPassword("");
      setConfirmation("");
      setEmail("");
      setFormVersion((version) => version + 1);
    } catch (failure) {
      setError(formError(failure, mode));
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  }

  function switchMode() {
    setMode(registering ? "login" : "register");
    setDisplayName("");
    setIdentifier("");
    setEmail("");
    setPassword("");
    setConfirmation("");
    setError(null);
    setFormVersion((version) => version + 1);
  }

  return (
    <section className="mx-auto w-full max-w-md p-4 sm:py-10" aria-labelledby="auth-heading">
      <div className="rounded-lg border border-border bg-surface p-5 shadow-panel sm:p-6">
        <h1 id="auth-heading" className="text-xl font-semibold">{heading}</h1>
        <p className="mt-1 text-sm text-muted">
          {registering ? "Создайте аккаунт MoloTalk." : "Войдите, чтобы продолжить переписку."}
        </p>
        <form
          key={`${mode}-${formVersion}`}
          className="mt-5 grid min-w-0 gap-4"
          aria-label={heading}
          aria-busy={submitting}
          noValidate
          onSubmit={(event) => void submit(event)}
        >
          {registering ? (
            <TextField
              id="displayName"
              label="Отображаемое имя"
              value={displayName}
              autoComplete="nickname"
              disabled={submitting}
              onChange={(value) => { setDisplayName(value); clearError(); }}
            />
          ) : null}
          <TextField
            id="identifier"
            label={registering ? "Username" : "Username или e-mail"}
            value={identifier}
            autoComplete="username"
            disabled={submitting}
            error={error?.field === "identifier" ? error.messages : undefined}
            hint={registering && error?.field !== "identifier" ? usernameFormat : undefined}
            onChange={(value) => { setIdentifier(value); clearError(); }}
          />
          {registering ? (
            <TextField
              id="email"
              label="E-mail"
              type="email"
              value={email}
              autoComplete="email"
              disabled={submitting}
              error={error?.field === "email" ? error.messages : undefined}
              onChange={(value) => { setEmail(value); clearError(); }}
            />
          ) : null}
          <PasswordField
            key={`password-${formVersion}`}
            id="password"
            label="Пароль"
            value={password}
            autoComplete={registering ? "new-password" : "current-password"}
            disabled={submitting}
            error={error?.field === "password" ? error.messages : undefined}
            onChange={(value) => { setPassword(value); clearError(); }}
          />
          {registering ? (
            <PasswordField
              key={`confirmation-${formVersion}`}
              id="confirmation"
              label="Повторите пароль"
              visibilityTarget="подтверждение пароля"
              value={confirmation}
              autoComplete="new-password"
              disabled={submitting}
              error={error?.field === "confirmation" ? error.messages : undefined}
              onChange={(value) => { setConfirmation(value); clearError(); }}
            />
          ) : null}
          {error && !error.field ? <FieldError id="auth-error" messages={error.messages} /> : null}
          <Button type="submit" className="w-full" disabled={!filled || submitting}>
            {registering ? "Зарегистрироваться" : "Войти"}
          </Button>
        </form>
        <Button
          className="mt-3 w-full"
          variant="ghost"
          disabled={submitting}
          onClick={switchMode}
        >
          {registering ? "Ко входу" : "Создать аккаунт"}
        </Button>
      </div>
    </section>
  );
}
