// Shared building blocks: screen frame, app bar, cards, buttons, pills and a
// bottom sheet. Screens compose these so the whole app looks consistent.
import { useEffect, useRef, type ReactNode } from "react";
import {
  ActivityIndicator,
  Animated,
  Easing,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BrandMark } from "./SignIn";
import { colours, radius, space, type } from "./theme";

export type IconName = keyof typeof Ionicons.glyphMap;

/** Full-screen frame: gradient backdrop, optional app bar, scrolling body. */
export function Screen({
  bar,
  children,
  footer,
}: {
  bar?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View style={styles.screen}>
      <LinearGradient
        colors={[colours.backgroundTop, colours.background]}
        locations={[0, 0.55]}
        style={StyleSheet.absoluteFill}
      />
      <View style={{ paddingTop: insets.top }}>{bar}</View>
      <ScrollView
        contentContainerStyle={[
          styles.body,
          { paddingBottom: insets.bottom + space.xxl },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        {children}
      </ScrollView>
      {footer ? (
        <View
          style={[styles.footer, { paddingBottom: insets.bottom + space.md }]}
        >
          {footer}
        </View>
      ) : null}
    </View>
  );
}

/** Top bar: back button or logo on the left, a title, and an action on the right. */
export function AppBar({
  title,
  subtitle,
  onBack,
  right,
}: {
  title: string;
  subtitle?: ReactNode;
  onBack?: () => void;
  right?: ReactNode;
}) {
  return (
    <View style={styles.bar}>
      {onBack ? (
        <IconButton icon="chevron-back" label="Back" onPress={onBack} />
      ) : (
        <View style={styles.barMark}>
          <BrandMark size={30} />
        </View>
      )}
      <View style={styles.barTitles}>
        <Text
          style={styles.barTitle}
          numberOfLines={1}
          accessibilityRole="header"
        >
          {title}
        </Text>
        {subtitle ? (
          typeof subtitle === "string" ? (
            <Text style={styles.barSubtitle} numberOfLines={1}>
              {subtitle}
            </Text>
          ) : (
            subtitle
          )
        ) : null}
      </View>
      {right ?? <View style={styles.barSpacer} />}
    </View>
  );
}

export function IconButton({
  icon,
  label,
  onPress,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={8}
      style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
    >
      <Ionicons name={icon} size={22} color={colours.text} />
    </Pressable>
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join("");

/** The signed-in person's initials; with onPress, opens the account sheet. */
export function Avatar({
  name,
  onPress,
}: {
  name: string;
  onPress?: () => void;
}) {
  const badge = (
    <LinearGradient
      colors={[colours.accent, colours.accent2]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={styles.avatar}
    >
      <Text style={styles.avatarText}>{initials(name)}</Text>
    </LinearGradient>
  );
  if (!onPress) return <View accessibilityElementsHidden>{badge}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Account: ${name}`}
      onPress={onPress}
      hitSlop={8}
      style={({ pressed }) => [pressed && styles.pressed]}
    >
      {badge}
    </Pressable>
  );
}

export function Card({
  children,
  style,
  highlight,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Draw attention: an accent outline. */
  highlight?: "accent" | "amber";
}) {
  return (
    <View
      style={[
        styles.card,
        highlight === "accent" && { borderColor: `${colours.accent}66` },
        highlight === "amber" && { borderColor: `${colours.amber}80` },
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function SectionLabel({ children }: { children: string }) {
  return <Text style={styles.sectionLabel}>{children}</Text>;
}

export function Button({
  label,
  onPress,
  icon,
  variant = "primary",
  disabled,
  busy,
}: {
  label: string;
  onPress: () => void;
  icon?: IconName;
  variant?: "primary" | "secondary" | "danger" | "quiet";
  disabled?: boolean;
  busy?: boolean;
}) {
  const inactive = disabled || busy;
  const content = (colour: string) => (
    <>
      {busy ? (
        <ActivityIndicator color={colour} />
      ) : icon ? (
        <Ionicons name={icon} size={19} color={colour} />
      ) : null}
      <Text style={[styles.buttonText, { color: colour }]}>{label}</Text>
    </>
  );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(inactive), busy: Boolean(busy) }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [styles.buttonWrap, pressed && styles.pressed]}
    >
      {variant === "primary" && !disabled ? (
        <LinearGradient
          colors={[colours.accent, colours.accent2]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={styles.button}
        >
          {content(colours.onAccent)}
        </LinearGradient>
      ) : (
        <View
          style={[
            styles.button,
            variant === "primary" && styles.buttonDisabled,
            variant === "secondary" && styles.buttonSecondary,
            variant === "danger" && styles.buttonDanger,
            variant === "quiet" && styles.buttonQuiet,
          ]}
        >
          {content(
            variant === "primary"
              ? colours.faint
              : variant === "danger"
                ? colours.danger
                : variant === "quiet"
                  ? colours.textSoft
                  : colours.accent,
          )}
        </View>
      )}
    </Pressable>
  );
}

/** A small status label, optionally with a pulsing live dot. */
export function Pill({
  label,
  tone = "neutral",
  live,
  icon,
}: {
  label: string;
  tone?: "neutral" | "accent" | "mint" | "amber" | "danger";
  live?: boolean;
  icon?: IconName;
}) {
  const colour = {
    neutral: colours.textSoft,
    accent: colours.accent,
    mint: colours.mint,
    amber: colours.amber,
    danger: colours.danger,
  }[tone];
  return (
    <View
      style={[
        styles.pill,
        { borderColor: `${colour}55`, backgroundColor: `${colour}14` },
      ]}
    >
      {live ? <PulseDot colour={colour} /> : null}
      {icon ? <Ionicons name={icon} size={13} color={colour} /> : null}
      <Text style={[styles.pillText, { color: colour }]}>{label}</Text>
    </View>
  );
}

export function PulseDot({ colour = colours.mint }: { colour?: string }) {
  const pulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(pulse, {
        toValue: 1,
        duration: 1600,
        easing: Easing.out(Easing.ease),
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);
  return (
    <View style={styles.dotWrap}>
      <Animated.View
        style={[
          styles.dotHalo,
          {
            backgroundColor: colour,
            opacity: pulse.interpolate({
              inputRange: [0, 1],
              outputRange: [0.5, 0],
            }),
            transform: [
              {
                scale: pulse.interpolate({
                  inputRange: [0, 1],
                  outputRange: [1, 2.6],
                }),
              },
            ],
          },
        ]}
      />
      <View style={[styles.dot, { backgroundColor: colour }]} />
    </View>
  );
}

/** A list row: icon, title, description and a chevron. */
export function Row({
  icon,
  title,
  description,
  onPress,
  trailing,
  tone = "accent",
}: {
  icon: IconName;
  title: string;
  description?: string;
  onPress?: () => void;
  trailing?: ReactNode;
  tone?: "accent" | "danger";
}) {
  const colour = tone === "danger" ? colours.danger : colours.accent;
  const inner = (
    <>
      <View style={[styles.rowIcon, { backgroundColor: `${colour}17` }]}>
        <Ionicons name={icon} size={21} color={colour} />
      </View>
      <View style={styles.rowText}>
        <Text
          style={[
            styles.rowTitle,
            tone === "danger" && { color: colours.danger },
          ]}
        >
          {title}
        </Text>
        {description ? (
          <Text style={styles.rowDescription}>{description}</Text>
        ) : null}
      </View>
      {trailing ??
        (onPress ? (
          <Ionicons name="chevron-forward" size={20} color={colours.faint} />
        ) : null)}
    </>
  );
  return onPress ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={description ? `${title}. ${description}` : title}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
    >
      {inner}
    </Pressable>
  ) : (
    <View style={styles.row}>{inner}</View>
  );
}

/** A panel that slides up from the bottom over a dimmed screen. */
export function Sheet({
  visible,
  onClose,
  title,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.sheetRoot}>
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityRole="button"
          accessibilityLabel="Close"
          onPress={onClose}
        >
          <View style={styles.backdrop} />
        </Pressable>
        <View
          style={[styles.sheet, { paddingBottom: insets.bottom + space.xl }]}
          accessibilityViewIsModal
        >
          <View style={styles.grabber} />
          <View style={styles.sheetHead}>
            <Text style={styles.sheetTitle} accessibilityRole="header">
              {title}
            </Text>
            <IconButton icon="close" label="Close" onPress={onClose} />
          </View>
          {children}
        </View>
      </View>
    </Modal>
  );
}

/** Centred illustration, title and text for an empty or waiting state. */
export function EmptyState({
  icon,
  title,
  text,
  children,
}: {
  icon: IconName;
  title: string;
  text: string;
  children?: ReactNode;
}) {
  return (
    <View style={styles.empty}>
      <View style={styles.emptyHalo}>
        <Ionicons name={icon} size={34} color={colours.accent} />
      </View>
      <Text style={styles.emptyTitle}>{title}</Text>
      <Text style={styles.emptyText}>{text}</Text>
      {children}
    </View>
  );
}

export function ErrorBanner({ message }: { message: string }) {
  return (
    <View style={styles.errorBox} accessibilityRole="alert">
      <Ionicons name="alert-circle" size={18} color={colours.danger} />
      <Text style={styles.errorText}>{message}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colours.background },
  body: {
    padding: space.xl,
    paddingTop: space.md,
    gap: space.lg,
    maxWidth: 560,
    width: "100%",
    alignSelf: "center",
  },
  footer: {
    paddingHorizontal: space.xl,
    paddingTop: space.md,
    borderTopWidth: 1,
    borderTopColor: colours.border,
    backgroundColor: `${colours.background}f2`,
  },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    maxWidth: 600,
    width: "100%",
    alignSelf: "center",
  },
  barMark: { width: 40, alignItems: "center" },
  barTitles: { flex: 1, gap: 2 },
  barTitle: { color: colours.text, ...type.title },
  barSubtitle: { color: colours.muted, fontSize: 13 },
  barSpacer: { width: 40 },
  iconButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#ffffff0d",
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: { color: colours.onAccent, fontWeight: "800", fontSize: 15 },
  pressed: { opacity: 0.8, transform: [{ scale: 0.98 }] },
  card: {
    backgroundColor: `${colours.surface}e6`,
    borderColor: colours.border,
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: space.lg,
    gap: space.md,
  },
  sectionLabel: { color: colours.muted, ...type.caption, flexShrink: 0 },
  buttonWrap: { borderRadius: radius.md, overflow: "hidden" },
  button: {
    minHeight: 54,
    flexDirection: "row",
    gap: space.sm,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: space.lg,
    borderRadius: radius.md,
  },
  buttonDisabled: { backgroundColor: "#1b2b40" },
  buttonSecondary: {
    backgroundColor: `${colours.accent}12`,
    borderWidth: 1,
    borderColor: `${colours.accent}55`,
  },
  buttonDanger: {
    backgroundColor: `${colours.danger}12`,
    borderWidth: 1,
    borderColor: `${colours.danger}55`,
  },
  buttonQuiet: { backgroundColor: "#ffffff0d" },
  buttonText: { fontSize: 16, fontWeight: "800" },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  pillText: { fontSize: 12.5, fontWeight: "700" },
  dotWrap: {
    width: 8,
    height: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  dotHalo: { position: "absolute", width: 8, height: 8, borderRadius: 4 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: `${colours.surface}e6`,
    borderWidth: 1,
    borderColor: colours.border,
  },
  rowPressed: { backgroundColor: colours.surfaceRaised },
  rowIcon: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  rowText: { flex: 1, gap: 2 },
  rowTitle: { color: colours.text, ...type.heading },
  rowDescription: { color: colours.muted, fontSize: 14 },
  sheetRoot: { flex: 1, justifyContent: "flex-end" },
  backdrop: { flex: 1, backgroundColor: "#000000a6" },
  sheet: {
    backgroundColor: colours.surface,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    borderWidth: 1,
    borderColor: colours.border,
    paddingHorizontal: space.xl,
    paddingTop: space.sm,
    gap: space.md,
    maxWidth: 600,
    width: "100%",
    alignSelf: "center",
  },
  grabber: {
    alignSelf: "center",
    width: 40,
    height: 5,
    borderRadius: 3,
    backgroundColor: "#ffffff2e",
    marginBottom: space.xs,
  },
  sheetHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  sheetTitle: { color: colours.text, ...type.title },
  empty: {
    alignItems: "center",
    gap: space.sm,
    paddingVertical: space.xxl,
    paddingHorizontal: space.lg,
  },
  emptyHalo: {
    width: 84,
    height: 84,
    borderRadius: 42,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: `${colours.accent}12`,
    borderWidth: 1,
    borderColor: `${colours.accent}2e`,
    marginBottom: space.sm,
  },
  emptyTitle: { color: colours.text, ...type.title, textAlign: "center" },
  emptyText: {
    color: colours.muted,
    ...type.body,
    textAlign: "center",
    maxWidth: 340,
  },
  errorBox: {
    flexDirection: "row",
    gap: space.sm,
    alignItems: "flex-start",
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: `${colours.danger}55`,
    backgroundColor: `${colours.danger}14`,
  },
  errorText: { flex: 1, color: "#ffb4ae", fontSize: 15, lineHeight: 21 },
});
