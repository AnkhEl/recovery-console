// The field app's sign-in screen and product mark.
import { useRef, useState, type ComponentRef } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import Svg, {
  Circle,
  Defs,
  Stop,
  LinearGradient as SvgGradient,
} from "react-native-svg";
import type { SessionUser } from "@recovery-console/core/incident/schemas";
import { FieldApi } from "./api";

/** The product mark: units (dots) closing in on a vehicle (centre). */
export function BrandMark({ size = 48 }: { size?: number }) {
  return (
    <View
      aria-hidden
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Svg width={size} height={size} viewBox="0 0 48 48">
        <Defs>
          <SvgGradient id="ring" x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor="#5fe0ff" />
            <Stop offset="1" stopColor="#65dec7" />
          </SvgGradient>
        </Defs>
        <Circle
          cx="24"
          cy="24"
          r="17"
          fill="none"
          stroke="url(#ring)"
          strokeWidth="3"
          strokeDasharray="20 6.7"
        />
        <Circle cx="24" cy="24" r="5" fill="#ff6b62" />
        <Circle cx="24" cy="4.5" r="3.2" fill="#5fe0ff" />
        <Circle cx="41" cy="33.5" r="3.2" fill="#5fe0ff" />
        <Circle cx="7" cy="33.5" r="3.2" fill="#5fe0ff" />
      </Svg>
    </View>
  );
}

const message = (error: unknown) =>
  error instanceof Error ? error.message : "Something went wrong.";

