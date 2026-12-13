// Small building blocks shared by the console's screens.
import { useId, type ReactNode } from "react";
import { Icon, type IconName } from "./Icon";

export type Tone = "neutral" | "accent" | "mint" | "amber" | "danger";

export function Pill({
  tone = "neutral",
  live,
  icon,
  children,
}: {
  tone?: Tone;
  live?: boolean;
  icon?: IconName;
  children: ReactNode;
}) {
  return (
    <span className={`rc-pill ${tone}`}>
      {live && <span className="rc-dot" aria-hidden="true" />}
      {icon && <Icon name={icon} size={14} />}
      {children}
    </span>
  );
}

export function Card({
  icon,
  title,
  aside,
  children,
  tone,
}: {
  icon: IconName;
  title: string;
  aside?: ReactNode;
  children: ReactNode;
  tone?: "amber";
}) {
  const id = useId();
  return (
    <section
      className={tone ? `rc-card ${tone}` : "rc-card"}
      aria-labelledby={id}
    >
      <header className="rc-card-head">
        <span className="rc-card-icon">
          <Icon name={icon} size={17} />
        </span>
        <h2 id={id}>{title}</h2>
        {aside}
      </header>
      {children}
    </section>
  );
}

export function Alert({ children }: { children: ReactNode }) {
  return (
    <p className="rc-alert" role="alert">
      {children}
    </p>
  );
}
