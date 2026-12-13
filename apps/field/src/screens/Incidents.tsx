// The incidents the crew member's unit has been added to.
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import type { IncidentSummary } from "../api";
import { formatAge } from "../logic";
import {
  AppBar,
  Avatar,
  EmptyState,
  ErrorBanner,
  Pill,
  PulseDot,
  Screen,
  SectionLabel,
} from "../ui";
import { colours, radius, space, type } from "../theme";
import {
  clockTime,
  firstName,
  greeting,
  message,
  type Guard,
  type Session,
} from "../session";

const REFRESH_MS = 10000;

export function Incidents({
  session,
  guard,
  onOpen,
  onAccount,
}: {
  session: Session;
  guard: Guard;
  onOpen: (incidentId: string) => void;
  onAccount: () => void;
}) {
  const shift = session.user.shift!;
  const [incidents, setIncidents] = useState<IncidentSummary[] | null>(null);
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    let active = true;
    const load = () =>
      guard(() => session.api.incidents()).then(
        (list) => {
          if (!active) return;
          setIncidents(list);
          setError("");
          setNow(Date.now());
        },
        (caught) => active && setError(message(caught)),
      );
    load();
    // New incidents for the unit appear without the crew having to refresh.
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [guard, session.api]);

  const open =
    incidents?.filter((incident) => incident.status === "open") ?? [];

  return (
    <Screen
      bar={
        <AppBar
          title={`${greeting()}, ${firstName(session.user.name)}`}
          subtitle={session.user.organisationName}
          right={<Avatar name={session.user.name} onPress={onAccount} />}
        />
      }
    >
      <LinearGradient
        colors={["#123a52", "#0f2236"]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.shift}
      >
        <View style={styles.shiftIcon}>
          <Ionicons name="car-sport" size={26} color={colours.accent} />
        </View>
        <View style={styles.shiftText}>
          <Text style={styles.shiftCaption}>On shift with</Text>
          <Text style={styles.shiftUnit}>{shift.unitName}</Text>
          <Text style={styles.shiftSince}>
            Since {clockTime(shift.startedAt)}
          </Text>
        </View>
        <View style={styles.duty}>
          <Pill label="On duty" tone="mint" live />
        </View>
      </LinearGradient>

      {error ? <ErrorBanner message={error} /> : null}

      <View style={styles.listHead}>
        <SectionLabel>Active incidents</SectionLabel>
        {incidents ? (
          <Text style={styles.updated}>Updates automatically</Text>
        ) : null}
      </View>

      {!incidents && !error ? (
        <ActivityIndicator color={colours.accent} style={styles.loading} />
      ) : null}

      {incidents && open.length === 0 ? (
        <EmptyState
          icon="radio-outline"
          title="Standing by"
          text={`No active incidents for ${shift.unitName}. When the control room adds your unit to an incident, it appears here.`}
        />
      ) : null}

      {open.map((incident) => (
        <Pressable
          key={incident.incidentId}
          accessibilityRole="button"
          accessibilityLabel={`Open incident ${incident.title}`}
          onPress={() => onOpen(incident.incidentId)}
          style={({ pressed }) => [styles.incident, pressed && styles.pressed]}
        >
          <View style={styles.incidentIcon}>
            <PulseDot colour={colours.vehicle} />
          </View>
          <View style={styles.incidentText}>
            <Text style={styles.incidentTitle} numberOfLines={2}>
              {incident.title}
            </Text>
            <Text style={styles.incidentMeta}>
              Opened {clockTime(incident.openedAt)} ·{" "}
              {formatAge((now - Date.parse(incident.openedAt)) / 1000)} ago
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={22} color={colours.faint} />
        </Pressable>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  shift: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    padding: space.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: `${colours.accent}33`,
  },
  shiftIcon: {
    width: 52,
    height: 52,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: `${colours.accent}1a`,
  },
  shiftText: { flex: 1, gap: 1 },
  duty: { alignSelf: "center" },
  shiftCaption: { color: colours.muted, fontSize: 13 },
  shiftUnit: { color: colours.text, ...type.title },
  shiftSince: { color: colours.textSoft, fontSize: 13 },
  listHead: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
  },
  updated: { color: colours.faint, fontSize: 12 },
  loading: { marginTop: space.xl },
  incident: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    padding: space.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: `${colours.vehicle}40`,
    backgroundColor: `${colours.surface}e6`,
  },
  pressed: { opacity: 0.85, transform: [{ scale: 0.99 }] },
  incidentIcon: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: `${colours.vehicle}17`,
  },
  incidentText: { flex: 1, gap: 3 },
  incidentTitle: { color: colours.text, ...type.heading },
  incidentMeta: { color: colours.muted, fontSize: 13.5 },
});
