// Client for the incident server. In development Vite proxies /v1 to it.
// The console signs people in with a session cookie (HttpOnly: page scripts
// never see it); the browser sends it with every request and stream.
import type { IncidentEvent } from "@recovery-console/core/incident/events";
import type {
  AppendEventRequest,
  RegisteredUnit,
  SessionUser,
} from "@recovery-console/core/incident/schemas";

import type { IncidentSummary } from "@recovery-console/core/incident/schemas";
export type { IncidentSummary };
import type { OutcomesReport } from "@recovery-console/core/metrics/incidentMetrics";

/** Address of the CSV export, for a download link (the cookie goes with it). */
export const outcomesCsvUrl = (
  range: { from: string; to: string },
  include: "live" | "simulated",
) => `/v1/metrics/outcomes.csv?${new URLSearchParams({ ...range, include })}`;

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...init,
    credentials: "same-origin",
    headers: init.body ? { "content-type": "application/json" } : {},
  });
  if (response.status === 204) return undefined as T;
  const body = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new ApiError(
      response.status,
      body.message ?? body.error ?? response.statusText,
    );
  return body as T;
}

/** The signed-in person, or null when nobody is signed in. */
export async function currentUser(): Promise<SessionUser | null> {
  try {
    return (await request<{ user: SessionUser }>("/v1/session")).user;
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
}

export const signIn = (email: string, password: string) =>
  request<{ user: SessionUser }>("/v1/session", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  }).then((body) => body.user);

export const signOut = () => request<void>("/v1/session", { method: "DELETE" });

export class IncidentApi {
  /** `onSignedOut` runs when the server says the session has ended. */
  constructor(private readonly onSignedOut: () => void) {}

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    try {
      return await request<T>(path, init);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) this.onSignedOut();
      throw error;
    }
  }

  listIncidents() {
    return this.request<{ incidents: IncidentSummary[] }>("/v1/incidents").then(
      (body) => body.incidents,
    );
  }

  /** Outcome and real-time measures for incidents opened in a date range. */
  outcomes(range: { from: string; to: string }) {
    const query = new URLSearchParams(range);
    return this.request<OutcomesReport>(`/v1/metrics/outcomes?${query}`);
  }

  /** The organisation's registered units. */
  listUnits() {
    return this.request<{ units: RegisteredUnit[] }>("/v1/units").then(
      (body) => body.units,
    );
  }

  append(incidentId: string, event: AppendEventRequest) {
    return this.request<{ event: IncidentEvent }>(
      `/v1/incidents/${incidentId}/events`,
      { method: "POST", body: JSON.stringify(event) },
    ).then((body) => body.event);
  }

  /**
   * Follow an incident's log: the backlog after `after`, then new events.
   * Reconnects with back-off and resumes after the last event received, so
   * the caller sees every event exactly once and in order. If a reconnect
   * fails because the session ended, the console returns to sign-in.
   */
  follow(
    incidentId: string,
    handlers: {
      onEvent: (event: IncidentEvent) => void;
      onStatus: (status: "connecting" | "live" | "reconnecting") => void;
      onError: (message: string) => void;
    },
  ) {
    let lastSequence = 0;
    let socket: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    let stopped = false;
    const connect = () => {
      handlers.onStatus(attempts ? "reconnecting" : "connecting");
      const url = new URL(
        `/v1/incidents/${incidentId}/stream`,
        window.location.href,
      );
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      url.searchParams.set("after", String(lastSequence));
      socket = new WebSocket(url);
      socket.onmessage = (message) => {
        const data = JSON.parse(String(message.data)) as
          | { type: "event"; event: IncidentEvent }
          | { type: "live" }
          | { type: "error"; error: string };
        if (data.type === "event" && data.event.sequence > lastSequence) {
          lastSequence = data.event.sequence;
          handlers.onEvent(data.event);
        } else if (data.type === "live") {
          attempts = 0;
          handlers.onStatus("live");
        } else if (data.type === "error") {
          stopped = true;
          handlers.onError(data.error);
        }
      };
      socket.onclose = () => {
        if (stopped) return;
        attempts++;
        handlers.onStatus("reconnecting");
        retry = setTimeout(
          () => {
            // A refused stream may mean the session ended: check before retrying.
            currentUser().then(
              (user) => {
                if (stopped) return;
                if (user) connect();
                else this.onSignedOut();
              },
              () => !stopped && connect(),
            );
          },
          Math.min(10000, 500 * 2 ** attempts),
        );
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
