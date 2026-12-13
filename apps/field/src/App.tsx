// Recovery Field: the crew app. A crew member signs in, starts a shift on the
// unit they are working with today, and on incidents their unit is part of:
// shares the unit's position, receives and acknowledges orders, and reports
// sightings. It never directs a chase: orders ask a unit to take up a
// position, and crews decide how to get there safely.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import * as Location from "expo-location";
import type { IncidentEvent } from "@recovery-console/core/incident/events";
import { projectIncident } from "@recovery-console/core/incident/projection";
import type {
  RegisteredUnit,
  SessionUser,
} from "@recovery-console/core/incident/schemas";
import type { Coordinates } from "@recovery-console/core/model";
import { ApiError, FieldApi, type IncidentSummary } from "./api";
import {
  deviceReport,
  directionsUrl,
  distanceText,
  formatAge,
  type LocationFix,
} from "./logic";

const message = (error: unknown) =>
  error instanceof Error ? error.message : "Something went wrong.";

type Session = { api: FieldApi; user: SessionUser };

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <SafeAreaView style={styles.screen}>
        <Root />
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

function Root() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");
  const [incidentId, setIncidentId] = useState<string | null>(null);

  useEffect(() => {
    FieldApi.resume()
      .then((resumed) => resumed && setSession(resumed))
      .catch((error) => {
        if (!(error instanceof ApiError && error.status === 401))
          setNotice(message(error));
      })
      .finally(() => setLoading(false));
  }, []);

  /** Any 401 means the session ended: back to sign-in. */
  const guard = useCallback(async <T,>(work: () => Promise<T>) => {
    try {
      return await work();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setSession(null);
        setIncidentId(null);
        setNotice("Your session has ended. Please sign in again.");
      }
      throw error;
    }
  }, []);

  const signOut = async () => {
    await session?.api.signOut();
    setSession(null);
    setIncidentId(null);
  };

  if (loading)
    return (
      <View style={styles.centre}>
        <ActivityIndicator color={colours.accent} />
      </View>
    );
  if (!session)
    return (
      <SignIn
        notice={notice}
        onSignedIn={(signedIn) => {
          setNotice("");
          setSession(signedIn);
        }}
      />
    );
  const shift = session.user.shift;
  if (!shift)
    return (
      <ChooseUnit
        session={session}
        guard={guard}
        onStarted={(user) => setSession({ ...session, user })}
        onSignOut={signOut}
      />
    );
  if (incidentId)
    return (
      <IncidentScreen
        session={session}
        incidentId={incidentId}
        guard={guard}
        onBack={() => setIncidentId(null)}
      />
    );
  return (
    <Incidents
      session={session}
      guard={guard}
      onOpen={setIncidentId}
      onChangeUnit={async () => {
        await guard(() => session.api.endShift());
        setSession({ ...session, user: { ...session.user, shift: null } });
      }}
      onSignOut={signOut}
    />
  );
}

type Guard = <T>(work: () => Promise<T>) => Promise<T>;

function SignIn({
  notice,
  onSignedIn,
}: {
  notice: string;
  onSignedIn: (session: Session) => void;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      onSignedIn(await FieldApi.signIn(email, password));
    } catch (caught) {
      setError(message(caught));
    } finally {
      setBusy(false);
    }
  };
  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={styles.title}>Recovery Field</Text>
      <Text style={styles.muted}>Sign in with your crew account.</Text>
      {notice ? <Text style={styles.warning}>{notice}</Text> : null}
      <Text style={styles.label} nativeID="email-label">
        Email
      </Text>
      <TextInput
        style={styles.input}
        accessibilityLabel="Email"
        aria-labelledby="email-label"
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        value={email}
        onChangeText={setEmail}
      />
      <Text style={styles.label} nativeID="password-label">
        Password
      </Text>
      <TextInput
        style={styles.input}
        accessibilityLabel="Password"
        aria-labelledby="password-label"
        secureTextEntry
        autoComplete="current-password"
        value={password}
        onChangeText={setPassword}
        onSubmitEditing={submit}
      />
      {error ? (
        <Text style={styles.error} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
      <Button
        label={busy ? "Signing in…" : "Sign in"}
        onPress={submit}
        disabled={busy || !email || !password}
      />
    </ScrollView>
  );
}

