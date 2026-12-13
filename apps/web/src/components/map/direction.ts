import * as Cesium from "cesium";
import type { Coordinates } from "@recovery-console/core/model";

export const directionArrowImage = (color: string) =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><path d="M20 1 27 13 20 10 13 13Z" fill="${color}" stroke="#102034" stroke-width="1.4" stroke-linejoin="round"/></svg>`,
  )}`;

// Project a local heading into the current camera view. This keeps the arrow
// aligned with the reported bearing through camera rotation and tilt.
export function screenDirectionRotation(
  viewer: Cesium.Viewer,
  coordinates: Coordinates,
  headingDegrees: number,
): number | null {
  if (!Number.isFinite(headingDegrees)) return null;
  const origin = Cesium.Cartesian3.fromDegrees(...coordinates, 8);
  const transform = Cesium.Transforms.eastNorthUpToFixedFrame(origin);
  const radians = Cesium.Math.toRadians(headingDegrees);
  const forward = Cesium.Matrix4.multiplyByPoint(
    transform,
    new Cesium.Cartesian3(100 * Math.sin(radians), 100 * Math.cos(radians), 0),
    new Cesium.Cartesian3(),
  );
  const from = viewer.scene.cartesianToCanvasCoordinates(origin);
  const to = viewer.scene.cartesianToCanvasCoordinates(forward);
  if (!from || !to) return null;
  const east = to.x - from.x;
  const north = from.y - to.y;
  if (Math.hypot(east, north) < 1) return null;
  return -Math.atan2(east, north);
}

/** Turn a shown marker's heading arrow to its reported bearing on screen. */
export function alignHeadingArrow(
  viewer: Cesium.Viewer,
  entity: Cesium.Entity | null | undefined,
  coordinates: Coordinates,
  headingDegrees: number,
) {
  if (!entity?.show || !entity.billboard?.show?.getValue()) return;
  const angle = screenDirectionRotation(viewer, coordinates, headingDegrees);
  if (angle === null) return;
  const previous = entity.billboard.rotation?.getValue(
    viewer.clock.currentTime,
  );
  if (
    previous === undefined ||
    Math.abs(
      Math.atan2(Math.sin(angle - previous), Math.cos(angle - previous)),
    ) > 0.01
  )
    entity.billboard.rotation = new Cesium.ConstantProperty(angle);
}
