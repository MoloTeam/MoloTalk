import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AppRoutes } from "./App";
import { AppProvider } from "./AppProvider";
import { createApp, type CreateAppOptions } from "./createApp";
import { AuthError } from "../sync/authError";
import { authApi, deferred, ready, sharedSession, testProfile, testTokens } from "../sync/test/authFixtures";

const chatId = "01ARZ3NDEKTSV4RRFFQ69G5FA4";

function Location() {
  return <output aria-label="Current path">{useLocation().pathname}</output>;
}

function renderAt(path: string, options: CreateAppOptions = {}) {
  const app = createApp({
    api: authApi(),
    socket: { connect: () => () => {} },
    session: sharedSession().tab(),
    ...options,
  });
  render(
    <AppProvider app={app}>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
        <Location />
      </MemoryRouter>
    </AppProvider>,
  );
  return app;
}

function enter(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

afterEach(cleanup);

describe("routes", () => {
  it("waits for restoration and opens the same direct chat route after reload", async () => {
    const connect = vi.fn(() => () => {});
    const profile = deferred<typeof testProfile>();
    renderAt(`/chats/${chatId}`, {
      session: sharedSession(ready()).tab(),
      api: authApi({ getMe: () => profile.promise }),
      socket: { connect },
    });

    expect(screen.getByText("Восстанавливаем сеанс…")).toBeDefined();
    expect(connect).not.toHaveBeenCalled();
    await act(async () => profile.resolve(testProfile));
    expect(screen.getByRole("region", { name: "История и статусы" }).textContent).toContain(`Диалог: ${chatId}`);
    expect(screen.getByRole("region", { name: "Редактор" }).textContent).toContain(`Диалог: ${chatId}`);
    expect(screen.getByLabelText("Current path").textContent).toBe(`/chats/${chatId}`);
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it.each(["/", "/chats", "/profile", `/chats/${chatId}`])("protects %s without starting a socket", (path) => {
    const connect = vi.fn(() => () => {});
    renderAt(path, { socket: { connect } });

    expect(screen.getByRole("heading", { name: "Вход" })).toBeDefined();
    expect(screen.getByLabelText("Current path").textContent).toBe("/login");
    expect(connect).not.toHaveBeenCalled();
  });

  it("ends realtime and clears protected state on logout", async () => {
    const close = vi.fn();
    const logout = vi.fn(async () => {});
    const app = renderAt(`/chats/${chatId}`, {
      session: sharedSession(ready()).tab(),
      api: authApi({ logout }),
      socket: { connect: () => close },
    });
    await screen.findByRole("region", { name: "История и статусы" });
    act(() => app.actions.selectChat(chatId));
    fireEvent.click(screen.getByRole("button", { name: "Выйти" }));

    await screen.findByRole("heading", { name: "Вход" });
    expect(logout).toHaveBeenCalledExactlyOnceWith(testTokens.accessToken);
    expect(close).toHaveBeenCalledTimes(1);
    expect(app.store.getState()).toMatchObject({ profile: null, selectedChatId: null, connection: "closed" });
    expect(screen.queryByRole("region", { name: "История и статусы" })).toBeNull();
  });

  it("shows the not-found screen for an unknown path", () => {
    renderAt("/unknown/path");

    expect(screen.getByRole("heading", { name: "Страница не найдена" })).toBeDefined();
  });
});

describe("auth forms", () => {
  it("requires login fields, blocks duplicate submission and opens dialogs on success", async () => {
    const response = deferred<typeof testTokens>();
    const login = vi.fn(() => response.promise);
    renderAt("/login", { api: authApi({ login }) });

    const submit = screen.getByRole<HTMLButtonElement>("button", { name: "Войти" });
    const form = screen.getByRole("form", { name: "Вход" });
    expect(submit.disabled).toBe(true);
    fireEvent.submit(form);
    expect(login).not.toHaveBeenCalled();
    enter("Логин или e-mail", "alice");
    enter("Пароль", "App#123");
    expect(submit.disabled).toBe(false);
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(submit.disabled).toBe(true);
    await vi.waitFor(() => expect(login).toHaveBeenCalledExactlyOnceWith({ identifier: "alice", password: "App#123" }));
    await act(async () => response.resolve(testTokens));
    expect(screen.getByLabelText("Current path").textContent).toBe("/chats");
  });

  it("requires a display name and links the occupied identifier error to its field", async () => {
    const register = vi.fn(async () => testTokens).mockRejectedValueOnce(new AuthError("identifier_taken"));
    renderAt("/login", { api: authApi({ register }) });
    fireEvent.click(screen.getByRole("button", { name: "Создать аккаунт" }));
    enter("Логин или e-mail", "alice@example.test");
    enter("Пароль", "App#123");

    const submit = screen.getByRole<HTMLButtonElement>("button", { name: "Зарегистрироваться" });
    expect(submit.disabled).toBe(true);
    enter("Отображаемое имя", "Alice");
    fireEvent.click(submit);

    const error = await screen.findByRole("alert");
    expect(error.textContent).toBe("Этот логин или e-mail уже занят.");
    expect(screen.getByLabelText("Логин или e-mail").getAttribute("aria-describedby")).toBe(error.id);
    expect(screen.getByLabelText("Current path").textContent).toBe("/login");
    enter("Логин или e-mail", "new@example.test");
    fireEvent.click(submit);
    await vi.waitFor(() => expect(screen.getByLabelText("Current path").textContent).toBe("/chats"));
    expect(register).toHaveBeenLastCalledWith({
      identifier: "new@example.test", displayName: "Alice", password: "App#123",
    });
  });

  it.each([
    ["Aa1!b", /от 6 до 64/],
    ["Aa1!" + "b".repeat(61), /от 6 до 64/],
    ["Aa1!🙂bc", /Допустимы латинские/],
    ["aaaaa1!", /Добавьте заглавную/],
  ])("shows the violated password rule before sending a request", (password, message) => {
    const register = vi.fn(async () => testTokens);
    renderAt("/login", { api: authApi({ register }) });
    fireEvent.click(screen.getByRole("button", { name: "Создать аккаунт" }));
    enter("Логин или e-mail", "alice");
    enter("Отображаемое имя", "Alice");
    enter("Пароль", password);
    fireEvent.click(screen.getByRole("button", { name: "Зарегистрироваться" }));

    const error = screen.getByRole("alert");
    expect(error.textContent).toMatch(message);
    expect(error.textContent).not.toContain(password);
    expect(screen.getByLabelText("Пароль").getAttribute("aria-describedby")).toBe(error.id);
    expect(register).not.toHaveBeenCalled();
  });

  it.each([
    ["unauthenticated", "Неверный логин, e-mail или пароль."],
    ["login_limited", "Слишком много попыток входа. Попробуйте позже."],
    ["unavailable", "Сервис авторизации временно недоступен. Попробуйте ещё раз."],
  ] as const)("shows safe feedback for %s without signing in", async (reason, message) => {
    const login = vi.fn(async () => { throw new AuthError(reason); });
    const app = renderAt("/login", { api: authApi({ login }) });
    enter("Логин или e-mail", "alice");
    enter("Пароль", "old-pw");
    fireEvent.click(screen.getByRole("button", { name: "Войти" }));

    expect((await screen.findByRole("alert")).textContent).toBe(message);
    expect(login).toHaveBeenCalledTimes(1);
    expect(app.store.getState().session).toBe("anonymous");
  });
});
