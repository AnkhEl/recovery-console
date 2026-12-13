import { useEffect, useRef, useState } from "react";
import type { CoordinationSnapshot } from "@recovery-console/core/coordination";
import type { ProposalRoute } from "@recovery-console/core/coordinatedProposal";
import { validUnitPosition } from "@recovery-console/core/unitPosition";
import { changeViewAngle } from "./map/camera";
import { EntityLayer } from "./map/entityLayer";
import {
  confirmedReportLayer,
  footprintLayer,
  inferredPathLayer,
  mobileObservationLayer,
  observationLayer,
  plannedRouteLayer,
  proposedRouteLayer,
} from "./map/layers";
import { MapLegend } from "./map/MapLegend";
import { MapOverlays } from "./map/MapOverlays";
import { MarkerLayer } from "./map/markers";
import { SchematicMap } from "./map/SchematicMap";
import { degreePosition } from "./map/style";
import { TrafficLayer } from "./map/trafficLayer";
import { useBaseImagery, type MapStatus } from "./map/useBaseImagery";
import { useMapCamera, type CameraRequest } from "./map/useMapCamera";
import { useMapViewer, type MapPickHandlers } from "./map/useMapViewer";

export type { CameraRequest };

type Props = {
  snapshot: CoordinationSnapshot;
  proposedRoutes: readonly ProposalRoute[];
  selectedUnit: string | null;
  following: boolean;
  fullPageMap: boolean;
  onToggleFullPageMap: () => void;
  cameraRequest: CameraRequest | null;
  onSelectUnit: (id: string) => void;
  onFollow: () => void;
  onFit: () => void;
};

/** One viewer's layers, in draw order. Created once per map component. */
const createLayers = () => ({
  markers: new MarkerLayer(),
  inferredPaths: new EntityLayer(inferredPathLayer),
  plannedRoutes: new EntityLayer(plannedRouteLayer),
  proposedRoutes: new EntityLayer(proposedRouteLayer),
  observations: new EntityLayer(observationLayer),
  mobileObservations: new EntityLayer(mobileObservationLayer),
  traffic: new TrafficLayer(),
  confirmedReports: new EntityLayer(confirmedReportLayer),
  footprints: new EntityLayer(footprintLayer),
});

/**
 * Incident map. Draws the snapshot it is given and owns only viewer, imagery,
 * camera and rendering state; all incident and replay state stays in App.
 */
