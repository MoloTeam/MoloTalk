import { fromBinary } from "@bufbuild/protobuf";
import { timestampMs } from "@bufbuild/protobuf/wkt";
import { expect, test, type Browser, type Page, type WebSocketRoute } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { GatewayEnvelopeSchema } from "../../api/src/gen/molotalk/v1/gateway_pb.ts";
import { registerAccount } from "./pages/auth.ts";
import { testContext } from "./pages/context.ts";
import { ChatPage, DialogsPage, ShellPage } from "./pages/shell.ts";

const chatPath = /\/chats\/[0-9A-HJKMNP-TV-Z]{26}$/u;
const historyPath = "**/molotalk.v1.ChatService/GetMessages";
const firstMessage = "Сообщение в две вкладки";
const secondMessage = "Сообщение за время разрыва";

function compose(...args: string[]) {
  const project = process.env.MOLOTALK_E2E_PROJECT;
  const environment = process.env.MOLOTALK_E2E_ENV_FILE;
  if (!project || !/^molotalk-e2e-[a-z0-9]{8}$/u.test(project) || !environment) {
    throw new Error("Missing isolated Compose project");
  }
  return promisify(execFile)("docker", [
    "compose", "--project-directory", ".", "-p", project, "--env-file", environment,
    "-f", "deploy/docker-compose.yml", "-f", "deploy/gateway.compose.yml", ...args,
  ], { cwd: "..", timeout: 40_000 });
}

function account(role: string) {
  const username = `${role}_${randomBytes(6).toString("hex")}`;
  return {
    username, name: role,
    email: `${username}@example.test`,
    password: `Aa1!${randomBytes(16).toString("hex")}`,
  };
}

async function localContext(browser: Browser, baseURL: string, mediaOrigin?: string) {
  return testContext(browser, baseURL, mediaOrigin);
}

async function register(page: Page, user: ReturnType<typeof account>) {
  await registerAccount(page, user);
}

