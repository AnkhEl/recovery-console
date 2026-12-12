import type { Dispatch, SetStateAction } from "react";

/** Legend for every map layer, plus the data-provenance explanation. */
export function MapLegend({
  showProposals,
  footprintsVisible,
  setMessage,
}: {
  showProposals: boolean;
  footprintsVisible: boolean;
  setMessage: Dispatch<SetStateAction<string>>;
}) {
  return (
    <div className="map-bottom">
      <div className="map-legend">
        <span>
          <i className="legend-target" />
          Confirmed reports
        </span>
        <span>
          <i className="legend-unit" />
          Units
        </span>
        <span>
          <i className="legend-heading" aria-hidden="true">
            <b>▲</b>
            <b>▲</b>
          </i>
          Heading
        </span>
        <span>
          <i className="legend-inferred" />
          Inferred path
        </span>
        <span>
          <i className="legend-plan" /> Simulated unit route
        </span>
        {showProposals && (
          <span>
            <i className="legend-proposal" /> Unconfirmed plan routes
          </span>
        )}
        <span>
          <i className="legend-objective" /> Unit objective
        </span>
        <span>
          <i className="legend-traffic" /> Simulated congestion
        </span>
        <span>
          <i className="legend-observation" /> Unit observation
        </span>
        <span>
          <i className="legend-mobile-observation" /> Mobile sighting
        </span>
        {footprintsVisible && (
          <span>
            <i className="legend-footprint" /> Mapped footprints
          </span>
        )}
      </div>
      <button
        className="map-help"
        aria-label="Map and data information"
        onClick={() =>
          setMessage((v) =>
            v
              ? ""
              : "Real map imagery and mapped road geometry; all vehicle and unit reports, traffic and movements are simulated. Marker arrows show headings at the latest simulated reports, not predictions. The vehicle arrow is hidden during signal loss. Red points are confirmed simulated device reports. Purple dashed paths are inferred between consecutive reports; no path crosses missing reports. Cyan dashed paths and ETAs are simulated unit plans. Gold rings mark approximate simulated unit observations, including during GPS loss; they never move the last confirmed GPS marker. Mapped building footprints are incomplete; no mapped blockage means uncertain real-world visibility. Synthetic sight-line fixtures are labelled. Road graph and building footprints © OpenStreetMap contributors (ODbL).",
          )
        }
      >
        i
      </button>
    </div>
  );
}
