import * as Cesium from "cesium";
import type { CoordinationSnapshot } from "@recovery-console/core/coordination";
import type { ProposalRoute } from "@recovery-console/core/coordinatedProposal";
import { validUnitPosition } from "@recovery-console/core/unitPosition";
import type { EntityLayerSpec } from "./entityLayer";
import {
  annotationLabel,
  degreePosition,
  linePositions,
  previewRouteColor,
} from "./style";

// Entity ids below are relied on by the browser review scripts; keep them stable.

const historyKey = (snapshot: CoordinationSnapshot) =>
  JSON.stringify([
    snapshot.confirmedReports.map((item) => [item.id, item.coordinates]),
    snapshot.inferredConnections,
    snapshot.lastConfirmedReport.id,
  ]);

/** Purple dashed road paths between consecutive confirmed reports. Never a report. */
export const inferredPathLayer: EntityLayerSpec<CoordinationSnapshot> = {
  key: historyKey,
  build: (snapshot) =>
    snapshot.inferredConnections.map((connection) => ({
      id: `inferred-${connection.fromReportId}-${connection.toReportId}`,
      name: "Inferred road path between simulated reports",
      polyline: {
        positions: linePositions(connection.coordinates, 6),
        width: 4,
        material: new Cesium.PolylineDashMaterialProperty({
          color: Cesium.Color.fromCssColorString("#ddc1ff"),
          dashLength: 16,
        }),
        arcType: Cesium.ArcType.GEODESIC,
      },
    })),
};

/** Earlier confirmed device reports; the latest one is the vehicle marker itself. */
export const confirmedReportLayer: EntityLayerSpec<CoordinationSnapshot> = {
  key: historyKey,
  build: (snapshot) =>
    snapshot.confirmedReports
      .filter((confirmed) => confirmed.id !== snapshot.lastConfirmedReport.id)
      .map((confirmed) => ({
        id: `confirmed-${confirmed.id}`,
        name: `Simulated confirmed device report · ${confirmed.deviceTimestamp}`,
        position: degreePosition(confirmed.coordinates, 10),
        point: {
          pixelSize: 7,
          color: Cesium.Color.fromCssColorString("#ff8982"),
          outlineColor: Cesium.Color.fromCssColorString("#37202a"),
          outlineWidth: 2,
          disableDepthTestDistance: Infinity,
        },
      })),
};

/** Confirmed unit orders: simulated route and objective marker. */
export const plannedRouteLayer: EntityLayerSpec<CoordinationSnapshot> = {
  key: (snapshot) =>
    JSON.stringify(
      snapshot.plannedRoutes.map((route) => [
        route.unitId,
        route.objective.id,
        route.coordinates,
      ]),
    ),
  build: (snapshot) => [
    ...snapshot.plannedRoutes
      .filter((route) => route.coordinates.length >= 2)
      .map((route) => ({
        id: `unit-plan-${route.unitId}`,
        name: `Simulated planned route for ${route.unitId}`,
        polyline: {
          positions: linePositions(route.coordinates, 7),
          width: 3,
          material: new Cesium.PolylineDashMaterialProperty({
            color: Cesium.Color.fromCssColorString("#70d7dc"),
            dashLength: 10,
          }),
          arcType: Cesium.ArcType.GEODESIC,
        },
      })),
    ...snapshot.plannedRoutes.map((route) => ({
      id: `unit-objective-${route.unitId}`,
      name: `Simulated objective for ${route.unitId}: ${route.objective.name}`,
      position: degreePosition(route.objective.coordinates, 11),
      point: {
        pixelSize: 12,
        color: Cesium.Color.fromCssColorString("#0d2632"),
        outlineColor: Cesium.Color.fromCssColorString("#70d7dc"),
        outlineWidth: 3,
        disableDepthTestDistance: Infinity,
      },
      label: annotationLabel(
        `OBJECTIVE · ${route.objective.name}`,
        "#123844ee",
        -25,
      ),
    })),
  ],
};

/** Unconfirmed proposal or draft routes. Viewing them records no order. */
export const proposedRouteLayer: EntityLayerSpec<readonly ProposalRoute[]> = {
  key: (routes) =>
    JSON.stringify(
      routes.map((route) => [
        route.unitId,
        route.objectiveId,
        route.previewKind,
        route.etaSeconds,
        route.coordinates,
      ]),
    ),
  build: (routes) =>
    routes.flatMap((route, index) => {
      const color = Cesium.Color.fromCssColorString(previewRouteColor(index));
      const kind = route.previewKind === "draft" ? "Draft" : "Proposed";
      const eta = Math.ceil(route.etaSeconds);
      const line: Cesium.Entity.ConstructorOptions[] =
        route.coordinates.length >= 2
          ? [
              {
                id: `coordinated-proposal-route-${route.unitId}`,
                name: `${kind} route for ${route.unitName} to ${route.objectiveName}; current-traffic ETA about ${eta} seconds`,
                polyline: {
                  positions: linePositions(route.coordinates, 13),
                  width: 5,
                  material: new Cesium.PolylineDashMaterialProperty({
                    color,
                    dashLength: 18,
                  }),
                  arcType: Cesium.ArcType.GEODESIC,
                },
              },
            ]
          : [];
      return [
        ...line,
        {
          id: `coordinated-proposal-objective-${route.unitId}`,
          name: `${kind} ${route.role} for ${route.unitName}: ${route.objectiveName}`,
          position: degreePosition(route.coordinates.at(-1)!, 15),
          point: {
            pixelSize: 15,
            color: Cesium.Color.fromCssColorString("#102b34"),
            outlineColor: color,
            outlineWidth: 4,
            disableDepthTestDistance: Infinity,
          },
          label: annotationLabel(
            `${route.previewKind === "draft" ? "DRAFT" : "PROPOSAL"} ${index + 1} · ${route.unitName} · ETA ${eta}s`,
            "#14343aee",
            -28,
            { disableDepthTestDistance: Infinity },
          ),
        },
      ];
    }),
};