async function submitLogin(page: Page, username: string, password: string) {
  await page.getByLabel("Username или e-mail").fill(username);
  await page.getByLabel("Пароль", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Войти", exact: true }).click();
}

async function logout(page: Page) {
  await new ShellPage(page).logout();
}

async function monitorChat(page: Page, profileChanged?: (at: number) => boolean) {
  let blocked = false;
  let route: WebSocketRoute | undefined;
  let readyCount = 0;
  const delivered = new Set<string>();

  await page.route(historyPath, (request) => blocked ? request.abort() : request.fallback());
  await page.routeWebSocket("**/ws", async (socket) => {
    if (blocked) {
      await socket.close({ code: 4008 });
      return;
    }
    route = socket;
    const server = socket.connectToServer();
    server.onMessage((data) => {
      if (typeof data !== "string") {
        const { payload } = fromBinary(GatewayEnvelopeSchema, new Uint8Array(data));
        if (payload.case === "ready") readyCount += 1;
        if (payload.case === "serverEvent" && payload.value.event.case === "messageCreated") {
          const text = payload.value.event.value.text;
          if (text) delivered.add(text);
        }
        if (payload.case === "serverEvent" && payload.value.event.case === "profileChanged" &&
          payload.value.occurredAt && profileChanged?.(timestampMs(payload.value.occurredAt)) === false) return;
      }
      socket.send(data);
    });
  });

  return {
    readyCount: () => readyCount,
    delivered: (text: string) => delivered.has(text),
    async disconnect() {
      if (!route) throw new Error("Client WebSocket was not established");
      blocked = true;
      await route.close({ code: 4008 });
    },
    reconnect() { blocked = false; },
  };
}

function message(page: Page, text: string) {
  return page.getByRole("region", { name: "История и статусы" }).getByText(text, { exact: true });
}

async function send(page: Page, text: string) {
  const composer = new ChatPage(page).composer;
  await composer.write(text);
  await composer.submit();
  await expect(page.getByTestId("message-list")).toContainText(text);
}

async function retryFirstSend(page: Page) {
  const composer = new ChatPage(page).composer;
  const submit = composer.send;
  await expect(submit).toBeDisabled();
  await page.route("**/molotalk.v1.ChatService/SendMessage", (route) => route.abort(), { times: 1 });
  await composer.write(firstMessage);
  await submit.click();
  await expect(composer.form.getByRole("status")).toHaveText("Не отправлено");
  await expect(composer.input).toHaveValue(firstMessage);
  await composer.form.getByRole("button", { name: "Повторить отправку" }).click();
  await expect(page.getByTestId("message-list")).toContainText(firstMessage);
}

test("authenticated chat live delivery and reconnect", {
  annotation: { type: "report-scenario", description: "chat-live" },
}, async ({ browser, baseURL }) => {
  if (!baseURL) throw new Error("Missing isolated Compose endpoint");
  const sender = account("alice");
  const recipient = account("bob");
  const senderContext = await localContext(browser, baseURL);
  const recipientContext = await localContext(browser, baseURL);

  try {
    const alice = await senderContext.newPage();
    const bob = await recipientContext.newPage();
    const secondTab = await recipientContext.newPage();
    const online = await monitorChat(bob);
    const interrupted = await monitorChat(secondTab);

    await test.step("registration", async () => {
      await alice.goto("/profile");
      await expect(alice).toHaveURL(/\/login$/u);
      await register(alice, sender);
      await logout(alice);
      await submitLogin(alice, sender.username, account("wrong").password);
      await expect(alice.getByRole("alert")).toHaveText("Неверный username, e-mail или пароль.");
      await alice.goto("/profile");
      await expect(alice).toHaveURL(/\/login$/u);
      await submitLogin(alice, sender.username, sender.password);
      await expect(alice).toHaveURL(/\/chats$/u);

      await bob.goto("/login");
      await register(bob, recipient);
    });

    await test.step("live-delivery", async () => {
      await new DialogsPage(alice).openPeer(recipient.name, recipient.username);
      const dialog = new URL(alice.url()).pathname;
      await Promise.all([bob.goto(dialog), secondTab.goto(dialog)]);
      await expect.poll(online.readyCount).toBeGreaterThan(0);
      await expect.poll(interrupted.readyCount).toBeGreaterThan(0);
      await retryFirstSend(alice);
      for (const [page, live] of [[bob, online], [secondTab, interrupted]] as const) {
        await expect.poll(() => live.delivered(firstMessage)).toBe(true);
        await expect(message(page, firstMessage)).toHaveCount(1);
      }
    });

    await test.step("reconnect", async () => {
      const previousReady = interrupted.readyCount();
      let navigated = false;
      secondTab.on("framenavigated", (frame) => { if (frame === secondTab.mainFrame()) navigated = true; });
      await interrupted.disconnect();
      await send(alice, secondMessage);
      await expect.poll(() => online.delivered(secondMessage)).toBe(true);
      await expect(message(bob, secondMessage)).toHaveCount(1);
      await expect(message(secondTab, secondMessage)).toHaveCount(0);
      expect(interrupted.readyCount()).toBe(previousReady);

      const restored = secondTab.waitForResponse((response) =>
        response.url().endsWith("/molotalk.v1.ChatService/GetMessages") && response.ok()
        && interrupted.readyCount() > previousReady, { timeout: 25_000 });
      interrupted.reconnect();
      await restored;
      await expect.poll(interrupted.readyCount).toBeGreaterThan(previousReady);
      await expect(message(secondTab, secondMessage)).toHaveCount(1);
      expect(interrupted.delivered(secondMessage)).toBe(false);
      expect(navigated).toBe(false);
    });

    await test.step("logout", async () => {
      await logout(bob);
      await expect(secondTab).toHaveURL(/\/login$/u);
      await alice.goto("/profile");
      await expect(alice.getByRole("region", { name: "Профиль" })).toContainText(sender.username);
    });
  } finally {
    await Promise.all([senderContext.close(), recipientContext.close()]);
  }
});

async function imageFile(page: Page, mime: "image/png" | "image/jpeg", color: string) {
  const image = await page.evaluate(({ mime, color }) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 24;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Missing browser canvas");
    context.fillStyle = color;
    context.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL(mime).split(",")[1];
  }, { mime, color });
  return { name: mime === "image/png" ? "avatar.png" : "avatar.jpg", mimeType: mime, buffer: Buffer.from(image, "base64") };
}

