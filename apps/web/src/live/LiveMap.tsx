import { useEffect, useRef, useState } from "react";
import * as Cesium from "cesium";
import type { Coordinates } from "@recovery-console/core/model";
import type { IncidentView } from "@recovery-console/core/incident/projection";
import type { InterceptionPlan } from "@recovery-console/core/interception/plan";
import { EntityLayer } from "../components/map/entityLayer";
import { formatAge } from "./format";
import { alignHeadingArrow } from "../components/map/direction";
import { VEHICLE_ENTITY_ID } from "../components/map/markers";
import {
  degreePosition,
  fitDestination,
  immediateLinePositions,
  marker,
} from "../components/map/style";
import {
  useBaseImagery,
  type MapStatus,
} from "../components/map/useBaseImagery";
import {
  useMapViewer,
  type MapPickHandlers,
  type ViewerMarkers,
} from "../components/map/useMapViewer";

/** Screen distance (pixels) within which marker labels are stacked. */
const LABEL_CLEARANCE = { x: 150, y: 26 };

/** A unit report older than this is labelled with its age. */
export const UNIT_REPORT_STALE_SECONDS = 30;

const VEHICLE = "#ff8982";
const STALE = "#f5c774";
const UNIT = "#7bbaff";
const SIGHTING = "#f5c774";

const color = (css: string, alpha = 1) =>
  Cesium.Color.fromCssColorString(css).withAlpha(alpha);
const constant = <T,>(value: T) => new Cesium.ConstantProperty(value);

/**
 * Vehicle and unit markers. Each sits on its last confirmed device report;
 * nothing is interpolated between reports. Heading arrows show only while a
 * reporting marker is moving, because a heading belongs to its report.
 */
class LiveMarkers implements ViewerMarkers {
  private viewer: Cesium.Viewer | null = null;
  private vehicle: Cesium.Entity | null = null;
  private units = new Map<string, Cesium.Entity>();

  attach(viewer: Cesium.Viewer) {
    this.viewer = viewer;
    this.units.clear();
    this.vehicle = viewer.entities.add({
      id: VEHICLE_ENTITY_ID,
      show: false,
      ...marker(VEHICLE, ""),
    });
  }

  isUnit(id: string) {
    return this.units.has(id);
  }

  sync(view: IncidentView, selectedUnit: string | null) {
    const viewer = this.viewer;
    const vehicle = this.vehicle;
    if (!viewer || !vehicle) return;
    const report = view.lastConfirmedReport;
    vehicle.show = report !== null;
    if (report) {
      const lost = view.connectivity === "signal_lost";
      vehicle.position = new Cesium.ConstantPositionProperty(
        degreePosition(report.coordinates),
      );
      vehicle.point!.color = constant(color(lost ? STALE : VEHICLE));
      vehicle.label!.text = constant(
        lost
          ? `${view.vehicleLabel} · LAST CONFIRMED · ${formatAge(view.reportAgeSeconds ?? 0)} old`
          : `${view.vehicleLabel} · CONFIRMED`,
      );
      vehicle.billboard!.show = constant(
        !lost && report.headingDegrees !== null && (report.speedKmh ?? 0) > 0,
      );
    }
    const shown = new Set<string>();
    for (const unit of view.units) {
      const unitReport = unit.lastConfirmedReport;
      if (!unitReport) continue;
      shown.add(unit.unitId);
      let entity = this.units.get(unit.unitId);
      if (!entity) {
        entity = viewer.entities.add({
          id: unit.unitId,
          ...marker(UNIT, unit.name),
        });
        this.units.set(unit.unitId, entity);
      }
      const stale = (unit.reportAgeSeconds ?? 0) > UNIT_REPORT_STALE_SECONDS;
      const selected = selectedUnit === unit.unitId;
      entity.show = true;
      entity.position = new Cesium.ConstantPositionProperty(
        degreePosition(unitReport.coordinates),
      );
      entity.point!.pixelSize = constant(selected ? 20 : 15);
      entity.point!.color = constant(
        color(stale ? STALE : selected ? "#c2e3ff" : UNIT),
      );
      entity.label!.text = constant(
        stale
          ? `${unit.name} · ${formatAge(unit.reportAgeSeconds ?? 0)} old`
          : unit.name,
      );
      entity.billboard!.show = constant(
        !stale &&
          unitReport.headingDegrees !== null &&
          (unitReport.speedKmh ?? 0) > 0,
      );
    }
    this.units.forEach((entity, id) => {
      if (!shown.has(id)) entity.show = false;
    });
  }

