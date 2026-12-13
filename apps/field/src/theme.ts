// One palette and scale for the whole app, matching the console.
export const colours = {
  background: "#080f1a",
  backgroundTop: "#0f2a43",
  surface: "#111d2e",
  surfaceRaised: "#16253a",
  border: "#ffffff14",
  borderStrong: "#2a3a52",
  text: "#eef3f9",
  textSoft: "#c9d6e4",
  muted: "#8fa2b8",
  faint: "#5f7189",
  accent: "#5fe0ff",
  accent2: "#65dec7",
  onAccent: "#04121c",
  vehicle: "#ff6b62",
  amber: "#f5c774",
  mint: "#65dec7",
  danger: "#ff8a80",
};

export const radius = { sm: 10, md: 14, lg: 20, pill: 999 };

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 22, xxl: 28 };

export const type = {
  display: { fontSize: 28, fontWeight: "800" as const, letterSpacing: -0.5 },
  title: { fontSize: 20, fontWeight: "700" as const, letterSpacing: -0.2 },
  heading: { fontSize: 17, fontWeight: "700" as const },
  body: { fontSize: 16, lineHeight: 22 },
  small: { fontSize: 14, lineHeight: 20 },
  caption: {
    fontSize: 12,
    fontWeight: "700" as const,
    letterSpacing: 0.8,
    textTransform: "uppercase" as const,
  },
};
