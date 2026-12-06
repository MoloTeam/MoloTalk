import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";

import { newClientId } from "../src/sync/clientId.ts";
import { ChatPage, DialogsPage } from "./pages/shell.ts";

function account(role: string) {
  const username = `${role}_${randomBytes(5).toString("hex")}`;
  return { username, name: role, email: `${username}@example.test`, password: `Aa1!${randomBytes(12).toString("hex")}` };
}

async function context(browser: Browser, baseURL: string, viewport?: { width: number; height: number }): Promise<BrowserContext> {
  return browser.newContext({
    baseURL,
    ignoreHTTPSErrors: true,
    serviceWorkers: "block",
    ...(viewport ? { viewport, hasTouch: true, isMobile: true } : {}),
  });
}

async function register(page: Page, user: ReturnType<typeof account>) {
  await page.goto("/login");
  await page.getByRole("button", { name: "Создать аккаунт" }).click();
  await page.getByLabel("Отображаемое имя").fill(user.name);
  await page.getByLabel("Username", { exact: true }).fill(user.username);
  await page.getByLabel("E-mail", { exact: true }).fill(user.email);
  await page.getByLabel("Пароль", { exact: true }).fill(user.password);
  await page.getByRole("button", { name: "Зарегистрироваться" }).click();
  await expect(page).toHaveURL(/\/chats$/u);
}

test("message actions open from the context menu and a touch long press", async ({ browser, baseURL }) => {
  if (!baseURL) throw new Error("Missing isolated Compose endpoint");
  const owner = account("actions");
  const peer = account("actionspeer");
  const desktop = await context(browser, baseURL);
  const peerContext = await context(browser, baseURL);
  const mobile = await context(browser, baseURL, { width: 390, height: 844 });
  const mobilePage = await mobile.newPage();
  const ownerPage = await desktop.newPage();
  const peerPage = await peerContext.newPage();
  try {
    await register(ownerPage, owner);
    await register(peerPage, peer);
    await ownerPage.goto("/chats");
    await new DialogsPage(ownerPage).openPeer(peer.name, peer.username);
    const chat = new ChatPage(ownerPage);
    await chat.composer.write("Действия автора");
    await chat.composer.submit();
    const bubble = ownerPage.getByTestId("message-bubble").filter({ hasText: "Действия автора" });

    await bubble.click({ button: "right" });
    await ownerPage.getByRole("menuitem", { name: "Редактировать" }).click();
    await expect(ownerPage.getByRole("textbox", { name: "Текст правки" })).toBeFocused();
    await ownerPage.getByRole("button", { name: "Отмена" }).click();

    const path = new URL(ownerPage.url()).pathname;
    await mobilePage.goto("/login");
    await mobilePage.getByLabel("Username или e-mail").fill(owner.username);
    await mobilePage.getByLabel("Пароль", { exact: true }).fill(owner.password);
    await mobilePage.getByRole("button", { name: "Войти", exact: true }).click();
    await expect(mobilePage).toHaveURL(/\/chats$/u);
    await mobilePage.goto(path);
    const mobileBubble = mobilePage.getByTestId("message-bubble").filter({ hasText: "Действия автора" });
    await expect(mobileBubble).toBeVisible();
    await mobileBubble.dispatchEvent("pointerdown", {
      pointerType: "touch", isPrimary: true, pointerId: 1, clientX: 120, clientY: 120,
    });
    await expect(mobilePage.getByRole("dialog", { name: "Действия с сообщением" })).toBeVisible({ timeout: 2_000 });
    await mobilePage.getByRole("button", { name: "Редактировать" }).click();
    await expect(mobilePage.getByRole("textbox", { name: "Текст правки" })).toBeFocused();
    await mobilePage.getByRole("button", { name: "Отмена" }).click();
    await expect(mobilePage.getByRole("textbox", { name: "Текст правки" })).toHaveCount(0);
  } finally {
    await Promise.all([desktop.close(), peerContext.close(), mobile.close()]);
  }
});

