import * as Cesium from "cesium";
import type { Coordinates } from "@recovery-console/core/model";
import { directionArrowImage } from "./direction";

export const degreePosition = (p: readonly [number, number], height = 8) =>
  Cesium.Cartesian3.fromDegrees(p[0], p[1], height);

/** Cesium positions for a road line drawn `height` metres above the ground. */
export const linePositions = (
  coordinates: readonly Coordinates[],
  height: number,
) =>
  Cesium.Cartesian3.fromDegreesArrayHeights(
    coordinates.flatMap((point) => [point[0], point[1], height]),
  );

/**
 * Line positions Cesium draws at once, in the frame they are added. Constant
 * positions are instead built in a background worker, which on a slow device
 * may not finish before a live layer replaces the line again, so it never
 * appears. Use for layers rebuilt as reports arrive.
 */
export const immediateLinePositions = (
  coordinates: readonly Coordinates[],
  height: number,
) => {
  const positions = linePositions(coordinates, height);
  return new Cesium.CallbackProperty(() => positions, false);
};

/** Distinct colour per unconfirmed plan route; shared by Cesium and the diagram. */
export const previewRouteColor = (index: number) =>
  `hsl(${Math.round((42 + index * 137.508) % 360)}, 82%, 70%)`;

export const imageryCredit = (html: string) => new Cesium.Credit(html, true);

export const fitDestination = (positions: Coordinates[]) =>
  Cesium.Rectangle.fromDegrees(
    Math.min(...positions.map((point) => point[0])) - 0.006,
    Math.min(...positions.map((point) => point[1])) - 0.005,
    Math.max(...positions.map((point) => point[0])) + 0.006,
    Math.max(...positions.map((point) => point[1])) + 0.005,
  );

/** Text label with a dark background, as used by map annotations. */
export const annotationLabel = (
  text: string,
  background: string,
  offsetY: number,
  extra: Partial<Cesium.LabelGraphics.ConstructorOptions> = {},
): Cesium.LabelGraphics.ConstructorOptions => ({
  text,
  font: "600 12px sans-serif",
  fillColor: Cesium.Color.WHITE,
  showBackground: true,
  backgroundColor: Cesium.Color.fromCssColorString(background),
  pixelOffset: new Cesium.Cartesian2(0, offsetY),
  ...extra,
});

/** Vehicle or unit marker: heading arrow, position point, and name label. */
export const marker = (color: string, label: string) => ({
  billboard: {
    image: directionArrowImage(color),
    width: 40,
    height: 40,
    rotation: 0,
    horizontalOrigin: Cesium.HorizontalOrigin.CENTER,
    verticalOrigin: Cesium.VerticalOrigin.CENTER,
    disableDepthTestDistance: Infinity,
  },
  point: {
    pixelSize: 15,
    color: Cesium.Color.fromCssColorString(color),
    outlineColor: Cesium.Color.fromCssColorString("#0c1421"),
    outlineWidth: 3,
    disableDepthTestDistance: Infinity,
  },
  label: {
    text: label,
    font: "600 14px sans-serif",
    fillColor: Cesium.Color.WHITE,
    showBackground: true,
    backgroundColor: Cesium.Color.fromCssColorString("#102034ee"),
    backgroundPadding: new Cesium.Cartesian2(9, 6),
    pixelOffset: new Cesium.Cartesian2(0, -34),
    verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
    disableDepthTestDistance: Infinity,
  },
});
