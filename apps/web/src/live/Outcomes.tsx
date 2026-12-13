// Outcomes: how incidents ended and how fresh the data behind them was.
// Live and simulated incidents are always shown apart: simulated figures are
// training data, never evidence of real results.
import { useEffect, useState } from "react";
import {
  INCIDENT_RESULTS,
  RESULT_LABEL,
  type IncidentResult,
} from "@recovery-console/core/incident/events";
import type {
  IncidentMetrics,
  OutcomeSummary,
  OutcomesReport,
} from "@recovery-console/core/metrics/incidentMetrics";
import { NEAR_VEHICLE_METRES } from "@recovery-console/core/metrics/incidentMetrics";
import { ApiError, outcomesCsvUrl, type IncidentApi } from "./api";
import { formatAge } from "./format";
import { Icon, type IconName } from "./Icon";
import { Alert, Pill } from "./ui";

type Period = 30 | 90 | 365;
type DataSet = "live" | "simulated";

const PERIOD_LABEL: Record<Period, string> = {
  30: "30 days",
  90: "90 days",
  365: "12 months",
};

/** Below this many incidents a rate is shown as indicative only. */
const SMALL_SAMPLE = 30;

const DAY_MS = 86_400_000;
const isoDate = (time: number) => new Date(time).toISOString().slice(0, 10);

const percent = (share: number | null) =>
  share === null ? "—" : `${Math.round(share * 100)}%`;
const duration = (seconds: number | null) =>
  seconds === null ? "—" : formatAge(seconds);

