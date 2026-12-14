// Sends a unit's device reports to the server in order, holding them while
// the phone has no signal. Pure TypeScript (no React Native), so it is tested
// with Node.
//
// Rules: a report keeps the device time of its fix, however late it is sent;
// reports go oldest first; a report is never sent twice; when the queue is
// full the oldest are dropped (and counted), because the newest positions
// matter most to the control room.

/** While on an active incident: a report every 2 s. */
export const ACTIVE_REPORT_INTERVAL_MS = 2000;
/** With a low battery and no charger: every 5 s. */
export const SAVING_REPORT_INTERVAL_MS = 5000;
/** Below this battery level (0 to 1), report less often unless charging. */
export const LOW_BATTERY_LEVEL = 0.2;
/** About 20 minutes of reports at the active rate. */
export const MAX_QUEUED_REPORTS = 600;

export function reportIntervalMs(battery: {
  level: number | null;
  charging: boolean;
}) {
  return battery.level !== null &&
    battery.level < LOW_BATTERY_LEVEL &&
    !battery.charging
    ? SAVING_REPORT_INTERVAL_MS
    : ACTIVE_REPORT_INTERVAL_MS;
}

/** What a failed send means for the report and for sharing. */
export type Failure =
  /** No signal or a server fault: keep the report and try again. */
  | "retry"
  /** The server refused this report: drop it and carry on. */
  | "drop"
  /** The session ended or the incident closed: stop sharing. */
  | "stop";

/** Classify an HTTP status (0 = the server could not be reached). */
export function failureFor(status: number): Failure {
  if (status === 0 || status === 408 || status === 429 || status >= 500)
    return "retry";
  if (status === 401 || status === 403 || status === 404) return "stop";
  return "drop";
}

export type SenderState = {
  /** Reports waiting to be sent. */
  queued: number;
  /** Reports dropped because the queue was full. */
  dropped: number;
  /** When the last report reached the server (ms since 1970), or null. */
  lastSentAt: number | null;
  /** Why the last attempt failed, or "" when it succeeded. */
  problem: string;
  /** Set once sharing has stopped for good, with the reason. */
  stopped: string | null;
};

type Report = { deviceTimestamp: string };

export class ReportSender<R extends Report> {
  private queue: R[] = [];
  private newestOffered = 0;
  private sending = false;
  private state: SenderState = {
    queued: 0,
    dropped: 0,
    lastSentAt: null,
    problem: "",
    stopped: null,
  };

  constructor(
    private readonly send: (report: R) => Promise<void>,
    /** How to read a failure: an HTTP status, or 0 when unreachable. */
    private readonly statusOf: (error: unknown) => number,
    private readonly onChange: (state: SenderState) => void = () => {},
    private readonly maxQueued = MAX_QUEUED_REPORTS,
    private readonly now: () => number = Date.now,
  ) {}

  get current(): SenderState {
    return { ...this.state };
  }

  /** Queue a report; ignored if it is not newer than the last one offered. */
  offer(report: R): void {
    if (this.state.stopped) return;
    const time = Date.parse(report.deviceTimestamp);
    if (!(time > this.newestOffered)) return;
    this.newestOffered = time;
    this.queue.push(report);
    if (this.queue.length > this.maxQueued) {
      const excess = this.queue.length - this.maxQueued;
      this.queue.splice(0, excess);
      this.state.dropped += excess;
    }
    this.update({ queued: this.queue.length });
    void this.flush();
  }

  /** Send what is queued, oldest first, until done or a send fails. */
  async flush(): Promise<void> {
    if (this.sending || this.state.stopped) return;
    this.sending = true;
    try {
      while (this.queue.length && !this.state.stopped) {
        const report = this.queue[0]!;
        try {
          await this.send(report);
          this.queue.shift();
          this.update({
            queued: this.queue.length,
            lastSentAt: this.now(),
            problem: "",
          });
        } catch (error) {
          const status = this.statusOf(error);
          const failure = failureFor(status);
          const reason = error instanceof Error ? error.message : String(error);
          if (failure === "retry") {
            this.update({ problem: reason });
            return;
          }
          if (failure === "stop") {
            this.queue = [];
            this.update({ queued: 0, problem: reason, stopped: reason });
            return;
          }
          this.queue.shift();
          this.update({ queued: this.queue.length, problem: reason });
        }
      }
    } finally {
      this.sending = false;
    }
  }

  private update(change: Partial<SenderState>) {
    this.state = { ...this.state, ...change };
    this.onChange(this.current);
  }
}
