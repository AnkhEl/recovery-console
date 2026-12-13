// Start of shift: the crew member chooses the unit they work with today.
import { useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import type { RegisteredUnit } from "@recovery-console/core/incident/schemas";
import type { SessionUser } from "@recovery-console/core/incident/schemas";
import {
  AppBar,
  Avatar,
  EmptyState,
  ErrorBanner,
  Row,
  Screen,
  SectionLabel,
} from "../ui";
import { colours, space, type } from "../theme";
import {
  firstName,
  greeting,
  message,
  type Guard,
  type Session,
} from "../session";

export function ChooseUnit({
  session,
  guard,
  onStarted,
  onAccount,
}: {
  session: Session;
  guard: Guard;
  onStarted: (user: SessionUser) => void;
  onAccount: () => void;
}) {
  const [units, setUnits] = useState<RegisteredUnit[] | null>(null);
  const [starting, setStarting] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    guard(() => session.api.units()).then(setUnits, (caught) =>
      setError(message(caught)),
    );
  }, [guard, session.api]);

  const start = async (unit: RegisteredUnit) => {
    setStarting(unit.unitId);
    setError("");
    try {
      onStarted(await guard(() => session.api.startShift(unit.unitId)));
    } catch (caught) {
      setError(message(caught));
      setStarting(null);
    }
  };

  return (
    <Screen
      bar={
        <AppBar
          title="Start your shift"
          subtitle={session.user.organisationName}
          right={<Avatar name={session.user.name} onPress={onAccount} />}
        />
      }
    >
      <View style={styles.hello}>
        <Text style={styles.helloTitle}>
          {greeting()}, {firstName(session.user.name)}
        </Text>
        <Text style={styles.helloText}>
          Which unit are you working with on this shift? You can change it at
          any time.
        </Text>
      </View>

      {error ? <ErrorBanner message={error} /> : null}

      {!units && !error ? (
        <ActivityIndicator color={colours.accent} style={styles.loading} />
      ) : null}

      {units?.length === 0 ? (
        <EmptyState
          icon="car-outline"
          title="No units yet"
          text="Your organisation has not registered any units. Ask your control room to add them."
        />
      ) : null}

      {units && units.length > 0 ? (
        <View style={styles.list}>
          <SectionLabel>{`Units · ${units.length}`}</SectionLabel>
          {units.map((unit) => (
            <Row
              key={unit.unitId}
              icon="car-sport"
              title={unit.name}
              description={
                starting === unit.unitId
                  ? "Starting your shift…"
                  : "Tap to start your shift"
              }
              onPress={starting ? undefined : () => start(unit)}
              trailing={
                starting === unit.unitId ? (
                  <ActivityIndicator color={colours.accent} />
                ) : undefined
              }
            />
          ))}
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  hello: { gap: space.sm, marginTop: space.sm },
  helloTitle: { color: colours.text, ...type.display },
  helloText: { color: colours.muted, ...type.body },
  loading: { marginTop: space.xxl },
  list: { gap: space.sm },
});
