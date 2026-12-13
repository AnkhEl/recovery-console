import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import type { Coordinates } from "@recovery-console/core/model";
import { actorLabel } from "@recovery-console/core/incident/events";
import type {
  IncidentEvent,
  IsoTime,
} from "@recovery-console/core/incident/events";
import type { IncidentView } from "@recovery-console/core/incident/projection";
import {
  mayAppend,
  type RegisteredUnit,
  type Role,
  type SessionUser,
} from "@recovery-console/core/incident/schemas";
import {
  ApiError,
  currentUser,
  IncidentApi,
  signIn,
  signOut,
  type IncidentSummary,
} from "./api";
import { formatAge } from "./format";
import { LiveMap, UNIT_REPORT_STALE_SECONDS } from "./LiveMap";
import { useLiveIncident, type StreamStatus } from "./useLiveIncident";
import { useInterceptionPlan } from "./useInterceptionPlan";
import type {
  InterceptionPlan,
  UnitRecommendation,
} from "@recovery-console/core/interception/plan";
import "./live.css";

/** Wall-clock time in the operator's time zone, to the second. */
const clock = (time: IsoTime) =>
  new Date(time).toLocaleTimeString([], { hour12: false });

const errorMessage = (error: unknown) =>
  error instanceof ApiError
    ? error.status === 401
      ? "Your session has ended. Please sign in again."
      : error.message
    : "The incident server could not be reached.";

const ROLE_LABEL: Record<Role, string> = {
  operator: "Operator",
  supervisor: "Supervisor",
  admin: "Admin",
  crew: "Crew",
};

export function LiveConsole() {
  // undefined: still checking whether someone is signed in.
  const [user, setUser] = useState<SessionUser | null | undefined>(undefined);
  const [checkError, setCheckError] = useState("");
  const api = useMemo(() => new IncidentApi(() => setUser(null)), []);
  const [incidentId, setIncidentId] = useState(() =>
    new URLSearchParams(window.location.search).get("incident"),
  );

  useEffect(() => {
    currentUser().then(setUser, () => {
      setUser(null);
      setCheckError("The incident server could not be reached.");
    });
  }, []);

  const choose = (id: string | null) => {
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("incident", id);
    else url.searchParams.delete("incident");
    window.history.pushState(null, "", url);
    setIncidentId(id);
  };
  useEffect(() => {
    const onPop = () =>
      setIncidentId(
        new URLSearchParams(window.location.search).get("incident"),
      );
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const leave = async () => {
    await signOut().catch(() => {});
    setUser(null);
  };

  return (
    <div className="live-shell">
      <header className="live-topbar">
        <h1>Recovery Console · Live incidents</h1>
        <nav aria-label="Console">
          <a href="/">Training simulator</a>
          {user && (
            <>
              <span className="live-user">
                {user.name} · {ROLE_LABEL[user.role]} · {user.organisationName}
              </span>
              <button type="button" onClick={leave}>
                Sign out
              </button>
            </>
          )}
        </nav>
      </header>
      {user === undefined ? (
        <p className="live-card">Checking sign-in…</p>
      ) : user === null ? (
        <SignInForm
          initialError={checkError}
          onSignedIn={(signedIn) => {
            setCheckError("");
            setUser(signedIn);
          }}
        />
      ) : incidentId ? (
        <IncidentScreen
          api={api}
          user={user}
          incidentId={incidentId}
          onBack={() => choose(null)}
        />
      ) : (
        <IncidentList api={api} onChoose={choose} />
      )}
    </div>
  );
}

function SignInForm({
  initialError,
  onSignedIn,
}: {
  initialError: string;
  onSignedIn: (user: SessionUser) => void;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(initialError);
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      onSignedIn(await signIn(email.trim(), password));
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : "The incident server could not be reached.",
      );
    } finally {
      setBusy(false);
      setPassword("");
    }
  };
  return (
    <form className="live-card live-token" onSubmit={submit}>
      <h2>Sign in</h2>
      <label>
        Email
        <input
          type="email"
          autoComplete="username"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          required
        />
      </label>
      <label>
        Password
        <input
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          required
        />
      </label>
      <button type="submit" disabled={busy || !email.trim() || !password}>
        {busy ? "Signing in…" : "Sign in"}
      </button>
      {error && <p role="alert">{error}</p>}
      <p className="live-note">
        No account yet? An administrator creates one with{" "}
        <code>npm run user:create</code>. You stay signed in for one shift (12
        hours) on this browser.
      </p>
    </form>
  );
}

