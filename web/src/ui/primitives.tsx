import { forwardRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from "react";
import { clsx, type ClassValue } from "clsx";
import { X } from "lucide-react";
import * as Dialog from "@radix-ui/react-dialog";

export function cn(...values: ClassValue[]) {
  return clsx(values);
}

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

const buttonVariants: Record<ButtonVariant, string> = {
  primary: "bg-accent text-accent-contrast hover:bg-accent-hover",
  secondary: "border border-border bg-surface text-text hover:bg-hover",
  ghost: "text-text hover:bg-hover",
  danger: "bg-error text-white hover:opacity-90",
};

export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  compact?: boolean;
}>(({ className, variant = "primary", compact = false, type = "button", ...props }, ref) => (
  <button
    ref={ref}
    type={type}
    className={cn(
      "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md font-medium transition-colors",
      "disabled:pointer-events-none disabled:opacity-50",
      compact ? "min-h-8 px-2.5 text-sm" : "min-h-10 px-3.5 text-sm",
      buttonVariants[variant],
      className,
    )}
    {...props}
  />
));
Button.displayName = "Button";

export const IconButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  variant?: ButtonVariant;
}>(({ className, label, variant = "ghost", type = "button", ...props }, ref) => (
  <button
    ref={ref}
    type={type}
    aria-label={label}
    title={label}
    className={cn(
      "inline-grid size-10 shrink-0 place-items-center rounded-md transition-colors",
      "disabled:pointer-events-none disabled:opacity-50",
      buttonVariants[variant],
      className,
    )}
    {...props}
  />
));
IconButton.displayName = "IconButton";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...props }, ref) => (
    <input
      ref={ref}
      className={cn(
        "min-h-10 w-full min-w-0 rounded-md border border-border bg-surface px-3 py-2 text-base text-text md:text-sm",
        "placeholder:text-subtle focus-visible:border-focus",
        className,
      )}
      {...props}
    />
  ),
);
Input.displayName = "Input";

export function Badge({ count }: { count: number }) {
  if (count <= 0) return null;
  const label = count > 99 ? "99+" : String(count);
  return (
    <span
      className="inline-flex min-w-6 shrink-0 items-center justify-center rounded-full bg-accent px-1.5 py-0.5 text-xs font-semibold text-accent-contrast"
      aria-label={`Непрочитанные сообщения: ${count}`}
    >
      {label}
    </span>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <span aria-hidden="true" className={cn("block animate-pulse rounded-md bg-hover", className)} />;
}

export function Modal({
  open,
  onOpenChange,
  title,
  description,
  children,
  wide = false,
  full = false,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  title: string;
  description?: string;
  children: ReactNode;
  wide?: boolean;
  full?: boolean;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50 backdrop-blur-[1px]" />
        <Dialog.Content
          data-testid="modal"
          className={cn(
            "safe-area fixed left-1/2 top-1/2 z-50 flex max-h-[88dvh] w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border border-border bg-surface text-text shadow-panel outline-none",
            full ? "h-[92dvh] w-[96vw] max-w-none" : wide ? "max-w-2xl" : "max-w-md",
          )}
        >
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-4 py-3">
            <div className="min-w-0">
              <Dialog.Title className="truncate text-base font-semibold text-text">{title}</Dialog.Title>
              {description ? <Dialog.Description className="mt-0.5 text-xs text-muted">{description}</Dialog.Description> : null}
            </div>
            <Dialog.Close asChild>
              <IconButton label="Закрыть панель"><X aria-hidden="true" className="size-5" /></IconButton>
            </Dialog.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function Sheet({
  open,
  onOpenChange,
  title,
  description,
  children,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40 data-[state=open]:animate-in" />
        <Dialog.Content
          data-testid="shell-panel"
          className={cn(
            "safe-area fixed z-50 flex flex-col border-border bg-surface text-text shadow-panel outline-none",
            "inset-y-0 right-0 w-full max-w-sm border-l",
            "max-md:inset-x-0 max-md:bottom-0 max-md:top-auto max-md:h-[85dvh] max-md:max-w-none max-md:rounded-t-2xl max-md:border-l-0 max-md:border-t",
          )}
        >
          <div className="flex min-h-14 shrink-0 items-center justify-between gap-3 border-b border-border px-4">
            <Dialog.Title className="text-base font-semibold text-text">{title}</Dialog.Title>
            <Dialog.Close asChild>
              <IconButton label="Закрыть панель"><X aria-hidden="true" className="size-5" /></IconButton>
            </Dialog.Close>
          </div>
          {description ? <Dialog.Description className="sr-only">{description}</Dialog.Description> : null}
          <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