/** Posted-junction observations: an approximate approach, never a vehicle position. */
export const observationLayer: EntityLayerSpec<CoordinationSnapshot> = {
  key: (snapshot) => snapshot.observations.map((item) => item.id).join(":"),
  build: (snapshot) =>
    snapshot.observations.map((observation) => ({
      id: observation.id,
      name: `Simulated unit observation by ${observation.unitName} at ${observation.junction.name}; approximate approach only`,
      position: degreePosition(observation.junction.coordinates, 12),
      ellipse: {
        semiMajorAxis: 35,
        semiMinorAxis: 35,
        material: Cesium.Color.fromCssColorString("#f5c77433"),
        outline: true,
        outlineColor: Cesium.Color.fromCssColorString("#f5c774"),
      },
      label: annotationLabel(
        `UNIT OBSERVATION · ${observation.unitName}`,
        "#493c20ee",
        -24,
      ),
    })),
};

const reportingUnitPosition = (
  snapshot: CoordinationSnapshot,
  unitId: string,
) => validUnitPosition(snapshot.units.find((unit) => unit.unitId === unitId));

/**
 * Mobile sightings, drawn at the reporting unit's confirmed position. They name
 * an approximate road corridor and never place the vehicle.
 */
export const mobileObservationLayer: EntityLayerSpec<CoordinationSnapshot> = {
  key: (snapshot) =>
    JSON.stringify(
      snapshot.mobileObservations.map((observation) => [
        observation.id,
        reportingUnitPosition(snapshot, observation.unitId),
      ]),
    ),
  build: (snapshot) =>
    snapshot.mobileObservations.flatMap((observation) => {
      const coordinates = reportingUnitPosition(snapshot, observation.unitId);
      return coordinates
        ? [
            {
              id: observation.id,
              name: `Simulated mobile sighting reported by ${observation.unitName}; approximate ${observation.roadName} corridor, no vehicle position`,
              position: degreePosition(coordinates, 14),
              ellipse: {
                semiMajorAxis: 25,
                semiMinorAxis: 25,
                material: Cesium.Color.fromCssColorString("#67e2bd33"),
                outline: true,
                outlineColor: Cesium.Color.fromCssColorString("#67e2bd"),
              },
              label: annotationLabel(
                `MOBILE SIGHTING · ${observation.unitName}`,
                "#12483eee",
                -27,
              ),
            },
          ]
        : [];
    }),
};

export type FootprintInput = {
  visible: boolean;
  footprints: CoordinationSnapshot["sightLineFootprints"];
  observerPoints: CoordinationSnapshot["sightLineObserverPoints"];
};

/** Mapped (incomplete) building footprints and labelled synthetic fixtures. */
export const footprintLayer: EntityLayerSpec<FootprintInput> = {
  key: ({ visible, footprints, observerPoints }) =>
    visible
      ? JSON.stringify([
          footprints.map((footprint) => [footprint.id, footprint.source]),
          observerPoints,
        ])
      : "hidden",
  build: ({ visible, footprints, observerPoints }) =>
    visible
      ? [
          ...footprints.map((footprint) => {
            const synthetic = footprint.source === "synthetic_fixture";
            return {
              id: `mapped-footprint-${footprint.id}`,
              name: synthetic
                ? "Synthetic sight-line obstruction fixture"
                : `Mapped OSM building footprint ${footprint.id}; coverage incomplete`,
              ...(synthetic
                ? {
                    position: degreePosition([28.05142, -26.10363], 17),
                    label: annotationLabel("SYNTHETIC BLOCK", "#70392fee", 15, {
                      font: "600 11px sans-serif",
                      disableDepthTestDistance: Infinity,
                    }),
                  }
                : {}),
              polygon: {
                hierarchy: Cesium.Cartesian3.fromDegreesArray(
                  footprint.coordinates.flat(),
                ),
                height: 3,
                material: Cesium.Color.fromCssColorString(
                  synthetic ? "#f28b7488" : "#9c88d455",
                ),
                outline: true,
                outlineColor: Cesium.Color.fromCssColorString(
                  synthetic ? "#f28b74" : "#b4a0eb",
                ),
              },
            };
          }),
          ...Object.entries(observerPoints).map(([id, point]) => ({
            id: `sight-point-${id}`,
            name: `Synthetic unit sight point for ${id}`,
            position: degreePosition(point, 13),
            point: {
              pixelSize: 11,
              color: Cesium.Color.fromCssColorString("#f28b74"),
              outlineColor: Cesium.Color.WHITE,
              outlineWidth: 2,
              disableDepthTestDistance: Infinity,
            },
            label: annotationLabel("SYNTHETIC SIGHT POINT", "#522f30ee", -22, {
              font: "600 11px sans-serif",
            }),
          })),
        ]
      : [],
};
