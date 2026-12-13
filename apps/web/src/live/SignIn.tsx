import { useState, type FormEvent } from "react";
import type { SessionUser } from "@recovery-console/core/incident/schemas";
import { ApiError, signIn } from "./api";
import "./signin.css";

/** The product mark: units (dots) closing in on a vehicle (centre). */
export function BrandMark({ size = 40 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      aria-hidden="true"
      className="brand-mark"
    >
      <defs>
        <linearGradient id="brand-ring" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#5fe0ff" />
          <stop offset="1" stopColor="#65dec7" />
        </linearGradient>
      </defs>
      <circle
        cx="24"
        cy="24"
        r="17"
        fill="none"
        stroke="url(#brand-ring)"
        strokeWidth="3"
        strokeDasharray="20 6.7"
      />
      <circle cx="24" cy="24" r="5" fill="#ff6b62" />
      <circle cx="24" cy="4.5" r="3.2" fill="#5fe0ff" />
      <circle cx="41" cy="33.5" r="3.2" fill="#5fe0ff" />
      <circle cx="7" cy="33.5" r="3.2" fill="#5fe0ff" />
    </svg>
  );
}

/**
 * Decorative illustration of coordinated interception: dashed unit routes
 * converge on cut-off points ahead of a vehicle. Not data.
 */
function Illustration() {
  return (
    <svg
      className="signin-art"
      viewBox="0 0 520 360"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <radialGradient id="art-glow" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#ff6b62" stopOpacity="0.55" />
          <stop offset="1" stopColor="#ff6b62" stopOpacity="0" />
        </radialGradient>
      </defs>
      <g className="art-streets">
        <path d="M0 90 H520 M0 190 H520 M0 290 H520" />
        <path d="M80 0 V360 M210 0 V360 M340 0 V360 M450 0 V360" />
        <path d="M0 340 L300 40 M150 360 L520 20" className="art-avenue" />
      </g>
      <path className="art-trail" d="M80 300 L80 190 L170 190" />
      <path className="art-route r1" d="M450 40 L450 190 L340 190" />
      <path className="art-route r2" d="M520 290 L340 290 L340 190" />
      <path className="art-route r3" d="M210 0 L210 90" />
      <circle className="art-cutoff" cx="340" cy="190" r="12" />
      <circle className="art-cutoff" cx="210" cy="90" r="12" />
      <circle cx="190" cy="190" r="46" fill="url(#art-glow)" />
      <circle className="art-vehicle" cx="190" cy="190" r="9" />
      <circle className="art-unit u1" cx="380" cy="190" r="7" />
      <circle className="art-unit u2" cx="340" cy="250" r="7" />
      <circle className="art-unit u3" cx="210" cy="55" r="7" />
    </svg>
  );
}

export function SignInScreen({
  initialError,
  onSignedIn,
}: {
  initialError: string;
  onSignedIn: (user: SessionUser) => void;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState(initialError);
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      onSignedIn(await signIn(email.trim(), password));
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : "The incident server could not be reached.",
      );
    } finally {
      setBusy(false);
      setPassword("");
    }
  };
  return (
    <main className="signin">
      <section className="signin-brand" aria-labelledby="signin-product">
        <div className="signin-logo">
          <BrandMark size={44} />
          <span id="signin-product">Recovery Console</span>
        </div>
        <div className="signin-pitch">
          <h1>
            Coordinate the response.
            <br />
            <span>Contain the vehicle.</span>
          </h1>
          <p>
            Live incident coordination for control rooms and response units:
            every unit's position, a shared plan, and a clear record.
          </p>
        </div>
        <Illustration />
        <ul className="signin-points">
          <li>Live positions with honest report times</li>
          <li>Coordinated interception plans</li>
          <li>Every order and action recorded</li>
        </ul>
      </section>

      <section className="signin-panel">
        <form className="signin-card" onSubmit={submit} noValidate>
          <div className="signin-card-logo">
            <BrandMark size={36} />
            <span>Recovery Console</span>
          </div>
          <h2>Sign in</h2>
          <p className="signin-lead">
            Use the account your administrator gave you.
          </p>
          <div className="signin-field">
            <label htmlFor="signin-email">Email</label>
            <input
              id="signin-email"
              type="email"
              autoComplete="username"
              placeholder="name@organisation.co.za"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
              autoFocus
            />
          </div>
          <div className="signin-field">
            <label htmlFor="signin-password">Password</label>
            <div className="signin-password">
              <input
                id="signin-password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
              <button
                type="button"
                className="signin-reveal"
                aria-pressed={showPassword}
                aria-label="Show password"
                onClick={() => setShowPassword((shown) => !shown)}
              >
                {showPassword ? "Hide" : "Show"}
              </button>
            </div>
          </div>
          {error && (
            <p className="signin-error" role="alert">
              {error}
            </p>
          )}
          <button
            type="submit"
            className="signin-submit"
            disabled={busy || !email.trim() || !password}
          >
            {busy ? <span className="signin-spinner" aria-hidden /> : null}
            {busy ? "Signing in…" : "Sign in"}
          </button>
          <p className="signin-meta">
            You stay signed in for one 12-hour shift on this browser.
          </p>
          {import.meta.env.DEV && (
            <p className="signin-dev">
              Development: create accounts with <code>npm run user:create</code>
            </p>
          )}
        </form>
        <footer className="signin-footer">
          <span>
            Authorised personnel only. Sign-ins and actions are recorded.
          </span>
          <a href="/">Training simulator</a>
        </footer>
      </section>
    </main>
  );
}