  /**
   * Stack the labels of markers that sit close together on screen, so each
   * name stays readable. Runs before each frame; the camera may have moved.
   */
  declutterLabels() {
    const viewer = this.viewer;
    if (!viewer) return;
    const time = viewer.clock.currentTime;
    const placed: Cesium.Cartesian2[] = [];
    let changed = false;
    for (const entity of [this.vehicle, ...this.units.values()]) {
      if (!entity?.show || !entity.label) continue;
      const position = entity.position?.getValue(time);
      const screen =
        position && viewer.scene.cartesianToCanvasCoordinates(position);
      if (!screen) continue;
      const below = placed.filter(
        (other) =>
          Math.abs(other.x - screen.x) < LABEL_CLEARANCE.x &&
          Math.abs(other.y - screen.y) < LABEL_CLEARANCE.y,
      ).length;
      placed.push(screen);
      const offsetY = -34 - below * LABEL_CLEARANCE.y;
      const current = entity.label.pixelOffset?.getValue(time) as
        Cesium.Cartesian2 | undefined;
      if (current?.y !== offsetY) {
        entity.label.pixelOffset = constant(new Cesium.Cartesian2(0, offsetY));
        changed = true;
      }
    }
    if (changed) viewer.scene.requestRender();
  }

  updateHeadings(view: IncidentView | null) {
    const viewer = this.viewer;
    if (!viewer || !view) return;
    const report = view.lastConfirmedReport;
    if (report?.headingDegrees != null)
      alignHeadingArrow(
        viewer,
        this.vehicle,
        report.coordinates,
        report.headingDegrees,
      );
    for (const unit of view.units) {
      const unitReport = unit.lastConfirmedReport;
      if (unitReport?.headingDegrees != null)
        alignHeadingArrow(
          viewer,
          this.units.get(unit.unitId),
          unitReport.coordinates,
          unitReport.headingDegrees,
        );
    }
  }
}

/** Observed trail: one line per run of consecutive reports, never across gaps. */
const trailLayer = () =>
  new EntityLayer<IncidentView>({
    key: (view) =>
      view.trail
        .map(
          (segment) =>
            `${segment.reports.length}:${segment.reports.at(-1)?.deviceTimestamp}`,
        )
        .join("|"),
    build: (view) =>
      view.trail.flatMap((segment, index) =>
        segment.reports.length < 2
          ? []
          : [
              {
                id: `live-trail-${index}`,
                polyline: {
                  positions: immediateLinePositions(
                    segment.reports.map((report) => report.coordinates),
                    6,
                  ),
                  width: 4,
                  material: color(VEHICLE, 0.75),
                },
              },
            ],
      ),
  });

/** Sightings are approximate: an uncertainty area, never a vehicle position. */
const sightingLayer = () =>
  new EntityLayer<IncidentView>({
    key: (view) => view.sightings.map((s) => s.sightingId).join("|"),
    build: (view) =>
      view.sightings.flatMap((sighting) => [
        {
          id: `live-sighting-${sighting.sightingId}`,
          position: degreePosition(sighting.approximateLocation, 0),
          ellipse: {
            semiMajorAxis: sighting.uncertaintyMetres,
            semiMinorAxis: sighting.uncertaintyMetres,
            height: 0,
            material: color(SIGHTING, 0.12),
            outline: true,
            outlineColor: color(SIGHTING, 0.8),
          },
          label: {
            text: `SIGHTING · approx. ±${sighting.uncertaintyMetres} m`,
            font: "600 12px sans-serif",
            fillColor: Cesium.Color.WHITE,
            showBackground: true,
            backgroundColor: color("#3a2c10", 0.85),
            verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
            pixelOffset: new Cesium.Cartesian2(0, -8),
            disableDepthTestDistance: Infinity,
            scaleByDistance: new Cesium.NearFarScalar(500, 1, 8000, 0.6),
          },
        },
      ]),
  });

/**
 * Objectives of active orders: where an operator asked a unit to position.
 * A pin coloured by acknowledgement; only the selected unit's objective is
 * labelled, so nearby objectives do not bury the markers. The panel lists all.
 */
type ObjectiveInput = { view: IncidentView; selectedUnit: string | null };
const objectiveLayer = () =>
  new EntityLayer<ObjectiveInput>({
    key: ({ view, selectedUnit }) =>
      `${selectedUnit}#` +
      view.units
        .map(
          (unit) => `${unit.activeOrder?.orderId}:${unit.activeOrder?.status}`,
        )
        .join("|"),
    build: ({ view, selectedUnit }) =>
      view.units.flatMap((unit) => {
        const order = unit.activeOrder;
        if (!order) return [];
        const acknowledged = order.status === "acknowledged";
        const selected = unit.unitId === selectedUnit;
        return [
          {
            id: `live-objective-${order.orderId}`,
            position: degreePosition(order.objective.coordinates),
            point: {
              pixelSize: selected ? 13 : 10,
              color: color("#0c1421"),
              outlineColor: color(acknowledged ? "#65dec7" : STALE),
              outlineWidth: 3,
              disableDepthTestDistance: Infinity,
            },
            ...(selected
              ? {
                  label: {
                    text: `Objective: ${order.objective.name} · ${acknowledged ? "acknowledged" : "awaiting ack"}`,
                    font: "600 12px sans-serif",
                    fillColor: Cesium.Color.WHITE,
                    showBackground: true,
                    backgroundColor: color("#102034", 0.9),
                    verticalOrigin: Cesium.VerticalOrigin.TOP,
                    pixelOffset: new Cesium.Cartesian2(0, 12),
                    disableDepthTestDistance: Infinity,
                  },
                }
              : {}),
          },
        ];
      }),
  });

