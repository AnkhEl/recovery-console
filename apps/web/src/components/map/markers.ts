import * as Cesium from "cesium";
import type { CoordinationSnapshot } from "@recovery-console/core/coordination";
import type { Coordinates } from "@recovery-console/core/model";
import { validUnitPosition } from "@recovery-console/core/unitPosition";
import { screenDirectionRotation } from "./direction";
import { degreePosition, marker } from "./style";

export const VEHICLE_ENTITY_ID = "vehicle";

/**
 * The vehicle marker (always its last confirmed device report) and one marker
 * per response unit with a valid current report. A unit without one is hidden,
 * never left at old coordinates.
 */
export class MarkerLayer {
  private viewer: Cesium.Viewer | null = null;
  private vehicle: Cesium.Entity | null = null;
  private units = new Map<string, Cesium.Entity>();

  attach(viewer: Cesium.Viewer) {
    this.viewer = viewer;
    this.units.clear();
    this.vehicle = viewer.entities.add({
      id: VEHICLE_ENTITY_ID,
      ...marker("#ff8982", "DEMO 042 GP"),
    });
  }

  isUnit(id: string) {
    return this.units.has(id);
  }

  sync(snapshot: CoordinationSnapshot, selectedUnit: string | null) {
    const viewer = this.viewer;
    const vehicle = this.vehicle;
    if (!viewer || !vehicle) return;
    const report = snapshot.lastConfirmedReport;
    const signalLost = snapshot.connectivity === "signal_lost";
    vehicle.position = new Cesium.ConstantPositionProperty(
      degreePosition(report.coordinates),
    );
    vehicle.point!.color = new Cesium.ConstantProperty(
      Cesium.Color.fromCssColorString(signalLost ? "#f5c774" : "#ff8982"),
    );
    vehicle.label!.text = new Cesium.ConstantProperty(
      signalLost
        ? `LAST CONFIRMED · ${snapshot.reportAgeSeconds}s old`
        : "DEMO 042 GP · CONFIRMED",
    );
    // A heading belongs to its report: hide the arrow once reports stop.
    vehicle.billboard!.show = new Cesium.ConstantProperty(
      snapshot.connectivity === "connected" &&
        Number.isFinite(report.headingDegrees) &&
        report.speedKmh > 0,
    );
    const visibleUnitIds = new Set<string>();
    snapshot.units.forEach((unit) => {
      const coordinates = validUnitPosition(unit);
      if (!coordinates) return;
      visibleUnitIds.add(unit.unitId);
      let entity = this.units.get(unit.unitId);
      if (!entity) {
        entity = viewer.entities.add({
          id: unit.unitId,
          ...marker("#7bbaff", unit.unitName),
        });
        this.units.set(unit.unitId, entity);
      }
      const selected = selectedUnit === unit.unitId;
      entity.show = true;
      entity.position = new Cesium.ConstantPositionProperty(
        degreePosition(coordinates),
      );
      entity.point!.pixelSize = new Cesium.ConstantProperty(selected ? 20 : 15);
      entity.point!.color = new Cesium.ConstantProperty(
        Cesium.Color.fromCssColorString(selected ? "#c2e3ff" : "#7bbaff"),
      );
      entity.billboard!.show = new Cesium.ConstantProperty(
        Number.isFinite(unit.currentReport?.headingDegrees) &&
          (unit.currentReport?.speedKmh ?? 0) > 0,
      );
    });
    this.units.forEach((entity, id) => {
      if (!visibleUnitIds.has(id)) entity.show = false;
    });
  }

  /** Keep heading arrows pointing the right way on screen as the camera turns. */
  updateHeadings(snapshot: CoordinationSnapshot) {
    const viewer = this.viewer;
    if (!viewer) return;
    const rotate = (
      entity: Cesium.Entity | null | undefined,
      coordinates: Coordinates,
      headingDegrees: number,
    ) => {
      if (!entity?.show || !entity.billboard?.show?.getValue()) return;
      const angle = screenDirectionRotation(
        viewer,
        coordinates,
        headingDegrees,
      );
      if (angle === null) return;
      const previous = entity.billboard.rotation?.getValue(
        viewer.clock.currentTime,
      );
      if (
        previous === undefined ||
        Math.abs(
          Math.atan2(Math.sin(angle - previous), Math.cos(angle - previous)),
        ) > 0.01
      ) {
        entity.billboard.rotation = new Cesium.ConstantProperty(angle);
      }
    };
    rotate(
      this.vehicle,
      snapshot.lastConfirmedReport.coordinates,
      snapshot.lastConfirmedReport.headingDegrees,
    );
    snapshot.units.forEach((unit) => {
      const coordinates = validUnitPosition(unit);
      if (!coordinates || !unit.currentReport) return;
      rotate(
        this.units.get(unit.unitId),
        coordinates,
        unit.currentReport.headingDegrees,
      );
    });
  }
}
