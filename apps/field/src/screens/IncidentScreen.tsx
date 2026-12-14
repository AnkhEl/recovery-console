// One incident, as the crew member's unit sees it: their order first, then
// the vehicle's last confirmed report, position sharing, and sightings.
import { useEffect, useMemo, useState } from "react";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import {
  ActivityIndicator,
  Linking,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { IncidentEvent } from "@recovery-console/core/incident/events";
import { projectIncident } from "@recovery-console/core/incident/projection";
import type { Coordinates } from "@recovery-console/core/model";
import { directionsUrl, distanceText, formatAge } from "../logic";
import { usePositionSharing } from "../usePositionSharing";
import {
  AppBar,
  Button,
  Card,
  ErrorBanner,
  Pill,
  PulseDot,
  Screen,
  SectionLabel,
  Sheet,
} from "../ui";
import { colours, radius, space, type } from "../theme";
import { clockTime, message, type Guard, type Session } from "../session";

const newId = () =>
  globalThis.crypto?.randomUUID?.() ??
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export function IncidentScreen({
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sightingOpen, setSightingOpen] = useState(false);
  const [sightingSent, setSightingSent] = useState(false);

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
  const sharingState = usePositionSharing({
    enabled: sharing && open,
    session,
    incidentId,
    guard,
  });
  const me = sharingState.position;

  // Keep the screen on while working an open incident.
  useEffect(() => {
    if (!open) return;
    const tag = `incident-${incidentId}`;
    activateKeepAwakeAsync(tag).catch(() => undefined);
    return () => {
      deactivateKeepAwake(tag).catch(() => undefined);
    };
  }, [open, incidentId]);

  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await guard(work);
      return true;
    } catch (caught) {
      setError(message(caught));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const live = stream === "live";
  const bar = (
    <AppBar
      title={view?.title ?? "Incident"}
      onBack={onBack}
      subtitle={
        <View style={styles.barStatus}>
          {live ? <PulseDot colour={colours.mint} /> : null}
          <Text style={[styles.barStatusText, live && { color: colours.mint }]}>
            {live ? "Live" : "Reconnecting…"}
          </Text>
          <Text style={styles.barStatusText}>· {shift.unitName}</Text>
        </View>
      }
    />
  );

  if (!view)
    return (
      <Screen bar={bar}>
        <View style={styles.loading}>
          <ActivityIndicator color={colours.accent} />
          <Text style={styles.muted}>Loading the incident…</Text>
        </View>
      </Screen>
    );

  const myUnit = view.units.find((unit) => unit.unitId === shift.unitId);
  const order = myUnit?.activeOrder ?? null;
  const awaiting = order?.status === "issued";
  const report = view.lastConfirmedReport;
  const signalLost = view.connectivity === "signal_lost";

  return (
    <Screen bar={bar}>
      {simulated ? (
        <View style={styles.simulated}>
          <Ionicons name="flask" size={16} color={colours.amber} />
          <Text style={styles.simulatedText}>
            Simulated data · not a real vehicle
          </Text>
        </View>
      ) : null}
      {!open ? (
        <View style={styles.closed}>
          <Ionicons name="checkmark-done" size={18} color={colours.textSoft} />
          <Text style={styles.closedText}>
            This incident is closed. Nothing more is needed from your unit.
          </Text>
        </View>
      ) : null}

      {/* ---- Your order ---- */}
      <Card highlight={awaiting ? "amber" : order ? "accent" : undefined}>
        <View style={styles.cardHead}>
          <SectionLabel>Your order</SectionLabel>
          {order ? (
            <Pill
              label={awaiting ? "Action needed" : "Acknowledged"}
              tone={awaiting ? "amber" : "mint"}
              icon={awaiting ? "alert-circle" : "checkmark-circle"}
            />
          ) : null}
        </View>
        {order ? (
          <>
            <View style={styles.objectiveRow}>
              <View style={styles.objectiveIcon}>
                <Ionicons name="flag" size={22} color={colours.accent} />
              </View>
              <View style={styles.flex}>
                <Text style={styles.objectiveLabel}>Take up position at</Text>
                <Text style={styles.objective}>{order.objective.name}</Text>
              </View>
            </View>
            <View style={styles.facts}>
              <Fact
                icon="navigate"
                label="From you"
                value={me ? distanceText(me, order.objective.coordinates) : "—"}
              />
              <Fact
                icon="time"
                label="Issued"
                value={clockTime(order.issuedAt)}
              />
            </View>
            {awaiting && open ? (
              <Button
                label="Acknowledge order"
                icon="checkmark"
                busy={busy}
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
              icon="map"
              variant="secondary"
              onPress={() =>
                Linking.openURL(directionsUrl(order.objective.coordinates))
              }
            />
            <View style={styles.safety}>
              <Ionicons
                name="shield-checkmark"
                size={16}
                color={colours.muted}
              />
              <Text style={styles.safetyText}>
                Follow your organisation's pursuit policy. Call it off if the
                risk to the public becomes too high.
              </Text>
            </View>
          </>
        ) : (
          <View style={styles.noOrder}>
            <Ionicons
              name="hourglass-outline"
              size={22}
              color={colours.muted}
            />
            <View style={styles.flex}>
              <Text style={styles.noOrderTitle}>No order yet</Text>
              <Text style={styles.muted}>
                Stay available. Your order appears here the moment the control
                room sends it.
              </Text>
            </View>
          </View>
        )}
      </Card>

      {error ? <ErrorBanner message={error} /> : null}

      {/* ---- Vehicle ---- */}
      <Card>
        <View style={styles.cardHead}>
          <SectionLabel>Vehicle</SectionLabel>
          {!report ? (
            <Pill label="No report yet" />
          ) : signalLost ? (
            <Pill label="Signal lost" tone="amber" icon="cloud-offline" />
          ) : (
            <Pill label="Reporting" tone="mint" live />
          )}
        </View>
        <View style={styles.vehicleRow}>
          <View style={styles.vehicleIcon}>
            <Ionicons name="car" size={22} color={colours.vehicle} />
          </View>
          <View style={styles.flex}>
            <Text style={styles.vehicleLabel}>{view.vehicleLabel}</Text>
            {report ? (
              <Text style={signalLost ? styles.warning : styles.muted}>
                Last confirmed report{" "}
                <Text style={styles.strong}>
                  {formatAge(view.reportAgeSeconds ?? 0)} ago
                </Text>
                {signalLost ? " · it has moved since" : ""}
              </Text>
            ) : (
              <Text style={styles.muted}>Waiting for the first report.</Text>
            )}
          </View>
        </View>
        {report ? (
          <View style={styles.facts}>
            <Fact
              icon="locate"
              label="Last report"
              value={me ? `${distanceText(me, report.coordinates)}` : "—"}
            />
            <Fact
              icon="speedometer"
              label="Speed"
              value={report.speedKmh === null ? "—" : `${report.speedKmh} km/h`}
            />
            <Fact
              icon="time"
              label="Device time"
              value={new Date(report.deviceTimestamp).toLocaleTimeString([], {
                hourCycle: "h23",
              })}
            />
          </View>
        ) : null}
      </Card>

      {/* ---- Report a sighting ---- */}
      {open ? (
        <Button
          label={
            sightingSent
              ? "Sighting sent · report another"
              : "Report a sighting"
          }
          icon="eye"
          variant="secondary"
          onPress={() => {
            setSightingSent(false);
            setSightingOpen(true);
          }}
        />
      ) : null}

      {/* ---- Position sharing ---- */}
      <Card>
        <View style={styles.shareRow}>
          <View
            style={[
              styles.shareIcon,
              { backgroundColor: sharing ? `${colours.mint}1a` : "#ffffff0d" },
            ]}
          >
            <Ionicons
              name={sharing ? "location" : "location-outline"}
              size={22}
              color={sharing ? colours.mint : colours.muted}
            />
          </View>
          <View style={styles.flex}>
            <Text style={styles.shareTitle} nativeID="share-label">
              Share my position
            </Text>
            <Text style={styles.muted}>
              {!open
                ? "Stopped: the incident is closed."
                : !sharing
                  ? "Off: the control room sees your last report age."
                  : sharingState.lastSent
                    ? `Sent ${formatAge((Date.parse(now) - sharingState.lastSent) / 1000)} ago${
                        sharingState.accuracy
                          ? ` · ±${Math.round(sharingState.accuracy)} m`
                          : ""
                      }`
                    : "Waiting for a GPS fix…"}
            </Text>
          </View>
          <Switch
            value={sharing}
            onValueChange={setSharing}
            accessibilityLabel="Share my position"
            aria-labelledby="share-label"
            trackColor={{ true: colours.mint, false: "#2a3a52" }}
            thumbColor="#ffffff"
          />
        </View>
        <Text style={styles.footnote}>
          {sharing && open
            ? sharingState.background
              ? `Keeps sharing with the screen locked, every ${sharingState.intervalSeconds} s, until the incident closes or your shift ends.`
              : `Shared every ${sharingState.intervalSeconds} s while the app is open.`
            : "Your position is shared only while an incident is open."}
        </Text>
        {sharingState.error ? (
          <ErrorBanner message={sharingState.error} />
        ) : null}
      </Card>

      <SightingSheet
        visible={sightingOpen}
        onClose={() => setSightingOpen(false)}
        me={me}
        accuracy={sharingState.accuracy}
        busy={busy}
        onReport={async (description, uncertaintyMetres) => {
          const ok = await act(() =>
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
          );
          if (ok) {
            setSightingOpen(false);
            setSightingSent(true);
          }
        }}
      />
    </Screen>
  );
}

function Fact({
  icon,
  label,
  value,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value: string;
}) {
  return (
    <View style={styles.fact}>
      <View style={styles.factHead}>
        <Ionicons name={icon} size={13} color={colours.muted} />
        <Text style={styles.factLabel}>{label}</Text>
      </View>
      <Text style={styles.factValue}>{value}</Text>
    </View>
  );
}

const DISTANCES = [50, 150, 300];

function SightingSheet({
  visible,
  onClose,
  me,
  accuracy,
  busy,
  onReport,
}: {
  visible: boolean;
  onClose: () => void;
  me: Coordinates | null;
  accuracy: number | null;
  busy: boolean;
  onReport: (description: string, uncertaintyMetres: number) => Promise<void>;
}) {
  const [description, setDescription] = useState("");
  const [within, setWithin] = useState(150);
  return (
    <Sheet visible={visible} onClose={onClose} title="Report a sighting">
      <Text style={styles.muted}>
        The sighting is placed at your position. Choose how far from you the
        vehicle was.
      </Text>
      <TextInput
        style={styles.textarea}
        accessibilityLabel="What did you see?"
        placeholder="What did you see? e.g. White SUV heading north on Rivonia Rd"
        placeholderTextColor={colours.faint}
        multiline
        value={description}
        onChangeText={setDescription}
      />
      <Text style={styles.chipsLabel} nativeID="within-label">
        How far away was it?
      </Text>
      <View
        style={styles.chips}
        accessibilityRole="radiogroup"
        aria-labelledby="within-label"
      >
        {DISTANCES.map((metres) => (
          <Pressable
            key={metres}
            accessibilityRole="radio"
            accessibilityState={{ checked: within === metres }}
            accessibilityLabel={`Within ${metres} metres`}
            onPress={() => setWithin(metres)}
            style={[styles.chip, within === metres && styles.chipOn]}
          >
            <Text
              style={[styles.chipText, within === metres && styles.chipTextOn]}
            >
              {metres} m
            </Text>
          </Pressable>
        ))}
      </View>
      {!me ? (
        <Text style={styles.warning}>
          Your position is needed: turn on position sharing first.
        </Text>
      ) : null}
      <Button
        label="Send sighting"
        icon="send"
        busy={busy}
        disabled={!me || !description.trim()}
        onPress={async () => {
          await onReport(
            description.trim(),
            Math.max(within, Math.round(accuracy ?? 0)),
          );
          setDescription("");
        }}
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  loading: { alignItems: "center", gap: space.md, marginTop: space.xxl },
  muted: { color: colours.muted, ...type.small },
  strong: { color: colours.text, fontWeight: "700" },
  warning: { color: colours.amber, ...type.small },
  barStatus: { flexDirection: "row", alignItems: "center", gap: 6 },
  barStatusText: { color: colours.muted, fontSize: 13 },
  simulated: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    alignSelf: "flex-start",
    paddingHorizontal: space.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: `${colours.amber}80`,
    backgroundColor: `${colours.amber}14`,
  },
  simulatedText: { color: colours.amber, fontWeight: "800", fontSize: 13 },
  closed: {
    flexDirection: "row",
    gap: space.sm,
    alignItems: "center",
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: "#ffffff0d",
  },
  closedText: { flex: 1, color: colours.textSoft, ...type.small },
  cardHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  objectiveRow: { flexDirection: "row", alignItems: "center", gap: space.md },
  objectiveIcon: {
    width: 48,
    height: 48,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: `${colours.accent}17`,
  },
  objectiveLabel: { color: colours.muted, fontSize: 13 },
  objective: { color: colours.text, fontSize: 21, fontWeight: "800" },
  facts: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.sm,
  },
  fact: {
    flexGrow: 1,
    flexBasis: 120,
    gap: 3,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: "#ffffff08",
    borderWidth: 1,
    borderColor: colours.border,
  },
  factHead: { flexDirection: "row", alignItems: "center", gap: 5 },
  factLabel: { color: colours.muted, fontSize: 12 },
  factValue: { color: colours.text, fontSize: 15, fontWeight: "700" },
  safety: { flexDirection: "row", gap: space.sm, alignItems: "flex-start" },
  safetyText: { flex: 1, color: colours.muted, fontSize: 13, lineHeight: 18 },
  noOrder: { flexDirection: "row", gap: space.md, alignItems: "flex-start" },
  noOrderTitle: { color: colours.text, ...type.heading, marginBottom: 2 },
  vehicleRow: { flexDirection: "row", alignItems: "center", gap: space.md },
  vehicleIcon: {
    width: 48,
    height: 48,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: `${colours.vehicle}17`,
  },
  vehicleLabel: { color: colours.text, ...type.title, marginBottom: 2 },
  shareRow: { flexDirection: "row", alignItems: "center", gap: space.md },
  shareIcon: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  shareTitle: { color: colours.text, ...type.heading, marginBottom: 2 },
  footnote: { color: colours.faint, fontSize: 12.5 },
  textarea: {
    minHeight: 96,
    borderWidth: 1,
    borderColor: colours.borderStrong,
    borderRadius: radius.md,
    padding: space.md,
    color: colours.text,
    fontSize: 16,
    backgroundColor: "#0a1320",
    textAlignVertical: "top",
  },
  chipsLabel: { color: colours.textSoft, fontSize: 14, fontWeight: "700" },
  chips: { flexDirection: "row", gap: space.sm },
  chip: {
    flex: 1,
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colours.borderStrong,
  },
  chipOn: {
    borderColor: colours.accent,
    backgroundColor: `${colours.accent}1a`,
  },
  chipText: { color: colours.textSoft, fontWeight: "700", fontSize: 14 },
  chipTextOn: { color: colours.accent },
});
