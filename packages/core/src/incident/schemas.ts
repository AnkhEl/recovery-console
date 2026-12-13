// Validation for what clients may submit to an incident log. Server-assigned
// fields (sequence, recordedAt, serverReceiptTimestamp, actor, source,
// organisation) are deliberately absent: a client cannot set or forge them.
import { z } from "zod";
import {
  INCIDENT_RESULTS,
  RECOVERED_RESULTS,
  type Actor,
  type IncidentEventType,
} from "./events";

const isoTime = z.iso.datetime({ offset: true });
const coordinates = z.tuple([
  z.number().min(-180).max(180),
  z.number().min(-90).max(90),
]);
const id = z.string().min(1).max(100);

/** A device report as an adapter submits it: no receipt time. */
const deviceReport = z.object({
  deviceId: id,
  deviceTimestamp: isoTime,
  coordinates,
  accuracyMetres: z.number().nonnegative(),
  headingDegrees: z.number().min(0).lt(360).nullable(),
  speedKmh: z.number().nonnegative().nullable(),
});

export const openIncidentRequest = z.object({
  title: z.string().min(1).max(200),
  vehicle: z.object({
    label: z.string().min(1).max(100),
    description: z.string().max(500),
  }),
  expectedReportIntervalSeconds: z.number().positive().max(3600),
});
export type OpenIncidentRequest = z.infer<typeof openIncidentRequest>;

/** One row of an incident list. */
export type IncidentSummary = {
  incidentId: string;
  title: string;
  vehicleLabel: string;
  status: "open" | "closed";
  openedAt: string;
  closedAt: string | null;
  /** Where the incident's data comes from, e.g. "simulator" or a tracker adapter. */
  source: string;
  /** True when the data is synthetic and must be labelled as simulated. */
  simulated: boolean;
  unitCount: number;
  /** When anything last happened on the incident (server time). */
  lastActivityAt: string;
};

export const appendEventRequest = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("incident.closed"),
    payload: z.object({
      reason: z.string().min(1).max(500),
      outcome: z
        .object({
          result: z.enum(INCIDENT_RESULTS),
          recoveredAt: isoTime.nullable(),
        })
        .refine(
          (outcome) =>
            (outcome.recoveredAt !== null) ===
            RECOVERED_RESULTS.includes(outcome.result),
          "A recovery time is given for, and only for, a recovery",
        )
        .optional(),
    }),
  }),
  z.object({ type: z.literal("vehicle.device_report"), payload: deviceReport }),
  z.object({
    type: z.literal("unit.joined"),
    payload: z.object({ unitId: id, name: z.string().min(1).max(100) }),
  }),
  z.object({
    type: z.literal("unit.device_report"),
    payload: deviceReport.extend({ unitId: id }),
  }),
  z.object({
    type: z.literal("order.issued"),
    payload: z.object({
      orderId: id,
      unitId: id,
      objective: z.object({ name: z.string().min(1).max(200), coordinates }),
    }),
  }),
  z.object({
    type: z.literal("order.acknowledged"),
    payload: z.object({ orderId: id }),
  }),
  z.object({
    type: z.literal("order.cancelled"),
    payload: z.object({ orderId: id, reason: z.string().max(500) }),
  }),
  z.object({
    type: z.literal("sighting.reported"),
    payload: z.object({
      sightingId: id,
      reporter: z.discriminatedUnion("kind", [
        z.object({ kind: z.literal("unit"), unitId: id }),
        z.object({ kind: z.literal("operator") }),
        z.object({ kind: z.literal("public") }),
      ]),
      observedAt: isoTime,
      approximateLocation: coordinates,
      uncertaintyMetres: z.number().positive(),
      description: z.string().min(1).max(500),
    }),
  }),
  z.object({
    type: z.literal("note.added"),
    payload: z.object({ text: z.string().min(1).max(2000) }),
  }),
]);
export type AppendEventRequest = z.infer<typeof appendEventRequest>;

/**
 * Which event types each kind of caller may append. Devices and adapters
 * report; decisions (issuing and cancelling orders, closing) belong to operators.
 */
export const PERMITTED_EVENT_TYPES: Record<
  Actor["kind"],
  readonly IncidentEventType[]
> = {
  device: ["vehicle.device_report", "unit.device_report"],
  system: [
    "vehicle.device_report",
    "unit.device_report",
    "unit.joined",
    // Only for units this feed registered; checked by the server.
    "order.acknowledged",
    "sighting.reported",
  ],
  unit: ["unit.device_report", "order.acknowledged", "sighting.reported"],
  // Only for their own unit, on incidents it has joined; checked by the server.
  crew: ["unit.device_report", "order.acknowledged", "sighting.reported"],
  operator: [
    "incident.closed",
    "unit.joined",
    "order.issued",
    "order.cancelled",
    "sighting.reported",
    "note.added",
  ],
};

/** Who may open incidents: operators, and system adapters such as the simulator. */
export const MAY_OPEN_INCIDENTS: readonly Actor["kind"][] = [
  "operator",
  "system",
];

/**
 * Roles of people who sign in. Operators run incidents and issue orders;
 * supervisors may also close incidents; admins also manage users. Crew
 * members staff units and sign in only on the field app.
 */
export const ROLES = ["operator", "supervisor", "admin", "crew"] as const;
export type Role = (typeof ROLES)[number];
/** Roles that sign in on the console; crew sign in on the field app. */
export const CONSOLE_ROLES: readonly Role[] = [
  "operator",
  "supervisor",
  "admin",
];

/** Event types only supervisors and admins may append. */
export const SUPERVISOR_EVENT_TYPES: readonly IncidentEventType[] = [
  "incident.closed",
];

export const mayAppend = (role: Role, type: IncidentEventType) =>
  !SUPERVISOR_EVENT_TYPES.includes(type) || role !== "operator";

export const signInRequest = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(1).max(200),
});
export type SignInRequest = z.infer<typeof signInRequest>;

/** The signed-in person, as the console or field app sees them. */
export type SessionUser = {
  userId: string;
  name: string;
  email: string;
  role: Role;
  organisationId: string;
  organisationName: string;
  /** Field app only: the unit this crew member is on shift with, if any. */
  shift?: Shift | null;
};

export type Shift = {
  shiftId: string;
  unitId: string;
  unitName: string;
  /** When the crew member started this shift (server time). */
  startedAt: string;
};

/** A unit the organisation has registered. */
export type RegisteredUnit = { unitId: string; name: string };

export const startShiftRequest = z.object({ unitId: id });