test("message files recover after Chat and Media restart", {
  annotation: { type: "report-scenario", description: "message-files" },
}, async ({ browser, baseURL }) => {
  test.setTimeout(125_000);
  const mediaOrigin = process.env.MOLOTALK_E2E_MEDIA_ORIGIN;
  const project = process.env.MOLOTALK_E2E_PROJECT;
  const environment = process.env.MOLOTALK_E2E_ENV_FILE;
  if (!baseURL || !mediaOrigin || !project || !environment) throw new Error("Missing isolated attachment environment");
  const owner = account("files_owner");
  const guest = account("files_guest");
  const ownerContext = await localContext(browser, baseURL, mediaOrigin);
  const guestContext = await localContext(browser, baseURL, mediaOrigin);
  const preparePath = "/molotalk.v1.MediaService/GetDownloadURL";
  const sendPath = "/molotalk.v1.ChatService/SendMessage";
  const name = "restart-recovery.png";
  const title = "Файлы группы";

  try {
    const alice = await ownerContext.newPage();
    const bob = await guestContext.newPage();
    const glive = await monitorChat(bob);
    await Promise.all([[alice, owner], [bob, guest]].map(async ([page, user]) => {
      await (page as Page).goto("/login");
      await register(page as Page, user as typeof owner);
    }));

    await new DialogsPage(alice).openPeer(guest.name, guest.username);
    const path = new URL(alice.url()).pathname;
    await bob.goto(path);
    await expect.poll(glive.readyCount).toBeGreaterThan(0);

    const editor = alice.getByRole("form", { name: "Редактор" });
    const pick = editor.getByLabel("Прикрепить файлы");
    const submit = editor.getByRole("button", { name: "Отправить", exact: true });
    const original = { ...await imageFile(alice, "image/png", "#2a7"), name };
    const pending = bob.getByRole("status").filter({ hasText: "Ожидает привязки" });
    const preview = (page: Page, filename: string) => page.getByRole("button", { name: `Открыть ${filename}`, exact: true });
    let sentId = "";
    let attachmentId = "";
    let command: unknown;
    let ownerHeaders: Record<string, string>;

    await test.step("attachment-accepted", async () => {
      await expect(submit).toBeDisabled();
      await pick.setInputFiles(original);
      await expect(submit).toBeEnabled();
      const response = alice.waitForResponse((response) => response.url().endsWith(sendPath) && response.ok());
      await submit.click();
      const accepted = await response;
      command = accepted.request().postDataJSON();
      ownerHeaders = { Authorization: (await accepted.request().allHeaders()).authorization,
        "Connect-Protocol-Version": "1" };
      const item = (await accepted.json()).message;
      sentId = item.id;
      attachmentId = item.attachments[0].id;
      expect(item.attachmentsLinked ?? false).toBe(false);
      expect(item.text ?? "").toBe("");
      await expect(pending).toBeVisible();
      await expect(preview(bob, name)).toHaveCount(0);
      await expect(bob.getByRole("button", { name: `Скачать ${name}`, exact: true })).toHaveCount(0);
    });

    await test.step("attachment-restart", async () => {
      await glive.disconnect();
      await promisify(execFile)("bash", ["../scripts/ci/restart-attachment-services.sh", project, environment],
        { timeout: 55_000 });
      glive.reconnect();
      const open = preview(bob, name);
      await expect(open).toBeVisible({ timeout: 42_000 });
      await expect(open.getByRole("img", { name, exact: true })).toBeVisible();
      const dialog = bob.getByRole("dialog", { name, exact: true });
      const close = dialog.getByRole("button", { name: "Закрыть панель" });
      await open.click();
      await expect(dialog.getByRole("img", { name, exact: true })).toBeVisible();
      await close.click();
      await expect(open).toBeFocused();
      const response = await alice.request.post(sendPath, { data: command, headers: ownerHeaders });
      expect(response.ok()).toBe(true);
      const repeated = (await response.json()).message;
      expect([repeated.id, repeated.attachmentsLinked]).toEqual([sentId, true]);
      await expect(open).toHaveCount(1);
      await open.click();
      const saved = bob.waitForEvent("download");
      await dialog.getByRole("button", { name: "Скачать", exact: true }).click();
      expect((await saved).suggestedFilename()).toBe(name);
      await close.click();

      const row = alice.locator(`[data-message-id="${sentId}"]`);
      await row.getByRole("button", { name: "Действия сообщения" }).click();
      await alice.getByRole("menuitem", { name: "Удалить" }).click();
      await expect(open).toHaveCount(0);
      const denied = await alice.request.post(preparePath, { data: { attachmentId }, headers: ownerHeaders });
      expect(denied.status()).toBe(404);
    });

    await test.step("attachment-group", async () => {
      if (test.info().project.name === "mobile") {
        await alice.getByRole("button", { name: "Назад к диалогам" }).click();
        await expect(alice).toHaveURL(/\/chats$/u);
      }
      await alice.getByRole("button", { name: "Новая группа" }).click();
      await alice.getByRole("textbox", { name: "Название группы" }).fill(title);
      await alice.getByRole("searchbox", { name: "Найти участника" }).fill("@" + guest.username);
      await alice.getByRole("button", { name: `Добавить ${guest.name} (@${guest.username})` }).click();
      await alice.getByRole("button", { name: "Создать группу" }).click();
      await expect(alice.getByRole("heading", { name: title })).toBeVisible();
      const group = new URL(alice.url()).pathname;
      const read = bob.waitForRequest((request) => request.url().endsWith("/molotalk.v1.ChatService/GetMessages"));
      await bob.goto(group);
      const guestHeaders = { Authorization: (await (await read).allHeaders()).authorization,
        "Connect-Protocol-Version": "1" };
      const files = Array.from({ length: 6 }, (_, index) => ({ ...original, name: `group-${index}.png` }));
      await pick.setInputFiles(files);
      await expect(editor.getByRole("alert")).toContainText("до пяти файлов");
      await expect(editor.getByRole("list", { name: "Файлы черновика" }).getByRole("listitem")).toHaveCount(5);
      await editor.getByLabel("Текст сообщения").fill("Сообщение с пятью файлами");
      await expect(submit).toBeEnabled({ timeout: 25_000 });
      const response = alice.waitForResponse((response) => response.url().endsWith(sendPath) && response.ok());
      await submit.click();
      const sent = (await (await response).json()).message;
      expect(sent.attachments).toHaveLength(5);
      for (const file of files.slice(0, 5)) await expect(preview(bob, file.name)).toBeVisible();
      const data = { attachmentId: sent.attachments[0].id };
      const issued = await bob.request.post(preparePath, { data, headers: guestHeaders });
      expect(issued.ok()).toBe(true);
      const old = (await issued.json()).url;
      await new ChatPage(alice).openMembers();
      const member = alice.getByRole("list", { name: "Участники группы" }).getByRole("listitem")
        .filter({ hasText: guest.name });
      await member.getByRole("button", { name: `Действия участника ${guest.name}` }).click();
      await alice.getByRole("menuitem", { name: "Исключить" }).click();
      await expect(preview(bob, files[0].name)).toHaveCount(0);
      expect((await bob.request.post(preparePath, { data, headers: guestHeaders })).status()).toBe(404);
      const previouslyIssued = await guestContext.request.get(old);
      expect(previouslyIssued.ok()).toBe(true);
      expect(Buffer.compare(await previouslyIssued.body(), original.buffer)).toBe(0);
    });
  } finally {
    await Promise.all([ownerContext.close(), guestContext.close()]);
  }
});

