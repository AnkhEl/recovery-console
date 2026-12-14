// Sharing the unit's position with the control room.
//
// On a phone, sharing runs as a background location task with Android's
// foreground service (a visible notification), so it keeps going with the
// screen locked or another app open. If the person does not allow location
// "all the time", it falls back to sharing while the app is open, and says
// so. The browser preview shares only while the page is open.
//
// Every fix goes through one ReportSender, which keeps each fix's own device
// time, holds reports while there is no signal and stops when the server
// says the incident is closed or the unit is no longer this person's.
import { Platform } from "react-native";
import * as Battery from "expo-battery";
import * as Location from "expo-location";
import * as SecureStore from "expo-secure-store";
import * as TaskManager from "expo-task-manager";
import { ApiError, FieldApi, tokenStore } from "./api";
import { deviceReport, type LocationFix } from "./logic";
import {
  ACTIVE_REPORT_INTERVAL_MS,
  ReportSender,
  reportIntervalMs,
  type SenderState,
} from "./reportSender";

export const LOCATION_TASK = "recovery-field-unit-location";
/** What is being shared, kept so a restarted background task can resume. */
const TARGET_KEY = "recovery-field-sharing";
const native = Platform.OS !== "web";

export type SharingTarget = {
  incidentId: string;
  unitId: string;
  deviceId: string;
};

export type SharingStatus = {
  active: boolean;
  /**
   * background: keeps sharing with the screen locked.
   * foreground: only while the app is open.
   */
  mode: "background" | "foreground" | null;
  intervalMs: number;
  fix: LocationFix | null;
  sender: SenderState | null;
  /** Why sharing cannot work as intended (permissions), or "". */
  problem: string;
  /** The server ended the session: the person must sign in again. */
  sessionEnded: boolean;
};

type Report = ReturnType<typeof deviceReport>;

let status: SharingStatus = {
  active: false,
  mode: null,
  intervalMs: ACTIVE_REPORT_INTERVAL_MS,
  fix: null,
  sender: null,
  problem: "",
  sessionEnded: false,
};
const listeners = new Set<(status: SharingStatus) => void>();
let target: SharingTarget | null = null;
let sender: ReportSender<Report> | null = null;
/** Device time of the last fix offered, to space reports by the interval. */
let lastOffered = 0;
let stopWatching: (() => void) | null = null;
let batteryListeners: { remove(): void }[] = [];
/** Start and stop run one at a time, in order. */
let queue: Promise<unknown> = Promise.resolve();
const serially = <T>(work: () => Promise<T>) => {
  const next = queue.then(work, work);
  queue = next.catch(() => undefined);
  return next;
};

function update(change: Partial<SharingStatus>) {
  status = { ...status, ...change };
  for (const listener of listeners) listener(status);
}

export const sharingStatus = () => status;

export function subscribe(listener: (status: SharingStatus) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function makeSender(api: FieldApi, shared: SharingTarget) {
  let lastStatus = 0;
  return new ReportSender<Report>(
    (report) =>
      api
        .append(shared.incidentId, {
          type: "unit.device_report",
          payload: report,
        })
        .then(() => undefined),
    (error) => (lastStatus = error instanceof ApiError ? error.status : 0),
    (state) => {
      update({
        sender: state,
        sessionEnded: Boolean(state.stopped) && lastStatus === 401,
      });
      if (state.stopped) void stopSharing();
    },
  );
}

/** A new fix: shown at once, and sent if it is due. */
function offer(fix: LocationFix) {
  if (!target || !sender) return;
  if (!status.fix || fix.timestamp > status.fix.timestamp) update({ fix });
  // Allow some jitter: phones deliver fixes slightly early or late.
  if (fix.timestamp - lastOffered < status.intervalMs * 0.8) return;
  lastOffered = fix.timestamp;
  sender.offer(deviceReport(fix, target.unitId, target.deviceId));
}

async function batteryInterval() {
  try {
    const [level, state] = await Promise.all([
      Battery.getBatteryLevelAsync(),
      Battery.getBatteryStateAsync(),
    ]);
    return reportIntervalMs({
      level: level < 0 ? null : level,
      charging:
        state === Battery.BatteryState.CHARGING ||
        state === Battery.BatteryState.FULL,
    });
  } catch {
    return ACTIVE_REPORT_INTERVAL_MS;
  }
}

function startBackground(intervalMs: number) {
  return Location.startLocationUpdatesAsync(LOCATION_TASK, {
    accuracy: Location.Accuracy.High,
    timeInterval: intervalMs,
    distanceInterval: 0,
    pausesUpdatesAutomatically: false,
    activityType: Location.ActivityType.AutomotiveNavigation,
    showsBackgroundLocationIndicator: true,
    foregroundService: {
      notificationTitle: "Sharing your unit's position",
      notificationBody:
        "Your control room can see your unit while the incident is open.",
      notificationColor: "#5fe0ff",
      killServiceOnDestroy: false,
    },
  });
}

/** Share while the app is open: watch fixes, and ask when none arrive. */
async function startForeground(intervalMs: number) {
  const subscription = await Location.watchPositionAsync(
    { accuracy: Location.Accuracy.High, timeInterval: intervalMs },
    offer,
  );
  // Phones report only when they move; a unit parked at its position must
  // still report, so take a fresh fix when none has come in.
  let asking = false;
  const heartbeat = setInterval(() => {
    if (asking || Date.now() - lastOffered < status.intervalMs) return;
    asking = true;
    Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High })
      .then(offer, () => undefined)
      .finally(() => {
        asking = false;
      });
  }, 1000);
  stopWatching = () => {
    subscription.remove();
    clearInterval(heartbeat);
  };
}

