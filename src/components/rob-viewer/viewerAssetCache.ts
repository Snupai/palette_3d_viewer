import * as THREE from "three";

/**
 * Module-level cache for parsed viewer assets (gripper OBJ, robot-cell GLBs).
 *
 * The cached templates are CPU-only: they are never added to a scene, so no
 * WebGL context ever uploads them. Every viewer gets its own object tree via
 * {@link cloneWithOwnedResources}, whose geometries, materials and textures
 * are fresh three.js objects that merely share the typed arrays / image
 * sources. Disposing them releases only that viewer's GPU resources; the
 * template stays intact for the next mount.
 */
export type ViewerAssetCache<T> = {
  get(key: string, load: () => Promise<T>): Promise<T>;
  clear(): void;
};

const caches = new Set<ViewerAssetCache<unknown>>();

export function createViewerAssetCache<T>(): ViewerAssetCache<T> {
  const entries = new Map<string, Promise<T>>();
  const cache: ViewerAssetCache<T> = {
    get(key, load) {
      const cached = entries.get(key);
      if (cached) return cached;
      const pending = load();
      entries.set(key, pending);
      // A failed load must not poison later mounts.
      pending.catch(() => {
        if (entries.get(key) === pending) entries.delete(key);
      });
      return pending;
    },
    clear() {
      entries.clear();
    },
  };
  caches.add(cache as ViewerAssetCache<unknown>);
  return cache;
}

/** Drops every cached template (tests, or to free memory). */
export function clearViewerAssetCaches(): void {
  for (const cache of caches) cache.clear();
}

function abortError(message: string): DOMException {
  return new DOMException(message, "AbortError");
}

/**
 * Waits for a shared load on behalf of one caller. Aborting rejects only this
 * caller; the shared load keeps running for the cache.
 */
export function awaitWithSignal<T>(
  promise: Promise<T>,
  signal: AbortSignal | undefined,
  message: string,
): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(abortError(message));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError(message));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        if (signal.aborted) reject(abortError(message));
        else resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

type ResourceMaps = {
  geometries: Map<THREE.BufferGeometry, THREE.BufferGeometry>;
  materials: Map<THREE.Material, THREE.Material>;
  textures: Map<THREE.Texture, THREE.Texture>;
  interleaved: Map<THREE.InterleavedBuffer, THREE.InterleavedBuffer>;
};

function cloneAttribute(
  attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  maps: ResourceMaps,
): THREE.BufferAttribute | THREE.InterleavedBufferAttribute {
  if (attribute instanceof THREE.InterleavedBufferAttribute) {
    let data = maps.interleaved.get(attribute.data);
    if (!data) {
      // Same typed array, new GPU identity (WebGLAttributes keys by object).
      data = new THREE.InterleavedBuffer(
        attribute.data.array,
        attribute.data.stride,
      );
      data.setUsage(attribute.data.usage);
      maps.interleaved.set(attribute.data, data);
    }
    const clone = new THREE.InterleavedBufferAttribute(
      data,
      attribute.itemSize,
      attribute.offset,
      attribute.normalized,
    );
    clone.name = attribute.name;
    return clone;
  }
  const clone = new THREE.BufferAttribute(
    attribute.array,
    attribute.itemSize,
    attribute.normalized,
  );
  clone.name = attribute.name;
  clone.setUsage(attribute.usage);
  clone.gpuType = attribute.gpuType;
  return clone;
}

function cloneGeometry(
  source: THREE.BufferGeometry,
  maps: ResourceMaps,
): THREE.BufferGeometry {
  const existing = maps.geometries.get(source);
  if (existing) return existing;
  const geometry = new THREE.BufferGeometry();
  geometry.name = source.name;
  if (source.index) {
    geometry.setIndex(
      cloneAttribute(source.index, maps) as THREE.BufferAttribute,
    );
  }
  for (const [name, attribute] of Object.entries(source.attributes)) {
    geometry.setAttribute(name, cloneAttribute(attribute, maps));
  }
  const morphAttributes = geometry.morphAttributes as Record<
    string,
    (THREE.BufferAttribute | THREE.InterleavedBufferAttribute)[]
  >;
  for (const [name, attributes] of Object.entries(source.morphAttributes)) {
    morphAttributes[name] = attributes.map((attribute) =>
      cloneAttribute(attribute, maps),
    );
  }
  geometry.morphTargetsRelative = source.morphTargetsRelative;
  for (const group of source.groups) {
    geometry.addGroup(group.start, group.count, group.materialIndex);
  }
  geometry.setDrawRange(source.drawRange.start, source.drawRange.count);
  geometry.boundingBox = source.boundingBox?.clone() ?? null;
  geometry.boundingSphere = source.boundingSphere?.clone() ?? null;
  geometry.userData = { ...source.userData };
  maps.geometries.set(source, geometry);
  return geometry;
}

function cloneMaterial(
  source: THREE.Material,
  maps: ResourceMaps,
): THREE.Material {
  const existing = maps.materials.get(source);
  if (existing) return existing;
  const material = source.clone();
  const record = material as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(record)) {
    if (!(value instanceof THREE.Texture)) continue;
    let texture = maps.textures.get(value);
    if (!texture) {
      // Shares the image Source; three.js keeps one GPU texture per source
      // and renderer and frees it when the last owning texture is disposed.
      texture = value.clone();
      maps.textures.set(value, texture);
    }
    record[key] = texture;
  }
  maps.materials.set(source, material);
  return material;
}

/**
 * Clones an object tree so the clone owns every geometry, material and
 * texture it renders (sharing structure stays shared inside the clone).
 */
export function cloneWithOwnedResources<T extends THREE.Object3D>(
  template: T,
): T {
  const maps: ResourceMaps = {
    geometries: new Map(),
    materials: new Map(),
    textures: new Map(),
    interleaved: new Map(),
  };
  const clone = template.clone(true);
  clone.traverse((object) => {
    const renderable = object as THREE.Object3D & {
      geometry?: unknown;
      material?: unknown;
    };
    const geometry = renderable.geometry;
    if (geometry instanceof THREE.BufferGeometry) {
      renderable.geometry = cloneGeometry(
        geometry as THREE.BufferGeometry,
        maps,
      );
    }
    if (Array.isArray(renderable.material)) {
      renderable.material = (renderable.material as THREE.Material[]).map(
        (material) => cloneMaterial(material, maps),
      );
    } else if (renderable.material instanceof THREE.Material) {
      renderable.material = cloneMaterial(renderable.material, maps);
    }
  });
  return clone;
}