function ChooseUnit({
  session,
  guard,
  onStarted,
  onSignOut,
}: {
  session: Session;
  guard: Guard;
  onStarted: (user: SessionUser) => void;
  onSignOut: () => void;
}) {
  const [units, setUnits] = useState<RegisteredUnit[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    guard(() => session.api.units()).then(setUnits, (caught) =>
      setError(message(caught)),
    );
  }, [guard, session.api]);
  const start = async (unitId: string) => {
    setError("");
    try {
      onStarted(await guard(() => session.api.startShift(unitId)));
    } catch (caught) {
      setError(message(caught));
    }
  };
  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={styles.title}>Start your shift</Text>
      <Text style={styles.muted}>
        {session.user.name} · {session.user.organisationName}
      </Text>
      <Text style={styles.body}>
        Which unit are you working with on this shift? You can change it at any
        time.
      </Text>
      {!units && !error ? <ActivityIndicator color={colours.accent} /> : null}
      {units?.length === 0 ? (
        <Text style={styles.body}>
          Your organisation has no units registered yet. Ask your control room.
        </Text>
      ) : null}
      {units?.map((unit) => (
        <Button
          key={unit.unitId}
          label={unit.name}
          onPress={() => start(unit.unitId)}
          variant="secondary"
        />
      ))}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Button label="Sign out" onPress={onSignOut} variant="link" />
    </ScrollView>
  );
}

function Incidents({
  session,
  guard,
  onOpen,
  onChangeUnit,
  onSignOut,
}: {
  session: Session;
  guard: Guard;
  onOpen: (incidentId: string) => void;
  onChangeUnit: () => void;
  onSignOut: () => void;
}) {
  const [incidents, setIncidents] = useState<IncidentSummary[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    const load = () =>
      guard(() => session.api.incidents()).then(
        (list) => {
          if (!active) return;
          setIncidents(list);
          setError("");
        },
        (caught) => active && setError(message(caught)),
      );
    load();
    // New incidents for the unit appear without the crew having to refresh.
    const timer = setInterval(load, 10000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [guard, session.api]);
  const open = incidents?.filter((incident) => incident.status === "open");
  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={styles.title}>{session.user.shift?.unitName}</Text>
      <Text style={styles.muted}>
        {session.user.name} on shift · {session.user.organisationName}
      </Text>
      <View style={styles.row}>
        <Button label="Change unit" onPress={onChangeUnit} variant="link" />
        <Button label="Sign out" onPress={onSignOut} variant="link" />
      </View>
      <Text style={styles.heading}>Incidents for your unit</Text>
      {!incidents && !error ? (
        <ActivityIndicator color={colours.accent} />
      ) : null}
      {open?.length === 0 ? (
        <Text style={styles.body}>
          No open incidents. The control room adds your unit to an incident when
          it needs you; it will appear here.
        </Text>
      ) : null}
      {open?.map((incident) => (
        <Pressable
          key={incident.incidentId}
          accessibilityRole="button"
          accessibilityLabel={`Open incident ${incident.title}`}
          style={styles.card}
          onPress={() => onOpen(incident.incidentId)}
        >
          <Text style={styles.cardTitle}>{incident.title}</Text>
          <Text style={styles.muted}>
            Opened {new Date(incident.openedAt).toLocaleTimeString()}
          </Text>
        </Pressable>
      ))}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </ScrollView>
  );
}

/** Send the unit's position at most this often while sharing. */
const REPORT_INTERVAL_MS = 5000;

