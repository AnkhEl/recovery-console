import { useEffect, useRef, type RefObject } from "react";
import * as Cesium from "cesium";
import type { CoordinationSnapshot } from "@recovery-console/core/coordination";
import type { Coordinates } from "@recovery-console/core/model";
import { validUnitPosition } from "@recovery-console/core/unitPosition";
import { followMovedTarget, pitchForMode } from "./camera";
import { degreePosition, fitDestination } from "./style";

export type CameraRequest =
  | { sequence: number; kind: "vehicle"; coordinates: Coordinates }
  | {
      sequence: number;
      kind: "unit";
      unitId: string;
      coordinates: Coordinates;
    }
  | { sequence: number; kind: "fit"; positions: Coordinates[] };

const unitPosition = (snapshot: CoordinationSnapshot, unitId: string) =>
  validUnitPosition(snapshot.units.find((unit) => unit.unitId === unitId));

/**
 * Camera behaviour: one-shot flights for selection and Fit all, then following
 * the selected unit or vehicle as new confirmed reports arrive. Replay seconds
 * without a new report leave the camera untouched; during signal loss the
 * vehicle focus stays at its last confirmed report.
 */
export function useMapCamera({
  viewerRef,
  ready,
  snapshot,
  latestSnapshot,
  selectedUnit,
  following,
  cameraRequest,
  tilted,
  setTilted,
}: {
  viewerRef: RefObject<Cesium.Viewer | null>;
  ready: boolean;
  snapshot: CoordinationSnapshot;
  latestSnapshot: RefObject<CoordinationSnapshot>;
  selectedUnit: string | null;
  following: boolean;
  cameraRequest: CameraRequest | null;
  tilted: boolean;
  setTilted: (tilted: boolean) => void;
}) {
  const activeFlightRef = useRef<CameraRequest | null>(null);
  const previousSnapshotRef = useRef(snapshot);
  const latestSelectionRef = useRef({ selectedUnit, following });
  latestSelectionRef.current = { selectedUnit, following };

  // A unit flight cannot finish on a unit whose report became unavailable.
  useEffect(() => {
    const viewer = viewerRef.current;
    const flight = activeFlightRef.current;
    if (!viewer || !ready || flight?.kind !== "unit") return;
    if (!unitPosition(snapshot, flight.unitId)) viewer.camera.cancelFlight();
  }, [viewerRef, snapshot, ready]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !ready) return;
    if (!cameraRequest) {
      viewer.camera.cancelFlight();
      return;
    }
    viewer.camera.cancelFlight();
    activeFlightRef.current = cameraRequest;
    const finish = () => {
      if (activeFlightRef.current !== cameraRequest) return;
      activeFlightRef.current = null;
      if (cameraRequest.kind === "fit") return;
      const latest = latestSnapshot.current;
      const selection = latestSelectionRef.current;
      const current =
        cameraRequest.kind === "vehicle"
          ? selection.following
            ? latest.lastConfirmedReport.coordinates
            : null
          : selection.selectedUnit === cameraRequest.unitId
            ? unitPosition(latest, cameraRequest.unitId)
            : null;
      if (current) {
        followMovedTarget(
          viewer,
          degreePosition(cameraRequest.coordinates),
          degreePosition(current),
        );
      }
      viewer.scene.requestRender();
    };
    const cancel = () => {
      if (activeFlightRef.current === cameraRequest)
        activeFlightRef.current = null;
    };
    if (cameraRequest.kind === "fit") {
      setTilted(false);
      viewer.camera.flyTo({
        destination: fitDestination(cameraRequest.positions),
        orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 },
        duration: 0.65,
        complete: finish,
        cancel,
      });
    } else {
      viewer.camera.flyToBoundingSphere(
        new Cesium.BoundingSphere(degreePosition(cameraRequest.coordinates), 0),
        {
          offset: new Cesium.HeadingPitchRange(
            viewer.camera.heading,
            pitchForMode(tilted),
            cameraRequest.kind === "unit" ? 1300 : 1800,
          ),
          duration: 0.65,
          complete: finish,
          cancel,
        },
      );
    }
    viewer.scene.requestRender();
    // The request is a one-shot command. Reports and angle changes must not restart it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraRequest, ready]);

  useEffect(() => {
    const viewer = viewerRef.current;
    const previousSnapshot = previousSnapshotRef.current;
    previousSnapshotRef.current = snapshot;
    if (!viewer || !ready || activeFlightRef.current) return;
    if (snapshot === previousSnapshot) return;
    if (selectedUnit) {
      const previousPosition = unitPosition(previousSnapshot, selectedUnit);
      const currentPosition = unitPosition(snapshot, selectedUnit);
      if (previousPosition && currentPosition) {
        followMovedTarget(
          viewer,
          degreePosition(previousPosition),
          degreePosition(currentPosition),
        );
      }
    } else if (following) {
      followMovedTarget(
        viewer,
        degreePosition(previousSnapshot.lastConfirmedReport.coordinates),
        degreePosition(snapshot.lastConfirmedReport.coordinates),
      );
    }
  }, [viewerRef, snapshot, selectedUnit, following, ready]);
}
