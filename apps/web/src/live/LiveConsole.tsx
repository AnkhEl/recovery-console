import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import type { Coordinates } from "@recovery-console/core/model";
import {
  actorLabel,
  INCIDENT_RESULTS,
  RECOVERED_RESULTS,
  RESULT_LABEL,
  type IncidentResult,
} from "@recovery-console/core/incident/events";
import type {
  IncidentEvent,
  IsoTime,
} from "@recovery-console/core/incident/events";
import type {
  ClosureView,
  IncidentView,
} from "@recovery-console/core/incident/projection";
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
  signOut,
  type IncidentSummary,
} from "./api";
import { formatAge } from "./format";
import { Icon } from "./Icon";
import { Alert, Card, Pill, type Tone } from "./ui";
import { OutcomesPage } from "./Outcomes";
import { LiveMap, UNIT_REPORT_STALE_SECONDS } from "./LiveMap";
import { useLiveIncident, type StreamStatus } from "./useLiveIncident";
import { useInterceptionPlan } from "./useInterceptionPlan";
import type {
  InterceptionPlan,
  UnitRecommendation,
} from "@recovery-console/core/interception/plan";
import { BrandMark, SignInScreen } from "./SignIn";
import "./live.css";

/** Wall-clock time in the operator's time zone, to the second. */
const clock = (time: IsoTime) =>
  new Date(time).toLocaleTimeString([], { hour12: false });

/** Wall-clock time to the minute, with the date when it is not today. */
const when = (time: IsoTime) => {
  const date = new Date(time);
  const hours = date.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return date.toDateString() === new Date().toDateString()
    ? hours
    : `${date.toLocaleDateString([], { day: "numeric", month: "short" })}, ${hours}`;
};

const ageSince = (time: IsoTime, now: number) =>
  formatAge(Math.max(0, (now - Date.parse(time)) / 1000));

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

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join("");

/** The current time, updated every `intervalMs`. */
function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

// ---------------------------------------------------------------- shared UI

// ---------------------------------------------------------------- shell

type ConsoleLocation = {
  view: "incidents" | "outcomes";
  incidentId: string | null;
};

/** Where the console is, from the address bar (so links and Back work). */
function readLocation(): ConsoleLocation {
  const params = new URLSearchParams(window.location.search);
  return {
    view: params.get("view") === "outcomes" ? "outcomes" : "incidents",
    incidentId: params.get("incident"),
  };
}