function IncidentScreen({
  session,
  incidentId,
  guard,
  onBack,
}: {
  session: Session;
  incidentId: string;
  guard: Guard;
  onBack: () => void;
}) {
  const shift = session.user.shift!;
  const [events, setEvents] = useState<IncidentEvent[]>([]);
  const [stream, setStream] = useState("connecting");
  const [now, setNow] = useState(() => new Date().toISOString());
  const [sharing, setSharing] = useState(true);
  const [fix, setFix] = useState<LocationFix | null>(null);
  const [lastSent, setLastSent] = useState<number | null>(null);
  const [locationError, setLocationError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  /** Device time of the last fix sent, and when it was sent. */
  const lastFixRef = useRef(0);
  const lastSentAtRef = useRef(0);
  const deviceId = `phone-${session.user.userId.slice(-8)}`;

  useEffect(() => {
    setEvents([]);
    return session.api.follow(
      incidentId,
      (event) => setEvents((current) => [...current, event]),
      setStream,
    );
  }, [incidentId, session.api]);
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date().toISOString()), 1000);
    return () => clearInterval(timer);
  }, []);

  const view = useMemo(
    () =>
      events.some((event) => event.type === "incident.opened")
        ? projectIncident(events, now)
        : null,
    [events, now],
  );
  const simulated = events.some((event) => event.source === "simulator");
  const open = view?.status === "open";

  // Share the unit's position while the incident is open.
  useEffect(() => {
    if (!sharing || !open) return;
    let subscription: Location.LocationSubscription | null = null;
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    let cancelled = false;
    (async () => {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== "granted") {
        setLocationError(
          "Location permission is off, so the control room cannot see your unit. Turn it on in the phone's settings.",
        );
        return;
      }
      setLocationError("");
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
            payload: deviceReport(position, shift.unitId, deviceId),
          }),
        ).then(
          () => setLastSent(Date.now()),
          (caught) => setLocationError(message(caught)),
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
    })().catch((caught) => setLocationError(message(caught)));
    return () => {
      cancelled = true;
      subscription?.remove();
      clearInterval(heartbeat);
    };
  }, [sharing, open, guard, session.api, incidentId, shift.unitId, deviceId]);

  const me: Coordinates | null = fix
    ? [fix.coords.longitude, fix.coords.latitude]
    : null;
  const myUnit = view?.units.find((unit) => unit.unitId === shift.unitId);
  const order = myUnit?.activeOrder ?? null;

  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await guard(work);
    } catch (caught) {
      setError(message(caught));
    } finally {
      setBusy(false);
    }
  };

  if (!view)
    return (
      <View style={styles.centre}>
        <ActivityIndicator color={colours.accent} />
        <Text style={styles.muted}>Loading the incident…</Text>
        <Button label="Back" onPress={onBack} variant="link" />
      </View>
    );

  const report = view.lastConfirmedReport;
  const signalLost = view.connectivity === "signal_lost";
  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Button label="‹ Incidents" onPress={onBack} variant="link" />
      {simulated ? (
        <Text style={styles.simulated} accessibilityRole="text">
          SIMULATED DATA · not a real vehicle
        </Text>
      ) : null}
      <Text style={styles.title}>{view.title}</Text>
      <Text style={styles.muted}>
        {shift.unitName} · {stream === "live" ? "Live" : "Reconnecting…"}
        {open ? "" : " · Incident closed"}
      </Text>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Vehicle · {view.vehicleLabel}</Text>
        {report ? (
          <>
            <Text style={signalLost ? styles.warning : styles.body}>
              {signalLost
                ? `Signal lost. Last confirmed report ${formatAge(view.reportAgeSeconds ?? 0)} ago; the vehicle has moved since.`
                : `Last confirmed report ${formatAge(view.reportAgeSeconds ?? 0)} ago`}
            </Text>
            {me ? (
              <Text style={styles.body}>
                That report was {distanceText(me, report.coordinates)} of you
              </Text>
            ) : null}
            <Text style={styles.muted}>
              {report.speedKmh ?? "?"} km/h · ±{report.accuracyMetres} m ·
              device time{" "}
              {new Date(report.deviceTimestamp).toLocaleTimeString()}
            </Text>
          </>
        ) : (
          <Text style={styles.body}>No confirmed report yet.</Text>
        )}
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Your order</Text>
        {order ? (
          <>
            <Text style={styles.objective}>{order.objective.name}</Text>
            {me ? (
              <Text style={styles.body}>
                {distanceText(me, order.objective.coordinates)} of you
              </Text>
            ) : null}
            <Text
              style={
                order.status === "acknowledged" ? styles.ok : styles.warning
              }
            >
              {order.status === "acknowledged"
                ? "Acknowledged"
                : "Waiting for your acknowledgement"}
            </Text>
            {order.status === "issued" && open ? (
              <Button
                label="Acknowledge order"
                disabled={busy}
                onPress={() =>
                  act(() =>
                    session.api.append(incidentId, {
                      type: "order.acknowledged",
                      payload: { orderId: order.orderId },
                    }),
                  )
                }
              />
            ) : null}
            <Button
              label="Directions"
              variant="secondary"
              onPress={() =>
                Linking.openURL(directionsUrl(order.objective.coordinates))
              }
            />
            <Text style={styles.safety}>
              Take up this position safely and within the rules of the road. Do
              not pursue the vehicle.
            </Text>
          </>
        ) : (
          <Text style={styles.body}>
            No order. Stay available; the control room will send one.
          </Text>
        )}
      </View>

      {open ? (
        <SightingForm
          me={me}
          accuracy={fix?.coords.accuracy ?? null}
          busy={busy}
          onReport={(description, uncertaintyMetres) =>
            act(() =>
              session.api.append(incidentId, {
                type: "sighting.reported",
                payload: {
                  sightingId: newId(),
                  reporter: { kind: "unit", unitId: shift.unitId },
                  observedAt: new Date().toISOString(),
                  approximateLocation: [me![0], me![1]],
                  uncertaintyMetres,
                  description,
                },
              }),
            )
          }
        />
      ) : null}

      <View style={styles.card}>
        <View style={styles.rowBetween}>
          <Text style={styles.cardTitle} nativeID="share-label">
            Share my unit's position
          </Text>
          <Switch
            value={sharing}
            onValueChange={setSharing}
            accessibilityLabel="Share my unit's position"
            aria-labelledby="share-label"
          />
        </View>
        <Text style={styles.muted}>
          {!sharing
            ? "Not sharing: the control room sees your last report getting older."
            : lastSent
              ? `Sent ${formatAge((Date.parse(now) - lastSent) / 1000)} ago${fix?.coords.accuracy ? ` · ±${Math.round(fix.coords.accuracy)} m` : ""}`
              : "Waiting for a GPS fix…"}
        </Text>
        <Text style={styles.muted}>
          Only while this screen is open, in this version.
        </Text>
        {locationError ? (
          <Text style={styles.error}>{locationError}</Text>
        ) : null}
      </View>
      {error ? (
        <Text style={styles.error} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
    </ScrollView>
  );
}

