import { useAppSelector } from "../../app/AppProvider";
import { cn } from "../../ui/primitives";

export function PresenceLabel({ userId, testId = "presence-label" }: { userId: string; testId?: string }) {
  const status = useAppSelector((state) => state.presence[userId]);
  if (!status) return null;
  return (
    <span
      className={cn("presence-label text-xs", status === "online" ? "text-success" : "text-muted")}
      data-testid={testId}
      data-presence={status}
    >
      {status === "online" ? "В сети" : "Не в сети"}
    </span>
  );
}
