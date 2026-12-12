import type { CoordinationSnapshot } from "@recovery-console/core/coordination";
import { elapsed } from "@recovery-console/core/scenario";

/**
 * Status banners over the map: synthetic fixture labels, signal loss, and the
 * latest posted or mobile observation with its observed and available times.
 */
export function MapOverlays({ snapshot }: { snapshot: CoordinationSnapshot }) {
  return (
    <>
      {snapshot.sightLineFixture !== "none" && (
        <div className="sight-line-fixture-label">
          Synthetic sight-line fixture · {snapshot.sightLineFixture} · mapped
          building coverage incomplete
        </div>
      )}
      {snapshot.mobileFixture !== "none" && (
        <div className="mobile-fixture-label">
          Synthetic mobile fixture ·{" "}
          {snapshot.mobileFixture.replaceAll("-", " ")}
        </div>
      )}
      {snapshot.connectivity === "signal_lost" && (
        <div className="signal-overlay">
          <strong>Location updates interrupted</strong>
          <span>
            The vehicle marker remains at its last confirmed device report.
          </span>
        </div>
      )}
      {snapshot.observations.length > 0 && (
        <div className="observation-overlay" role="status">
          <strong>Simulated unit observation</strong>
          <span>
            {snapshot.observations.at(-1)?.unitName} saw an approximate approach
            at {snapshot.observations.at(-1)?.junction.name}. Observed at{" "}
            {elapsed(snapshot.observations.at(-1)!.observedSecond)}; available
            at {elapsed(snapshot.observations.at(-1)!.availableSecond)}.
            {snapshot.connectivity === "signal_lost"
              ? " Vehicle GPS remains at its last confirmed report."
              : ""}{" "}
            No mapped blockage; actual visibility uncertain.
          </span>
        </div>
      )}
      {snapshot.mobileObservations.length > 0 && (
        <div className="mobile-observation-overlay" role="status">
          <strong>Simulated mobile unit sighting</strong>
          <span>
            {snapshot.mobileObservations.at(-1)?.unitName} reported a{" "}
            {snapshot.mobileObservations.at(-1)?.encounterType === "oncoming"
              ? "passing opposite-direction encounter"
              : "following-behind encounter"}{" "}
            on {snapshot.mobileObservations.at(-1)?.roadName}. Observed at{" "}
            {elapsed(snapshot.mobileObservations.at(-1)!.observedSecond)};
            available at{" "}
            {elapsed(snapshot.mobileObservations.at(-1)!.availableSecond)}.
            Approximate corridor only; visibility uncertain. Vehicle GPS stays
            at its last confirmed report during signal loss.
          </span>
        </div>
      )}
    </>
  );
}
