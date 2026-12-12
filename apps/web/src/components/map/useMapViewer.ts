import { useEffect, useRef, useState, type RefObject } from "react";
import * as Cesium from "cesium";
import type { CoordinationSnapshot } from "@recovery-console/core/coordination";
import { validUnitPosition } from "@recovery-console/core/unitPosition";
import { VEHICLE_ENTITY_ID, type MarkerLayer } from "./markers";
import { fitDestination, imageryCredit } from "./style";

type DebugMapElement = HTMLDivElement & { __recoveryViewer?: Cesium.Viewer };

export type MapPickHandlers = {
  onSelectUnit: (unitId: string) => void;
  onFollow: () => void;
};

/**
 * Creates one Cesium viewer in `host` for the component's lifetime: camera
 * limits, attribution, marker picking, and heading-arrow updates. Incident
 * state is only read through refs; the viewer never owns it.
 */
export function useMapViewer({
  host,
  markers,
  latestSnapshot,
  pickHandlers,
  onUnavailable,
}: {
  host: RefObject<HTMLDivElement | null>;
  markers: MarkerLayer;
  latestSnapshot: RefObject<CoordinationSnapshot>;
  pickHandlers: RefObject<MapPickHandlers>;
  onUnavailable: () => void;
}) {
  const viewerRef = useRef<Cesium.Viewer | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!host.current) return;
    const hostElement = host.current as DebugMapElement;
    let viewer: Cesium.Viewer;
    let removeDirectionListener = () => {};
    try {
      Cesium.Ion.defaultAccessToken = "";
      viewer = new Cesium.Viewer(hostElement, {
        baseLayer: false,
        terrainProvider: new Cesium.EllipsoidTerrainProvider(),
        animation: false,
        timeline: false,
        baseLayerPicker: false,
        geocoder: false,
        homeButton: false,
        sceneModePicker: false,
        navigationHelpButton: false,
        fullscreenButton: false,
        infoBox: false,
        selectionIndicator: false,
        skyBox: false,
        skyAtmosphere: false,
        requestRenderMode: true,
        maximumRenderTimeChange: Infinity,
      });
      viewerRef.current = viewer;
      const initial = latestSnapshot.current;
      viewer.camera.setView({
        destination: fitDestination([
          initial.lastConfirmedReport.coordinates,
          ...initial.units.flatMap((unit) => {
            const coordinates = validUnitPosition(unit);
            return coordinates ? [coordinates] : [];
          }),
        ]),
        orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 },
      });
      viewer.scene.backgroundColor = Cesium.Color.fromCssColorString("#162230");
      viewer.scene.globe.baseColor = Cesium.Color.fromCssColorString("#223247");
      viewer.scene.globe.enableLighting = false;
      const controller = viewer.scene.screenSpaceCameraController;
      controller.minimumZoomDistance = 150;
      controller.maximumZoomDistance = 20000;
      controller.inertiaSpin = 0;
      controller.inertiaTranslate = 0;
      controller.inertiaZoom = 0;
      viewer.creditDisplay.addStaticCredit(
        imageryCredit(
          'Road graph © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a> (ODbL) · traffic and movement simulated',
        ),
      );
      viewer.creditDisplay.addStaticCredit(
        imageryCredit(
          'Mapped building footprints © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a> (ODbL) · incomplete coverage',
        ),
      );
      markers.attach(viewer);
      viewer.screenSpaceEventHandler.setInputAction(
        (click: Cesium.ScreenSpaceEventHandler.PositionedEvent) => {
          const picked = viewer.scene.pick(click.position);
          const id = (picked?.id as Cesium.Entity | undefined)?.id;
          if (id && markers.isUnit(id)) pickHandlers.current.onSelectUnit(id);
          if (id === VEHICLE_ENTITY_ID) pickHandlers.current.onFollow();
        },
        Cesium.ScreenSpaceEventType.LEFT_CLICK,
      );
      // Viewer otherwise tracks or zooms to a picked entity on double click.
      // Marker selection and focus belong to our single-click handler instead.
      viewer.screenSpaceEventHandler.removeInputAction(
        Cesium.ScreenSpaceEventType.LEFT_DOUBLE_CLICK,
      );
      for (const gesture of [
        Cesium.ScreenSpaceEventType.LEFT_DOWN,
        Cesium.ScreenSpaceEventType.RIGHT_DOWN,
        Cesium.ScreenSpaceEventType.MIDDLE_DOWN,
        Cesium.ScreenSpaceEventType.WHEEL,
        Cesium.ScreenSpaceEventType.PINCH_START,
      ]) {
        viewer.screenSpaceEventHandler.setInputAction(
          () => viewer.camera.cancelFlight(),
          gesture,
        );
      }
      removeDirectionListener = viewer.scene.preRender.addEventListener(() =>
        markers.updateHeadings(latestSnapshot.current),
      );
      if (import.meta.env.DEV) hostElement.__recoveryViewer = viewer;
      setReady(true);
    } catch (error) {
      console.error("Map unavailable", error);
      onUnavailable();
      return;
    }
    return () => {
      removeDirectionListener();
      delete hostElement.__recoveryViewer;
      viewer.destroy();
      viewerRef.current = null;
      setReady(false);
    };
    // The viewer is created once; later props are read through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const viewer = viewerRef.current;
    const element = host.current;
    if (!viewer || !element || !ready) return;
    const resize = () => {
      if (viewer.isDestroyed()) return;
      viewer.resize();
      viewer.scene.requestRender();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    resize();
    return () => observer.disconnect();
  }, [host, ready]);

  return { viewerRef, ready };
}
