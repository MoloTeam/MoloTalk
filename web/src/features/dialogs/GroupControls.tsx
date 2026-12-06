import { Pencil, MoreHorizontal } from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { Code, ConnectError } from "@connectrpc/connect";

import { useAppSelector, useDialogActions } from "../../app/AppProvider";
import type { ChatSummary, Profile } from "../../state/store";
import { newClientId } from "../../sync/clientId";
import type { GroupCommand } from "../../sync/ports";
import { Avatar } from "../access/Avatar";
import { Button, IconButton, Input, Modal } from "../../ui/primitives";

const memberLimit = 100;
const roleLabels = { owner: "Владелец", admin: "Администратор", member: "Участник" };

function failure(cause: unknown, invites: boolean) {
  switch (ConnectError.from(cause).code) {
    case Code.FailedPrecondition:
      return invites ? "В группе может быть не больше 100 участников." : "Группа недоступна для этого действия.";
    case Code.PermissionDenied:
      return "Ваша роль больше не позволяет выполнить это действие.";
    case Code.NotFound:
      return "Группа или пользователь недоступны.";
    case Code.Unauthenticated:
      return "Войдите снова, чтобы выполнить действие.";
    default:
      return "Не удалось выполнить действие. Попробуйте ещё раз.";
  }
}

function userLabel(user: Profile) {
  return user.username ? `${user.displayName} (@${user.username})` : user.displayName;
}

function GroupUserPicker({ excluded, disabled, choose }: {
  excluded: ReadonlySet<string>;
  disabled: boolean;
  choose(user: Profile): void;
}) {
  const dialogs = useDialogActions();
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<{
    query: string; users: Profile[]; error: boolean;
  } | null>(null);
  const term = query.trim();
  const length = [...term].length;
  const searchable = length >= 2 && length <= 100;
  useEffect(() => {
    if (!searchable) return;
    let active = true;
    const timer = setTimeout(() => {
      void dialogs.findGroupUsers(term).then(
        (users) => { if (active) setResult({ query: term, users, error: false }); },
        () => { if (active) setResult({ query: term, users: [], error: true }); },
      );
    }, 150);
    return () => { active = false; clearTimeout(timer); };
  }, [dialogs, searchable, term]);

  const current = searchable && result?.query === term ? result : null;
  const users = useMemo(
    () => current?.users.filter((user) => !excluded.has(user.id)) ?? [],
    [current, excluded],
  );
  return (
    <div className="grid min-w-0 gap-2">
      <label htmlFor="group-member-search" className="text-sm font-medium">Найти участника</label>
      <Input
        id="group-member-search"
        type="search"
        value={query}
        maxLength={100}
        disabled={disabled}
        placeholder="Имя или @username"
        onChange={(event) => {
          const value = event.target.value;
          if (value.trim() !== term) setResult(null);
          setQuery(value);
        }}
      />
      {searchable && !current && <p role="status" className="text-sm text-muted">Поиск…</p>}
      {current?.error && <p role="alert" className="text-sm text-error">Не удалось найти участников. Измените запрос и попробуйте снова.</p>}
      {current && !current.error && users.length === 0 && <p className="text-sm text-muted">Подходящих пользователей нет.</p>}
      {users.length > 0 && <ul aria-label="Пользователи для группы" className="grid max-h-48 gap-1 overflow-y-auto">{users.map((user) => (
        <li key={user.id}>
          <button type="button" disabled={disabled} aria-label={`Добавить ${userLabel(user)}`} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-hover disabled:opacity-50" onClick={() => {
            choose(user);
            setQuery("");
            setResult(null);
          }}><Avatar id={user.avatarAttachmentId} name={user.displayName} size="sm" /><span className="min-w-0 truncate">{userLabel(user)}</span></button>
        </li>
      ))}</ul>}
    </div>
  );
}

export function CreateGroup() {
  const profile = useAppSelector((state) => state.profile);
  const dialogs = useDialogActions();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [members, setMembers] = useState<Profile[]>([]);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const attempt = useRef<{ signature: string; key: string } | null>(null);

  const excluded = new Set(members.map(({ id }) => id));
  if (profile) excluded.add(profile.id);
  const atLimit = members.length >= memberLimit - 1;
  const valid = name.trim().length > 0 && !name.includes("\0") && [...name].length <= 100;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid || pending) return;
    const ids = members.map(({ id }) => id).sort();
    const signature = JSON.stringify([name, ids]);
    if (attempt.current?.signature !== signature) attempt.current = { signature, key: newClientId() };
    setError("");
    setPending(true);
    try {
      const chatId = await dialogs.createGroup(name, ids, attempt.current.key);
      if (chatId) {
        close();
        navigate(`/chats/${chatId}`);
      }
    } catch (cause) {
      setError(failure(cause, true));
    } finally {
      setPending(false);
    }
  }

  function close() {
    setOpen(false);
    setName("");
    setMembers([]);
    setError("");
    attempt.current = null;
  }

  if (!open) {
    return (
      <IconButton label="Новая группа" className="size-10 shrink-0 border border-border bg-surface" onClick={() => setOpen(true)}>
        <Pencil aria-hidden="true" className="size-4" />
      </IconButton>
    );
  }
  return (
    <Modal open onOpenChange={(next) => { if (!next) close(); }} title="Новая группа" description="Название и участники" wide>
      <form className="grid min-w-0 gap-4 [overflow-wrap:anywhere]" aria-label="Создание группы" onSubmit={(event) => void submit(event)}>
        <div className="grid gap-1.5">
          <label htmlFor="group-name" className="text-sm font-medium">Название группы</label>
          <Input id="group-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={200} disabled={pending} autoFocus />
        </div>
        <GroupUserPicker excluded={excluded} disabled={pending || atLimit} choose={(user) => {
          setMembers((current) => [...current, user]);
        }} />
        {atLimit && <p role="status" className="text-sm text-muted">В группе может быть не больше 100 участников.</p>}
        {members.length > 0 && <ul aria-label="Выбранные участники" className="grid gap-1.5">{members.map((user) => (
          <li key={user.id} className="flex items-center gap-2 rounded-md border border-border bg-surface px-2 py-1.5">
            <Avatar id={user.avatarAttachmentId} name={user.displayName} size="sm" />
            <span className="min-w-0 flex-1 truncate text-sm">{userLabel(user)}</span>
            <button type="button" className="text-xs text-muted underline" disabled={pending} onClick={() => setMembers((current) =>
              current.filter(({ id }) => id !== user.id))}>Убрать</button>
          </li>
        ))}</ul>}
        {error && <p role="alert" className="text-sm text-error">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" disabled={pending} onClick={close}>Отмена</Button>
          <Button type="submit" disabled={!valid || pending}>Создать группу</Button>
        </div>
      </form>
    </Modal>
  );
}

