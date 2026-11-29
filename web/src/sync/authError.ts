import type { PasswordRule } from "./passwordPolicy";

export type AuthErrorReason =
  | "identifier_taken"
  | "invalid_input"
  | "invalid_password"
  | "login_limited"
  | "session_unavailable"
  | "unauthenticated"
  | "unavailable";

export class AuthError extends Error {
  constructor(readonly reason: AuthErrorReason, readonly rules: readonly PasswordRule[] = []) {
    super(reason);
    this.name = "AuthError";
  }
}