async function startUpdates() {
  if (status.mode === "background") await startBackground(status.intervalMs);
  else {
    stopWatching?.();
    await startForeground(status.intervalMs);
  }
}

/** Report less often on a low battery, and back to normal on charge. */
function followBattery() {
  const recheck = () =>
    void serially(async () => {
      if (!status.active) return;
      const intervalMs = await batteryInterval();
      if (intervalMs === status.intervalMs) return;
      update({ intervalMs });
      await startUpdates();
    });
  try {
    batteryListeners = [
      Battery.addBatteryLevelListener(recheck),
      Battery.addBatteryStateListener(recheck),
    ];
  } catch {
    batteryListeners = [];
  }
}

export function startSharing(api: FieldApi, shared: SharingTarget) {
  return serially(async () => {
    if (
      status.active &&
      target?.incidentId === shared.incidentId &&
      target.unitId === shared.unitId
    )
      return;
    await stop();
    target = shared;
    sender = makeSender(api, shared);
    lastOffered = 0;
    update({
      fix: null,
      sender: sender.current,
      problem: "",
      sessionEnded: false,
      intervalMs: await batteryInterval(),
    });
    const foreground = await Location.requestForegroundPermissionsAsync();
    if (foreground.status !== "granted") {
      update({
        problem:
          "Location permission is off, so the control room cannot see your unit. Turn it on in the phone's settings.",
      });
      return;
    }
    let background = false;
    if (native) {
      const answer = await Location.requestBackgroundPermissionsAsync().catch(
        () => null,
      );
      background = answer?.status === "granted";
    }
    if (background) {
      await SecureStore.setItemAsync(TARGET_KEY, JSON.stringify(shared));
      update({ active: true, mode: "background" });
      await startBackground(status.intervalMs);
    } else {
      update({
        active: true,
        mode: "foreground",
        problem: native
          ? 'Sharing stops when the screen locks. To keep sharing, allow location "All the time" for this app in the phone\'s settings.'
          : "",
      });
      await startForeground(status.intervalMs);
    }
    followBattery();
  }).catch((error) => {
    update({
      active: false,
      mode: null,
      problem: error instanceof Error ? error.message : String(error),
    });
  });
}

async function stop() {
  stopWatching?.();
  stopWatching = null;
  for (const listener of batteryListeners) listener.remove();
  batteryListeners = [];
  if (native) {
    await SecureStore.deleteItemAsync(TARGET_KEY).catch(() => undefined);
    const running = await Location.hasStartedLocationUpdatesAsync(
      LOCATION_TASK,
    ).catch(() => false);
    if (running)
      await Location.stopLocationUpdatesAsync(LOCATION_TASK).catch(
        () => undefined,
      );
  }
  target = null;
  sender = null;
  update({ active: false, mode: null });
}

/** Stop sharing. The last sender state stays visible (why it stopped). */
export const stopSharing = () => serially(stop);

/**
 * After Android restarts the app in the background, nothing is in memory:
 * resume from the stored target and session, or stop an orphaned task.
 */
async function resume() {
  const [token, stored] = await Promise.all([
    tokenStore.get(),
    SecureStore.getItemAsync(TARGET_KEY),
  ]);
  if (!token || !stored) {
    await Location.stopLocationUpdatesAsync(LOCATION_TASK).catch(
      () => undefined,
    );
    return;
  }
  target = JSON.parse(stored) as SharingTarget;
  sender = makeSender(new FieldApi(token), target);
  update({
    active: true,
    mode: "background",
    intervalMs: await batteryInterval(),
  });
}

// Background tasks must be defined when the JavaScript loads, before any
// screen: index.ts imports this module first.
if (native)
  TaskManager.defineTask<{ locations: Location.LocationObject[] }>(
    LOCATION_TASK,
    async ({ data, error }) => {
      if (error || !data) return;
      if (!sender) await serially(resume);
      const fixes = [...data.locations].sort(
        (a, b) => a.timestamp - b.timestamp,
      );
      for (const fix of fixes) offer(fix);
    },
  );