test("avatar upload, replacement and other-tab reconciliation", {
  annotation: { type: "report-scenario", description: "avatar-reconciliation" },
}, async ({ browser, baseURL }) => {
  test.setTimeout(155_000);
  const mediaOrigin = process.env.MOLOTALK_E2E_MEDIA_ORIGIN ?? "";
  if (!baseURL || !/^https:\/\/localhost:[0-9]+$/u.test(mediaOrigin) || mediaOrigin === baseURL) {
    throw new Error("Missing isolated media HTTPS origin");
  }
  const author = account("author");
  const viewer = account("viewer");
  const ownerContext = await localContext(browser, baseURL, mediaOrigin);
  const viewerContext = await localContext(browser, baseURL, mediaOrigin);
  try {
    const owner = await ownerContext.newPage();
    const reader = await viewerContext.newPage();
    const missed = await viewerContext.newPage();
    let committedAt = 0;
    let drop = false;
    let dropped = 0;
    let invalidSignature = false;
    let anonymousPath = "";
    let blocked = false;
    const live = await monitorChat(reader, (at) => { committedAt = at; return true; });
    const delayed = await monitorChat(missed, () => {
      if (drop) { dropped += 1; return false; }
      return true;
    });
    const region = (page: Page) => page.getByRole("region", { name: "Открытый диалог" });
    const avatar = (page: Page) => new ChatPage(page).avatar;
    const input = owner.getByLabel("Изображение аватара");
    const retry = owner.getByRole("button", { name: "Повторить загрузку" });
    const saved = owner.getByRole("status").filter({ hasText: "Аватар сохранён." });

    await test.step("avatar-setup", async () => {
      await owner.goto("/login");
      await register(owner, author);
      await reader.goto("/login");
      await register(reader, viewer);
      await new DialogsPage(owner).openPeer(viewer.name, viewer.username);
      const path = new URL(owner.url()).pathname;
      await Promise.all([reader.goto(path), missed.goto(path)]);
      await expect.poll(live.readyCount).toBeGreaterThan(0);
      await expect.poll(delayed.readyCount).toBeGreaterThan(0);
      await send(owner, "Сообщение для проверки аватара автора");
      await owner.goto("/profile");
      const foreign = await ownerContext.request.fetch(mediaOrigin + "/molotalk/avatars/temp/check", {
        method: "OPTIONS", headers: { Origin: "https://other.example.test", "Access-Control-Request-Method": "PUT" },
      });
      expect(foreign.headers()["access-control-allow-origin"]).toBeUndefined();
      expect((await ownerContext.request.get(mediaOrigin + "/molotalk")).status()).toBe(404);
    });

    await owner.route(`${mediaOrigin}/**`, async (route) => {
      const request = route.request();
      const uri = new URL(request.url());
      if (request.method() === "GET") anonymousPath = uri.pathname;
      if (request.method() === "PUT" && !blocked) {
        blocked = true;
        const signedContentType = uri.searchParams.get("X-Amz-SignedHeaders")?.split(";").includes("content-type");
        const wrongType = await route.fetch({ headers: { ...request.headers(), "content-type": "image/jpeg" } });
        invalidSignature = Boolean(signedContentType && !request.headers().authorization && wrongType.status() === 403);
        await route.abort();
        return;
      }
      await route.fallback();
    });

    await test.step("avatar-upload", async () => {
      await input.setInputFiles(await imageFile(owner, "image/png", "#b22"));
      await expect(owner.getByRole("alert")).toContainText("Попробуйте ещё раз.");
      expect(invalidSignature).toBe(true);
      await retry.click();
      await expect(saved).toBeVisible();
      await expect(retry).toHaveCount(0);
      await expect(owner.getByRole("img", { name: `Аватар ${author.name}` })).toBeVisible();
      await expect(avatar(reader)).toBeVisible();
      await expect(avatar(missed)).toBeVisible();
      await expect(region(reader).getByTestId("message-author-avatar").locator("img")).toHaveCount(1);
      await expect.poll(() => anonymousPath !== "").toBe(true);
      expect((await ownerContext.request.get(mediaOrigin + anonymousPath)).status()).toBe(403);
    });

    await test.step("avatar-reconcile", async () => {
      const earlier = await avatar(missed).getAttribute("src");
      const previousCommit = committedAt;
      drop = true;
      await test.step("avatar-commit-retry", async () => {
        await input.setInputFiles({ ...await imageFile(owner, "image/jpeg", "#26b"), name: "avatar-commit-fault.jpg" });
        await expect(owner.getByRole("alert")).toContainText("Попробуйте ещё раз.");
        await expect(avatar(missed)).toHaveAttribute("src", earlier ?? "");
        expect(committedAt).toBe(previousCommit);
        await expect.poll(async () => {
          const { stdout } = await compose("exec", "-T", "postgres", "sh", "-ec",
            'PGPASSWORD="$POSTGRES_PASSWORD" psql --no-psqlrc -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "$1"',
            "avatar-fixture", "SELECT molotalk_e2e.avatar_retry_available()");
          return stdout.trim() === "t";
        }, { intervals: [2_000, 5_000], timeout: 75_000 }).toBe(true);
        await retry.click();
        await expect(saved).toBeVisible();
      });
      await expect.poll(() => committedAt).toBeGreaterThan(previousCommit);
      await expect.poll(() => dropped).toBeGreaterThan(0);
      await expect(avatar(missed)).not.toHaveAttribute("src", earlier ?? "", { timeout: 58_000 });
      await expect(avatar(missed)).toBeVisible();
      await expect.poll(() => avatar(missed).evaluate((image) =>
        image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0)).toBe(true);
      const elapsed = Date.now() - committedAt;
      expect(elapsed).toBeGreaterThanOrEqual(0);
      expect(elapsed).toBeLessThan(60_000);
      test.info().annotations.push({ type: "avatar-visibility-ms", description: String(elapsed) });
      drop = false;
    });

    await test.step("avatar-clear", async () => {
      await owner.getByRole("button", { name: "Снять аватар" }).click();
      await expect(owner.getByRole("status").filter({ hasText: "Аватар снят." })).toBeVisible();
      await expect(avatar(reader)).toHaveCount(0);
      await expect(avatar(missed)).toHaveCount(0);
    });
  } finally {
    await Promise.all([ownerContext.close(), viewerContext.close()]);
  }
});