/**
 * The recommended interception plan, drawn as an ESTIMATE: dashed purple
 * likely escape roads (thicker where more sampled routes go), dashed cyan
 * recommended unit routes, and cyan cut-off rings. Nothing here is a report.
 */
type PlanInput = {
  plan: InterceptionPlan | null;
  show: boolean;
  selectedUnit: string | null;
};
const PLAN_ROUTE = "#5fe0ff";
const ESCAPE = "#c79bff";
const planLayer = () =>
  new EntityLayer<PlanInput>({
    key: ({ plan, show, selectedUnit }) =>
      !show || plan?.status !== "ready"
        ? "hidden"
        : JSON.stringify([
            selectedUnit,
            plan.basedOn.reportAgeSeconds,
            plan.escapeEdges.length,
            plan.recommendations.map((r) => [
              r.unitId,
              r.target.nodeId,
              r.route.length,
            ]),
          ]),
    build: ({ plan, show, selectedUnit }) => {
      if (!show || plan?.status !== "ready") return [];
      const escapes = plan.escapeEdges.map((edge, index) => ({
        id: `live-plan-escape-${index}`,
        polyline: {
          positions: immediateLinePositions([edge.from, edge.to], 3),
          width: 2 + edge.share * 7,
          material: new Cesium.PolylineDashMaterialProperty({
            color: color(ESCAPE, 0.3 + edge.share * 0.6),
            dashLength: 10,
          }),
        },
      }));
      const routes = plan.recommendations.flatMap((r) => {
        const selected = r.unitId === selectedUnit;
        return [
          {
            id: `live-plan-route-${r.unitId}`,
            polyline: {
              positions: immediateLinePositions(r.route, 9),
              width: selected ? 6 : 4,
              material: new Cesium.PolylineDashMaterialProperty({
                color: color(PLAN_ROUTE, selected ? 1 : 0.85),
                dashLength: 16,
              }),
            },
          },
          {
            id: `live-plan-target-${r.unitId}`,
            position: degreePosition(r.target.coordinates, 10),
            point: {
              pixelSize: selected ? 16 : 13,
              color: color("#0c1421", 0.6),
              outlineColor: color(PLAN_ROUTE),
              outlineWidth: 3,
              disableDepthTestDistance: Infinity,
            },
            label: {
              text: selected
                ? `${r.unitName} cut-off · ${r.target.name}`
                : `${r.unitName} cut-off`,
              font: "600 12px sans-serif",
              fillColor: color(PLAN_ROUTE),
              showBackground: true,
              backgroundColor: color("#0c1421", 0.85),
              verticalOrigin: Cesium.VerticalOrigin.TOP,
              pixelOffset: new Cesium.Cartesian2(0, 12),
              disableDepthTestDistance: Infinity,
            },
          },
        ];
      });
      return [...escapes, ...routes];
    },
  });

const focusPoints = (view: IncidentView | null): Coordinates[] =>
  view
    ? [
        ...(view.lastConfirmedReport
          ? [view.lastConfirmedReport.coordinates]
          : []),
        ...view.units.flatMap((unit) =>
          unit.lastConfirmedReport
            ? [unit.lastConfirmedReport.coordinates]
            : [],
        ),
      ]
    : [];

