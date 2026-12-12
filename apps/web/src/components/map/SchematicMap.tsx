import type { CoordinationSnapshot } from "@recovery-console/core/coordination";
import type { ProposalRoute } from "@recovery-console/core/coordinatedProposal";
import { validUnitPosition } from "@recovery-console/core/unitPosition";
import { previewRouteColor } from "./style";
import type { MapStatus } from "./useBaseImagery";

// Fixed illustrative projection around the Sandton incident area. This is a
// diagram, not a geographic map, and is labelled as such.
const project = (p: readonly [number, number]): [number, number] => [
  ((p[0] - 28.043) / 0.018) * 1000,
  ((-26.097 - p[1]) / 0.011) * 800,
];

/**
 * Labelled road-graph diagram shown while map imagery loads or after it
 * fails, so the operator never loses the incident picture.
 */
export function SchematicMap({
  snapshot,
  proposedRoutes,
  footprintsVisible,
  mapStatus,
  street,
}: {
  snapshot: CoordinationSnapshot;
  proposedRoutes: readonly ProposalRoute[];
  footprintsVisible: boolean;
  mapStatus: Exclude<MapStatus, "ready">;
  street: boolean;
}) {
  return (
    <div className="schematic">
      <svg
        viewBox="0 0 1000 800"
        preserveAspectRatio="xMidYMid slice"
        role="img"
        aria-label="Illustrative incident diagram, not a geographic street map"
      >
        <rect width="1000" height="800" fill="#162230" />
        {footprintsVisible &&
          snapshot.sightLineFootprints.map((footprint) => (
            <polygon
              key={footprint.id}
              points={footprint.coordinates
                .map((point) => project(point).join(","))
                .join(" ")}
              fill={
                footprint.source === "synthetic_fixture"
                  ? "#f28b7488"
                  : "#9c88d455"
              }
              stroke={
                footprint.source === "synthetic_fixture" ? "#f28b74" : "#b4a0eb"
              }
              strokeWidth="2"
            />
          ))}
        {snapshot.trafficSegments.map((segment) => (
          <line
            key={segment.id}
            x1={project(segment.from)[0]}
            y1={project(segment.from)[1]}
            x2={project(segment.to)[0]}
            y2={project(segment.to)[1]}
            stroke={
              segment.level === 2
                ? "#bd7c47"
                : segment.level === 1
                  ? "#9c8c58"
                  : "#607084"
            }
            strokeWidth={segment.level === 2 ? "7" : "5"}
          />
        ))}
        {snapshot.inferredConnections.map((connection) => (
          <polyline
            key={`${connection.fromReportId}-${connection.toReportId}`}
            points={connection.coordinates
              .map((point) => project(point).join(","))
              .join(" ")}
            fill="none"
            stroke="#ddc1ff"
            strokeWidth="4"
            strokeDasharray="10 8"
          />
        ))}
        {snapshot.plannedRoutes.map((route) => (
          <polyline
            key={route.unitId}
            points={route.coordinates
              .map((point) => project(point).join(","))
              .join(" ")}
            fill="none"
            stroke="#70d7dc"
            strokeWidth="3"
            strokeDasharray="7 6"
          />
        ))}
        {proposedRoutes.map((route, index) => (
          <polyline
            key={`proposal-${route.unitId}`}
            points={route.coordinates
              .map((point) => project(point).join(","))
              .join(" ")}
            fill="none"
            stroke={previewRouteColor(index)}
            strokeWidth="5"
            strokeDasharray="14 7"
          />
        ))}
        {proposedRoutes.map((route, index) => {
          const [x, y] = project(route.coordinates.at(-1)!);
          return (
            <g key={`proposal-objective-${route.unitId}`}>
              <circle
                cx={x}
                cy={y}
                r="12"
                fill="#102b34"
                stroke={previewRouteColor(index)}
                strokeWidth="4"
              />
              <text
                x={x}
                y={y - 20}
                textAnchor="middle"
                fill={previewRouteColor(index)}
                fontSize="14"
              >
                {route.previewKind === "draft" ? "Draft" : "Proposal"}{" "}
                {index + 1} · {route.unitName} · ETA{" "}
                {Math.ceil(route.etaSeconds)}s
              </text>
            </g>
          );
        })}
        {snapshot.plannedRoutes.map((route) => {
          const [x, y] = project(route.objective.coordinates);
          return (
            <g key={`objective-${route.unitId}`}>
              <circle
                cx={x}
                cy={y}
                r="10"
                fill="#0d2632"
                stroke="#70d7dc"
                strokeWidth="3"
              />
              <text
                x={x}
                y={y - 18}
                textAnchor="middle"
                fill="#70d7dc"
                fontSize="14"
              >
                Objective · {route.objective.name}
              </text>
            </g>
          );
        })}
        {snapshot.observations.map((observation) => {
          const [x, y] = project(observation.junction.coordinates);
          return (
            <g key={observation.id}>
              <circle
                cx={x}
                cy={y}
                r="28"
                fill="#f5c77433"
                stroke="#f5c774"
                strokeWidth="3"
              />
              <text
                x={x}
                y={y - 32}
                textAnchor="middle"
                fill="#f5c774"
                fontSize="15"
              >
                Unit observation
              </text>
            </g>
          );
        })}
        {snapshot.mobileObservations.map((observation) => {
          const coordinates = validUnitPosition(
            snapshot.units.find((unit) => unit.unitId === observation.unitId),
          );
          if (!coordinates) return null;
          const [x, y] = project(coordinates);
          return (
            <g key={observation.id}>
              <circle
                cx={x}
                cy={y}
                r="26"
                fill="#67e2bd33"
                stroke="#67e2bd"
                strokeWidth="3"
              />
              <text
                x={x}
                y={y - 32}
                textAnchor="middle"
                fill="#67e2bd"
                fontSize="14"
              >
                Mobile sighting · {observation.unitName}
              </text>
            </g>
          );
        })}
        {snapshot.confirmedReports
          .filter(
            (confirmed) => confirmed.id !== snapshot.lastConfirmedReport.id,
          )
          .map((confirmed) => {
            const [x, y] = project(confirmed.coordinates);
            return (
              <circle
                key={confirmed.id}
                cx={x}
                cy={y}
                r="6"
                fill="#ff8982"
                stroke="#37202a"
                strokeWidth="2"
              />
            );
          })}
        {snapshot.units.map((u) => {
          const coordinates = validUnitPosition(u);
          if (!coordinates) return null;
          const [x, y] = project(coordinates);
          return (
            <g key={u.unitId} transform={`translate(${x},${y})`}>
              {u.currentReport &&
                Number.isFinite(u.currentReport.headingDegrees) &&
                u.currentReport.speedKmh > 0 && (
                  <path
                    d="M0 -28 7 -16 0 -19 -7 -16Z"
                    transform={`rotate(${u.currentReport.headingDegrees})`}
                    fill="#7bbaff"
                    stroke="#102034"
                    strokeWidth="1.5"
                    strokeLinejoin="round"
                  />
                )}
              <circle r="15" fill="#7bbaff" stroke="#10283e" strokeWidth="4" />
              <text y="-43" textAnchor="middle" fill="white" fontSize="18">
                {u.unitName}
              </text>
            </g>
          );
        })}
        {(() => {
          const [x, y] = project(snapshot.lastConfirmedReport.coordinates);
          return (
            <g transform={`translate(${x},${y})`}>
              {snapshot.connectivity === "connected" &&
                Number.isFinite(snapshot.lastConfirmedReport.headingDegrees) &&
                snapshot.lastConfirmedReport.speedKmh > 0 && (
                  <path
                    d="M0 -31 8 -19 0 -22 -8 -19Z"
                    transform={`rotate(${snapshot.lastConfirmedReport.headingDegrees})`}
                    fill="#ff8982"
                    stroke="#3b2029"
                    strokeWidth="1.5"
                    strokeLinejoin="round"
                  />
                )}
              <circle r="18" fill="#ff8982" stroke="#3b2029" strokeWidth="4" />
              <text y="-45" textAnchor="middle" fill="white" fontSize="18">
                Last confirmed
              </text>
            </g>
          );
        })()}
      </svg>
      <div className="schematic-label" role="status">
        {mapStatus === "loading"
          ? `Loading ${street ? "street" : "aerial"} map · local road graph shown meanwhile`
          : "Local road graph · map imagery unavailable"}
        <span> · roads © OpenStreetMap contributors · traffic simulated</span>
      </div>
    </div>
  );
}
