import { expect, test, type Browser, type Locator, type Page, type Response } from "@playwright/test";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync } from "node:fs";
import { arch, availableParallelism, platform } from "node:os";
import { promisify } from "node:util";
import { fromBinary } from "@bufbuild/protobuf";
import { GatewayEnvelopeSchema } from "../../api/src/gen/molotalk/v1/gateway_pb.ts";
import profile from "./perf-profile.json" with { type: "json" };
import { newClientId } from "../src/sync/clientId";
import { registerAccount } from "./pages/auth.ts";
import { ChatPage, DialogsPage, dialogSelectors } from "./pages/shell.ts";

type Scenario = keyof typeof profile.scenarios;
type Bounds = readonly [earliest: number, latest: number];
type Watch = {
  selector: string;
  text?: string;
  exact?: boolean;
  within?: string;
  absent?: boolean;
  count?: number;
  previousImage?: string;
  excludes?: { selector: string; text: string };
};
type Observer = readonly [Page, Watch];
type Account = ReturnType<typeof account>;

const routePattern = /\/chats\/[0-9A-HJKMNP-TV-Z]{26}$/u;
const history = '[data-testid="message-list"] > li[data-message-id]';
const heading = '[data-testid="chat-title"]';
const groupMembers = '[data-testid="group-members"] > li';
const samplesPath = process.env.MOLOTALK_PERF_SAMPLES!;
const now = () => performance.timeOrigin + performance.now();
const watchClocks = new WeakMap<Page, Bounds>();

interface PerfWindow extends Window {
  perfWatch?: Promise<number>;
  perfAction?: number;
}

function account(name: string) {
  const username = name + "_" + randomBytes(5).toString("hex");
  return { name, username, email: username + "@example.test", password: "Aa1!" + randomBytes(16).toString("hex") };
}

function write(data: object) {
  appendFileSync(samplesPath, JSON.stringify(data) + "\n", { mode: 0o600 });
}

function record(key: Scenario, index: number, lower: number, upper: number) {
  if (index >= 0) write({ key, lower, upper });
}

async function localContext(browser: Browser, baseURL: string) {
  const context = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, serviceWorkers: "block" });
  const allowed = [baseURL, process.env.MOLOTALK_E2E_MEDIA_ORIGIN];
  await context.route("**/*", (route) => allowed.includes(new URL(route.request().url()).origin)
    ? route.continue()
    : route.abort());
  return context;
}

async function register(page: Page, user: Account) {
  await registerAccount(page, user);
}

async function login(page: Page, user: Account) {
  await page.goto("/login");
  await page.getByLabel("Username или e-mail").fill(user.username);
  await page.getByLabel("Пароль", { exact: true }).fill(user.password);
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  await expect(page).toHaveURL(/\/chats$/u);
}

async function openDialog(page: Page, peer: Account) {
  await new DialogsPage(page).openPeer(peer.name, peer.username);
  return new URL(page.url()).pathname;
}

function trackReady(page: Page) {
  let ready = 0;
  page.on("websocket", (socket) => {
    socket.on("framereceived", ({ payload }) => {
      if (typeof payload !== "string" && fromBinary(GatewayEnvelopeSchema, payload).payload.case === "ready") {
        ready = now();
      }
    });
  });
  return () => ready;
}