function IncidentList({
  api,
  onChoose,
}: {
  api: IncidentApi;
  onChoose: (incidentId: string) => void;
}) {
  const [incidents, setIncidents] = useState<IncidentSummary[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    const load = () =>
      api.listIncidents().then(
        (list) => {
          if (!active) return;
          setIncidents(list);
          setError("");
        },
        (caught) => active && setError(errorMessage(caught)),
      );
    load();
    const timer = setInterval(load, 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [api]);
  return (
    <section
      className="live-card live-list"
      aria-labelledby="incidents-heading"
    >
      <h2 id="incidents-heading">Incidents</h2>
      {error && <p role="alert">{error}</p>}
      {incidents === null && !error && <p>Loading…</p>}
      {incidents?.length === 0 && (
        <p>
          No incidents yet. Start the simulator feed to open a simulated one:{" "}
          <code>npm run feed:simulator -- --token &lt;simulator token&gt;</code>
        </p>
      )}
      <ul>
        {incidents?.map((incident) => (
          <li key={incident.incidentId}>
            <button type="button" onClick={() => onChoose(incident.incidentId)}>
              <strong>{incident.title}</strong>
              <span>
                {incident.status === "open" ? "Open" : "Closed"} · opened{" "}
                {new Date(incident.openedAt).toLocaleString([], {
                  hour12: false,
                })}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

const STREAM_LABEL: Record<StreamStatus, string> = {
  connecting: "Connecting…",
  live: "Live",
  reconnecting: "Reconnecting… (showing what was received)",
  error: "Stream stopped",
};

function IncidentScreen({
  api,
  user,
  incidentId,
  onBack,
}: {
  api: IncidentApi;
  user: SessionUser;
  incidentId: string;
  onBack: () => void;
}) {
  const { view, status, error, simulated } = useLiveIncident(api, incidentId);
  const plan = useInterceptionPlan(view);
  const [showPlan, setShowPlan] = useState(true);
  const [selectedUnit, setSelectedUnit] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [objective, setObjective] = useState<Coordinates | null>(null);
  const onPick = useCallback((coordinates: Coordinates) => {
    setObjective(coordinates);
    setPicking(false);
  }, []);

  return (
    <main className="live-incident">
      <div className="live-incident-head">
        <button type="button" onClick={onBack}>
          ← Incidents
        </button>
        <h2>{view?.title ?? "Loading incident…"}</h2>
        {simulated && <span className="live-badge simulated">SIMULATED</span>}
        {view?.status === "closed" && (
          <span className="live-badge">CLOSED</span>
        )}
        <span className={`live-stream ${status}`} role="status">
          {STREAM_LABEL[status]}
          {error &&
            ` · ${error === "not_found" ? "incident not found" : error}`}
        </span>
      </div>
      <LiveMap
        view={view}
        simulated={simulated}
        selectedUnit={selectedUnit}
        onSelectUnit={setSelectedUnit}
        picking={picking}
        onPick={onPick}
        plan={plan}
        showPlan={showPlan}
      />
      <aside className="live-panel" aria-label="Incident details">
        {view && (
          <>
            <VehicleSection view={view} />
            {view.status === "open" && (
              <InterceptionSection
                api={api}
                view={view}
                plan={plan}
                showPlan={showPlan}
                onShowPlan={setShowPlan}
                onSelectUnit={setSelectedUnit}
              />
            )}
            <UnitsSection
              api={api}
              view={view}
              selectedUnit={selectedUnit}
              onSelectUnit={setSelectedUnit}
            />
            {view.status === "open" && (
              <OrderForm
                api={api}
                view={view}
                selectedUnit={selectedUnit}
                onSelectUnit={setSelectedUnit}
                objective={objective}
                picking={picking}
                onPickRequest={() => setPicking((current) => !current)}
                onIssued={() => setObjective(null)}
              />
            )}
            <SightingsSection view={view} />
            <ActivitySection view={view} />
            {view.status === "open" && (
              <IncidentActions
                api={api}
                view={view}
                canClose={mayAppend(user.role, "incident.closed")}
              />
            )}
          </>
        )}
      </aside>
    </main>
  );
}

function VehicleSection({ view }: { view: IncidentView }) {
  const report = view.lastConfirmedReport;
  const source = [...view.events]
    .reverse()
    .find((event) => event.type === "vehicle.device_report")?.source;
  return (
    <section aria-labelledby="vehicle-heading">
      <h3 id="vehicle-heading">Vehicle · {view.vehicleLabel}</h3>
      {!report ? (
        <p>Awaiting the first confirmed device report.</p>
      ) : (
        <>
          <p className={`live-connectivity ${view.connectivity}`}>
            {view.connectivity === "signal_lost"
              ? `Signal lost. The marker shows the last confirmed report, ${formatAge(view.reportAgeSeconds ?? 0)} old; the vehicle has moved since.`
              : `Reporting · last confirmed report ${formatAge(view.reportAgeSeconds ?? 0)} old`}
          </p>
          <dl className="live-facts">
            <dt>Device time</dt>
            <dd>{clock(report.deviceTimestamp)}</dd>
            <dt>Received</dt>
            <dd>{clock(report.serverReceiptTimestamp)}</dd>
            <dt>Speed</dt>
            <dd>
              {report.speedKmh === null
                ? "not reported"
                : `${Math.round(report.speedKmh)} km/h`}
            </dd>
            <dt>Heading</dt>
            <dd>
              {report.headingDegrees === null
                ? "not reported"
                : `${Math.round(report.headingDegrees)}°`}
            </dd>
            <dt>Accuracy</dt>
            <dd>±{report.accuracyMetres} m</dd>
            <dt>Source</dt>
            <dd>
              {source ?? "unknown"} · {report.deviceId}
            </dd>
          </dl>
        </>
      )}
    </section>
  );
}

const percent = (share: number) => `${Math.round(share * 100)}%`;

/**
 * Recommended positions for every unit, so that together they close off the
 * vehicle's likely escape routes. An estimate: the operator decides, and a
 * recommendation becomes an order only when issued here.
 */
function InterceptionSection({
  api,
  view,
  plan,
  showPlan,
  onShowPlan,
  onSelectUnit,
}: {
  api: IncidentApi;
  view: IncidentView;
  plan: InterceptionPlan | null;
  showPlan: boolean;
  onShowPlan: (show: boolean) => void;
  onSelectUnit: (unitId: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const issue = async (recommendations: UnitRecommendation[]) => {
    setBusy(true);
    setError("");
    try {
      for (const r of recommendations)
        await api.append(view.incidentId, {
          type: "order.issued",
          payload: {
            orderId: crypto.randomUUID(),
            unitId: r.unitId,
            objective: {
              name: r.target.name,
              coordinates: [r.target.coordinates[0], r.target.coordinates[1]],
            },
          },
        });
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };
  const pending =
    plan?.status === "ready"
      ? plan.recommendations.filter((r) => !r.alreadyOrdered)
      : [];
  return (
    <section aria-labelledby="plan-heading" className="live-plan">
      <h3 id="plan-heading">Interception plan · recommended</h3>
      <label className="live-check">
        <input
          type="checkbox"
          checked={showPlan}
          onChange={(event) => onShowPlan(event.target.checked)}
        />{" "}
        Show on map
      </label>
      {!plan ? (
        <p>Loading the road network…</p>
      ) : plan.status === "unavailable" ? (
        <p>{plan.reason}</p>
      ) : (
        <>
          <p className="coverage">
            {plan.recommendations.length
              ? `Together these positions close off about ${percent(plan.coverage)} of the vehicle's likely escape routes over the next ${Math.round(plan.basedOn.horizonSeconds / 60)} minutes.`
              : "No unit can reach an escape route before the vehicle could. Keep units available and wait for a new report or sighting."}
          </p>
          <p className="live-note">
            Estimate from the last confirmed report (
            {formatAge(plan.basedOn.reportAgeSeconds)} old
            {plan.basedOn.signalLost ? ", signal lost" : ""}) and the road
            network, including one-way streets. Uses typical road speeds; live
            traffic is not included yet.
          </p>
          <ul>
            {plan.recommendations.map((r) => (
              <li key={r.unitId}>
                <span className="role">{r.role}</span>
                <button
                  type="button"
                  className="link"
                  onClick={() => onSelectUnit(r.unitId)}
                >
                  {r.unitName} → {r.target.name}
                </button>
                <span className="timing">
                  {r.unitEtaSeconds < 5
                    ? "Unit already there"
                    : `Unit there in ~${formatAge(r.unitEtaSeconds)}`}{" "}
                  · vehicle earliest ~{formatAge(r.vehicleEarliestSeconds)} ·
                  closes off ~{percent(r.share)}
                </span>
                {r.alreadyOrdered ? (
                  <span className="done">Ordered</span>
                ) : (
                  <div className="actions">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => issue([r])}
                    >
                      Issue order
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          {plan.recommendations.length > 1 && (
            <button
              type="button"
              disabled={busy || pending.length === 0}
              onClick={() => issue(pending)}
            >
              {pending.length
                ? `Issue all ${pending.length} recommended orders`
                : "All recommended orders issued"}
            </button>
          )}
          {plan.unassigned.length > 0 && (
            <p className="live-note">
              Not assigned:{" "}
              {plan.unassigned
                .map((u) => `${u.unitName} (${u.reason})`)
                .join("; ")}
            </p>
          )}
          <p className="live-note">
            Positions are ahead of the vehicle, to contain it. Do not pursue;
            crews choose a safe way to get there.
          </p>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

function UnitsSection({
  api,
  view,
  selectedUnit,
  onSelectUnit,
}: {
  api: IncidentApi;
  view: IncidentView;
  selectedUnit: string | null;
  onSelectUnit: (unitId: string) => void;
}) {
  const [error, setError] = useState("");
  const cancel = async (orderId: string) => {
    setError("");
    try {
      await api.append(view.incidentId, {
        type: "order.cancelled",
        payload: { orderId, reason: "Cancelled by operator" },
      });
    } catch (caught) {
      setError(errorMessage(caught));
    }
  };
  return (
    <section aria-labelledby="units-heading">
      <h3 id="units-heading">Units</h3>
      {view.units.length === 0 && <p>No units have joined.</p>}
      <ul className="live-units">
        {view.units.map((unit) => {
          const order = unit.activeOrder;
          const stale =
            unit.reportAgeSeconds !== null &&
            unit.reportAgeSeconds > UNIT_REPORT_STALE_SECONDS;
          return (
            <li key={unit.unitId} aria-current={selectedUnit === unit.unitId}>
              <button type="button" onClick={() => onSelectUnit(unit.unitId)}>
                <strong>{unit.name}</strong>
                <span className={stale ? "stale" : undefined}>
                  {unit.reportAgeSeconds === null
                    ? "no position reported"
                    : `position ${formatAge(unit.reportAgeSeconds)} old`}
                </span>
              </button>
              {order && (
                <p>
                  → {order.objective.name} ·{" "}
                  {order.status === "acknowledged"
                    ? "acknowledged"
                    : "awaiting acknowledgement"}
                  {view.status === "open" && (
                    <button
                      type="button"
                      className="link"
                      onClick={() => cancel(order.orderId)}
                      aria-label={`Cancel order for ${unit.name}`}
                    >
                      Cancel
                    </button>
                  )}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {view.status === "open" && <AddUnit api={api} view={view} />}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

/** Add one of the organisation's registered units to the incident. */
function AddUnit({ api, view }: { api: IncidentApi; view: IncidentView }) {
  const [units, setUnits] = useState<RegisteredUnit[] | null>(null);
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    api.listUnits().then(
      (list) => active && setUnits(list),
      (caught) => active && setError(errorMessage(caught)),
    );
    return () => {
      active = false;
    };
  }, [api]);
  const available = (units ?? []).filter(
    (unit) => !view.units.some((joined) => joined.unitId === unit.unitId),
  );
  const add = async (event: FormEvent) => {
    event.preventDefault();
    const unit = available.find((item) => item.unitId === choice);
    if (!unit) return;
    setBusy(true);
    setError("");
    try {
      await api.append(view.incidentId, {
        type: "unit.joined",
        payload: { unitId: unit.unitId, name: unit.name },
      });
      setChoice("");
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };
  if (units && units.length === 0)
    return (
      <p className="live-note">
        No units are registered for your organisation yet. An admin registers
        them (npm run unit:create).
      </p>
    );
  return (
    <form className="live-add-unit" onSubmit={add}>
      <label htmlFor="add-unit">Add a unit to this incident</label>
      <div>
        <select
          id="add-unit"
          value={choice}
          onChange={(event) => setChoice(event.target.value)}
          disabled={!available.length}
        >
          <option value="">
            {available.length ? "Choose a unit" : "All units are added"}
          </option>
          {available.map((unit) => (
            <option key={unit.unitId} value={unit.unitId}>
              {unit.name}
            </option>
          ))}
        </select>
        <button type="submit" disabled={!choice || busy}>
          Add unit
        </button>
      </div>
      <p className="live-note">
        Crews on shift with the unit then see this incident on the field app.
      </p>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

function OrderForm({
  api,
  view,
  selectedUnit,
  onSelectUnit,
  objective,
  picking,
  onPickRequest,
  onIssued,
}: {
  api: IncidentApi;
  view: IncidentView;
  selectedUnit: string | null;
  onSelectUnit: (unitId: string) => void;
  objective: Coordinates | null;
  picking: boolean;
  onPickRequest: () => void;
  onIssued: () => void;
}) {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedUnit || !objective) return;
    setBusy(true);
    setError("");
    try {
      await api.append(view.incidentId, {
        type: "order.issued",
        payload: {
          orderId: crypto.randomUUID(),
          unitId: selectedUnit,
          objective: {
            name: name.trim(),
            coordinates: [objective[0], objective[1]],
          },
        },
      });
      setName("");
      onIssued();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section aria-labelledby="order-heading">
      <h3 id="order-heading">Position a unit</h3>
      <form className="live-form" onSubmit={submit}>
        <label>
          Unit
          <select
            value={selectedUnit ?? ""}
            onChange={(event) => onSelectUnit(event.target.value)}
            required
          >
            <option value="" disabled>
              Choose a unit
            </option>
            {view.units.map((unit) => (
              <option key={unit.unitId} value={unit.unitId}>
                {unit.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Objective name
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="e.g. Rivonia Rd × 5th St"
            required
          />
        </label>
        <div className="live-pick">
          <button type="button" aria-pressed={picking} onClick={onPickRequest}>
            {picking ? "Cancel choosing" : "Choose on map"}
          </button>
          <span>
            {objective
              ? `${objective[1].toFixed(5)}, ${objective[0].toFixed(5)}`
              : "No location chosen"}
          </span>
        </div>
        <button
          type="submit"
          disabled={busy || !selectedUnit || !objective || !name.trim()}
        >
          Issue order
        </button>
        <p className="live-note">
          An order asks a unit to take up a position. Crews decide how to get
          there safely; orders must not be used to direct a pursuit.
        </p>
        {error && <p role="alert">{error}</p>}
      </form>
    </section>
  );
}

function SightingsSection({ view }: { view: IncidentView }) {
  return (
    <section aria-labelledby="sightings-heading">
      <h3 id="sightings-heading">Sightings ({view.sightings.length})</h3>
      <p className="live-note">
        Approximate reports from people; they never move the vehicle marker.
      </p>
      <ul className="live-sightings">
        {[...view.sightings].reverse().map((sighting) => (
          <li key={sighting.sightingId}>
            <strong>{sighting.description}</strong>
            <span>
              {sighting.reporter} · seen {clock(sighting.observedAt)} · received{" "}
              {clock(sighting.receivedAt)} · ±{sighting.uncertaintyMetres} m
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

const describe = (event: IncidentEvent, view: IncidentView) => {
  const unitName = (unitId: string) =>
    view.units.find((unit) => unit.unitId === unitId)?.name ?? unitId;
  switch (event.type) {
    case "incident.opened":
      return `Incident opened: ${event.payload.title}`;
    case "incident.closed":
      return `Incident closed: ${event.payload.reason}`;
    case "vehicle.device_report":
      return null;
    case "unit.device_report":
      return null;
    case "unit.joined":
      return `${event.payload.name} joined`;
    case "order.issued":
      return `Order: ${unitName(event.payload.unitId)} → ${event.payload.objective.name}`;
    case "order.acknowledged": {
      const order = view.orders.find(
        (candidate) => candidate.orderId === event.payload.orderId,
      );
      return order
        ? `${unitName(order.unitId)} acknowledged order → ${order.objective.name}`
        : "Order acknowledged";
    }
    case "order.cancelled":
      return `Order cancelled: ${event.payload.reason}`;
    case "sighting.reported":
      return `Sighting: ${event.payload.description}`;
    case "note.added":
      return `Note: ${event.payload.text}`;
  }
};

function ActivitySection({ view }: { view: IncidentView }) {
  const entries = view.events
    .map((event) => ({ event, text: describe(event, view) }))
    .filter((entry) => entry.text !== null)
    .slice(-40)
    .reverse();
  return (
    <section aria-labelledby="activity-heading">
      <h3 id="activity-heading">Activity</h3>
      <ol className="live-activity">
        {entries.map(({ event, text }) => (
          <li key={event.eventId}>
            <time dateTime={event.recordedAt}>{clock(event.recordedAt)}</time>
            <span>{text}</span>
            <small>{actorLabel(event.actor)}</small>
          </li>
        ))}
      </ol>
    </section>
  );
}

function IncidentActions({
  api,
  view,
  canClose,
}: {
  api: IncidentApi;
  view: IncidentView;
  /** Closing an incident is for supervisors and admins. */
  canClose: boolean;
}) {
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const append = async (request: Parameters<IncidentApi["append"]>[1]) => {
    setError("");
    try {
      await api.append(view.incidentId, request);
      return true;
    } catch (caught) {
      setError(errorMessage(caught));
      return false;
    }
  };
  return (
    <section aria-labelledby="actions-heading">
      <h3 id="actions-heading">Log</h3>
      <form
        className="live-form"
        onSubmit={async (event) => {
          event.preventDefault();
          if (
            await append({ type: "note.added", payload: { text: note.trim() } })
          )
            setNote("");
        }}
      >
        <label>
          Add a note
          <input
            value={note}
            onChange={(event) => setNote(event.target.value)}
            required
          />
        </label>
        <button type="submit" disabled={!note.trim()}>
          Add note
        </button>
      </form>
      {canClose ? (
        <button
          type="button"
          className="danger"
          onClick={() => {
            const reason = window.prompt("Reason for closing this incident?");
            if (reason?.trim())
              void append({
                type: "incident.closed",
                payload: { reason: reason.trim() },
              });
          }}
        >
          Close incident
        </button>
      ) : (
        <p className="live-note">
          A supervisor closes the incident when it is resolved.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
