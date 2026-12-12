import * as Cesium from "cesium";
import type { CoordinationSnapshot } from "@recovery-console/core/coordination";

type Segment = CoordinationSnapshot["trafficSegments"][number];
type Level = 1 | 2;

const style = (level: Level) => ({
  name: `Simulated ${level === 2 ? "slow" : "moderate"} traffic`,
  width: level === 2 ? 5 : 3,
  color: Cesium.Color.fromCssColorString(
    level === 2 ? "#f7b36f99" : "#f5d97888",
  ),
});

/**
 * Simulated congestion. Segments change level every few seconds, so existing
 * entities are restyled in place instead of rebuilding the whole layer.
 */
export class TrafficLayer {
  private viewer: Cesium.Viewer | null = null;
  private entities = new Map<string, { entity: Cesium.Entity; level: Level }>();
  private key: string | null = null;

  sync(viewer: Cesium.Viewer, segments: readonly Segment[]) {
    if (viewer !== this.viewer) {
      this.viewer = viewer;
      this.entities.clear();
      this.key = null;
    }
    const key = segments
      .map((segment) => `${segment.id}:${segment.level}`)
      .join("|");
    if (key === this.key) return;
    const visible = new Set<string>();
    for (const segment of segments) {
      if (segment.level === 0) continue;
      const level = segment.level;
      visible.add(segment.id);
      const { name, width, color } = style(level);
      const existing = this.entities.get(segment.id);
      if (existing) {
        if (existing.level !== level) {
          existing.level = level;
          existing.entity.name = name;
          existing.entity.polyline!.width = new Cesium.ConstantProperty(width);
          existing.entity.polyline!.material = new Cesium.ColorMaterialProperty(
            color,
          );
        }
        continue;
      }
      const entity = viewer.entities.add({
        id: `traffic-${segment.id}`,
        name,
        polyline: {
          positions: Cesium.Cartesian3.fromDegreesArrayHeights([
            segment.from[0],
            segment.from[1],
            4,
            segment.to[0],
            segment.to[1],
            4,
          ]),
          width,
          material: color,
        },
      });
      this.entities.set(segment.id, { entity, level });
    }
    for (const [id, existing] of this.entities) {
      if (visible.has(id)) continue;
      viewer.entities.remove(existing.entity);
      this.entities.delete(id);
    }
    this.key = key;
  }
}
