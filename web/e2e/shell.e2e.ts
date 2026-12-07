import { expect, test, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";

import { registerAccount } from "./pages/auth.ts";
import { explicitViewportContext, testContext } from "./pages/context.ts";
import { ChatPage, DialogsPage, ShellPage } from "./pages/shell.ts";

function account(role: string) {
  const username = `${role}_${randomBytes(5).toString("hex")}`;
  return { username, name: role, email: `${username}@example.test`, password: `Aa1!${randomBytes(12).toString("hex")}` };
}

async function register(page: Page, user: ReturnType<typeof account>) {
  await registerAccount(page, user);
}

test("responsive shell keeps list state and supports mobile panels", {
  annotation: { type: "report-scenario", description: "responsive-shell" },
}, async ({ browser, baseURL }) => {
  if (!baseURL) throw new Error("Missing isolated Compose endpoint");
  const owner = account("mobile");
  const peer = { ...account("peer"), name: "Очень длинное имя собеседника для проверки переноса" };
  const ownerContext = await explicitViewportContext(browser, baseURL, { width: 390, height: 844 });
  const peerContext = await testContext(browser, baseURL);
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
    await expect(dialogs.search).toHaveCSS("font-size", "16px");
    await expect(page.locator('meta[name="viewport"]')).toHaveAttribute("content", /viewport-fit=cover/u);
    await expect(page.locator('meta[name="viewport"]')).toHaveAttribute("content", /interactive-widget=resizes-content/u);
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

    await page.setViewportSize({ width: 1024, height: 800 });
    await expect(dialogs.list).toBeVisible();
    await expect(new ChatPage(page).title).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth))
      .toBeLessThanOrEqual(0);

    await page.setViewportSize({ width: 767, height: 844 });
    await expect(dialogs.list).toBeHidden();
    await expect(new ChatPage(page).title).toBeVisible();

    await page.setViewportSize({ width: 320, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth))
      .toBeLessThanOrEqual(0);

    await page.setViewportSize({ width: 360, height: 844 });
    await expect(page.getByTestId("chats-layout")).toHaveAttribute("data-mobile", "true");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth))
      .toBeLessThanOrEqual(0);

    await page.setViewportSize({ width: 390, height: 844 });
    const chat = new ChatPage(page);
    const shell = new ShellPage(page);
    const devtools = await ownerContext.newCDPSession(page);
    await devtools.send("Emulation.setSafeAreaInsetsOverride", {
      insets: { top: 24, right: 12, bottom: 20, left: 12 },
    });
    await expect.poll(() => page.evaluate(() => {
      const app = document.querySelector("#root > div");
      if (!app) return null;
      const { paddingTop, paddingRight, paddingBottom, paddingLeft } = getComputedStyle(app);
      return [paddingTop, paddingRight, paddingBottom, paddingLeft];
    })).toEqual(["24px", "12px", "20px", "12px"]);

    await page.route("**/molotalk.v1.AuthService/Logout", (route) => route.abort(), { times: 1 });
    await shell.openAccount();
    await page.getByRole("menuitem", { name: "Выйти" }).click();
    await expect(page.getByRole("alert")).toHaveText("Не удалось завершить сеанс. Попробуйте выйти ещё раз.");
    await expect.poll(() => page.getByRole("form", { name: "Редактор" }).evaluate((editor) =>
      (window.visualViewport?.height ?? window.innerHeight) - editor.getBoundingClientRect().bottom,
    )).toBeGreaterThanOrEqual(20);
    await expect(page.getByRole("textbox", { name: "Текст сообщения" })).toHaveCSS("font-size", "16px");

    await devtools.send("Emulation.setSafeAreaInsetsOverride", { insets: {} });
    await devtools.detach();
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