export function LiveMap({
  view,
  simulated,
  selectedUnit,
  onSelectUnit,
  picking,
  onPick,
  plan,
  showPlan,
}: {
  view: IncidentView | null;
  /** Recommended interception plan (an estimate), drawn when showPlan. */
  plan: InterceptionPlan | null;
  showPlan: boolean;
  simulated: boolean;
  selectedUnit: string | null;
  onSelectUnit: (unitId: string) => void;
  /** While true, the next click on the map chooses a location. */
  picking: boolean;
  onPick: (coordinates: Coordinates) => void;
}) {
  const host = useRef<HTMLDivElement | null>(null);
  const [layers] = useState(() => ({
    markers: new LiveMarkers(),
    trail: trailLayer(),
    sightings: sightingLayer(),
    objectives: objectiveLayer(),
    plan: planLayer(),
  }));
  const latest = useRef(view);
  const preRender = useRef(() => {
    layers.markers.updateHeadings(latest.current);
    layers.markers.declutterLabels();
  });
  const pickHandlers = useRef<MapPickHandlers>({
    onSelectUnit,
    onFollow: () => {},
  });
  const [street, setStreet] = useState(true);
  const [mapStatus, setMapStatus] = useState<MapStatus>("loading");
  const [message, setMessage] = useState("");
  const [unavailable, setUnavailable] = useState(false);
  const fitted = useRef(false);

  useEffect(() => {
    latest.current = view;
    pickHandlers.current.onSelectUnit = onSelectUnit;
  });

  const { viewerRef, ready } = useMapViewer({
    host,
    markers: layers.markers,
    initialFocus: () => focusPoints(latest.current),
    credits: [],
    onPreRender: preRender,
    pickHandlers,
    onUnavailable: () => setUnavailable(true),
  });
  useBaseImagery({
    viewerRef,
    ready,
    street,
    labels: true,
    setMapStatus,
    setMessage,
  });

  const fit = () => {
    const viewer = viewerRef.current;
    const points = focusPoints(latest.current);
    if (!viewer || !points.length) return;
    viewer.camera.flyTo({
      destination: fitDestination(points),
      orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 },
      duration: 0.8,
    });
  };

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !ready || !view) return;
    layers.markers.sync(view, selectedUnit);
    layers.trail.sync(viewer, view);
    layers.sightings.sync(viewer, view);
    layers.objectives.sync(viewer, { view, selectedUnit });
    layers.plan.sync(viewer, { plan, show: showPlan, selectedUnit });
    if (!fitted.current && view.lastConfirmedReport) {
      fitted.current = true;
      fit();
    }
    // Lines are built asynchronously and the map renders only on request, so
    // keep requesting frames briefly until the new geometry has been drawn.
    let frames = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const renderUntilDrawn = () => {
      if (viewer.isDestroyed()) return;
      viewer.scene.requestRender();
      if (frames++ < 20 || (!viewer.dataSourceDisplay.ready && frames < 80))
        timer = setTimeout(renderUntilDrawn, 100);
    };
    renderUntilDrawn();
    return () => clearTimeout(timer);
    // fit reads refs only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, selectedUnit, ready, layers, viewerRef, plan, showPlan]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !ready || !picking) return;
    const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    handler.setInputAction(
      (click: Cesium.ScreenSpaceEventHandler.PositionedEvent) => {
        const cartesian = viewer.camera.pickEllipsoid(click.position);
        if (!cartesian) return;
        const point = Cesium.Cartographic.fromCartesian(cartesian);
        onPick([
          Number(Cesium.Math.toDegrees(point.longitude).toFixed(6)),
          Number(Cesium.Math.toDegrees(point.latitude).toFixed(6)),
        ]);
      },
      Cesium.ScreenSpaceEventType.LEFT_CLICK,
    );
    viewer.canvas.style.cursor = "crosshair";
    return () => {
      handler.destroy();
      if (!viewer.isDestroyed()) viewer.canvas.style.cursor = "";
    };
  }, [picking, onPick, ready, viewerRef]);

  return (
    <div className="live-map">
      <div className="live-map-canvas" ref={host} />
      {simulated && (
        <p className="live-map-badge" role="note">
          SIMULATED DATA · not a real vehicle
        </p>
      )}
      <div className="live-map-tools">
        <button type="button" onClick={fit}>
          Fit all
        </button>
        <button
          type="button"
          aria-pressed={street}
          onClick={() => setStreet(true)}
        >
          Street map
        </button>
        <button
          type="button"
          aria-pressed={!street}
          onClick={() => setStreet(false)}
        >
          Aerial map
        </button>
      </div>
      {showPlan && plan?.status === "ready" && (
        <div className="live-map-legend" aria-label="Interception plan legend">
          <strong>Interception plan · estimate</strong>
          <span>
            <i className="swatch escape" /> Likely escape routes
          </span>
          <span>
            <i className="swatch route" /> Recommended unit routes
          </span>
          <span>
            <i className="swatch target" /> Cut-off points
          </span>
        </div>
      )}
      {picking && (
        <p className="live-map-hint" role="status">
          Click the map to choose the objective location
        </p>
      )}
      {(unavailable || (mapStatus === "failed" && message)) && (
        <p className="live-map-message" role="status">
          {unavailable
            ? "The 3D map could not start in this browser. Positions are listed in the panel."
            : `${message.split(".")[0]}. Markers are still drawn on the plain globe.`}
        </p>
      )}
    </div>
  );
}
