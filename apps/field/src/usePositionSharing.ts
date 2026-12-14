// Shares the unit's position with the control room while enabled. The work
// happens in ./sharing, which keeps running with the screen locked.
import { useEffect, useState } from "react";
import type { Coordinates } from "@recovery-console/core/model";
import { ApiError } from "./api";
import type { Guard, Session } from "./session";
import { sharingStatus, startSharing, stopSharing, subscribe } from "./sharing";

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
  const [status, setStatus] = useState(sharingStatus);

  useEffect(() => subscribe(setStatus), []);

  useEffect(() => {
    if (!enabled || !unitId) return;
    void startSharing(session.api, { incidentId, unitId, deviceId });
    return () => {
      void stopSharing();
    };
  }, [enabled, session.api, incidentId, unitId, deviceId]);

  // The server ended the session: return to sign-in, as any other call would.
  useEffect(() => {
    if (status.sessionEnded)
      guard(() =>
        Promise.reject(new ApiError(401, "Your session has ended.")),
      ).catch(() => undefined);
  }, [status.sessionEnded, guard]);

  const { fix, sender } = status;
  const position: Coordinates | null = fix
    ? [fix.coords.longitude, fix.coords.latitude]
    : null;
  const waiting = sender?.queued ?? 0;
  const error = sender?.stopped
    ? `Sharing stopped: ${sender.stopped}`
    : sender?.problem && waiting > 0
      ? `No connection to the control room. ${waiting} ${waiting === 1 ? "report is" : "reports are"} waiting and will be sent when the signal returns.`
      : status.problem;
  return {
    position,
    accuracy: fix?.coords.accuracy ?? null,
    lastSent: sender?.lastSentAt ?? null,
    /** Keeps sharing with the screen locked. */
    background: status.mode === "background",
    intervalSeconds: status.intervalMs / 1000,
    error,
  };
}