export function GroupMembers({ chat, embedded = false }: { chat: ChatSummary; embedded?: boolean }) {
  const profile = useAppSelector((state) => state.profile);
  const presence = useAppSelector((state) => state.presence);
  const userId = profile?.id;
  const dialogs = useDialogActions();
  const navigate = useNavigate();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const members = useMemo(() => chat.members ?? [], [chat.members]);
  const actor = members.find(({ id }) => id === userId);
  const owner = actor?.role === "owner";
  const canManage = owner || actor?.role === "admin";
  const excluded = useMemo(() => new Set(members.map(({ id }) => id)), [members]);
  const atLimit = members.length >= memberLimit;

  async function run(command: GroupCommand) {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      const active = await dialogs.changeGroup(chat.id, command);
      if (active && command.kind === "leave") navigate("/chats", { replace: true });
    } catch (cause) {
      setError(failure(cause, command.kind === "add"));
    } finally {
      setPending(false);
    }
  }

  const body = (
    <>
      <ul aria-label="Участники группы" data-testid="group-members" className="grid gap-1">
        {members.map((member) => {
          const canChangeRole = member.id !== userId && member.role !== "owner"
            && (owner || (actor?.role === "admin" && member.role === "member"));
          const canRemove = member.id !== userId && member.role !== "owner" && canManage;
          const hasMenu = canChangeRole || canRemove;
          return (
            <li key={member.id} className="flex min-w-0 items-center gap-2 rounded-md px-2 py-2 hover:bg-hover/60">
              <Avatar id={member.avatarAttachmentId} name={member.displayName} size="sm" presence={presence[member.id]} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-text">{member.displayName}</p>
                <p className="truncate text-xs text-muted">{roleLabels[member.role]}</p>
              </div>
              {hasMenu ? (
                <DropdownMenu.Root>
                  <DropdownMenu.Trigger asChild>
                    <IconButton label={`Действия участника ${member.displayName}`} className="size-8">
                      <MoreHorizontal aria-hidden="true" className="size-4" />
                    </IconButton>
                  </DropdownMenu.Trigger>
                  <DropdownMenu.Portal>
                    <DropdownMenu.Content align="end" className="z-[60] min-w-52 rounded-md border border-border bg-surface p-1.5 text-text shadow-panel">
                      {canChangeRole && (
                        <DropdownMenu.Item className="flex cursor-pointer items-center gap-2 rounded-sm px-2.5 py-2 text-sm outline-none data-[highlighted]:bg-hover"
                          onSelect={() => void run({ kind: "role", userId: member.id, role: member.role === "admin" ? "member" : "admin" })}>
                          {member.role === "admin" ? "Снять роль администратора" : "Назначить администратором"}
                        </DropdownMenu.Item>
                      )}
                      {canRemove && (
                        <DropdownMenu.Item className="flex cursor-pointer items-center gap-2 rounded-sm px-2.5 py-2 text-sm text-error outline-none data-[highlighted]:bg-error/10"
                          onSelect={() => void run({ kind: "remove", userId: member.id })}>Исключить</DropdownMenu.Item>
                      )}
                    </DropdownMenu.Content>
                  </DropdownMenu.Portal>
                </DropdownMenu.Root>
              ) : null}
            </li>
          );
        })}
      </ul>
      {canManage && (atLimit ? <p role="status" className="text-sm text-muted">В группе может быть не больше 100 участников.</p>
        : <GroupUserPicker excluded={excluded} disabled={pending}
          choose={(user) => void run({ kind: "add", userId: user.id })} />)}
      {error && <p role="alert" className="text-sm text-error">{error}</p>}
      {actor && <Button type="button" variant="secondary" disabled={pending} onClick={() => void run({ kind: "leave" })}>Покинуть группу</Button>}
    </>
  );

  return embedded ? (
    <div className="grid min-w-0 gap-3 [overflow-wrap:anywhere]">{body}</div>
  ) : (
    <details className="grid min-w-0 gap-3 [overflow-wrap:anywhere]">
      <summary>Участники ({members.length})</summary>
      {body}
    </details>
  );
}