test("history keeps its anchor and offers a counted return while reading above", async ({ browser, baseURL }) => {
  if (!baseURL) throw new Error("Missing isolated Compose endpoint");
  const owner = account("history");
  const peer = account("historypeer");
  const ownerContext = await context(browser, baseURL);
  const peerContext = await context(browser, baseURL);
  const ownerPage = await ownerContext.newPage();
  const peerPage = await peerContext.newPage();
  try {
    await register(ownerPage, owner);
    await register(peerPage, peer);
    const historyRequest = ownerPage.waitForRequest((request) => request.url().endsWith("/GetMessages"));
    await new DialogsPage(ownerPage).openPeer(peer.name, peer.username);
    const authorization = await (await historyRequest).headerValue("authorization");
    expect(authorization).toMatch(/^Bearer /u);
    const chatId = new URL(ownerPage.url()).pathname.split("/").at(-1)!;
    for (let index = 0; index < 55; index++) {
      const response = await ownerPage.request.post(`${baseURL}/molotalk.v1.ChatService/SendMessage`, {
        headers: { Authorization: authorization!, "Connect-Protocol-Version": "1" },
        data: {
          chatId, clientMessageId: newClientId(),
          text: index === 0 ? "Оченьдлинноесловобезпробелов".repeat(12) : `scroll-${index}`,
        },
      });
      expect(response.ok()).toBe(true);
    }
    await ownerPage.reload();
    const chat = new ChatPage(ownerPage);
    await expect(chat.rows).toHaveCount(50);
    const scroller = chat.history;
    const before = await scroller.evaluate((element) => {
      element.scrollTop = 0;
      const rect = element.getBoundingClientRect();
      const row = [...element.querySelectorAll<HTMLElement>("[data-message-id]")]
        .find((item) => item.getBoundingClientRect().bottom > rect.top);
      const marker = row ? { id: row.dataset.messageId!, offset: row.getBoundingClientRect().top - rect.top } : null;
      element.dispatchEvent(new Event("scroll"));
      return marker;
    });
    expect(before).not.toBeNull();
    await expect(chat.rows).toHaveCount(55);
    await expect.poll(async () => scroller.evaluate((element, marker) => {
      const row = element.querySelector<HTMLElement>(`[data-message-id="${marker.id}"]`);
      const offset = row ? row.getBoundingClientRect().top - element.getBoundingClientRect().top : Infinity;
      return Math.abs(offset - marker.offset);
    }, before!)).toBeLessThan(2);

    const [anchor, next] = await scroller.evaluate((element) => {
      const { top, bottom } = element.getBoundingClientRect();
      return [...element.querySelectorAll<HTMLElement>("[data-message-id]")]
        .filter((row) => {
          const rect = row.getBoundingClientRect();
          return rect.bottom > top && rect.top < bottom;
        })
        .slice(0, 2)
        .map((row) => ({ id: row.dataset.messageId!, offset: row.getBoundingClientRect().top - top }));
    });
    expect(anchor).toBeDefined();
    expect(next).toBeDefined();
    const deletion = await ownerPage.request.post(`${baseURL}/molotalk.v1.ChatService/DeleteMessage`, {
      headers: { Authorization: authorization!, "Connect-Protocol-Version": "1" },
      data: { chatId, messageId: anchor!.id },
    });
    expect(deletion.ok()).toBe(true);
    await expect(chat.rows).toHaveCount(54);
    await expect.poll(() => scroller.evaluate((element, marker) => {
      const row = element.querySelector<HTMLElement>(`[data-message-id="${marker.id}"]`);
      const offset = row ? row.getBoundingClientRect().top - element.getBoundingClientRect().top : Infinity;
      return Math.abs(offset - marker.offset);
    }, next!)).toBeLessThan(2);

    await peerPage.goto("/chats");
    const peerHistory = peerPage.waitForRequest((request) => request.url().endsWith("/GetMessages"));
    await new DialogsPage(peerPage).openPeer(owner.name, owner.username);
    const peerAuthorization = await (await peerHistory).headerValue("authorization");
    expect(peerAuthorization).toMatch(/^Bearer /u);
    const peerChatId = new URL(peerPage.url()).pathname.split("/").at(-1)!;
    const delivered = await peerPage.request.post(`${baseURL}/molotalk.v1.ChatService/SendMessage`, {
      headers: { Authorization: peerAuthorization!, "Connect-Protocol-Version": "1" },
      data: { chatId: peerChatId, clientMessageId: newClientId(), text: "Новое у конца" },
    });
    expect(delivered.ok()).toBe(true);
    await expect(ownerPage.getByTestId("message-list")).toContainText("Новое у конца");
    await expect(chat.toLatest).toContainText("1");
    await chat.toLatest.click();
    await expect(chat.toLatest).toHaveCount(0);
    await ownerPage.setViewportSize({ width: 320, height: 844 });
    await expect.poll(() => ownerPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  } finally {
    await Promise.all([ownerContext.close(), peerContext.close()]);
  }
});
