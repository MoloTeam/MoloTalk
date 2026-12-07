import { expect, test } from "@playwright/test";
import { randomBytes } from "node:crypto";

import { AuthPage } from "./pages/auth.ts";
import { testContext } from "./pages/context.ts";

function account(role: string) {
  const username = `${role}_${randomBytes(5).toString("hex")}`;
  return { username, name: role, email: `${username}@example.test`, password: `Aa1!${randomBytes(12).toString("hex")}` };
}

test("registration rejects a mismatched confirmation in the selected browser mode", {
  annotation: { type: "report-scenario", description: "account-confirmation" },
}, async ({ browser, baseURL }) => {
  if (!baseURL) throw new Error("Missing isolated Compose endpoint");
  const context = await testContext(browser, baseURL);
  try {
    const page = await context.newPage();
    const user = account("confirm");
    const auth = new AuthPage(page);
    await page.goto("/login");
    await auth.openRegister();
    await auth.displayName.fill(user.name);
    await auth.username.fill(user.username);
    await auth.email.fill(user.email);
    await auth.password.fill(user.password);
    await auth.confirmation.fill(user.password + "x");
    await page.getByRole("button", { name: "Зарегистрироваться" }).click();
    await expect(page.getByRole("alert")).toHaveText("Пароли не совпадают.");
    await expect(page).toHaveURL(/\/login$/u);
    await auth.confirmation.fill(user.password);
    await page.getByRole("button", { name: "Зарегистрироваться" }).click();
    await expect(page).toHaveURL(/\/chats$/u);
  } finally {
    await context.close();
  }
});

test("account menu supports keyboard theme selection and retains the preference", {
  annotation: { type: "report-scenario", description: "account-theme-keyboard" },
}, async ({ browser, baseURL }) => {
  if (!baseURL) throw new Error("Missing isolated Compose endpoint");
  const context = await testContext(browser, baseURL);
  try {
    const page = await context.newPage();
    await new AuthPage(page).registerUser(account("theme"));
    const menu = page.getByRole("button", { name: "Меню аккаунта" });
    const theme = page.getByRole("menuitem", { name: /^Тема/u });
    const system = page.getByRole("menuitemradio", { name: "Системная" });
    const light = page.getByRole("menuitemradio", { name: "Светлая" });
    const dark = page.getByRole("menuitemradio", { name: "Тёмная" });

    await menu.press("Enter");
    await theme.press("ArrowRight");
    await expect(system).toBeFocused();
    await expect(system).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("ArrowDown");
    await expect(light).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(dark).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("html")).toHaveClass(/\bdark\b/u);
    await expect(menu).toBeFocused();

    await page.reload();
    await expect(page.locator("html")).toHaveClass(/\bdark\b/u);
    await menu.press("Enter");
    await theme.press("ArrowRight");
    await expect(dark).toHaveAttribute("aria-checked", "true");
  } finally {
    await context.close();
  }
});

test("profile avatar keeps a fixed circle and crops wide and high images", {
  annotation: { type: "report-scenario", description: "account-avatar-crop" },
}, async ({ browser, baseURL }) => {
  const mediaOrigin = process.env.MOLOTALK_E2E_MEDIA_ORIGIN;
  if (!baseURL || !mediaOrigin) throw new Error("Missing isolated Compose endpoint");
  const context = await testContext(browser, baseURL, mediaOrigin);
  try {
    const page = await context.newPage();
    const user = account("crop");
    await new AuthPage(page).registerUser(user);
    await page.goto("/profile");
    const input = page.getByLabel("Изображение аватара");
    const clip = page.getByRole("region", { name: "Аватар" }).getByTestId("avatar-clip");
    const image = clip.locator("img");

    for (const [width, height, name] of [[160, 50, "wide.png"], [50, 160, "high.png"]] as const) {
      const base64 = await page.evaluate(([w, h]) => {
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const context2d = canvas.getContext("2d")!;
        context2d.fillStyle = "#2a7";
        context2d.fillRect(0, 0, w, h);
        return canvas.toDataURL("image/png").split(",")[1];
      }, [width, height]);
      await input.setInputFiles({ name, mimeType: "image/png", buffer: Buffer.from(base64, "base64") });
      const saved = page.getByRole("status").filter({ hasText: "Аватар сохранён." });
      await Promise.race([
        saved.waitFor({ state: "visible" }),
        page.getByRole("alert").waitFor({ state: "visible" }).then(async () => {
          throw new Error("avatar upload failed: " + await page.getByRole("alert").first().innerText());
        }),
      ]);
      await expect(saved).toBeVisible();
      await expect(image).toBeVisible();
      const box = await clip.boundingBox();
      const face = await image.boundingBox();
      expect(box).not.toBeNull();
      expect(face).not.toBeNull();
      expect(Math.abs(box!.width - box!.height)).toBeLessThan(1);
      expect(Math.abs(face!.width - box!.width)).toBeLessThan(1);
      expect(Math.abs(face!.height - box!.height)).toBeLessThan(1);
      const style = await image.evaluate((element) => {
        const computed = getComputedStyle(element);
        return { fit: computed.objectFit, position: computed.objectPosition };
      });
      expect(style).toEqual({ fit: "cover", position: "50% 50%" });
    }

    await page.getByRole("button", { name: "Снять аватар" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Аватар снят." })).toBeVisible();
    await expect(image).toHaveCount(0);
    const placeholder = await clip.boundingBox();
    expect(placeholder).not.toBeNull();
    expect(Math.abs(placeholder!.width - placeholder!.height)).toBeLessThan(1);
  } finally {
    await context.close();
  }
});