const monthName = (month: string) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString([], {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

const RESULT_TONE: Record<IncidentResult, "mint" | "danger" | "neutral"> = {
  recovered: "mint",
  recovered_apprehended: "mint",
  lost: "danger",
  called_off: "neutral",
  false_alarm: "neutral",
  other: "neutral",
};

export function OutcomesPage({
  api,
  onOpenIncident,
}: {
  api: IncidentApi;
  onOpenIncident: (incidentId: string) => void;
}) {
  const [period, setPeriod] = useState<Period>(90);
  const [dataSet, setDataSet] = useState<DataSet>("live");
  const [report, setReport] = useState<OutcomesReport | null>(null);
  const [error, setError] = useState("");
  const [range] = useState(() => ({ to: isoDate(Date.now()) }));
  const from = isoDate(Date.parse(range.to) - (period - 1) * DAY_MS);

  useEffect(() => {
    let active = true;
    setReport(null);
    setError("");
    api.outcomes({ from, to: range.to }).then(
      (loaded) => active && setReport(loaded),
      (caught) =>
        active &&
        setError(
          caught instanceof ApiError
            ? caught.message
            : "The incident server could not be reached.",
        ),
    );
    return () => {
      active = false;
    };
  }, [api, from, range.to]);

  const data = report?.[dataSet];
  const incidents =
    report?.incidents.filter(
      (incident) => incident.simulated === (dataSet === "simulated"),
    ) ?? [];

  return (
    <main className="rc-page wide">
      <div className="rc-page-head">
        <div>
          <h1>Outcomes</h1>
          <p>
            How incidents ended, how fast units got there, and how fresh the
            data was.
          </p>
        </div>
        <div className="rc-toolbar">
          <div className="rc-segmented" role="group" aria-label="Period">
            {([30, 90, 365] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={period === option}
                onClick={() => setPeriod(option)}
              >
                {PERIOD_LABEL[option]}
              </button>
            ))}
          </div>
          <div className="rc-segmented" role="group" aria-label="Data">
            <button
              type="button"
              aria-pressed={dataSet === "live"}
              onClick={() => setDataSet("live")}
            >
              Live
              <span className="rc-count">
                {report?.live.summary.incidents ?? "·"}
              </span>
            </button>
            <button
              type="button"
              aria-pressed={dataSet === "simulated"}
              onClick={() => setDataSet("simulated")}
            >
              Simulated
              <span className="rc-count">
                {report?.simulated.summary.incidents ?? "·"}
              </span>
            </button>
          </div>
          <a
            className="rc-btn secondary"
            href={outcomesCsvUrl({ from, to: range.to }, dataSet)}
            download
          >
            <Icon name="download" size={16} />
            Export CSV
          </a>
        </div>
      </div>

      {dataSet === "simulated" && (
        <p className="rc-callout amber rc-banner">
          <Icon name="flask" size={16} />
          Simulated data: training and demo incidents. These figures show how
          the product behaves, not real results.
        </p>
      )}
      {report?.truncated && (
        <p className="rc-callout rc-banner">
          Only the newest 1,000 incidents in this period are measured. Choose a
          shorter period for complete figures.
        </p>
      )}
      {error && <Alert>{error}</Alert>}
      {!report && !error && (
        <div className="rc-stats" aria-busy="true" aria-label="Loading">
          {[0, 1, 2, 3].map((key) => (
            <div key={key} className="rc-skeleton" />
          ))}
        </div>
      )}

      {data && (
        <>
          <Headline summary={data.summary} />
          <div className="rc-outcome-grid">
            <section className="rc-panel-section" aria-labelledby="ended-h">
              <h2 id="ended-h">How incidents ended</h2>
              <ResultBars summary={data.summary} />
            </section>
            <section className="rc-panel-section" aria-labelledby="data-h">
              <h2 id="data-h">Real-time data</h2>
              <RealTime summary={data.summary} />
            </section>
          </div>
          {data.months.length > 0 && (
            <section className="rc-panel-section" aria-labelledby="month-h">
              <h2 id="month-h">By month</h2>
              <MonthTable months={data.months} />
            </section>
          )}
          <section className="rc-panel-section" aria-labelledby="incidents-h">
            <h2 id="incidents-h">Incidents</h2>
            {incidents.length === 0 ? (
              <p className="rc-muted">
                No {dataSet} incidents were opened in the last{" "}
                {PERIOD_LABEL[period]}.
              </p>
            ) : (
              <IncidentTable
                incidents={incidents}
                onOpenIncident={onOpenIncident}
              />
            )}
          </section>
          <Definitions />
        </>
      )}
    </main>
  );
}

function Stat({
  icon,
  label,
  value,
  detail,
  tone,
}: {
  icon: IconName;
  label: string;
  value: string;
  detail: string;
  tone?: "amber";
}) {
  return (
    <div className={tone ? `rc-stat ${tone}` : "rc-stat"}>
      <span className="rc-stat-label">
        <Icon name={icon} size={15} />
        {label}
      </span>
      <span className="rc-stat-value">{value}</span>
      <span className="rc-stat-detail">{detail}</span>
    </div>
  );
}

function Headline({ summary }: { summary: OutcomeSummary }) {
  const recovered =
    summary.byResult.recovered + summary.byResult.recovered_apprehended;
  const small =
    summary.recoveryRateBase > 0 && summary.recoveryRateBase < SMALL_SAMPLE;
  return (
    <div className="rc-stats">
      <Stat
        icon="check"
        label="Recovery rate"
        value={percent(summary.recoveryRate)}
        tone={small ? "amber" : undefined}
        detail={
          summary.recoveryRateBase === 0
            ? "No closed incidents with a recorded outcome yet"
            : `${recovered} of ${summary.recoveryRateBase} incidents with a recorded outcome${small ? ". Small sample: indicative only" : ""}`
        }
      />
      <Stat
        icon="clock"
        label="Time to recovery"
        value={duration(summary.medianSecondsToRecovery)}
        detail="Median, from opening to the reported recovery time"
      />
      <Stat
        icon="units"
        label={`First unit within ${NEAR_VEHICLE_METRES} m`}
        value={duration(summary.medianSecondsToFirstUnitNear)}
        detail="Median, from opening; both positions under 30 s old"
      />
      <Stat
        icon="flag"
        label="First order"
        value={duration(summary.medianSecondsToFirstOrder)}
        detail={`Median from opening · acknowledged in ${duration(summary.medianOrderAcknowledgementSeconds)}`}
      />
    </div>
  );
}

function ResultBars({ summary }: { summary: OutcomeSummary }) {
  const rows: { key: string; label: string; count: number; muted?: boolean }[] =
    [
      ...INCIDENT_RESULTS.map((result) => ({
        key: result,
        label: RESULT_LABEL[result],
        count: summary.byResult[result],
      })),
      {
        key: "unrecorded",
        label: "Closed, outcome not recorded",
        count: summary.closedWithoutOutcome,
        muted: true,
      },
      { key: "open", label: "Still open", count: summary.open, muted: true },
    ];
  const max = Math.max(1, ...rows.map((row) => row.count));
  if (summary.incidents === 0)
    return <p className="rc-muted">No incidents in this period.</p>;
  return (
    <ul className="rc-bars">
      {rows.map((row) => (
        <li
          key={row.key}
          className={row.muted ? "muted" : undefined}
          title={`${row.label}: ${row.count} of ${summary.incidents} incidents`}
        >
          <span className="rc-bar-label">{row.label}</span>
          <span className="rc-bar-track" aria-hidden="true">
            <span
              className="rc-bar"
              style={{ width: `${(row.count / max) * 100}%` }}
            />
          </span>
          <span className="rc-bar-value">{row.count}</span>
        </li>
      ))}
    </ul>
  );
}

function RealTime({ summary }: { summary: OutcomeSummary }) {
  const rows: [string, string, string][] = [
    [
      "Vehicle tracker delay",
      duration(summary.vehicleReportDelayP95Seconds),
      "95th percentile, device to server",
    ],
    [
      "Crew phone delay",
      duration(summary.unitReportDelayP95Seconds),
      "95th percentile, device to server; target under 2 s",
    ],
    [
      "Unit positions fresh",
      percent(summary.medianUnitFreshShare),
      "Share of time a unit's position was under 30 s old",
    ],
  ];
  return (
    <dl className="rc-realtime">
      {rows.map(([label, value, detail]) => (
        <div key={label}>
          <dt>
            {label}
            <small>{detail}</small>
          </dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function MonthTable({ months }: { months: OutcomesReport["live"]["months"] }) {
  return (
    <div className="rc-table-wrap">
      <table className="rc-table">
        <thead>
          <tr>
            <th scope="col">Month</th>
            <th scope="col">Incidents</th>
            <th scope="col">Recovered</th>
            <th scope="col">Recovery rate</th>
            <th scope="col">Time to recovery</th>
            <th scope="col">First unit within {NEAR_VEHICLE_METRES} m</th>
            <th scope="col">Tracker delay (p95)</th>
          </tr>
        </thead>
        <tbody>
          {months.map(({ month, summary }) => (
            <tr key={month}>
              <th scope="row">{monthName(month)}</th>
              <td>{summary.incidents}</td>
              <td>
                {summary.byResult.recovered +
                  summary.byResult.recovered_apprehended}
              </td>
              <td>
                {percent(summary.recoveryRate)}
                {summary.recoveryRateBase > 0 && (
                  <small> of {summary.recoveryRateBase}</small>
                )}
              </td>
              <td>{duration(summary.medianSecondsToRecovery)}</td>
              <td>{duration(summary.medianSecondsToFirstUnitNear)}</td>
              <td>{duration(summary.vehicleReportDelayP95Seconds)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function IncidentTable({
  incidents,
  onOpenIncident,
}: {
  incidents: IncidentMetrics[];
  onOpenIncident: (incidentId: string) => void;
}) {
  return (
    <div className="rc-table-wrap">
      <table className="rc-table">
        <thead>
          <tr>
            <th scope="col">Opened</th>
            <th scope="col">Incident</th>
            <th scope="col">Outcome</th>
            <th scope="col">Time to recovery</th>
            <th scope="col">First unit within {NEAR_VEHICLE_METRES} m</th>
            <th scope="col">Order acknowledged</th>
            <th scope="col">Tracker delay (p95)</th>
            <th scope="col">Phone delay (p95)</th>
            <th scope="col">Units fresh</th>
          </tr>
        </thead>
        <tbody>
          {incidents.map((incident) => (
            <tr key={incident.incidentId}>
              <td>
                {new Date(incident.openedAt).toLocaleString([], {
                  day: "numeric",
                  month: "short",
                  hour: "2-digit",
                  minute: "2-digit",
                  hour12: false,
                })}
              </td>
              <th scope="row">
                <button
                  type="button"
                  className="rc-table-link"
                  onClick={() => onOpenIncident(incident.incidentId)}
                >
                  {incident.title}
                </button>
                <small>{incident.vehicleLabel}</small>
              </th>
              <td>
                {incident.result ? (
                  <Pill tone={RESULT_TONE[incident.result]}>
                    {RESULT_LABEL[incident.result]}
                  </Pill>
                ) : incident.closedAt ? (
                  <span className="rc-muted small">Not recorded</span>
                ) : (
                  <Pill tone="danger" live>
                    Open
                  </Pill>
                )}
              </td>
              <td>{duration(incident.secondsToRecovery)}</td>
              <td>{duration(incident.secondsToFirstUnitNear)}</td>
              <td>{duration(incident.medianOrderAcknowledgementSeconds)}</td>
              <td>
                {duration(incident.vehicleReportDelay?.p95Seconds ?? null)}
              </td>
              <td>{duration(incident.unitReportDelay?.p95Seconds ?? null)}</td>
              <td>{percent(incident.unitFreshShare)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Definitions() {
  return (
    <details className="rc-definitions">
      <summary>How these figures are measured</summary>
      <ul>
        <li>
          <strong>Recovery rate</strong>: recovered incidents (with or without
          suspects apprehended) divided by closed incidents with a recorded
          outcome. False alarms and incidents closed without an outcome are left
          out. A rate based on fewer than {SMALL_SAMPLE} incidents is marked as
          indicative.
        </li>
        <li>
          <strong>Times</strong> are measured from when the incident was opened.
          The recovery time is the time reported by the person who closed the
          incident. Medians are used, so one unusual incident does not skew the
          figure.
        </li>
        <li>
          <strong>First unit within {NEAR_VEHICLE_METRES} m</strong>: the first
          moment a unit's position and the vehicle's last confirmed position
          were both under 30 seconds old and within {NEAR_VEHICLE_METRES} m of
          each other. Estimates are never used.
        </li>
        <li>
          <strong>Delays</strong> are the time between a device taking a report
          and the server receiving it, per incident (95th percentile), then the
          median across incidents.
        </li>
        <li>
          Live and simulated incidents are never combined. The CSV export has
          one row per incident for your own analysis.
        </li>
      </ul>
    </details>
  );
}
