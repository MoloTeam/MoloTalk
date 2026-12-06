import { expect, type Locator, type Page } from "@playwright/test";

export const dialogSelectors = {
  list: '[aria-label="Список диалогов"]',
  presence: '[data-testid="dialog-presence"]',
  unread: '[aria-label^="Непрочитанные сообщения:"]',
  panel: '[data-testid="dialogs-panel"]',
} as const;

export class DialogsPage {
  readonly search: Locator;
  readonly list: Locator;

  constructor(readonly page: Page) {
    this.search = page.getByRole("searchbox", { name: "Найти собеседника" });
    this.list = page.getByRole("list", { name: "Список диалогов" });
  }

  row(name: string): Locator {
    return this.list.getByRole("link", { name, exact: true });
  }

  async openPeer(name: string, username: string): Promise<void> {
    await this.search.fill(username);
    await this.page.getByRole("button", { name: `${name} (@${username})` }).click();
    await expect(this.page).toHaveURL(/\/chats\/[0-9A-HJKMNP-TV-Z]{26}$/u);
  }

  async loadMore(): Promise<void> {
    await this.page.getByRole("button", { name: "Загрузить ещё" }).click();
  }
}

export class ShellPage {
  readonly accountMenu: Locator;
  readonly profilePanel: Locator;
  readonly membersPanel: Locator;

  constructor(readonly page: Page) {
    this.accountMenu = page.getByRole("button", { name: "Меню аккаунта" });
    this.profilePanel = page.getByRole("dialog", { name: "Профиль" });
    this.membersPanel = page.getByRole("dialog", { name: "Участники группы" });
  }

  async openAccount(): Promise<void> {
    await this.accountMenu.click();
  }

  async openProfile(): Promise<void> {
    await this.openAccount();
    await this.page.getByRole("menuitem", { name: "Профиль" }).click();
    await expect(this.profilePanel).toBeVisible();
  }

  async chooseTheme(label: "Системная" | "Светлая" | "Тёмная"): Promise<void> {
    await this.openAccount();
    await this.page.getByRole("menuitem", { name: /^Тема/u }).hover();
    await this.page.getByRole("menuitemradio", { name: label }).click();
  }

  async logout(): Promise<void> {
    await this.openAccount();
    await this.page.getByRole("menuitem", { name: "Выйти" }).click();
    await expect(this.page).toHaveURL(/\/login$/u);
  }
}

export class ChatPage {
  readonly title: Locator;
  readonly avatar: Locator;
  readonly back: Locator;
  readonly members: Locator;
  readonly history: Locator;
  readonly composer: ComposerPage;
  readonly toLatest: Locator;

  constructor(readonly page: Page) {
    this.title = page.getByTestId("chat-title");
    this.avatar = page.locator('[data-testid="chat-avatar"] img');
    this.back = page.getByRole("button", { name: "Назад к диалогам" });
    this.members = page.getByRole("button", { name: "Участники группы" });
    this.history = page.getByTestId("message-scroll");
    this.composer = new ComposerPage(page);
    this.toLatest = page.getByRole("button", { name: /^К последним/u });
  }

  message(id: string): Locator {
    return this.page.locator(`[data-message-id="${id}"]`);
  }

  get rows(): Locator {
    return this.page.getByTestId("message-list").locator("li[data-message-id]");
  }

  get messageAvatar(): Locator {
    return this.page.getByTestId("message-author-avatar").locator("img");
  }

  async openMembers(): Promise<void> {
    await this.members.click();
    await expect(this.page.getByRole("dialog", { name: "Участники группы" })).toBeVisible();
  }

  async closeMembers(): Promise<void> {
    await this.page.getByRole("button", { name: "Закрыть панель" }).click();
    await expect(this.page.getByRole("dialog", { name: "Участники группы" })).toHaveCount(0);
  }

  async backToList(): Promise<void> {
    await this.back.click();
    await expect(this.page).toHaveURL(/\/chats$/u);
  }
}

export class ComposerPage {
  readonly form: Locator;
  readonly input: Locator;
  readonly send: Locator;
  readonly attach: Locator;

  constructor(readonly page: Page) {
    this.form = page.getByRole("form", { name: "Редактор" });
    this.input = page.getByTestId("composer-input");
    this.send = page.getByTestId("composer-send");
    this.attach = page.getByLabel("Прикрепить файлы");
  }

  async write(text: string): Promise<void> {
    await this.input.fill(text);
  }

  async submit(): Promise<void> {
    await this.send.click();
  }

  async drop(files: Array<{ name: string; mimeType: string; buffer: Buffer }>): Promise<void> {
    await this.form.evaluate((form, payload) => {
      const transfer = new DataTransfer();
      for (const file of payload) {
        transfer.items.add(new File([new Uint8Array(file.buffer)], file.name, { type: file.mimeType }));
      }
      form.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }));
    }, files.map((file) => ({ name: file.name, mimeType: file.mimeType, buffer: [...file.buffer] })));
  }
}
