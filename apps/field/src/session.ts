import type { SessionUser } from "@recovery-console/core/incident/schemas";
import type { FieldApi } from "./api";

export type Session = { api: FieldApi; user: SessionUser };

/** Runs a server call; if the session has ended, returns to sign-in. */
export type Guard = <T>(work: () => Promise<T>) => Promise<T>;

export const message = (error: unknown) =>
  error instanceof Error ? error.message : "Something went wrong.";

export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

export const clockTime = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export function greeting(date = new Date()) {
  const hour = date.getHours();
  return hour < 12
    ? "Good morning"
    : hour < 18
      ? "Good afternoon"
      : "Good evening";
}
