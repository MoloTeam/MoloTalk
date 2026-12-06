import { useEffect, useState } from "react";
import { useAvatarActions } from "../../app/AppProvider";
import type { VisiblePresence } from "../../state/store";
import { cn } from "../../ui/primitives";

const sizes = {
  sm: "size-8 text-sm",
  md: "size-10 text-base",
  lg: "size-14 text-xl",
} as const;

export function Avatar({
  id,
  name,
  large = false,
  size,
  presence,
  testId,
}: {
  id?: string;
  name: string;
  large?: boolean;
  size?: keyof typeof sizes;
  presence?: VisiblePresence;
  testId?: string;
}) {
  const actions = useAvatarActions();
  const [preview, setPreview] = useState<{ id: string; url: string }>();
  const [failed, setFailed] = useState<string>();
  useEffect(() => id ? actions.watch(id, (url) => setPreview(url ? { id, url } : undefined)) : undefined, [actions, id]);
  const url = preview?.id === id && preview?.url !== failed ? preview?.url : undefined;
  const dimensions = size ?? (large ? "lg" : "md");
  const face = url ? (
    <img
      className={cn("avatar size-full rounded-full object-cover")}
      src={url}
      alt={large || dimensions === "lg" ? `Аватар ${name}` : ""}
      onError={() => setFailed(url)}
    />
  ) : (
    <span
      className={cn("avatar avatar-placeholder grid size-full place-items-center rounded-full bg-hover font-semibold text-muted")}
      aria-hidden="true"
    >
      {Array.from(name.trim())[0]?.toUpperCase() ?? "?"}
    </span>
  );

  return (
    <span className={cn("relative inline-flex shrink-0", sizes[dimensions])} data-testid={testId ?? "avatar"}>
      {face}
      {presence ? (
        <span
          className={cn(
            "absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full border-2 border-surface",
            presence === "online" ? "bg-success" : "bg-subtle",
          )}
          aria-label={presence === "online" ? "В сети" : "Не в сети"}
          data-testid="avatar-presence"
        />
      ) : null}
    </span>
  );
}
