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

  constructor(readonly page: Page) {
    this.title = page.getByTestId("chat-title");
    this.avatar = page.locator('[data-testid="chat-avatar"] img');
    this.back = page.getByRole("button", { name: "Назад к диалогам" });
    this.members = page.getByRole("button", { name: "Участники группы" });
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
