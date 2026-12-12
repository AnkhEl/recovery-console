import type * as Cesium from "cesium";

/**
 * How one group of map entities is derived from its input. `key` must change
 * whenever the drawn result would change; `build` returns the entities in draw
 * order. Keep both free of side effects.
 */
export type EntityLayerSpec<T> = {
  key: (input: T) => string;
  build: (input: T) => Cesium.Entity.ConstructorOptions[];
};

/**
 * Owns the entities of one layer in one viewer. `sync` rebuilds them only when
 * the layer key changes. A new viewer (for example after React's development
 * remount) starts from an empty layer, so stale entities are never assumed.
 */
export class EntityLayer<T> {
  private viewer: Cesium.Viewer | null = null;
  private entities: Cesium.Entity[] = [];
  private key: string | null = null;

  constructor(private readonly spec: EntityLayerSpec<T>) {}

  /** Returns true when the layer was rebuilt. */
  sync(viewer: Cesium.Viewer, input: T): boolean {
    if (viewer !== this.viewer) {
      this.viewer = viewer;
      this.entities = [];
      this.key = null;
    }
    const key = this.spec.key(input);
    if (key === this.key) return false;
    this.entities.forEach((entity) => viewer.entities.remove(entity));
    this.entities = this.spec
      .build(input)
      .map((options) => viewer.entities.add(options));
    this.key = key;
    return true;
  }
}
