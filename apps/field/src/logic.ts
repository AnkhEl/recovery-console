// Pure helpers for the field app, kept free of React Native so they can be
// tested with Node.
import type { Coordinates } from "@recovery-console/core/model";

/** A position fix as expo-location reports it. */
export type LocationFix = {
  /** Milliseconds since 1970: when the device produced the fix. */
  timestamp: number;
  coords: {
    latitude: number;
    longitude: number;
    accuracy: number | null;
    /** Degrees; -1 or null when unknown. */
    heading: number | null;
    /** Metres per second; -1 or null when unknown. */
    speed: number | null;
  };
};

/**
 * The unit device report for a fix. Its device timestamp is the time of the
 * fix, never the time it is sent: a fix sent late stays as old as it is.
 */
export function deviceReport(
  fix: LocationFix,
  unitId: string,
  deviceId: string,
) {
  const { heading, speed, accuracy } = fix.coords;
  return {
    unitId,
    deviceId,
    deviceTimestamp: new Date(fix.timestamp).toISOString(),
    coordinates: [fix.coords.longitude, fix.coords.latitude] as [
      number,
      number,
    ],
    accuracyMetres: Math.max(0, Math.round(accuracy ?? 50)),
    headingDegrees:
      heading === null || heading < 0 ? null : Math.round(heading) % 360,
    speedKmh: speed === null || speed < 0 ? null : Math.round(speed * 3.6),
  };
}

const RAD = Math.PI / 180;

export function metres(a: Coordinates, b: Coordinates) {
  const dy = (b[1] - a[1]) * RAD;
  const dx = (b[0] - a[0]) * RAD;
  const h =
    Math.sin(dy / 2) ** 2 +
    Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.sin(dx / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

/** Compass direction from a to b, for example "NE". */
export function direction(a: Coordinates, b: Coordinates) {
  const y = Math.sin((b[0] - a[0]) * RAD) * Math.cos(b[1] * RAD);
  const x =
    Math.cos(a[1] * RAD) * Math.sin(b[1] * RAD) -
    Math.sin(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.cos((b[0] - a[0]) * RAD);
  const bearing = (Math.atan2(y, x) / RAD + 360) % 360;
  return COMPASS[Math.round(bearing / 45) % 8];
}

/** "350 m NE" or "2.4 km SW". */
export function distanceText(from: Coordinates, to: Coordinates) {
  const d = metres(from, to);
  const size =
    d < 1000 ? `${Math.round(d / 10) * 10} m` : `${(d / 1000).toFixed(1)} km`;
  return `${size} ${direction(from, to)}`;
}

/** "45s", "3m 05s", "1h 02m". */
export function formatAge(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  if (s < 60) return `${s}s`;
  if (s < 3600)
    return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m`;
}

/** Turn-by-turn directions to a point, in the phone's maps app or browser. */
export const directionsUrl = ([lon, lat]: Coordinates) =>
  `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}&travelmode=driving`;
