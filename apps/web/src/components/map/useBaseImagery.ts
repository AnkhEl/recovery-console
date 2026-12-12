import { useEffect, useRef, type RefObject } from "react";
import * as Cesium from "cesium";
import { observeUsableImagery } from "./imageryReady";
import { imageryCredit } from "./style";

export type MapStatus = "loading" | "ready" | "failed";

const streetTiles = () =>
  new Cesium.UrlTemplateImageryProvider({
    url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    maximumLevel: 19,
    credit: imageryCredit(
      '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a> (ODbL)',
    ),
  });
const aerialTiles = () =>
  new Cesium.UrlTemplateImageryProvider({
    url: "https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    maximumLevel: 19,
    credit: imageryCredit(
      "Imagery © Esri, Maxar, Earthstar Geographics, and the GIS User Community",
    ),
  });
const roadLabelTiles = () =>
  new Cesium.UrlTemplateImageryProvider({
    url: "https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}",
    maximumLevel: 19,
    credit: imageryCredit("Road labels © Esri"),
  });

/**
 * Loads the street or aerial basemap (plus optional aerial road labels) and
 * reports "ready" only once usable tiles for the current view have loaded.
 * Three tile errors or 30 seconds without usable imagery report "failed",
 * and the caller shows the labelled road-graph diagram instead.
 */
export function useBaseImagery({
  viewerRef,
  ready,
  street,
  labels,
  setMapStatus,
  setMessage,
}: {
  viewerRef: RefObject<Cesium.Viewer | null>;
  ready: boolean;
  street: boolean;
  labels: boolean;
  setMapStatus: (status: MapStatus) => void;
  setMessage: (message: string) => void;
}) {
  const labelsRef = useRef<Cesium.ImageryLayer | null>(null);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !ready) return;
    viewer.imageryLayers.removeAll();
    viewer.scene.requestRenderMode = false;
    setMapStatus("loading");
    setMessage("");
    const base = street ? streetTiles() : aerialTiles();
    let active = true;
    let stopObserving = () => {};
    const settle = (status: "ready" | "failed") => {
      if (!active) return;
      active = false;
      stopObserving();
      viewer.scene.requestRenderMode = true;
      setMapStatus(status);
      if (status === "ready") {
        setMessage("");
        viewer.scene.requestRender();
      } else {
        setMessage(
          `${street ? "Street" : "Aerial"} map tiles unavailable. The diagram is illustrative. ${street ? "Choose Aerial map to try satellite imagery." : "Choose Street map to try the street view."}`,
        );
      }
    };
    let failures = 0;
    const removeErrorListener = base.errorEvent.addEventListener(() => {
      if (!active) return;
      failures++;
      if (failures >= 3) settle("failed");
    });
    stopObserving = observeUsableImagery(viewer, base, () => settle("ready"));
    const deadline = setTimeout(() => settle("failed"), 30000);
    viewer.imageryLayers.addImageryProvider(base);
    if (!street) {
      const provider = roadLabelTiles();
      provider.errorEvent.addEventListener(() => {
        if (active && !street)
          setMessage(
            "Road labels unavailable. Street map includes road names.",
          );
      });
      labelsRef.current = viewer.imageryLayers.addImageryProvider(provider);
      labelsRef.current.show = labels;
    } else labelsRef.current = null;
    viewer.scene.requestRender();
    return () => {
      active = false;
      clearTimeout(deadline);
      stopObserving();
      removeErrorListener();
    };
    // Label visibility is applied by the effect below without reloading tiles.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, street]);

  useEffect(() => {
    if (labelsRef.current) labelsRef.current.show = labels;
    viewerRef.current?.scene.requestRender();
  }, [labels, viewerRef]);
}