const UNCERTAINTY_CHOICES = [50, 150, 300];

function SightingForm({
  me,
  accuracy,
  busy,
  onReport,
}: {
  me: Coordinates | null;
  accuracy: number | null;
  busy: boolean;
  onReport: (description: string, uncertaintyMetres: number) => Promise<void>;
}) {
  const [description, setDescription] = useState("");
  const [within, setWithin] = useState(150);
  const [sent, setSent] = useState(false);
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>Report a sighting</Text>
      <Text style={styles.muted}>
        Placed at your position; choose how far from you the vehicle was.
      </Text>
      <TextInput
        style={[styles.input, styles.multiline]}
        accessibilityLabel="What did you see?"
        placeholder="What did you see? e.g. White SUV heading north on Rivonia Rd"
        placeholderTextColor={colours.muted}
        multiline
        value={description}
        onChangeText={(text) => {
          setDescription(text);
          setSent(false);
        }}
      />
      <View style={styles.row}>
        {UNCERTAINTY_CHOICES.map((metres) => (
          <Button
            key={metres}
            label={`Within ${metres} m`}
            variant={within === metres ? "primary" : "secondary"}
            onPress={() => setWithin(metres)}
            small
          />
        ))}
      </View>
      <Button
        label="Report sighting"
        disabled={busy || !me || !description.trim()}
        onPress={async () => {
          await onReport(
            description.trim(),
            Math.max(within, Math.round(accuracy ?? 0)),
          );
          setDescription("");
          setSent(true);
        }}
      />
      {!me ? (
        <Text style={styles.muted}>Needs your position: turn on sharing.</Text>
      ) : null}
      {sent ? <Text style={styles.ok}>Sighting sent.</Text> : null}
    </View>
  );
}

