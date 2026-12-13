import { useEffect, useMemo, useState } from "react";
import type { IncidentEvent } from "@recovery-console/core/incident/events";
import {
  projectIncident,
  type IncidentView,
} from "@recovery-console/core/incident/projection";
import type { IncidentApi } from "./api";

export type StreamStatus = "connecting" | "live" | "reconnecting" | "error";

/**
 * Follow one incident and project it at the current time, re-projecting every
 * second so report ages and signal-loss state stay current between reports.
 */
export function useLiveIncident(api: IncidentApi, incidentId: string) {
  const [events, setEvents] = useState<IncidentEvent[]>([]);
  const [status, setStatus] = useState<StreamStatus>("connecting");
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date().toISOString());

  useEffect(() => {
    setEvents([]);
    setError(null);
    return api.follow(incidentId, {
      onEvent: (event) => setEvents((current) => [...current, event]),
      onStatus: setStatus,
      onError: (message) => {
        setStatus("error");
        setError(message);
      },
    });
  }, [api, incidentId]);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date().toISOString()), 1000);
    return () => clearInterval(timer);
  }, []);

  const view = useMemo<IncidentView | null>(
    () =>
      events.some((event) => event.type === "incident.opened")
        ? projectIncident(events, now)
        : null,
    [events, now],
  );
  /** Simulated if any data in the log came from the simulator feed. */
  const simulated = useMemo(
    () => events.some((event) => event.source === "simulator"),
    [events],
  );
  return { view, status, error, simulated };
}
