import { useAppSelector } from "../../app/AppProvider";

export function PresenceLabel({ userId }: { userId: string }) {
  const status = useAppSelector((state) => state.presence[userId]);
  if (!status) return null;
  return <span className={`presence-label presence-label-${status}`}>
    {status === "online" ? "В сети" : "Не в сети"}
  </span>;
}