export function SignInScreen({
  notice,
  onSignedIn,
}: {
  notice: string;
  onSignedIn: (session: { api: FieldApi; user: SessionUser }) => void;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [focused, setFocused] = useState<"email" | "password" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const passwordInput = useRef<ComponentRef<typeof TextInput>>(null);
  const ready = Boolean(email.trim() && password) && !busy;

  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    setError("");
    try {
      onSignedIn(await FieldApi.signIn(email.trim(), password));
    } catch (caught) {
      setError(message(caught));
      setPassword("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.screen}>
      <LinearGradient
        colors={["#123553", "#0a1626", "#080f1a"]}
        locations={[0, 0.45, 1]}
        style={StyleSheet.absoluteFill}
      />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.page}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.hero}>
            <View style={styles.markHalo}>
              <BrandMark size={64} />
            </View>
            <Text style={styles.product} accessibilityRole="header">
              Recovery Field
            </Text>
            <Text style={styles.tagline}>For response unit crews</Text>
          </View>

          <View style={styles.card}>
            <Text style={styles.heading}>Sign in</Text>
            <Text style={styles.lead}>Use your crew account.</Text>

            {notice ? <Text style={styles.notice}>{notice}</Text> : null}

            <Text style={styles.label} nativeID="field-email-label">
              Email
            </Text>
            <TextInput
              style={[styles.input, focused === "email" && styles.inputFocused]}
              accessibilityLabel="Email"
              aria-labelledby="field-email-label"
              placeholder="name@organisation.co.za"
              placeholderTextColor="#5f7189"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="email"
              keyboardType="email-address"
              textContentType="username"
              returnKeyType="next"
              value={email}
              onChangeText={setEmail}
              onFocus={() => setFocused("email")}
              onBlur={() => setFocused(null)}
              onSubmitEditing={() => passwordInput.current?.focus()}
            />

            <Text style={styles.label} nativeID="field-password-label">
              Password
            </Text>
            <View>
              <TextInput
                ref={passwordInput}
                style={[
                  styles.input,
                  styles.passwordInput,
                  focused === "password" && styles.inputFocused,
                ]}
                accessibilityLabel="Password"
                aria-labelledby="field-password-label"
                secureTextEntry={!showPassword}
                autoComplete="current-password"
                textContentType="password"
                returnKeyType="go"
                value={password}
                onChangeText={setPassword}
                onFocus={() => setFocused("password")}
                onBlur={() => setFocused(null)}
                onSubmitEditing={submit}
              />
              <Pressable
                style={styles.reveal}
                accessibilityRole="button"
                accessibilityLabel="Show password"
                accessibilityState={{ checked: showPassword }}
                onPress={() => setShowPassword((shown) => !shown)}
                hitSlop={8}
              >
                <Text style={styles.revealText}>
                  {showPassword ? "Hide" : "Show"}
                </Text>
              </Pressable>
            </View>

            {error ? (
              <View style={styles.errorBox} accessibilityRole="alert">
                <Text style={styles.errorText}>{error}</Text>
              </View>
            ) : null}

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Sign in"
              accessibilityState={{ disabled: !ready, busy }}
              disabled={!ready}
              onPress={submit}
              style={({ pressed }) => [
                styles.submitWrap,
                pressed && styles.pressed,
              ]}
            >
              {ready || busy ? (
                <LinearGradient
                  colors={["#5fe0ff", "#65dec7"]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={styles.submit}
                >
                  {busy ? <ActivityIndicator color="#04121c" /> : null}
                  <Text style={styles.submitText}>
                    {busy ? "Signing in…" : "Sign in"}
                  </Text>
                </LinearGradient>
              ) : (
                <View style={[styles.submit, styles.submitIdle]}>
                  <Text style={[styles.submitText, styles.submitTextIdle]}>
                    Sign in
                  </Text>
                </View>
              )}
            </Pressable>

            <Text style={styles.meta}>
              You stay signed in for one 12-hour shift. You choose your unit
              next.
            </Text>
          </View>

          <Text style={styles.footer}>
            Authorised crew only. Your shift and actions are recorded.
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#080f1a" },
  flex: { flex: 1 },
  page: {
    flexGrow: 1,
    justifyContent: "center",
    padding: 22,
    gap: 22,
    maxWidth: 480,
    width: "100%",
    alignSelf: "center",
  },
  hero: { alignItems: "center", gap: 6 },
  markHalo: {
    width: 104,
    height: 104,
    borderRadius: 52,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#5fe0ff12",
    borderWidth: 1,
    borderColor: "#5fe0ff2e",
    marginBottom: 10,
  },
  product: {
    color: "#eef3f9",
    fontSize: 30,
    fontWeight: "800",
    letterSpacing: -0.5,
  },
  tagline: { color: "#99aabd", fontSize: 16 },
  card: {
    backgroundColor: "#111d2ee6",
    borderColor: "#ffffff17",
    borderWidth: 1,
    borderRadius: 22,
    padding: 22,
    gap: 8,
    shadowColor: "#000",
    shadowOpacity: 0.45,
    shadowRadius: 30,
    shadowOffset: { width: 0, height: 18 },
    elevation: 12,
  },
  heading: { color: "#eef3f9", fontSize: 24, fontWeight: "700" },
  lead: { color: "#99aabd", fontSize: 15, marginBottom: 8 },
  notice: {
    color: "#f5c774",
    fontSize: 15,
    lineHeight: 21,
    marginBottom: 4,
  },
  label: {
    color: "#c9d6e4",
    fontSize: 14,
    fontWeight: "600",
    marginTop: 8,
  },
  input: {
    minHeight: 54,
    borderWidth: 1,
    borderColor: "#2a3a52",
    borderRadius: 14,
    paddingHorizontal: 16,
    color: "#eef3f9",
    fontSize: 17,
    backgroundColor: "#0a1320",
  },
  inputFocused: { borderColor: "#5fe0ff" },
  passwordInput: { paddingRight: 80 },
  reveal: {
    position: "absolute",
    right: 8,
    top: 9,
    bottom: 9,
    paddingHorizontal: 12,
    borderRadius: 10,
    justifyContent: "center",
    backgroundColor: "#ffffff12",
  },
  revealText: { color: "#c9d6e4", fontSize: 14, fontWeight: "700" },
  errorBox: {
    marginTop: 10,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#ff6b6255",
    backgroundColor: "#ff6b6218",
  },
  errorText: { color: "#ffb4ae", fontSize: 15, lineHeight: 21 },
  submitWrap: { marginTop: 14, borderRadius: 14, overflow: "hidden" },
  submit: {
    minHeight: 56,
    flexDirection: "row",
    gap: 10,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 14,
  },
  submitIdle: { backgroundColor: "#1b2b40" },
  submitText: { color: "#04121c", fontSize: 17, fontWeight: "800" },
  submitTextIdle: { color: "#7f93ab" },
  pressed: { opacity: 0.85, transform: [{ scale: 0.99 }] },
  meta: {
    color: "#99aabd",
    fontSize: 13,
    lineHeight: 19,
    textAlign: "center",
    marginTop: 8,
  },
  footer: { color: "#71839a", fontSize: 13, textAlign: "center" },
});
