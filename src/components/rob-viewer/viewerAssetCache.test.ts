import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import {
  awaitWithSignal,
  cloneWithOwnedResources,
  createViewerAssetCache,
} from "~/components/rob-viewer/viewerAssetCache";

function templateTree() {
  const texture = new THREE.Texture();
  const material = new THREE.MeshStandardMaterial({ map: texture });
  const geometry = new THREE.BoxGeometry(1, 2, 3);
  const interleaved = new THREE.InterleavedBuffer(new Float32Array(12), 6);
  geometry.setAttribute(
    "custom",
    new THREE.InterleavedBufferAttribute(interleaved, 3, 0),
  );
  const root = new THREE.Group();
  root.add(new THREE.Mesh(geometry, material));
  root.add(new THREE.Mesh(geometry, material));
  return { root, texture, material, geometry };
}

describe("viewer asset cache", () => {
  it("clones a tree that owns its resources but shares the typed arrays", () => {
    const template = templateTree();
    const disposed = vi.fn();
    template.geometry.addEventListener("dispose", disposed);
    template.material.addEventListener("dispose", disposed);
    template.texture.addEventListener("dispose", disposed);

    const clone = cloneWithOwnedResources(template.root);
    const [first, second] = clone.children as THREE.Mesh<
      THREE.BufferGeometry,
      THREE.MeshStandardMaterial
    >[];

    expect(first!.geometry).not.toBe(template.geometry);
    expect(first!.material).not.toBe(template.material);
    expect(first!.material.map).not.toBe(template.texture);
    expect(first!.material.map!.source).toBe(template.texture.source);
    // Sharing inside the template stays sharing inside the clone.
    expect(second!.geometry).toBe(first!.geometry);
    expect(second!.material).toBe(first!.material);
    expect(first!.geometry.getAttribute("position").array).toBe(
      template.geometry.getAttribute("position").array,
    );
    expect(first!.geometry.index!.array).toBe(template.geometry.index!.array);
    const custom = first!.geometry.getAttribute(
      "custom",
    ) as THREE.InterleavedBufferAttribute;
    expect(custom.data).not.toBe(
      (
        template.geometry.getAttribute(
          "custom",
        ) as THREE.InterleavedBufferAttribute
      ).data,
    );
    expect(custom.data.array).toBe(
      (
        template.geometry.getAttribute(
          "custom",
        ) as THREE.InterleavedBufferAttribute
      ).data.array,
    );

    first!.geometry.dispose();
    first!.material.dispose();
    first!.material.map!.dispose();
    expect(disposed).not.toHaveBeenCalled();
  });

  it("shares one load per key and retries after a failure", async () => {
    const cache = createViewerAssetCache<string>();
    const load = vi.fn(() => Promise.resolve("model"));
    await expect(cache.get("a", load)).resolves.toBe("model");
    await expect(cache.get("a", load)).resolves.toBe("model");
    expect(load).toHaveBeenCalledTimes(1);

    const failing = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce("second");
    await expect(cache.get("b", failing)).rejects.toThrow("offline");
    await expect(cache.get("b", failing)).resolves.toBe("second");
    expect(failing).toHaveBeenCalledTimes(2);
  });

  it("rejects only the aborted caller of a shared load", async () => {
    let resolveShared!: (value: string) => void;
    const shared = new Promise<string>((resolve) => {
      resolveShared = resolve;
    });
    const controller = new AbortController();
    const aborted = awaitWithSignal(shared, controller.signal, "aborted");
    const other = awaitWithSignal(
      shared,
      new AbortController().signal,
      "aborted",
    );

    controller.abort();
    resolveShared("model");

    await expect(aborted).rejects.toMatchObject({ name: "AbortError" });
    await expect(other).resolves.toBe("model");
  });
});