export function LiveConsole() {
  // undefined: still checking whether someone is signed in.
  const [user, setUser] = useState<SessionUser | null | undefined>(undefined);
  const [checkError, setCheckError] = useState("");
  const api = useMemo(() => new IncidentApi(() => setUser(null)), []);
  const [location, setLocation] = useState(readLocation);
  const { view, incidentId } = location;

  useEffect(() => {
    currentUser().then(setUser, () => {
      setUser(null);
      setCheckError("The incident server could not be reached.");
    });
  }, []);

  const go = (next: ConsoleLocation) => {
    const url = new URL(window.location.href);
    url.search = "";
    if (next.view === "outcomes") url.searchParams.set("view", "outcomes");
    if (next.incidentId) url.searchParams.set("incident", next.incidentId);
    window.history.pushState(null, "", url);
    setLocation(next);
  };
  /** Open an incident, or return to the current list with null. */
  const choose = (id: string | null) => go({ view, incidentId: id });
  useEffect(() => {
    const onPop = () => setLocation(readLocation());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const leave = async () => {
    await signOut().catch(() => {});
    setUser(null);
  };

  if (user === undefined)
    return (
      <div className="signin-checking" aria-busy="true">
        <BrandMark size={48} />
        <span>Checking sign-in…</span>
      </div>
    );
  if (user === null)
    return (
      <SignInScreen
        initialError={checkError}
        onSignedIn={(signedIn) => {
          setCheckError("");
          setUser(signedIn);
        }}
      />
    );

  return (
    <div className="rc-shell">
      <header className="rc-topbar">
        <a
          className="rc-brand"
          href="/live"
          onClick={(event) => {
            event.preventDefault();
            go({ view: "incidents", incidentId: null });
          }}
        >
          <BrandMark size={30} />
          <span>
            Recovery Console
            <small>Live incidents</small>
          </span>
        </a>
        <nav aria-label="Sections" className="rc-tabs">
          {(
            [
              ["incidents", "Incidents", "list"],
              ["outcomes", "Outcomes", "chart"],
            ] as const
          ).map(([target, label, icon]) => (
            <a
              key={target}
              href={target === "outcomes" ? "/live?view=outcomes" : "/live"}
              aria-current={view === target && !incidentId ? "page" : undefined}
              className={view === target ? "active" : undefined}
              onClick={(event) => {
                event.preventDefault();
                go({ view: target, incidentId: null });
              }}
            >
              <Icon name={icon} size={16} />
              {label}
            </a>
          ))}
        </nav>
        <nav aria-label="Console" className="rc-nav">
          <a
            href="/"
            className="rc-navlink"
            aria-label="Training simulator"
            title="Training simulator"
          >
            <Icon name="flask" size={16} />
            <span>Training simulator</span>
          </a>
          <AccountMenu user={user} onSignOut={leave} />
        </nav>
      </header>
      {incidentId ? (
        <IncidentScreen
          api={api}
          user={user}
          incidentId={incidentId}
          onBack={() => choose(null)}
        />
      ) : view === "outcomes" ? (
        <OutcomesPage api={api} onOpenIncident={choose} />
      ) : (
        <IncidentList api={api} user={user} onChoose={choose} />
      )}
    </div>
  );
}

/** The signed-in person: initials that open their details and Sign out. */
function AccountMenu({
  user,
  onSignOut,
}: {
  user: SessionUser;
  onSignOut: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        toggle.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div className="rc-account" ref={root}>
      <button
        ref={toggle}
        type="button"
        className="rc-avatar-button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`Account: ${user.name}`}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="rc-avatar" aria-hidden="true">
          {initials(user.name)}
        </span>
        <span className="rc-account-name">
          {user.name}
          <small>{ROLE_LABEL[user.role]}</small>
        </span>
      </button>
      {open && (
        <div className="rc-popover" id={panelId}>
          <div className="rc-popover-person">
            <span className="rc-avatar large" aria-hidden="true">
              {initials(user.name)}
            </span>
            <div>
              <strong>{user.name}</strong>
              <span>{user.email}</span>
            </div>
          </div>
          <dl className="rc-popover-facts">
            <div>
              <dt>Role</dt>
              <dd>{ROLE_LABEL[user.role]}</dd>
            </div>
            <div>
              <dt>Organisation</dt>
              <dd>{user.organisationName}</dd>
            </div>
          </dl>
          <button
            type="button"
            className="rc-btn danger block"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await onSignOut();
            }}
          >
            <Icon name="logout" size={17} />
            {busy ? "Signing out…" : "Sign out"}
          </button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- incident list

type Filter = "open" | "closed" | "all";

function IncidentList({
  api,
  user,
  onChoose,
}: {
  api: IncidentApi;
  user: SessionUser;
  onChoose: (incidentId: string) => void;
}) {
  const [incidents, setIncidents] = useState<IncidentSummary[] | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<Filter>("open");
  const now = useNow(5000);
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

  const counts = {
    open: incidents?.filter((item) => item.status === "open").length ?? 0,
    closed: incidents?.filter((item) => item.status === "closed").length ?? 0,
    all: incidents?.length ?? 0,
  };
  const shown =
    incidents?.filter((item) => filter === "all" || item.status === filter) ??
    [];

  return (
    <main className="rc-page">
      <div className="rc-page-head">
        <div>
          <h1>Incidents</h1>
          <p>{user.organisationName}</p>
        </div>
        <div className="rc-segmented" role="group" aria-label="Show incidents">
          {(["open", "closed", "all"] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={filter === option}
              onClick={() => setFilter(option)}
            >
              {option === "open"
                ? "Open"
                : option === "closed"
                  ? "Closed"
                  : "All"}
              <span className="rc-count">{counts[option]}</span>
            </button>
          ))}
        </div>
      </div>

      {error && <Alert>{error}</Alert>}

      {incidents === null && !error && (
        <ul className="rc-incidents" aria-busy="true" aria-label="Loading">
          {[0, 1, 2].map((key) => (
            <li key={key} className="rc-skeleton" />
          ))}
        </ul>
      )}

      {incidents && shown.length === 0 && (
        <div className="rc-empty">
          <span className="rc-empty-icon">
            <Icon name={filter === "open" ? "shield" : "inbox"} size={30} />
          </span>
          <h2>{filter === "open" ? "No open incidents" : "Nothing to show"}</h2>
          <p>
            {filter === "open"
              ? "When a client's tracker or an operator opens an incident, it appears here straight away."
              : "Incidents appear here once they have been opened."}
          </p>
          {import.meta.env.DEV && filter === "open" && (
            <p className="rc-dev">
              Development: open a simulated incident with{" "}
              <code>npm run feed:simulator -- --token &lt;token&gt;</code>
            </p>
          )}
        </div>
      )}

      {shown.length > 0 && (
        <ul className="rc-incidents">
          {shown.map((incident) => {
            const open = incident.status === "open";
            return (
              <li key={incident.incidentId}>
                <button
                  type="button"
                  className={`rc-incident ${incident.status}`}
                  onClick={() => onChoose(incident.incidentId)}
                >
                  <span className="rc-incident-icon" aria-hidden="true">
                    <Icon name="car" size={22} />
                    {open && <span className="rc-dot red" />}
                  </span>
                  <span className="rc-incident-main">
                    <span className="rc-incident-title">
                      <strong>{incident.title}</strong>
                      {incident.simulated && (
                        <Pill tone="amber" icon="flask">
                          Simulated
                        </Pill>
                      )}
                      {open ? (
                        <Pill tone="danger" live>
                          Open
                        </Pill>
                      ) : (
                        <Pill>Closed</Pill>
                      )}
                    </span>
                    <span className="rc-incident-meta">
                      <span>
                        <Icon name="car" size={14} />
                        {incident.vehicleLabel}
                      </span>
                      <span>
                        <Icon name="units" size={14} />
                        {incident.unitCount === 1
                          ? "1 unit"
                          : `${incident.unitCount} units`}
                      </span>
                      <span>
                        <Icon name="clock" size={14} />
                        Opened {when(incident.openedAt)}
                      </span>
                      {!incident.simulated && (
                        <span>Source: {incident.source}</span>
                      )}
                    </span>
                  </span>
                  <span className="rc-incident-side">
                    <span>
                      {open
                        ? `Active ${ageSince(incident.lastActivityAt, now)} ago`
                        : `Closed ${when(incident.closedAt ?? incident.lastActivityAt)}`}
                    </span>
                    <Icon name="chevron" size={20} />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}

// ---------------------------------------------------------------- incident screen

const STREAM_LABEL: Record<StreamStatus, string> = {
  connecting: "Connecting…",
  live: "Live",
  reconnecting: "Reconnecting · showing what was received",
  error: "Stream stopped",
};

const STREAM_TONE: Record<StreamStatus, Tone> = {
  connecting: "neutral",
  live: "mint",
  reconnecting: "amber",
  error: "danger",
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
  const opened = view?.events.find((event) => event.type === "incident.opened");

  return (
    <main className="rc-incident-screen">
      <div className="rc-incident-head">
        <button
          type="button"
          className="rc-icon-button"
          onClick={onBack}
          aria-label="Back to incidents"
        >
          <Icon name="back" size={20} />
        </button>
        <div className="rc-incident-heading">
          <h1>{view?.title ?? "Loading incident…"}</h1>
          {view && (
            <p>
              {view.vehicleLabel}
              {opened && <> · opened {when(opened.recordedAt)}</>}
            </p>
          )}
        </div>
        <div className="rc-incident-badges">
          {simulated && (
            <Pill tone="amber" icon="flask">
              Simulated data
            </Pill>
          )}
          {view?.closure && (
            <Pill
              tone={
                view.closure.outcome &&
                RECOVERED_RESULTS.includes(view.closure.outcome.result)
                  ? "mint"
                  : "neutral"
              }
            >
              Closed
              {view.closure.outcome &&
                ` · ${RESULT_LABEL[view.closure.outcome.result]}`}
            </Pill>
          )}
          <span role="status">
            <Pill tone={STREAM_TONE[status]} live={status === "live"}>
              {STREAM_LABEL[status]}
              {error &&
                ` · ${error === "not_found" ? "incident not found" : error}`}
            </Pill>
          </span>
        </div>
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
      <aside className="rc-panel" aria-label="Incident details">
        {!view && (
          <div className="rc-panel-loading">
            <div className="rc-skeleton tall" />
            <div className="rc-skeleton" />
          </div>
        )}
        {view && (
          <>
            {view.closure && <ClosureSection closure={view.closure} />}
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

function ClosureSection({ closure }: { closure: ClosureView }) {
  const outcome = closure.outcome;
  return (
    <Card
      icon="check"
      title="Outcome"
      aside={
        outcome ? (
          <Pill
            tone={
              RECOVERED_RESULTS.includes(outcome.result) ? "mint" : "neutral"
            }
          >
            {RESULT_LABEL[outcome.result]}
          </Pill>
        ) : (
          <Pill>Not recorded</Pill>
        )
      }
    >
      <p className="rc-muted">{closure.reason}</p>
      <dl className="rc-facts">
        <div>
          <dt>Closed</dt>
          <dd>{when(closure.closedAt)}</dd>
        </div>
        <div>
          <dt>Closed by</dt>
          <dd title={closure.closedBy}>{closure.closedBy}</dd>
        </div>
        {outcome?.recoveredAt && (
          <div>
            <dt>Recovered (reported)</dt>
            <dd>{when(outcome.recoveredAt)}</dd>
          </div>
        )}
      </dl>
    </Card>
  );
}

function VehicleSection({ view }: { view: IncidentView }) {
  const report = view.lastConfirmedReport;
  const source = [...view.events]
    .reverse()
    .find((event) => event.type === "vehicle.device_report")?.source;
  const lost = view.connectivity === "signal_lost";
  return (
    <Card
      icon="car"
      title={view.vehicleLabel}
      tone={lost ? "amber" : undefined}
      aside={
        !report ? (
          <Pill>No report yet</Pill>
        ) : lost ? (
          <Pill tone="amber" icon="signalOff">
            Signal lost
          </Pill>
        ) : (
          <Pill tone="mint" live>
            Reporting
          </Pill>
        )
      }
    >
      {!report ? (
        <p className="rc-muted">Awaiting the first confirmed device report.</p>
      ) : (
        <>
          <div className="rc-age">
            <span className="rc-age-value">
              {formatAge(view.reportAgeSeconds ?? 0)}
            </span>
            <span className="rc-age-label">
              since the last confirmed report
            </span>
          </div>
          {lost && (
            <p className="rc-callout amber">
              The marker shows the last confirmed report. The vehicle has moved
              since.
            </p>
          )}
          <dl className="rc-facts">
            <div>
              <dt>Device time</dt>
              <dd>{clock(report.deviceTimestamp)}</dd>
            </div>
            <div>
              <dt>Received</dt>
              <dd>{clock(report.serverReceiptTimestamp)}</dd>
            </div>
            <div>
              <dt>Speed</dt>
              <dd>
                {report.speedKmh === null
                  ? "Not reported"
                  : `${Math.round(report.speedKmh)} km/h`}
              </dd>
            </div>
            <div>
              <dt>Heading</dt>
              <dd>
                {report.headingDegrees === null
                  ? "Not reported"
                  : `${Math.round(report.headingDegrees)}°`}
              </dd>
            </div>
            <div>
              <dt>Accuracy</dt>
              <dd>±{report.accuracyMetres} m</dd>
            </div>
            <div>
              <dt>Source</dt>
              <dd title={report.deviceId}>
                {source ?? "unknown"} · {report.deviceId}
              </dd>
            </div>
          </dl>
        </>
      )}
    </Card>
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
    <Card
      icon="target"
      title="Interception plan"
      aside={
        <label className="rc-switch">
          <input
            type="checkbox"
            role="switch"
            checked={showPlan}
            onChange={(event) => onShowPlan(event.target.checked)}
          />
          <span aria-hidden="true" />
          Show on map
        </label>
      }
    >
      <p className="rc-estimate">
        <Icon name="activity" size={14} /> Recommended · an estimate, not a
        report
      </p>
      {!plan ? (
        <p className="rc-muted">Loading the road network…</p>
      ) : plan.status === "unavailable" ? (
        <p className="rc-muted">{plan.reason}</p>
      ) : (
        <>
          {plan.recommendations.length > 0 ? (
            <div className="rc-coverage">
              <div className="rc-coverage-row">
                <span>Escape routes closed off</span>
                <strong>about {percent(plan.coverage)}</strong>
              </div>
              <div
                className="rc-meter"
                role="meter"
                aria-label="Escape routes closed off"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(plan.coverage * 100)}
              >
                <span style={{ width: percent(plan.coverage) }} />
              </div>
              <span className="rc-muted small">
                Over the next {Math.round(plan.basedOn.horizonSeconds / 60)}{" "}
                minutes, if every unit takes up its position.
              </span>
            </div>
          ) : (
            <p className="rc-callout">
              No unit can reach an escape route before the vehicle could. Keep
              units available and wait for a new report or sighting.
            </p>
          )}
          <ul className="rc-recs">
            {plan.recommendations.map((r) => (
              <li key={r.unitId}>
                <div className="rc-rec-head">
                  <span className="rc-role">{r.role}</span>
                  {r.alreadyOrdered && (
                    <Pill tone="mint" icon="check">
                      Ordered
                    </Pill>
                  )}
                </div>
                <button
                  type="button"
                  className="rc-rec-title"
                  onClick={() => onSelectUnit(r.unitId)}
                >
                  {r.unitName} <span aria-hidden="true">→</span>
                  <span className="sr-only">to</span> {r.target.name}
                </button>
                <div className="rc-chips">
                  <span>
                    {r.unitEtaSeconds < 5
                      ? "Unit already there"
                      : `Unit there ~${formatAge(r.unitEtaSeconds)}`}
                  </span>
                  <span>
                    Vehicle earliest ~{formatAge(r.vehicleEarliestSeconds)}
                  </span>
                  <span>Closes off ~{percent(r.share)}</span>
                </div>
                {!r.alreadyOrdered && (
                  <button
                    type="button"
                    className="rc-btn secondary small"
                    disabled={busy}
                    onClick={() => issue([r])}
                  >
                    <Icon name="flag" size={15} />
                    Issue order
                  </button>
                )}
              </li>
            ))}
          </ul>
          {plan.recommendations.length > 1 && (
            <button
              type="button"
              className="rc-btn primary block"
              disabled={busy || pending.length === 0}
              onClick={() => issue(pending)}
            >
              {pending.length
                ? `Issue all ${pending.length} recommended orders`
                : "All recommended orders issued"}
            </button>
          )}
          {plan.unassigned.length > 0 && (
            <p className="rc-note">
              Not assigned:{" "}
              {plan.unassigned
                .map((u) => `${u.unitName} (${u.reason})`)
                .join("; ")}
            </p>
          )}
          <p className="rc-note">
            Based on the last confirmed report (
            {formatAge(plan.basedOn.reportAgeSeconds)} old
            {plan.basedOn.signalLost ? ", signal lost" : ""}) and the road
            network, including one-way streets. Uses typical road speeds; live
            traffic is not included yet.
          </p>
          <p className="rc-safety">
            <Icon name="shield" size={15} />
            Positions are ahead of the vehicle, to contain it. Crews act under
            their organisation's pursuit policy.
          </p>
        </>
      )}
      {error && <Alert>{error}</Alert>}
    </Card>
  );
}

const unitBadge = (name: string) => {
  const number = name.match(/\d+/)?.[0];
  return number ? number.slice(-2) : initials(name);
};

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
    <Card
      icon="units"
      title="Units"
      aside={<span className="rc-count">{view.units.length}</span>}
    >
      {view.units.length === 0 && (
        <p className="rc-muted">No units have joined yet.</p>
      )}
      <ul className="rc-units">
        {view.units.map((unit) => {
          const order = unit.activeOrder;
          const stale =
            unit.reportAgeSeconds !== null &&
            unit.reportAgeSeconds > UNIT_REPORT_STALE_SECONDS;
          return (
            <li
              key={unit.unitId}
              aria-current={selectedUnit === unit.unitId}
              className="rc-unit"
            >
              <button
                type="button"
                className="rc-unit-main"
                onClick={() => onSelectUnit(unit.unitId)}
              >
                <span className="rc-unit-badge" aria-hidden="true">
                  {unitBadge(unit.name)}
                </span>
                <span className="rc-unit-name">{unit.name}</span>
                {unit.reportAgeSeconds === null ? (
                  <Pill>No position</Pill>
                ) : stale ? (
                  <Pill tone="amber">
                    Position {formatAge(unit.reportAgeSeconds)} old
                  </Pill>
                ) : (
                  <Pill tone="mint" live>
                    {formatAge(unit.reportAgeSeconds)} ago
                  </Pill>
                )}
              </button>
              {order && (
                <div className="rc-unit-order">
                  <Icon name="flag" size={15} />
                  <span className="rc-unit-objective">
                    <span>{order.objective.name}</span>
                    {order.status === "acknowledged" ? (
                      <Pill tone="mint" icon="check">
                        Acknowledged
                      </Pill>
                    ) : (
                      <Pill tone="amber">Awaiting acknowledgement</Pill>
                    )}
                  </span>
                  {view.status === "open" && (
                    <button
                      type="button"
                      className="rc-btn ghost small"
                      onClick={() => cancel(order.orderId)}
                      aria-label={`Cancel order for ${unit.name}`}
                    >
                      Cancel
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {view.status === "open" && <AddUnit api={api} view={view} />}
      {error && <Alert>{error}</Alert>}
    </Card>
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
      <p className="rc-note">
        No units are registered for your organisation yet. An admin registers
        them (npm run unit:create).
      </p>
    );
  return (
    <form className="rc-add-unit" onSubmit={add}>
      <label htmlFor="add-unit">Add a unit to this incident</label>
      <div className="rc-inline">
        <select
          id="add-unit"
          className="rc-input"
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
        <button
          type="submit"
          className="rc-btn secondary"
          disabled={!choice || busy}
        >
          <Icon name="plus" size={16} />
          Add unit
        </button>
      </div>
      <p className="rc-note">
        Crews on shift with the unit then see this incident on the field app.
      </p>
      {error && <Alert>{error}</Alert>}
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
    <Card icon="flag" title="Position a unit">
      <form className="rc-form" onSubmit={submit}>
        <label>
          Unit
          <select
            className="rc-input"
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
            className="rc-input"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="e.g. Rivonia Rd × 5th St"
            required
          />
        </label>
        <div className="rc-pick">
          <button
            type="button"
            className="rc-btn secondary small"
            aria-pressed={picking}
            onClick={onPickRequest}
          >
            <Icon name="pin" size={15} />
            {picking ? "Cancel choosing" : "Choose on map"}
          </button>
          <span className={objective ? "rc-coords" : "rc-muted small"}>
            {objective
              ? `${objective[1].toFixed(5)}, ${objective[0].toFixed(5)}`
              : "No location chosen"}
          </span>
        </div>
        <button
          type="submit"
          className="rc-btn primary block"
          disabled={busy || !selectedUnit || !objective || !name.trim()}
        >
          Issue order
        </button>
        <p className="rc-safety">
          <Icon name="shield" size={15} />
          An order asks a unit to take up a position. Crews decide how to act,
          under their organisation's pursuit policy.
        </p>
        {error && <Alert>{error}</Alert>}
      </form>
    </Card>
  );
}

function SightingsSection({ view }: { view: IncidentView }) {
  return (
    <Card
      icon="eye"
      title="Sightings"
      aside={<span className="rc-count">{view.sightings.length}</span>}
    >
      <p className="rc-note">
        Approximate reports from people; they never move the vehicle marker.
      </p>
      {view.sightings.length === 0 && (
        <p className="rc-muted">No sightings reported.</p>
      )}
      <ul className="rc-sightings">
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
    </Card>
  );
}

type ActivityKind = "incident" | "unit" | "order" | "sighting" | "note";

const describe = (
  event: IncidentEvent,
  view: IncidentView,
): { text: string; kind: ActivityKind } | null => {
  const unitName = (unitId: string) =>
    view.units.find((unit) => unit.unitId === unitId)?.name ?? unitId;
  switch (event.type) {
    case "incident.opened":
      return {
        kind: "incident",
        text: `Incident opened: ${event.payload.title}`,
      };
    case "incident.closed":
      return {
        kind: "incident",
        text: event.payload.outcome
          ? `Incident closed: ${RESULT_LABEL[event.payload.outcome.result]}. ${event.payload.reason}`
          : `Incident closed: ${event.payload.reason}`,
      };
    case "vehicle.device_report":
    case "unit.device_report":
      return null;
    case "unit.joined":
      return { kind: "unit", text: `${event.payload.name} joined` };
    case "order.issued":
      return {
        kind: "order",
        text: `Order: ${unitName(event.payload.unitId)} → ${event.payload.objective.name}`,
      };
    case "order.acknowledged": {
      const order = view.orders.find(
        (candidate) => candidate.orderId === event.payload.orderId,
      );
      return {
        kind: "order",
        text: order
          ? `${unitName(order.unitId)} acknowledged order → ${order.objective.name}`
          : "Order acknowledged",
      };
    }
    case "order.cancelled":
      return {
        kind: "order",
        text: `Order cancelled: ${event.payload.reason}`,
      };
    case "sighting.reported":
      return {
        kind: "sighting",
        text: `Sighting: ${event.payload.description}`,
      };
    case "note.added":
      return { kind: "note", text: `Note: ${event.payload.text}` };
  }
};

function ActivitySection({ view }: { view: IncidentView }) {
  const entries = view.events
    .map((event) => ({ event, entry: describe(event, view) }))
    .filter(
      (
        item,
      ): item is {
        event: IncidentEvent;
        entry: NonNullable<ReturnType<typeof describe>>;
      } => item.entry !== null,
    )
    .slice(-40)
    .reverse();
  return (
    <Card icon="activity" title="Activity">
      <ol className="rc-timeline">
        {entries.map(({ event, entry }) => (
          <li key={event.eventId} className={entry.kind}>
            <time dateTime={event.recordedAt}>{clock(event.recordedAt)}</time>
            <span className="rc-timeline-text">{entry.text}</span>
            <small>{actorLabel(event.actor)}</small>
          </li>
        ))}
      </ol>
    </Card>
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
  const [closing, setClosing] = useState(false);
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
    <Card icon="note" title="Log">
      <form
        className="rc-form"
        onSubmit={async (event) => {
          event.preventDefault();
          if (
            await append({ type: "note.added", payload: { text: note.trim() } })
          )
            setNote("");
        }}
      >
        <label htmlFor="note-text">Add a note</label>
        <div className="rc-inline">
          <input
            id="note-text"
            className="rc-input"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="e.g. Owner confirmed the vehicle is stolen"
            required
          />
          <button
            type="submit"
            className="rc-btn secondary"
            disabled={!note.trim()}
          >
            Add note
          </button>
        </div>
      </form>
      {!canClose ? (
        <p className="rc-note">
          A supervisor closes the incident when it is resolved.
        </p>
      ) : closing ? (
        <CloseIncidentForm
          onCancel={() => setClosing(false)}
          onClose={async (payload) => {
            if (await append({ type: "incident.closed", payload }))
              setClosing(false);
          }}
        />
      ) : (
        <button
          type="button"
          className="rc-btn danger block"
          onClick={() => setClosing(true)}
        >
          Close incident…
        </button>
      )}
      {error && <Alert>{error}</Alert>}
    </Card>
  );
}

/** A date-time input value ("2026-12-13T21:05") in the operator's time zone. */
const localInputValue = (time: number) => {
  const date = new Date(time);
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
};

type ClosePayload = Extract<
  Parameters<IncidentApi["append"]>[1],
  { type: "incident.closed" }
>["payload"];

/** Closing asks how the incident ended: the outcome measures depend on it. */
function CloseIncidentForm({
  onCancel,
  onClose,
}: {
  onCancel: () => void;
  onClose: (payload: ClosePayload) => Promise<void>;
}) {
  const [result, setResult] = useState<IncidentResult | null>(null);
  const [recoveredAt, setRecoveredAt] = useState(() =>
    localInputValue(Date.now()),
  );
  const [summary, setSummary] = useState("");
  const [busy, setBusy] = useState(false);
  const recovered = result !== null && RECOVERED_RESULTS.includes(result);
  const recoveredTime = Date.parse(recoveredAt);
  const timeValid =
    !recovered ||
    (Number.isFinite(recoveredTime) && recoveredTime <= Date.now() + 60_000);
  return (
    <form
      className="rc-close"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!result || !timeValid) return;
        setBusy(true);
        await onClose({
          reason: summary.trim() || RESULT_LABEL[result],
          outcome: {
            result,
            recoveredAt: recovered
              ? new Date(recoveredTime).toISOString()
              : null,
          },
        });
        setBusy(false);
      }}
    >
      <fieldset className="rc-results">
        <legend>How did the incident end?</legend>
        {INCIDENT_RESULTS.map((option) => (
          <label key={option} className={result === option ? "on" : undefined}>
            <input
              type="radio"
              name="result"
              value={option}
              checked={result === option}
              onChange={() => setResult(option)}
            />
            {RESULT_LABEL[option]}
          </label>
        ))}
      </fieldset>
      {recovered && (
        <>
          <label htmlFor="recovered-at">When was the vehicle recovered?</label>
          <input
            id="recovered-at"
            type="datetime-local"
            className="rc-input"
            value={recoveredAt}
            max={localInputValue(Date.now() + 60_000)}
            onChange={(event) => setRecoveredAt(event.target.value)}
            required
          />
          {!timeValid && (
            <p className="rc-alert" role="alert">
              The recovery time cannot be in the future.
            </p>
          )}
        </>
      )}
      <label htmlFor="close-summary">Summary (optional)</label>
      <input
        id="close-summary"
        className="rc-input"
        value={summary}
        onChange={(event) => setSummary(event.target.value)}
        placeholder="e.g. Recovered on Rivonia Rd, two suspects arrested"
        maxLength={500}
      />
      <p className="rc-note">
        The outcome is used for your recovery figures on the Outcomes page.
      </p>
      <div className="rc-inline end">
        <button type="button" className="rc-btn ghost" onClick={onCancel}>
          Cancel
        </button>
        <button
          type="submit"
          className="rc-btn danger"
          disabled={!result || !timeValid || busy}
        >
          Close incident
        </button>
      </div>
    </form>
  );
}