const newId = () =>
  globalThis.crypto?.randomUUID?.() ??
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

function Button({
  label,
  onPress,
  disabled,
  variant = "primary",
  small,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  variant?: "primary" | "secondary" | "link";
  small?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        variant === "secondary" && styles.buttonSecondary,
        variant === "link" && styles.buttonLink,
        small && styles.buttonSmall,
        disabled && styles.buttonDisabled,
        pressed && styles.buttonPressed,
      ]}
    >
      <Text
        style={[
          styles.buttonText,
          variant !== "primary" && styles.buttonTextSecondary,
          small && styles.buttonTextSmall,
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const colours = {
  background: "#0c1421",
  card: "#152133",
  border: "#2a3a52",
  text: "#e8eef6",
  muted: "#9fb0c6",
  accent: "#5fe0ff",
  amber: "#ffc45c",
  mint: "#6fe3b0",
  danger: "#ff8a80",
};

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colours.background },
  centre: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    backgroundColor: colours.background,
  },
  page: {
    padding: 20,
    gap: 12,
    maxWidth: 560,
    width: "100%",
    alignSelf: "center",
  },
  title: { color: colours.text, fontSize: 24, fontWeight: "700" },
  heading: {
    color: colours.text,
    fontSize: 18,
    fontWeight: "600",
    marginTop: 8,
  },
  body: { color: colours.text, fontSize: 16, lineHeight: 22 },
  muted: { color: colours.muted, fontSize: 14, lineHeight: 20 },
  label: { color: colours.muted, fontSize: 14, marginTop: 4 },
  input: {
    borderWidth: 1,
    borderColor: colours.border,
    borderRadius: 8,
    padding: 12,
    color: colours.text,
    fontSize: 16,
    backgroundColor: colours.card,
  },
  multiline: { minHeight: 70, textAlignVertical: "top" },
  error: { color: colours.danger, fontSize: 15 },
  warning: { color: colours.amber, fontSize: 16, lineHeight: 22 },
  ok: { color: colours.mint, fontSize: 16 },
  safety: { color: colours.muted, fontSize: 14, fontStyle: "italic" },
  simulated: {
    alignSelf: "flex-start",
    color: colours.amber,
    borderColor: colours.amber,
    borderWidth: 1,
    borderRadius: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    fontWeight: "700",
    fontSize: 13,
  },
  card: {
    backgroundColor: colours.card,
    borderColor: colours.border,
    borderWidth: 1,
    borderRadius: 10,
    padding: 14,
    gap: 8,
  },
  cardTitle: { color: colours.text, fontSize: 17, fontWeight: "600" },
  objective: { color: colours.accent, fontSize: 20, fontWeight: "700" },
  row: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  rowBetween: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  button: {
    backgroundColor: colours.accent,
    borderRadius: 8,
    paddingVertical: 14,
    paddingHorizontal: 16,
    alignItems: "center",
    minHeight: 48,
    justifyContent: "center",
  },
  buttonSecondary: {
    backgroundColor: "transparent",
    borderWidth: 1,
    borderColor: colours.accent,
  },
  buttonLink: {
    backgroundColor: "transparent",
    paddingHorizontal: 0,
    alignItems: "flex-start",
    minHeight: 40,
  },
  buttonSmall: { paddingVertical: 8, paddingHorizontal: 10, minHeight: 40 },
  buttonDisabled: { opacity: 0.45 },
  buttonPressed: { opacity: 0.75 },
  buttonText: { color: colours.background, fontSize: 16, fontWeight: "700" },
  buttonTextSecondary: { color: colours.accent },
  buttonTextSmall: { fontSize: 14 },
});
