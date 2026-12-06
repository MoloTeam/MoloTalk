import { useRef } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { LogOut, Moon, Settings, Sun } from "lucide-react";

import { useAppActions, useAppSelector, useAppUi, useThemePreference } from "../app/AppProvider";
import { Avatar } from "../features/access/Avatar";
import { cn } from "./primitives";
import type { ThemePreference } from "./uiStore";

const themeLabels: Record<ThemePreference, string> = {
  system: "Системная",
  light: "Светлая",
  dark: "Тёмная",
};

const itemClass = "flex cursor-pointer select-none items-center gap-2 rounded-sm px-2.5 py-2 text-sm outline-none data-[highlighted]:bg-hover";

export function AccountMenu({ onProfile }: { onProfile(trigger: HTMLElement): void }) {
  const profile = useAppSelector((state) => state.profile);
  const actions = useAppActions();
  const ui = useAppUi();
  const theme = useThemePreference();
  const trigger = useRef<HTMLButtonElement>(null);

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          ref={trigger}
          type="button"
          aria-label="Меню аккаунта"
          className="flex min-h-10 max-w-[min(15rem,45vw)] items-center gap-2 rounded-md px-2 text-sm hover:bg-hover"
        >
          <Avatar id={profile?.avatarAttachmentId} name={profile?.displayName ?? "MoloTalk"} size="sm" />
          <span className="hidden truncate sm:inline">{profile?.displayName ?? "Аккаунт"}</span>
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={6}
          className="z-[60] min-w-56 rounded-md border border-border bg-surface p-1.5 text-text shadow-panel"
        >
          <DropdownMenu.Label className="truncate px-2.5 py-2 text-xs text-muted">
            {profile?.displayName ?? "Аккаунт"}
          </DropdownMenu.Label>
          <DropdownMenu.Item
            className={itemClass}
            onSelect={() => {
              if (trigger.current) onProfile(trigger.current);
            }}
          >
            <Settings aria-hidden="true" className="size-4" /> Профиль
          </DropdownMenu.Item>
          <DropdownMenu.Sub>
            <DropdownMenu.SubTrigger className={cn(itemClass, "data-[state=open]:bg-hover")}>
              {theme === "dark" ? <Moon aria-hidden="true" className="size-4" /> : <Sun aria-hidden="true" className="size-4" />}
              Тема
              <span className="ml-auto text-xs text-muted">{themeLabels[theme]}</span>
            </DropdownMenu.SubTrigger>
            <DropdownMenu.Portal>
              <DropdownMenu.SubContent
                sideOffset={4}
                className="z-[60] min-w-44 rounded-md border border-border bg-surface p-1.5 text-text shadow-panel"
              >
                <DropdownMenu.RadioGroup
                  value={theme}
                  onValueChange={(value) => ui.setTheme(value as ThemePreference)}
                >
                  {(Object.keys(themeLabels) as ThemePreference[]).map((value) => (
                    <DropdownMenu.RadioItem key={value} value={value} className={itemClass}>
                      <DropdownMenu.ItemIndicator aria-hidden="true">✓</DropdownMenu.ItemIndicator>
                      {themeLabels[value]}
                    </DropdownMenu.RadioItem>
                  ))}
                </DropdownMenu.RadioGroup>
              </DropdownMenu.SubContent>
            </DropdownMenu.Portal>
          </DropdownMenu.Sub>
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          <DropdownMenu.Item
            className={cn(itemClass, "text-error data-[highlighted]:bg-error/10")}
            onSelect={() => void actions.logout()}
          >
            <LogOut aria-hidden="true" className="size-4" /> Выйти
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