async function arm(page: Page, watch: Watch, timeout = 10_000) {
  watchClocks.set(page, await clockOffset(page));
  await page.evaluate(({ watch, timeout }) => {
    const matches = () => {
      if (watch.excludes && Array.from(document.querySelectorAll(watch.excludes.selector))
        .some((item) => item.textContent?.includes(watch.excludes!.text))) return false;
      const candidates = Array.from(document.querySelectorAll<HTMLElement>(watch.selector)).filter((item) => {
        if (watch.within && !item.textContent?.includes(watch.within)) return false;
        if (watch.previousImage !== undefined) {
          return item instanceof HTMLImageElement && item.complete && item.naturalWidth > 0
            && item.getAttribute("src") !== watch.previousImage;
        }
        if (watch.text === undefined) return true;
        return watch.exact ? item.textContent?.trim() === watch.text : Boolean(item.textContent?.includes(watch.text));
      });
      if (watch.count !== undefined) return candidates.length === watch.count;
      return watch.absent ? candidates.length === 0 : candidates.length > 0;
    };
    if (matches()) throw new Error("Observation target already present before action");
    (window as PerfWindow).perfWatch = new Promise((resolve) => {
      const observer = new MutationObserver(sample);
      const timer = window.setTimeout(() => finish(-1), timeout);
      function finish(result: number) {
        clearTimeout(timer);
        observer.disconnect();
        document.removeEventListener("load", sample, true);
        resolve(result);
      }
      function sample() {
        if (matches()) finish(performance.timeOrigin + performance.now());
      }
      observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
      document.addEventListener("load", sample, true);
      sample();
    });
  }, { watch, timeout });
}

async function clockOffset(page: Page): Promise<Bounds> {
  let best: Bounds = [-Infinity, Infinity];
  for (let probe = 0; probe < 4; probe++) {
    const sent = now();
    const browser = await page.evaluate(() => performance.timeOrigin + performance.now());
    const received = now();
    if (received - sent < best[1] - best[0]) best = [sent - browser, received - browser];
  }
  return best;
}

async function observed(page: Page) {
  const stamp = await page.evaluate(() => (window as PerfWindow).perfWatch);
  expect(stamp ?? -1, "expected DOM state was not observed").toBeGreaterThan(0);
  const [offsetLower, offsetUpper] = watchClocks.get(page)!;
  return [stamp! + offsetLower, stamp! + offsetUpper] as const;
}

async function actionStamp(target: Locator, event: "click" | "change", act: () => Promise<void>) {
  const [offsetLower, offsetUpper] = await clockOffset(target.page());
  await target.evaluate((element, event) => {
    element.addEventListener(event, () => {
      (window as PerfWindow).perfAction = performance.timeOrigin + performance.now();
    }, { capture: true, once: true });
  }, event);
  await act();
  const time = await target.page().evaluate(() => (window as PerfWindow).perfAction!);
  return [time + offsetLower, time + offsetUpper] as const;
}

function clickStamp(button: Locator) {
  return actionStamp(button, "click", () => button.click());
}

function rpc(page: Page, method: string) {
  return page.waitForResponse((response) => response.url().endsWith("/" + method), { timeout: 10_000 });
}

async function requestBounds(response: Response, page: Page): Promise<Bounds> {
  expect(response.ok(), "measurement RPC failed").toBe(true);
  await response.finished();
  const [offsetLower, offsetUpper] = await clockOffset(page);
  let browserTiming: Bounds | undefined;
  await expect.poll(async () => {
    browserTiming = await page.evaluate((url) => {
      const entry = performance.getEntriesByName(url, "resource").at(-1) as PerformanceResourceTiming | undefined;
      return entry && [performance.timeOrigin + entry.startTime, performance.timeOrigin + entry.responseEnd] as const;
    }, response.url());
    return !!browserTiming;
  }, { timeout: 2_000 }).toBe(true);
  return [browserTiming![0] + offsetLower, browserTiming![1] + offsetUpper];
}

async function receiptBounds(response: Response, page: Page, messageId: string | null, chatId: string) {
  const body = response.request().postDataJSON() as { chatId?: string; messageIds?: string[] };
  expect(Boolean(messageId && body.chatId === chatId && body.messageIds?.includes(messageId)),
    "receipt covered the measured message").toBe(true);
  return requestBounds(response, page);
}

function after(key: Scenario, index: number, seen: Bounds, [start, end]: Bounds) {
  // The commit may precede the response. Include the clock alignment interval
  // in both bounds and confirm the target was not visible before the action.
  expect(seen[1] - start, key + " became visible before the action").toBeGreaterThanOrEqual(-2);
  record(key, index, Math.max(0, seen[0] - end - 2), Math.max(0, seen[1] - start + 2));
}

