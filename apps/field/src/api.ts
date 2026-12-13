// Client for the incident server. The field app signs in with a bearer
// session token, kept in the phone's secure storage (the browser preview
// keeps it in local storage instead, which is for development only).
import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import type { IncidentEvent } from "@recovery-console/core/incident/events";
import type {
  AppendEventRequest,
  RegisteredUnit,
  SessionUser,
} from "@recovery-console/core/incident/schemas";

/**
 * Where the incident server is. On a phone: EXPO_PUBLIC_SERVER_URL, an address
 * the phone can reach. In the browser preview (development only) the server
 * runs on the same computer as the page, so the page's own host is used: an
 * address for the phone may not be reachable from the computer itself (WSL
 * mirrored networking blocks it). "localhost" becomes 127.0.0.1 because the
 * server listens on IPv4 only.
 */
function serverUrl() {
  if (Platform.OS === "web" && typeof location !== "undefined") {
    const host =
      location.hostname === "localhost" ? "127.0.0.1" : location.hostname;
    return `${location.protocol}//${host}:4000`;
  }
  return (
    process.env.EXPO_PUBLIC_SERVER_URL ?? "http://localhost:4000"
  ).replace(/\/$/, "");
}
export const SERVER_URL = serverUrl();

const TOKEN_KEY = "recovery-field-session";

export const tokenStore = {
  get: (): Promise<string | null> =>
    Platform.OS === "web"
      ? Promise.resolve(globalThis.localStorage?.getItem(TOKEN_KEY) ?? null)
      : SecureStore.getItemAsync(TOKEN_KEY),
  set: (token: string) =>
    Platform.OS === "web"
      ? Promise.resolve(globalThis.localStorage?.setItem(TOKEN_KEY, token))
      : SecureStore.setItemAsync(TOKEN_KEY, token),
  clear: () =>
    Platform.OS === "web"
      ? Promise.resolve(globalThis.localStorage?.removeItem(TOKEN_KEY))
      : SecureStore.deleteItemAsync(TOKEN_KEY),
};

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export type IncidentSummary = {
  incidentId: string;
  title: string;
  openedAt: string;
  status: "open" | "closed";
};

async function call<T>(
  token: string | null,
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${SERVER_URL}${path}`, {
      method: init.method ?? "GET",
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(init.body ? { "content-type": "application/json" } : {}),
      },
      body: init.body ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    throw new ApiError(
      0,
      `The incident server (${SERVER_URL}) could not be reached. Check the phone's connection.`,
    );
  }
  if (response.status === 204) return undefined as T;
  const body = (await response.json().catch(() => ({}))) as {
    message?: string;
  };
  if (!response.ok)
    throw new ApiError(
      response.status,
      body.message ?? `The server answered ${response.status}`,
    );
  return body as T;
}

export class FieldApi {
  constructor(private readonly token: string) {}

  static async signIn(email: string, password: string) {
    const body = await call<{ token: string; user: SessionUser }>(
      null,
      "/v1/field/session",
      { method: "POST", body: { email, password } },
    );
    await tokenStore.set(body.token);
    return { api: new FieldApi(body.token), user: body.user };
  }

  /** The stored session, if it is still valid. */
  static async resume() {
    const token = await tokenStore.get();
    if (!token) return null;
    try {
      const { user } = await call<{ user: SessionUser }>(token, "/v1/session");
      return { api: new FieldApi(token), user };
    } catch (error) {
      if (error instanceof ApiError && error.status === 401)
        await tokenStore.clear();
      throw error;
    }
  }

  async signOut() {
    await call<void>(this.token, "/v1/session", { method: "DELETE" }).catch(
      () => undefined,
    );
    await tokenStore.clear();
  }

  units() {
    return call<{ units: RegisteredUnit[] }>(this.token, "/v1/units").then(
      (body) => body.units,
    );
  }

  startShift(unitId: string) {
    return call<{ user: SessionUser }>(this.token, "/v1/field/shift", {
      method: "PUT",
      body: { unitId },
    }).then((body) => body.user);
  }

  endShift() {
    return call<void>(this.token, "/v1/field/shift", { method: "DELETE" });
  }

  incidents() {
    return call<{ incidents: IncidentSummary[] }>(
      this.token,
      "/v1/incidents",
    ).then((body) => body.incidents);
  }

  append(incidentId: string, event: AppendEventRequest) {
    return call<{ event: IncidentEvent }>(
      this.token,
      `/v1/incidents/${incidentId}/events`,
      { method: "POST", body: event },
    ).then((body) => body.event);
  }

  /**
   * Follow an incident: the backlog, then new events. Reconnects and resumes
   * after the last event received, so each event arrives once, in order.
   */
  follow(
    incidentId: string,
    onEvent: (event: IncidentEvent) => void,
    onStatus: (status: "connecting" | "live" | "reconnecting") => void,
  ) {
    let last = 0;
    let socket: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    let stopped = false;
    const connect = () => {
      onStatus(attempts ? "reconnecting" : "connecting");
      const url = `${SERVER_URL.replace(/^http/, "ws")}/v1/incidents/${incidentId}/stream?after=${last}`;
      // Native WebSockets can send a header; browsers cannot, so the browser
      // preview passes the token in the address instead.
      socket =
        Platform.OS === "web"
          ? new WebSocket(`${url}&token=${encodeURIComponent(this.token)}`)
          : new (
              WebSocket as unknown as new (
                url: string,
                protocols: string[] | null,
                options: { headers: Record<string, string> },
              ) => WebSocket
            )(url, null, {
              headers: { authorization: `Bearer ${this.token}` },
            });
      socket.onmessage = (message) => {
        const data = JSON.parse(String(message.data)) as {
          type: string;
          event?: IncidentEvent;
        };
        if (data.type === "live") {
          attempts = 0;
          onStatus("live");
        }
        if (data.type === "event" && data.event && data.event.sequence > last) {
          last = data.event.sequence;
          onEvent(data.event);
        }
      };
      socket.onclose = () => {
        if (stopped) return;
        attempts += 1;
        onStatus("reconnecting");
        retry = setTimeout(connect, Math.min(15000, 1000 * 2 ** attempts));
      };
    };
    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      socket?.close();
    };
  }
}
