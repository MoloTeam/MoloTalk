import { useRef, useState } from "react";
import { Eye, EyeOff } from "lucide-react";

import { Input, cn } from "../../ui/primitives";

export function FieldError({ id, messages }: { id: string; messages: string[] }) {
  return (
    <div id={id} role="alert" className="space-y-1 text-sm text-error">
      {messages.map((message) => <p key={message}>{message}</p>)}
    </div>
  );
}

export function PasswordField({
  id,
  label,
  visibilityTarget = "пароль",
  value,
  autoComplete,
  disabled,
  error,
  onChange,
}: {
  id: string;
  label: string;
  visibilityTarget?: string;
  value: string;
  autoComplete: string;
  disabled?: boolean;
  error?: string[];
  onChange(value: string): void;
}) {
  const [visible, setVisible] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const errorId = `${id}-error`;
  return (
    <div className="grid min-w-0 gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-text">{label}</label>
      <div className="relative">
        <Input
          ref={input}
          id={id}
          name={id}
          type={visible ? "text" : "password"}
          autoComplete={autoComplete}
          required
          disabled={disabled}
          value={value}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          className="pr-12"
          onChange={(event) => onChange(event.target.value)}
        />
        <button
          type="button"
          aria-label={`${visible ? "Скрыть" : "Показать"} ${visibilityTarget}`}
          aria-controls={id}
          disabled={disabled}
          className="absolute right-1 top-1/2 inline-grid size-9 -translate-y-1/2 place-items-center rounded-md text-muted hover:bg-hover focus-visible:bg-hover disabled:opacity-50"
          onClick={() => {
            setVisible((current) => !current);
            requestAnimationFrame(() => input.current?.focus());
          }}
        >
          {visible ? <EyeOff aria-hidden="true" className="size-4" /> : <Eye aria-hidden="true" className="size-4" />}
        </button>
      </div>
      {error ? <FieldError id={errorId} messages={error} /> : null}
    </div>
  );
}

export function TextField({
  id,
  label,
  value,
  autoComplete,
  type = "text",
  disabled,
  error,
  hint,
  onChange,
  className,
}: {
  id: string;
  label: string;
  value: string;
  autoComplete: string;
  type?: "text" | "email";
  disabled?: boolean;
  error?: string[];
  hint?: string;
  onChange(value: string): void;
  className?: string;
}) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = `${id}-error`;
  return (
    <div className="grid min-w-0 gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-text">{label}</label>
      <Input
        id={id}
        name={id}
        type={type}
        autoComplete={autoComplete}
        autoCapitalize={id === "identifier" ? "none" : undefined}
        spellCheck={id === "identifier" ? false : undefined}
        required
        disabled={disabled}
        value={value}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? errorId : hintId}
        className={cn("min-w-0", className)}
        onChange={(event) => onChange(event.target.value)}
      />
      {hint && !error ? <p id={hintId} className="text-xs text-muted">{hint}</p> : null}
      {error ? <FieldError id={errorId} messages={error} /> : null}
    </div>
  );
}
