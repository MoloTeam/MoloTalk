import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";

import { ChatPage, DialogsPage, ShellPage } from "./pages/shell.ts";

function account(role: string) {
  const username = `${role}_${randomBytes(5).toString("hex")}`;
  return { username, name: role, email: `${username}@example.test`, password: `Aa1!${randomBytes(12).toString("hex")}` };
}

async function context(browser: Browser, baseURL: string, viewport?: { width: number; height: number }): Promise<BrowserContext> {
  return browser.newContext({
    baseURL,
    ignoreHTTPSErrors: true,
    serviceWorkers: "block",
    ...(viewport ? { viewport, hasTouch: viewport.width < 768 } : {}),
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

test("responsive shell keeps list state and supports mobile panels", async ({ browser, baseURL }) => {
  if (!baseURL) throw new Error("Missing isolated Compose endpoint");
  const owner = account("mobile");
  const peer = { ...account("peer"), name: "Очень длинное имя собеседника для проверки переноса" };
  const ownerContext = await context(browser, baseURL, { width: 390, height: 844 });
  const peerContext = await context(browser, baseURL);
  try {
    const page = await ownerContext.newPage();
    const peerPage = await peerContext.newPage();
    await register(page, owner);
    await register(peerPage, peer);

    const dialogs = new DialogsPage(page);
    let listCalls = 0;
    page.on("request", (request) => {
      if (request.url().endsWith("/molotalk.v1.ChatService/ListChats")) listCalls += 1;
    });
    await expect(dialogs.search).toBeVisible();
    const initialListCalls = listCalls;

    await dialogs.openPeer(peer.name, peer.username);
    await expect(page.getByTestId("chats-layout")).toHaveAttribute("data-mobile", "true");
    await expect(new ChatPage(page).title).toHaveText(peer.name);
    await expect(new ChatPage(page).back).toBeVisible();
    await expect.poll(() => listCalls).toBeGreaterThan(initialListCalls);
    const afterOpenCalls = listCalls;

    await page.setViewportSize({ width: 768, height: 844 });
    await expect(page.getByTestId("chats-layout")).toHaveAttribute("data-mobile", "false");
    await expect(dialogs.list).toBeVisible();
    await expect(new ChatPage(page).title).toBeVisible();

    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(dialogs.list).toBeVisible();
    await expect(new ChatPage(page).title).toBeVisible();

    await page.setViewportSize({ width: 767, height: 844 });
    await expect(dialogs.list).toBeHidden();
    await expect(new ChatPage(page).title).toBeVisible();

    await page.setViewportSize({ width: 320, height: 844 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);

    await page.setViewportSize({ width: 390, height: 844 });
    const chat = new ChatPage(page);
    await chat.backToList();
    await expect(dialogs.list).toBeVisible();
    await dialogs.search.fill(peer.username);
    await expect(dialogs.search).toHaveValue(peer.username);
    expect(listCalls).toBe(afterOpenCalls);

    await dialogs.row(peer.name).click();
    await expect(chat.title).toHaveText(peer.name);
    expect(listCalls).toBe(afterOpenCalls);
    await chat.backToList();
    await expect(dialogs.search).toHaveValue(peer.username);

    const shell = new ShellPage(page);
    await shell.accountMenu.tap();
    await page.getByRole("menuitem", { name: "Профиль" }).click();
    await expect(shell.profilePanel).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(shell.profilePanel).toHaveCount(0);
    await expect(shell.accountMenu).toBeFocused();

    await shell.openProfile();
    await page.goBack();
    await expect(shell.profilePanel).toHaveCount(0);
    await expect(page).toHaveURL(/\/chats$/u);

    await shell.chooseTheme("Тёмная");
    await expect(page.locator("html")).toHaveClass(/dark/u);
    await page.reload();
    await expect(page.locator("html")).toHaveClass(/dark/u);
  } finally {
    await Promise.all([ownerContext.close(), peerContext.close()]);
  }
});
