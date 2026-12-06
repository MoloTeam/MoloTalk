import { createContext, useContext, useEffect, type ReactNode } from "react";

import { useAppSelector } from "./AppProvider";
import { ProfileContent } from "../features/access/ProfileScreen";
import { GroupMembers } from "../features/dialogs/GroupControls";
import { Sheet } from "../ui/primitives";

export type ShellPanel = "profile" | "members";

export interface ShellPanelValue {
  panel: ShellPanel | null;
  openPanel(panel: ShellPanel, trigger: HTMLElement): void;
  closePanel(): void;
}

const ShellPanelContext = createContext<ShellPanelValue | null>(null);

export function ShellPanelProvider({ value, children }: { value: ShellPanelValue; children: ReactNode }) {
  return <ShellPanelContext.Provider value={value}>{children}</ShellPanelContext.Provider>;
}

export function useShellPanel(): ShellPanelValue {
  const value = useContext(ShellPanelContext);
  if (!value) throw new Error("ShellPanelProvider is missing");
  return value;
}

export function panelFromState(state: unknown): ShellPanel | null {
  if (!state || typeof state !== "object" || !("panel" in state)) return null;
  const panel = (state as { panel?: unknown }).panel;
  return panel === "profile" || panel === "members" ? panel : null;
}

export function stateWithoutPanel(state: unknown): Record<string, unknown> | null {
  if (!state || typeof state !== "object") return null;
  const rest = { ...(state as Record<string, unknown>) };
  delete rest.panel;
  return Object.keys(rest).length ? rest : null;
}

export function ShellPanelHost({ panel, onClose }: { panel: ShellPanel | null; onClose(): void }) {
  const card = useAppSelector((state) => state.dialogCard);
  const selected = card.chat;

  useEffect(() => {
    if (panel !== "members") return;
    if (card.status !== "ready") onClose();
  }, [card.status, onClose, panel]);

  if (!panel) return null;
  if (panel === "members" && (!selected || selected.kind !== "group")) return null;

  return (
    <Sheet
      open
      onOpenChange={(open) => { if (!open) onClose(); }}
      title={panel === "profile" ? "Профиль" : "Участники группы"}
      description={panel === "profile" ? "Настройки профиля" : "Участники открытого группового диалога"}
    >
      {panel === "profile" ? <ProfileContent compact /> : selected ? <GroupMembers chat={selected} embedded /> : null}
    </Sheet>
  );
}