test("group roles, membership and reconnect", {
  annotation: { type: "report-scenario", description: "group-lifecycle" },
}, async ({ browser, baseURL }) => {
  if (!baseURL) throw new Error("Missing isolated Compose endpoint");
  const users = [account("owner"), account("admin"), account("guest")];
  const contexts = await Promise.all(users.map(() => localContext(browser, baseURL)));
  const title = "Тестовая группа";
  const members = (page: Page) => page.getByRole("list", { name: "Участники группы" });
  const entry = (page: Page, name: string) => members(page).getByRole("listitem").filter({ hasText: name });
  const groupInput = (page: Page) => page.getByRole("searchbox", { name: "Найти участника" });

  try {
    const [owner, admin, guest] = await Promise.all(contexts.map((context) => context.newPage()));
    const secondTab = await contexts[1].newPage();
    const live = await Promise.all([owner, admin, guest, secondTab].map((page) => monitorChat(page)));
    const interrupted = live[3];
    let path: string;

    await test.step("group-setup", async () => {
      await Promise.all([owner, admin, guest].map(async (page, index) => {
        await page.goto("/login");
        await register(page, users[index]);
        await expect.poll(live[index].readyCount).toBeGreaterThan(0);
      }));
      await owner.getByRole("button", { name: "Новая группа" }).click();
      await owner.getByRole("textbox", { name: "Название группы" }).fill(title);
      await groupInput(owner).fill("@" + users[1].username);
      await owner.getByRole("button", { name: `Добавить admin (@${users[1].username})` }).click();
      await owner.getByRole("button", { name: "Создать группу" }).click();
      await expect(owner).toHaveURL(chatPath);
      path = new URL(owner.url()).pathname;
      await admin.getByRole("link", { name: title }).click();
      await secondTab.goto(path);
      await expect.poll(interrupted.readyCount).toBeGreaterThan(0);
      await Promise.all([owner, admin, secondTab].map(async (page) => {
        await new ChatPage(page).openMembers();
        await expect(entry(page, "admin")).toContainText("Участник");
      }));
      await owner.goBack();
      await expect(owner.getByRole("dialog", { name: "Участники группы" })).toHaveCount(0);
      await expect(owner).toHaveURL(chatPath);
      await expect(new ChatPage(owner).members).toBeFocused();
      await new ChatPage(owner).openMembers();
      await expect(groupInput(admin)).toHaveCount(0);
    });

    await entry(owner, "admin").getByRole("button", { name: "Действия участника admin" }).click();
    const grant = owner.getByRole("menuitem", { name: "Назначить администратором" });
    await expect(grant).toBeEnabled();
    await test.step("group-role", async () => {
      await grant.click();
      await Promise.all([owner, admin, secondTab].map((page) =>
        expect(entry(page, "admin")).toContainText("Администратор")));
    });
    await expect(entry(admin, "owner").getByRole("button", { name: "Исключить" })).toHaveCount(0);
    await groupInput(admin).fill("@" + users[2].username);
    const invite = admin.getByRole("button", { name: `Добавить guest (@${users[2].username})` });
    await expect(invite).toBeEnabled();
    await test.step("group-membership", async () => {
      await invite.click();
      await Promise.all([
        ...[owner, admin, secondTab].map((page) => expect(entry(page, "guest")).toBeVisible()),
        expect(guest.getByRole("link", { name: title })).toBeVisible(),
      ]);
      await Promise.all([owner, admin, secondTab].map((page) => new ChatPage(page).closeMembers()));
    });

    await guest.getByRole("link", { name: title }).click();
    await send(owner, "Групповая история");
    await expect(message(guest, "Групповая история")).toHaveCount(1);
    await expect(message(secondTab, "Групповая история")).toHaveCount(1);
    await test.step("group-reconnect", async () => {
      const previousReady = interrupted.readyCount();
      await interrupted.disconnect();
      await test.step("group-removal", async () => {
        await Promise.all([owner, admin, secondTab].map((page) => new ChatPage(page).openMembers()));
        await entry(admin, "guest").getByRole("button", { name: "Действия участника guest" }).click();
        await admin.getByRole("menuitem", { name: "Исключить" }).click();
        await Promise.all([
          expect(guest.getByRole("status").filter({ hasText: "Диалог недоступен." })).toBeVisible(),
          expect(guest.getByRole("link", { name: title })).toHaveCount(0),
          expect(message(guest, "Групповая история")).toHaveCount(0),
          expect(entry(owner, "guest")).toHaveCount(0),
          expect(entry(admin, "guest")).toHaveCount(0),
        ]);
        await new ChatPage(admin).closeMembers();
      });
      await expect(entry(secondTab, "guest")).toHaveCount(1);
      interrupted.reconnect();
      await expect.poll(interrupted.readyCount, { timeout: 25_000 }).toBeGreaterThan(previousReady);
      await expect(entry(secondTab, "guest")).toHaveCount(0);

      await owner.getByRole("button", { name: "Покинуть группу" }).click();
      await expect(owner).toHaveURL(/\/chats$/u);
      await new ChatPage(admin).openMembers();
      await expect(entry(admin, "admin")).toContainText("Владелец");
      await new ChatPage(admin).closeMembers();
      await admin.reload();
      await expect(admin).toHaveURL(new URL(path!, baseURL).href);
      await expect(message(admin, "Групповая история")).toHaveCount(1);
    });
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});

test("presence survives a second tab, reconciles Redis loss and expires after Gateway crash", {
  annotation: { type: "report-scenario", description: "presence-lifecycle" },
}, async ({ browser, baseURL }) => {
  if (!baseURL) throw new Error("Missing isolated Compose endpoint");

  const watcher = account("watcher");
  const subject = account("presence");
  const viewerContext = await localContext(browser, baseURL);
  const subjectContext = await localContext(browser, baseURL);
  try {
    await compose("up", "-d", "--no-deps", "--scale", "gateway=2", "--wait", "--wait-timeout", "25", "gateway");
    const observe = await viewerContext.newPage();
    const first = await subjectContext.newPage();
    const second = await subjectContext.newPage();
    await observe.routeWebSocket("**/ws", (socket) => {
      const upstream = socket.connectToServer();
      upstream.onMessage((data) => {
        if (typeof data !== "string") {
          const frame = fromBinary(GatewayEnvelopeSchema, new Uint8Array(data)).payload;
          if (frame.case === "serverEvent" && frame.value.event.case === "presenceChanged") return;
        }
        socket.send(data);
      });
    });
    await Promise.all([observe.goto("/login"), first.goto("/login")]);
    await Promise.all([register(observe, watcher), register(first, subject)]);
    const secondLive = await monitorChat(second);
    await second.goto("/chats");
    await expect.poll(secondLive.readyCount).toBeGreaterThan(0);
    await expect(second).toHaveURL(/\/chats$/u);
    await observe.bringToFront();
    await new DialogsPage(observe).openPeer(subject.name, subject.username);
    if (test.info().project.name === "mobile") {
      await observe.getByRole("button", { name: "Назад к диалогам" }).click();
      await expect(observe).toHaveURL(/\/chats$/u);
    }
    const row = observe.getByRole("listitem").filter({ has: observe.getByRole("link", { name: subject.name, exact: true }) });
    const status = row.getByTestId("dialog-presence");
    await expect(status).toHaveText("В сети");

    await test.step("one tab closes", async () => {
      await first.close();
      await observe.waitForResponse((response) => response.url().endsWith("/molotalk.v1.PresenceService/GetPresence") && response.ok());
      await expect(status).toHaveText("В сети");
    });

    await test.step("Redis loss and re-registration", async () => {
      await compose("stop", "redis");
      await expect(status).toHaveCount(0, { timeout: 14_000 });
      await compose("start", "redis");
      await expect(status).toHaveText("В сети", { timeout: 24_000 });
    });

    await test.step("crash and missed presence event", async () => {
      const started = Date.now();
      await compose("kill", "-s", "SIGKILL", "gateway");
      await expect(status).toHaveText("Не в сети", { timeout: Math.max(1, 30_000 - (Date.now() - started)) });
      expect(Date.now() - started).toBeLessThanOrEqual(30_000);
    });
  } finally {
    await Promise.all([viewerContext.close(), subjectContext.close()]);
  }
});
