// Client for the incident server. In development Vite proxies /v1 to it.
import type { IncidentEvent } from "@recovery-console/core/incident/events";
import type { AppendEventRequest } from "@recovery-console/core/incident/schemas";

export type IncidentSummary = {
  incidentId: string;
  title: string;
  openedAt: string;
  status: "open" | "closed";
};

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export class IncidentApi {
  constructor(private readonly token: string) {}

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await fetch(path, {
      ...init,
      headers: {
        authorization: `Bearer ${this.token}`,
        ...(init.body ? { "content-type": "application/json" } : {}),
      },
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok)
      throw new ApiError(
        response.status,
        body.message ?? body.error ?? response.statusText,
      );
    return body as T;
  }

  listIncidents() {
    return this.request<{ incidents: IncidentSummary[] }>("/v1/incidents").then(
      (body) => body.incidents,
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
   * the caller sees every event exactly once and in order.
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
      url.searchParams.set("token", this.token);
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
        retry = setTimeout(connect, Math.min(10000, 500 * 2 ** attempts));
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