async function measure(key: Scenario, index: number, control: Locator, method: string, observers: Observer[], change?: () => Promise<void>) {
  const page = control.page();
  await page.evaluate(() => performance.clearResourceTimings());
  await Promise.all(observers.map(([page, watcher]) => arm(page, watcher, 70_000)));
  const response = rpc(page, method);
  const start = await (change ? actionStamp(control, "change", change) : clickStamp(control));
  const seen = await Promise.all(observers.map(([page]) => observed(page)));
  const bounds = await requestBounds(await response, page);
  after(key, index, [Math.max(...seen.map(([lower]) => lower)), Math.max(...seen.map(([, upper]) => upper))],
    [Math.min(start[0], bounds[0]), bounds[1]]);
}

function draft(page: Page) {
  return page.getByRole("form", { name: "Редактор" }).getByLabel("Текст сообщения");
}

function sendButton(page: Page) {
  return page.getByRole("button", { name: "Отправить", exact: true });
}

async function setReceiptVisibility(page: Page, hidden: boolean) {
  await page.evaluate((hidden) => {
    Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
}

test("text", async ({ browser, baseURL }) => {
  const sender = account("sender");
  const recipient = account("recipient");
  const contexts = await Promise.all(Array.from({ length: 3 }, () => localContext(browser, baseURL!)));
  try {
    const [alice, bob, independent] = await Promise.all(contexts.map((context) => context.newPage()));
    const ready = [alice, bob, independent].map(trackReady);
    await register(alice, sender);
    await register(bob, recipient);
    await login(independent, sender);
    const dialog = await openDialog(alice, recipient);
    await Promise.all([bob.goto(dialog), independent.goto(dialog)]);
    await bob.bringToFront();
    for (const getReady of ready) await expect.poll(getReady).toBeGreaterThan(0);

    for (let index = -profile.warmup; index < profile.samples; index++) {
      const content = "q7-text-" + index;
      const edited = content + "-updated";
      const row = alice.locator(history).filter({ hasText: content });
      const watch = { selector: history + ' [data-testid="message-text"]', text: content, exact: true };
      await setReceiptVisibility(bob, true);
      await bob.evaluate(() => performance.clearResourceTimings());
      await draft(alice).fill(content);
      await Promise.all([arm(bob, watch), arm(independent, watch),
        arm(alice, { selector: history, within: content, text: "Доставлено" })]);
      const delivery = rpc(bob, "ConfirmDelivery");
      const started = await clickStamp(sendButton(alice));
      after("text_recipient", index, await observed(bob), started);
      after("other_session", index, await observed(independent), started);
      const messageId = await bob.locator(history).filter({ hasText: content }).getAttribute("data-message-id");
      const chatId = dialog.split("/").at(-1)!;
      after("receipt_delivered", index, await observed(alice), await receiptBounds(await delivery, bob, messageId, chatId));

      await arm(alice, { selector: history, within: content, text: "Прочитано" });
      const read = rpc(bob, "MarkRead");
      await setReceiptVisibility(bob, false);
      const readBounds = await receiptBounds(await read, bob, messageId, chatId);
      after("receipt_read", index, await observed(alice), readBounds);

      await row.getByRole("button", { name: "Действия сообщения" }).click();
      await alice.getByRole("menuitem", { name: "Редактировать" }).click();
      await row.getByLabel("Текст правки").fill(edited);
      await measure("edit", index, row.getByRole("button", { name: "Сохранить" }), "EditMessage",
        [alice, bob, independent].map((page) => [page, { ...watch, text: edited }]));
      const editedRow = alice.locator(history).filter({ hasText: edited });
      await editedRow.getByRole("button", { name: "Действия сообщения" }).click();
      await measure("delete", index, alice.getByRole("menuitem", { name: "Удалить" }), "DeleteMessage",
        [alice, bob, independent].map((page) => [page, { ...watch, text: edited, absent: true }]));
    }
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});

test("profile", async ({ browser, baseURL }) => {
  const contexts = await Promise.all([localContext(browser, baseURL!), localContext(browser, baseURL!)]);
  try {
    const [editor, observer] = await Promise.all(contexts.map((context) => context.newPage()));
    const ready = trackReady(observer);
    const viewer = account("profileviewer");
    const author = account("profileowner");
    await register(editor, author);
    await register(observer, viewer);
    const dialog = await openDialog(editor, viewer);
    await observer.goto(dialog);
    await expect.poll(ready).toBeGreaterThan(0);
    await expect(observer.locator(heading)).toContainText(author.name);
    await editor.goto("/profile");
    const avatar = observer.locator('[data-testid="chat-avatar"] img');
    for (let index = -profile.warmup; index < profile.samples; index++) {
      const name = "q7-profile-" + index;
      await editor.getByLabel("Отображаемое имя").fill(name);
      await measure("profile_name", index, editor.getByRole("button", { name: "Сохранить имя" }),
        "UpdateProfile", [[observer, { selector: heading, text: name }]]);

      const old = await avatar.count() ? (await avatar.getAttribute("src") ?? "") : "";
      const png = await editor.evaluate((index) => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 24;
        const context = canvas.getContext("2d")!;
        context.fillStyle = "rgb(" + (index + 30) + ", 150, 100)";
        context.fillRect(0, 0, canvas.width, canvas.height);
        return canvas.toDataURL("image/png").split(",")[1];
      }, index);
      const input = editor.getByLabel("Изображение аватара");
      await expect(input).toBeEnabled();
      await measure("profile_avatar", index, input, "CompleteUpload",
        [[observer, { selector: '[data-testid="chat-avatar"] img', previousImage: old }]], () => input.setInputFiles({
        name: "avatar.png", mimeType: "image/png", buffer: Buffer.from(png, "base64"),
      }));
    }
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});

test("group", async ({ browser, baseURL }) => {
  const owner = account("owner");
  const member = account("member");
  const guest = account("guest");
  const title = "Q7 group";
  const contexts = await Promise.all(Array.from({ length: profile.accounts }, () => localContext(browser, baseURL!)));
  try {
    const [editor, observer, arriving] = await Promise.all(contexts.map((context) => context.newPage()));
    const ready = [editor, observer, arriving].map(trackReady);
    await register(editor, owner);
    await register(observer, member);
    await register(arriving, guest);
    for (const getReady of ready) await expect.poll(getReady).toBeGreaterThan(0);
    const picker = editor.getByRole("searchbox", { name: "Найти участника" });
    const invite = (user: Account) => editor.getByRole("button", { name: "Добавить " + user.name + " (@" + user.username + ")" });
    await editor.getByRole("button", { name: "Новая группа" }).click();
    await editor.getByRole("textbox", { name: "Название группы" }).fill(title);
    await picker.fill("@" + member.username);
    await invite(member).click();
    await editor.getByRole("button", { name: "Создать группу" }).click();
    await expect(editor).toHaveURL(routePattern);
    await observer.getByRole("link", { name: new RegExp(title, "u") }).click();
    await new ChatPage(editor).openMembers();
    await new ChatPage(observer).openMembers();
    const entry = editor.locator(groupMembers).filter({ hasText: guest.name });
    const guestRow = { selector: groupMembers, within: guest.name };
    for (let index = -profile.warmup; index < profile.samples; index++) {
      await picker.fill("@" + guest.username);
      await measure("membership_add", index, invite(guest), "AddGroupMember", [
        [editor, guestRow], [observer, guestRow], [arriving, { selector: "a", text: title }],
      ]);
      await arriving.getByRole("link", { name: new RegExp(title, "u") }).click();
      await new ChatPage(arriving).openMembers();
      for (const [key, button, role] of [
        ["role_promote", "Назначить администратором", "Администратор"],
        ["role_demote", "Снять роль администратора", "Участник"],
      ] as const) {
        await entry.getByRole("button", { name: `Действия участника ${guest.name}` }).click();
        await measure(key, index, editor.getByRole("menuitem", { name: button }), "SetGroupMemberRole",
          [editor, observer, arriving].map((page) => [page, { ...guestRow, text: role }]));
      }
      await entry.getByRole("button", { name: `Действия участника ${guest.name}` }).click();
      await measure("membership_remove", index, editor.getByRole("menuitem", { name: "Исключить" }), "RemoveGroupMember", [
        [editor, { ...guestRow, absent: true }], [observer, { ...guestRow, absent: true }],
        [arriving, { selector: '[role="status"]', text: "Диалог недоступен.", excludes: { selector: "a", text: title } }],
      ]);
      await arriving.goto("/chats");
    }
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});

async function authorization(page: Page, action: () => Promise<unknown>) {
  const request = page.waitForRequest((request) => request.url().endsWith("/GetMessages"));
  await action();
  const value = await (await request).headerValue("authorization");
  expect(Boolean(value?.startsWith("Bearer "))).toBe(true);
  return { Authorization: value!, "Connect-Protocol-Version": "1" };
}

test("history", async ({ browser, baseURL }) => {
  const sender = account("historyowner");
  const reader = account("historyreader");
  const contexts = await Promise.all([localContext(browser, baseURL!), localContext(browser, baseURL!)]);
  try {
    const [alice, bob] = await Promise.all(contexts.map((context) => context.newPage()));
    await register(alice, sender);
    await register(bob, reader);
    let dialog = "";
    const headers = await authorization(alice, async () => { dialog = await openDialog(alice, reader); });
    for (let index = 0; index < profile.historySeed; index++) {
      const response = await alice.request.post("/molotalk.v1.ChatService/SendMessage", {
        headers, data: { chatId: dialog.split("/").pop(), clientMessageId: newClientId(), text: "q7-history-" + index },
      });
      expect(response.ok()).toBe(true);
      await response.dispose();
    }
    await bob.goto("/chats");
    const link = bob.getByRole("link", { name: new RegExp(sender.name, "u") });
    for (let index = -profile.warmup; index < profile.samples; index++) {
      await arm(bob, { selector: history, count: profile.historyWindow });
      const started = await clickStamp(link);
      await bob.getByRole("button", { name: "Загрузить более ранние сообщения" }).click();
      const seen = await observed(bob);
      // Check the window boundaries independently of the count.
      expect(await bob.locator(history).first().textContent()).toContain("q7-history-20");
      expect(await bob.locator(history).last().textContent()).toContain("q7-history-119");
      after("history_100", index, seen, started);
      await bob.goto("/chats");
    }
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});

function compose(...args: string[]) {
  const project = process.env.MOLOTALK_E2E_PROJECT;
  const environment = process.env.MOLOTALK_E2E_ENV_FILE;
  if (!project || !/^molotalk-e2e-[a-z0-9]{8}$/u.test(project) || !environment) throw new Error("Missing isolated Compose project");
  return promisify(execFile)("docker", [
    "compose", "--project-directory", ".", "-p", project, "--env-file", environment,
    "-f", "deploy/docker-compose.yml", "-f", "deploy/gateway.compose.yml", "-f", "deploy/perf/compose.override.yml",
    ...args,
  ], { cwd: "..", timeout: 45_000 });
}

async function visiblePresence(browser: Browser, baseURL: string, missEvents = false) {
  const watcher = account("watcher");
  const subject = account("subject");
  const viewer = await localContext(browser, baseURL);
  const actor = await localContext(browser, baseURL);
  const observe = await viewer.newPage();
  const first = await actor.newPage();
  const path = dialogSelectors.presence;
  const online = { selector: path, text: "В сети" };
  const offline = { selector: path, text: "Не в сети" };
  if (missEvents) {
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
  }
  await register(observe, watcher);
  await register(first, subject);
  await openDialog(observe, subject);
  await observe.bringToFront();
  await expect(observe.locator(path).first()).toHaveText("В сети");
  return { viewer, actor, observe, first, online, offline };
}

test("presence", async ({ browser, baseURL }) => {
  const { viewer, actor, observe, first, online, offline } = await visiblePresence(browser, baseURL!);
  try {
    const page = await actor.newPage();
    const ready = trackReady(page);
    await page.goto("/chats");
    await expect.poll(ready).toBeGreaterThan(0);
    await first.close();
    await observe.bringToFront();
    await rpc(observe, "GetPresence");
    await expect(observe.locator(online.selector).first()).toHaveText(online.text);
    await page.close();
    await expect(observe.locator(offline.selector).first()).toHaveText(offline.text);
    for (let index = -profile.warmup; index < profile.samples; index++) {
      const tab = await actor.newPage();
      const ready = trackReady(tab);
      await observe.bringToFront();
      await arm(observe, online, 35_000);
      const connecting = now();
      await tab.goto("/chats", { waitUntil: "commit" });
      await expect.poll(ready).toBeGreaterThan(0);
      after("presence_online", index, await observed(observe), [connecting, ready()]);
      await arm(observe, offline, 35_000);
      const closing = now();
      await tab.close();
      after("presence_offline", index, await observed(observe), [closing, now()]);
    }
  } finally {
    await Promise.all([viewer.close(), actor.close()]);
  }
});

async function gatewayConnections(index: number) {
  const { stdout } = await compose("exec", "-T", "--index", String(index), "gateway",
    "wget", "-q", "-O", "-", "http://127.0.0.1:9090/metrics");
  return Number(/^molotalk_ws_connections (\d+)$/mu.exec(stdout)?.[1] ?? 0);
}

test("presence_crash", async ({ browser, baseURL }) => {
  await compose("up", "-d", "--no-deps", "--scale", "gateway=2", "--wait", "--wait-timeout", "25", "gateway");
  const { viewer, actor, observe, first, online, offline } = await visiblePresence(browser, baseURL!, true);
  try {
    await compose("stop", "redis");
    await expect(observe.locator(online.selector)).toHaveCount(0, { timeout: 14_000 });
    await compose("start", "redis");
    await expect(observe.locator(online.selector).first()).toHaveText(online.text, { timeout: 24_000 });
    await first.goto("about:blank");
    await expect(observe.locator(offline.selector).first()).toHaveText(offline.text, { timeout: 30_000 });
    for (let index = -profile.warmup; index < profile.crashSamples; index++) {
      const instances = [1, 2];
      const before = await Promise.all(instances.map(gatewayConnections));
      await first.goto("/chats");
      await expect(observe.locator(online.selector).first()).toHaveText(online.text, { timeout: 25_000 });
      const afterConnect = await Promise.all(instances.map(gatewayConnections));
      const [indexWithSubject] = instances.filter((_, offset) => afterConnect[offset] === before[offset] + 1);
      expect(indexWithSubject).toBeDefined();
      const { stdout } = await compose("ps", "--no-trunc", "--format", "json", "gateway");
      const containers = stdout.trim().split("\n").map((line) => JSON.parse(line) as { Name: string; ID: string });
      expect(containers).toHaveLength(2);
      const container = containers.find(({ Name }) => Name.endsWith("-gateway-" + indexWithSubject));
      expect(Boolean(container?.ID.match(/^[a-f0-9]{64}$/u))).toBe(true);
      await arm(observe, offline, 38_000);
      const started = now();
      await promisify(execFile)("docker", ["kill", "--signal", "SIGKILL", container!.ID], { timeout: 10_000 });
      const stopped = now();
      // Close the disconnected tab to prevent reconnecting before the observer sees expiry.
      await first.goto("about:blank");
      after("presence_crash", index, await observed(observe), [started, stopped]);
      await compose("up", "-d", "--no-deps", "--scale", "gateway=2", "--wait", "--wait-timeout", "25", "gateway");
    }
  } finally {
    await Promise.all([viewer.close(), actor.close()]);
  }
});

test("degradation", async ({ browser, baseURL }) => {
  const contexts = await Promise.all([localContext(browser, baseURL!), localContext(browser, baseURL!)]);
  try {
    await compose("up", "-d", "--no-deps", "--scale", "gateway=1", "--wait", "--wait-timeout", "25", "gateway");
    const [alice, bob] = await Promise.all(contexts.map((context) => context.newPage()));
    const sender = account("degradesender");
    const receiver = account("degradereceiver");
    await register(alice, sender);
    await register(bob, receiver);
    let dialog = "";
    const headers = await authorization(alice, async () => { dialog = await openDialog(alice, receiver); });
    const send = (text: string, requestId: string) => alice.request.post("/molotalk.v1.ChatService/SendMessage", {
      headers: { ...headers, "X-Request-Id": requestId },
      data: { chatId: dialog.split("/").pop(), clientMessageId: newClientId(), text },
    });
    const verify = (text: string, count: number) => expect(bob.locator(history).filter({ hasText: text })).toHaveCount(count);
    async function operations(requestId: string) {
      const { stdout } = await compose("logs", "--no-color", "--no-log-prefix", "--tail", "180", "chat", "gateway");
      return stdout.split("\n").filter((line) => line.includes('"request_id":"' + requestId + '"'));
    }
    await bob.goto(dialog);
    const correlation = "q7-" + randomBytes(8).toString("hex");
    const sent = await send("q7-private-correlation-text", correlation);
    expect(sent.ok()).toBe(true);
    expect(sent.headers()["x-request-id"]).toBe(correlation);
    await verify("q7-private-correlation-text", 1);
    await expect.poll(async () => {
      const lines = await operations(correlation);
      return ["http", "message_save_ok", "publish_ok", "broker_receive_ok", "fanout_ok", "ws_delivery_ok"]
        .every((operation) => lines.some((line) => line.includes('"operation":"' + operation + '"')));
    }).toBe(true);
    expect((await operations(correlation)).some((line) => line.includes("q7-private-correlation-text"))).toBe(false);

    const delayedPublication = correlation + "-paused";
    await compose("pause", "nats");
    try {
      expect((await send("q7-after-broker-delay", delayedPublication)).ok()).toBe(true);
      const delayed = (await operations(delayedPublication)).find((line) => line.includes('"operation":"publish_error"'));
      const duration = /"duration_ms":(\d+)/u.exec(delayed ?? "");
      expect(Number(duration?.[1] ?? 0), "publication waited for a paused broker").toBeGreaterThanOrEqual(100);
    } finally {
      await compose("unpause", "nats");
    }

    await compose("stop", "nats");
    const failedPublication = correlation + "-nats";
    expect((await send("q7-after-broker-loss", failedPublication)).ok()).toBe(true);
    const failedOperations = await operations(failedPublication);
    expect(failedOperations.some((line) => line.includes('"operation":"message_save_ok"'))).toBe(true);
    expect(failedOperations.some((line) => line.includes('"operation":"publish_error"'))).toBe(true);
    await compose("up", "-d", "--no-deps", "--wait", "--wait-timeout", "25", "nats");
    await bob.reload();
    await verify("q7-after-broker-loss", 1);
    await verify("q7-after-broker-delay", 1);
    await compose("stop", "postgres");
    expect((await send("q7-rejected-without-db", correlation + "-db")).ok()).toBe(false);
    const health = await compose("exec", "-T", "chat", "sh", "-c",
      "wget -q -O /dev/null http://127.0.0.1:8082/readyz 2>/dev/null; echo $?");
    expect(health.stdout.trim()).not.toBe("0");
    await compose("up", "-d", "--no-deps", "--wait", "--wait-timeout", "25", "postgres");
    await expect.poll(async () => (await send("q7-after-recovery", correlation + "-recovered")).ok()).toBe(true);
    await bob.reload();
    await verify("q7-after-recovery", 1);
    await verify("q7-rejected-without-db", 0);
    expect((await alice.request.get("/metrics")).status()).toBe(404);
    const rttMs = await alice.evaluate(async () => {
      const start = performance.now();
      const response = await fetch("/caddy-healthz", { cache: "no-store" });
      if (!response.ok) throw new Error("Missing loopback readiness endpoint");
      await response.text();
      return performance.now() - start;
    });
    write({ environment: { browser: browser.version(), os: platform(), arch: arch(), cpus: availableParallelism(), rttMs,
      revision: process.env.MOLOTALK_PERF_REVISION ?? "" } });
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});
