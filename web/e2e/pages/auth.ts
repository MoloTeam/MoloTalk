import { expect, type Page } from "@playwright/test";

export interface TestAccount {
  username: string;
  name: string;
  email: string;
  password: string;
}

export function userLabel(user: TestAccount): string {
  return `${user.name} (@${user.username})`;
}

export class AuthPage {
  readonly login: ReturnType<Page["getByRole"]>;
  readonly register: ReturnType<Page["getByRole"]>;
  readonly displayName: ReturnType<Page["getByLabel"]>;
  readonly username: ReturnType<Page["getByLabel"]>;
  readonly email: ReturnType<Page["getByLabel"]>;
  readonly password: ReturnType<Page["getByLabel"]>;
  readonly confirmation: ReturnType<Page["getByLabel"]>;

  constructor(readonly page: Page) {
    this.login = page.getByRole("form", { name: "Вход" });
    this.register = page.getByRole("form", { name: "Регистрация" });
    this.displayName = page.getByLabel("Отображаемое имя");
    this.username = page.getByLabel("Username", { exact: true });
    this.email = page.getByLabel("E-mail", { exact: true });
    this.password = page.getByLabel("Пароль", { exact: true });
    this.confirmation = page.getByLabel("Повторите пароль", { exact: true });
  }

  async openRegister(): Promise<void> {
    await this.page.getByRole("button", { name: "Создать аккаунт" }).click();
    await expect(this.register).toBeVisible();
  }

  async fillRegistration(user: TestAccount): Promise<void> {
    await this.displayName.fill(user.name);
    await this.username.fill(user.username);
    await this.email.fill(user.email);
    await this.password.fill(user.password);
    await this.confirmation.fill(user.password);
  }

  async registerUser(user: TestAccount): Promise<void> {
    await this.page.goto("/login");
    await this.openRegister();
    await this.fillRegistration(user);
    await this.page.getByRole("button", { name: "Зарегистрироваться" }).click();
    await expect(this.page).toHaveURL(/\/chats$/u);
  }

  async loginUser(user: Pick<TestAccount, "username" | "password">): Promise<void> {
    await this.page.goto("/login");
    await this.page.getByLabel("Username или e-mail").fill(user.username);
    await this.password.fill(user.password);
    await this.page.getByRole("button", { name: "Войти", exact: true }).click();
    await expect(this.page).toHaveURL(/\/chats$/u);
  }
}

export async function registerAccount(page: Page, user: TestAccount): Promise<void> {
  await new AuthPage(page).registerUser(user);
}

export async function loginAccount(page: Page, user: Pick<TestAccount, "username" | "password">): Promise<void> {
  await new AuthPage(page).loginUser(user);
}
