// Recovery Field: the crew app. A crew member signs in, starts a shift on the
// unit they are working with today, and on incidents their unit is part of:
// shares the unit's position, receives and acknowledges orders, and reports
// sightings. Orders ask a unit to take up a position; crews decide how to
// act, under their organisation's pursuit policy.
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { Ionicons } from "@expo/vector-icons";
import { ApiError, FieldApi } from "./api";
import { BrandMark, SignInScreen } from "./SignIn";
import { ChooseUnit } from "./screens/ChooseUnit";
import { Incidents } from "./screens/Incidents";
import { IncidentScreen } from "./screens/IncidentScreen";
import { Avatar, Button, Row, Sheet } from "./ui";
import { colours, space, type } from "./theme";
import { clockTime, message, type Session } from "./session";

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <Root />
    </SafeAreaProvider>
  );
}

function Root() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");
  const [incidentId, setIncidentId] = useState<string | null>(null);
  const [account, setAccount] = useState(false);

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
        setAccount(false);
        setNotice("Your session has ended. Please sign in again.");
      }
      throw error;
    }
  }, []);

  if (loading)
    return (
      <View style={styles.splash}>
        <BrandMark size={64} />
        <ActivityIndicator color={colours.accent} />
      </View>
    );
  if (!session)
    return (
      <SignInScreen
        notice={notice}
        onSignedIn={(signedIn) => {
          setNotice("");
          setSession(signedIn);
        }}
      />
    );

  const openAccount = () => setAccount(true);
  const screen = !session.user.shift ? (
    <ChooseUnit
      session={session}
      guard={guard}
      onStarted={(user) => setSession({ ...session, user })}
      onAccount={openAccount}
    />
  ) : incidentId ? (
    <IncidentScreen
      session={session}
      incidentId={incidentId}
      guard={guard}
      onBack={() => setIncidentId(null)}
    />
  ) : (
    <Incidents
      session={session}
      guard={guard}
      onOpen={setIncidentId}
      onAccount={openAccount}
    />
  );

  return (
    <>
      {screen}
      <AccountSheet
        visible={account}
        session={session}
        onClose={() => setAccount(false)}
        onChangeUnit={async () => {
          await guard(() => session.api.endShift());
          setAccount(false);
          setIncidentId(null);
          setSession({ ...session, user: { ...session.user, shift: null } });
        }}
        onSignOut={async () => {
          await session.api.signOut();
          setAccount(false);
          setIncidentId(null);
          setSession(null);
        }}
      />
    </>
  );
}

/** Who is signed in, their shift, and account actions. */
function AccountSheet({
  visible,
  session,
  onClose,
  onChangeUnit,
  onSignOut,
}: {
  visible: boolean;
  session: Session;
  onClose: () => void;
  onChangeUnit: () => Promise<void>;
  onSignOut: () => Promise<void>;
}) {
  const [busy, setBusy] = useState<"unit" | "out" | null>(null);
  const [confirmOut, setConfirmOut] = useState(false);
  const { user } = session;
  const close = () => {
    setConfirmOut(false);
    onClose();
  };
  const run = async (which: "unit" | "out", work: () => Promise<void>) => {
    setBusy(which);
    try {
      await work();
    } finally {
      setBusy(null);
      setConfirmOut(false);
    }
  };
  return (
    <Sheet visible={visible} onClose={close} title="Account">
      <View style={styles.person}>
        <Avatar name={user.name} />
        <View style={styles.flex}>
          <Text style={styles.personName}>{user.name}</Text>
          <Text style={styles.personMeta}>{user.email}</Text>
          <Text style={styles.personMeta}>Crew · {user.organisationName}</Text>
        </View>
      </View>

      {user.shift ? (
        <Row
          icon="car-sport"
          title={user.shift.unitName}
          description={`On shift since ${clockTime(user.shift.startedAt)}`}
          trailing={
            <Ionicons name="checkmark-circle" size={22} color={colours.mint} />
          }
        />
      ) : null}

      {user.shift ? (
        <Row
          icon="swap-horizontal"
          title="Change unit"
          description="Pick another unit"
          onPress={busy ? undefined : () => run("unit", onChangeUnit)}
          trailing={
            busy === "unit" ? (
              <ActivityIndicator color={colours.accent} />
            ) : undefined
          }
        />
      ) : null}

      {confirmOut ? (
        <View style={styles.confirm}>
          <Text style={styles.confirmText}>
            Sign out?{" "}
            {user.shift ? "Your shift on this phone ends and the" : "The"}{" "}
            control room stops receiving your position.
          </Text>
          <View style={styles.confirmButtons}>
            <View style={styles.flex}>
              <Button
                label="Cancel"
                variant="quiet"
                onPress={() => setConfirmOut(false)}
              />
            </View>
            <View style={styles.flex}>
              <Button
                label="Sign out"
                icon="log-out-outline"
                variant="danger"
                busy={busy === "out"}
                onPress={() => run("out", onSignOut)}
              />
            </View>
          </View>
        </View>
      ) : (
        <Row
          icon="log-out-outline"
          title="Sign out"
          tone="danger"
          onPress={busy ? undefined : () => setConfirmOut(true)}
        />
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  splash: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: space.xl,
    backgroundColor: colours.background,
  },
  person: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingVertical: space.sm,
  },
  personName: { color: colours.text, ...type.heading },
  personMeta: { color: colours.muted, fontSize: 13.5 },
  confirm: {
    gap: space.md,
    padding: space.md,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: `${colours.danger}40`,
    backgroundColor: `${colours.danger}0d`,
  },
  confirmText: { color: colours.textSoft, ...type.small },
  confirmButtons: { flexDirection: "row", gap: space.sm },
});