export function CesiumMap({
  snapshot,
  proposedRoutes,
  selectedUnit,
  following,
  fullPageMap,
  onToggleFullPageMap,
  cameraRequest,
  onSelectUnit,
  onFollow,
  onFit,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [layers] = useState(createLayers);
  const [mapStatus, setMapStatus] = useState<MapStatus>("loading"),
    [street, setStreet] = useState(true),
    [tilted, setTilted] = useState(false),
    [labels, setLabels] = useState(true),
    [footprintsVisible, setFootprintsVisible] = useState(
      snapshot.sightLineFixture !== "none",
    ),
    [message, setMessage] = useState("");
  const latestSnapshot = useRef(snapshot);
  latestSnapshot.current = snapshot;
  const preRender = useRef(() =>
    layers.markers.updateHeadings(latestSnapshot.current),
  );
  const pickHandlers = useRef<MapPickHandlers>({ onSelectUnit, onFollow });
  pickHandlers.current = { onSelectUnit, onFollow };

  const { viewerRef, ready } = useMapViewer({
    host,
    markers: layers.markers,
    initialFocus: () => [
      latestSnapshot.current.lastConfirmedReport.coordinates,
      ...latestSnapshot.current.units.flatMap((unit) => {
        const coordinates = validUnitPosition(unit);
        return coordinates ? [coordinates] : [];
      }),
    ],
    credits: [
      'Road graph © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a> (ODbL) · traffic and movement simulated',
      'Mapped building footprints © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a> (ODbL) · incomplete coverage',
    ],
    onPreRender: preRender,
    pickHandlers,
    onUnavailable: () => {
      setMapStatus("failed");
      setMessage("Map engine unavailable. The diagram is illustrative.");
    },
  });
  useBaseImagery({
    viewerRef,
    ready,
    street,
    labels,
    setMapStatus,
    setMessage,
  });

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !ready) return;
    layers.footprints.sync(viewer, {
      visible: footprintsVisible,
      footprints: snapshot.sightLineFootprints,
      observerPoints: snapshot.sightLineObserverPoints,
    });
    viewer.scene.requestRender();
  }, [
    viewerRef,
    layers,
    ready,
    footprintsVisible,
    snapshot.sightLineFootprints,
    snapshot.sightLineObserverPoints,
  ]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !ready) return;
    layers.markers.sync(snapshot, selectedUnit);
    layers.inferredPaths.sync(viewer, snapshot);
    layers.plannedRoutes.sync(viewer, snapshot);
    layers.proposedRoutes.sync(viewer, proposedRoutes);
    layers.observations.sync(viewer, snapshot);
    layers.mobileObservations.sync(viewer, snapshot);
    layers.traffic.sync(viewer, snapshot.trafficSegments);
    layers.confirmedReports.sync(viewer, snapshot);
    viewer.scene.requestRender();
  }, [viewerRef, layers, snapshot, proposedRoutes, selectedUnit, ready]);

  useMapCamera({
    viewerRef,
    ready,
    snapshot,
    latestSnapshot,
    selectedUnit,
    following,
    cameraRequest,
    tilted,
    setTilted,
  });

  return (
    <section
      className={`map-panel${fullPageMap ? " full-page-map" : ""}`}
      aria-label="Incident map"
    >
      <div
        ref={host}
        id="globe"
        aria-label={`${street ? "Street" : "Aerial"} map of the simulated incident`}
      />
      {mapStatus !== "ready" && (
        <SchematicMap
          snapshot={snapshot}
          proposedRoutes={proposedRoutes}
          footprintsVisible={footprintsVisible}
          mapStatus={mapStatus}
          street={street}
        />
      )}
      <div className="map-top">
        <div className="map-location">
          <span className="map-kicker">INCIDENT AREA</span>
          <strong>
            Sandton <span>/ Johannesburg</span>
          </strong>
        </div>
        <span className="map-mode">
          {mapStatus === "ready"
            ? street
              ? "STREET MAP"
              : "AERIAL MAP"
            : mapStatus === "loading"
              ? "LOADING MAP"
              : "ROAD GRAPH VIEW"}
        </span>
      </div>
      <button
        className="map-full-page-button"
        aria-label={fullPageMap ? "Exit full-page map" : "Full-page map"}
        aria-pressed={fullPageMap}
        onClick={onToggleFullPageMap}
      >
        {fullPageMap ? "⤡" : "⤢"}{" "}
        <span className="full-label">
          {fullPageMap ? "Exit full-page map" : "Full-page map"}
        </span>
        <span className="short-label" aria-hidden="true">
          {fullPageMap ? "Exit map" : "Full map"}
        </span>
      </button>
      <div className="map-toolbar" aria-label="Map controls">
        <button
          aria-label="Fit all map markers"
          onClick={onFit}
          disabled={mapStatus !== "ready"}
        >
          ⊞ <span>Fit all</span>
        </button>
        <button
          aria-label={tilted ? "Top-down map view" : "Tilt map view"}
          aria-pressed={tilted}
          disabled={mapStatus !== "ready"}
          onClick={() => {
            const viewer = viewerRef.current;
            if (!viewer) return;

            const unit = snapshot.units.find(
              (candidate) => candidate.unitId === selectedUnit,
            );
            const unitPosition = unit && validUnitPosition(unit);
            const fallback = unitPosition
              ? degreePosition(unitPosition)
              : following
                ? degreePosition(snapshot.lastConfirmedReport.coordinates)
                : undefined;
            const nextTilted = !tilted;
            if (changeViewAngle(viewer, nextTilted, fallback)) {
              setTilted(nextTilted);
            }
          }}
        >
          ◈ <span>{tilted ? "Top-down" : "Tilt view"}</span>
        </button>
        <button
          aria-label={street ? "Aerial map" : "Street map"}
          onClick={() => setStreet((v) => !v)}
        >
          ▧ <span>{street ? "Aerial map" : "Street map"}</span>
        </button>
        <button
          aria-label="Road labels"
          aria-pressed={labels}
          disabled={street}
          onClick={() => setLabels((v) => !v)}
        >
          Aa <span>Road labels</span>
        </button>
        <button
          aria-label="Mapped building footprints"
          aria-pressed={footprintsVisible}
          onClick={() => setFootprintsVisible((visible) => !visible)}
        >
          ▰ <span>Mapped footprints</span>
        </button>
      </div>
      <MapOverlays snapshot={snapshot} />
      {mapStatus === "ready" && (
        <MapLegend
          showProposals={proposedRoutes.length > 0}
          footprintsVisible={footprintsVisible}
          setMessage={setMessage}
        />
      )}
      {message && (
        <div
          className="map-message"
          role="status"
          onClick={() => setMessage("")}
        >
          {message}
        </div>
      )}
    </section>
  );
}
