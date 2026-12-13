// Shares the unit's position with the control room while enabled.
import { useEffect, useRef, useState } from "react";
import * as Location from "expo-location";
import type { Coordinates } from "@recovery-console/core/model";
import { deviceReport, type LocationFix } from "./logic";
import { message, type Guard, type Session } from "./session";

/** Send the unit's position at most this often while sharing. */
export const REPORT_INTERVAL_MS = 5000;

export function usePositionSharing({
  enabled,
  session,
  incidentId,
  guard,
}: {
  enabled: boolean;
  session: Session;
  incidentId: string;
  guard: Guard;
}) {
  const unitId = session.user.shift?.unitId ?? "";
  const deviceId = `phone-${session.user.userId.slice(-8)}`;
  const [fix, setFix] = useState<LocationFix | null>(null);
  const [lastSent, setLastSent] = useState<number | null>(null);
  const [error, setError] = useState("");
  /** Device time of the last fix sent, and when it was sent. */
  const lastFixRef = useRef(0);
  const lastSentAtRef = useRef(0);

  useEffect(() => {
    if (!enabled || !unitId) return;
    let subscription: Location.LocationSubscription | null = null;
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    let cancelled = false;
    (async () => {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== "granted") {
        setError(
          "Location permission is off, so the control room cannot see your unit. Turn it on in the phone's settings.",
        );
        return;
      }
      setError("");
      // Send each new fix once, at most every REPORT_INTERVAL_MS. A fix is
      // never re-sent: its device time is when it was taken.
      const send = (position: LocationFix) => {
        if (cancelled) return;
        setFix(position);
        if (position.timestamp <= lastFixRef.current) return;
        if (Date.now() - lastSentAtRef.current < REPORT_INTERVAL_MS) return;
        lastFixRef.current = position.timestamp;
        lastSentAtRef.current = Date.now();
        guard(() =>
          session.api.append(incidentId, {
            type: "unit.device_report",
            payload: deviceReport(position, unitId, deviceId),
          }),
        ).then(
          () => {
            setLastSent(Date.now());
            setError("");
          },
          (caught) => setError(message(caught)),
        );
      };
      subscription = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.High, timeInterval: REPORT_INTERVAL_MS },
        send,
      );
      // Phones report only when they move; a unit parked at its position
      // must still report, so take a fresh fix when none has come in.
      let asking = false;
      heartbeat = setInterval(() => {
        if (asking || Date.now() - lastSentAtRef.current < REPORT_INTERVAL_MS)
          return;
        asking = true;
        Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High })
          .then(send, () => undefined)
          .finally(() => {
            asking = false;
          });
      }, 1000);
    })().catch((caught) => setError(message(caught)));
    return () => {
      cancelled = true;
      subscription?.remove();
      clearInterval(heartbeat);
    };
  }, [enabled, guard, session.api, incidentId, unitId, deviceId]);

  const position: Coordinates | null = fix
    ? [fix.coords.longitude, fix.coords.latitude]
    : null;
  return { position, accuracy: fix?.coords.accuracy ?? null, lastSent, error };
}
