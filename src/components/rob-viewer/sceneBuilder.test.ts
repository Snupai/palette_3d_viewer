import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import { BUNDLED_ROBOT_CELL_SIMULATION_CALIBRATION } from "~/components/rob-viewer/bundledRobotCell";
import { buildViewerScene } from "~/components/rob-viewer/sceneBuilder";
import type { Box, PalletData } from "~/domain/palletTypes";

function box(
  blueNumber: number,
  x: number,
  y: number,
  rotation: Box["rotation"] = 0,
): Box {
  return {
    blueNumber,
    blueLine: null,
    rotation,
    rect: { width: 200, length: 300, x, y },
    height: 100,
    placeX: x,
    placeY: y,
    numPackages: 1,
  };
}

function palletData(): PalletData {
  return {
    layers: [
      {
        unique_layer_id: 1,
        zwischenlage: 1,
        boxes: [box(1, 200, 200), box(1, 500, 200)],
      },
      {
        unique_layer_id: 2,
        zwischenlage: 0,
        boxes: [box(2, 300, 300, 90)],
      },
    ],
    uniqueLayers: {},
    layer_count: 2,
    total_boxes: 3,
    package: { width: 200, length: 300, height: 100 },
    pallet: { width: 1200, length: 800, height: 144 },
    inputDirection: 0,
    trailingZwischenlage: 1,
  };
}

describe("viewer scene builder", () => {
  it("builds combined layer geometry with stable pick ranges and Z values", () => {
    const scene = new THREE.Scene();
    const built = buildViewerScene(scene, palletData());

    expect(scene.children).toContain(built.root);
    expect(built.layerRenders).toHaveLength(2);
    expect(built.pickEntries).toHaveLength(3);
    expect(built.interlayerRenders).toHaveLength(2);
    expect(built.bounds?.isEmpty()).toBe(false);

    expect(built.pickEntries.map((entry) => entry.firstFace)).toEqual([
      0, 12, 0,
    ]);
    expect(built.pickEntries.map((entry) => entry.faceCount)).toEqual([
      12, 12, 12,
    ]);
    expect(built.pickEntries.map((entry) => entry.zBottom)).toEqual([
      3, 3, 103,
    ]);
    expect(built.pickEntries.map((entry) => entry.placeZ)).toEqual([
      103, 103, 203,
    ]);
    expect(built.pickEntries.map((entry) => entry.zwischenlage)).toEqual([
      0, 0, 1,
    ]);

    const bottomGeometry = built.layerRenders[0]!.solidMesh.geometry;
    expect(bottomGeometry.index?.count).toBe(72);
    expect(bottomGeometry.getAttribute("color").count).toBe(48);

    expect(built.interlayerRenders[0]).toMatchObject({
      layerNum: 0,
      isAboveLayer: false,
    });
    expect(built.interlayerRenders[1]).toMatchObject({
      layerNum: 1,
      isAboveLayer: true,
    });

    built.dispose();
  });

  it("updates stable simulation package groups and hides incomplete merged layers", () => {
    const scene = new THREE.Scene();
    const built = buildViewerScene(scene, palletData());

    built.setSimulationState({
      packages: [
        {
          placementId: "package-a",
          phase: "attached",
          pose: {
            positionMm: { x: 10, y: 20, z: 300 },
            yawDeg: 90,
          },
        },
        {
          placementId: "package-b",
          phase: "placed",
          pose: {
            positionMm: { x: 100, y: 200, z: 50 },
            yawDeg: 0,
          },
        },
      ],
      completedPackageLayerIndexes: [],
    });

    const packageA = built.root.getObjectByName(
      "simulation-package:package-a",
    )!;
    const packageB = built.root.getObjectByName(
      "simulation-package:package-b",
    )!;
    expect(
      built.layerRenders.every(({ solidMesh }) => !solidMesh.visible),
    ).toBe(true);
    expect(
      built.layerRenders.every(({ solidEdges }) => !solidEdges.visible),
    ).toBe(true);
    expect(packageA.visible).toBe(true);
    expect(packageA.position.toArray()).toEqual([10, 20, 300]);
    expect(packageA.rotation.z).toBeCloseTo(Math.PI / 2);
    expect(packageA.userData.phase).toBe("attached");

    built.setSimulationState({
      packages: [
        {
          placementId: "package-a",
          phase: "placed",
          pose: {
            positionMm: { x: 30, y: 40, z: 150 },
            yawDeg: 180,
          },
        },
      ],
      completedPackageLayerIndexes: [0],
    });

    expect(built.root.getObjectByName("simulation-package:package-a")).toBe(
      packageA,
    );
    expect(packageA.position.toArray()).toEqual([30, 40, 150]);
    expect(packageA.rotation.z).toBeCloseTo(Math.PI);
    expect(packageA.userData.phase).toBe("placed");
    expect(packageB.visible).toBe(false);
    expect(built.root.getObjectByName("simulation-package:package-b")).toBe(
      undefined,
    );

    built.setSimulationState(null);
    expect(packageA.visible).toBe(false);
    expect(packageB.visible).toBe(false);

    built.dispose();
  });

  it("draws completed layers as one merged mesh and only the open layer per package", () => {
    const scene = new THREE.Scene();
    const built = buildViewerScene(scene, palletData());
    const placed = (placementId: string, x: number, z: number) => ({
      placementId,
      phase: "placed" as const,
      pose: { positionMm: { x, y: 200, z }, yawDeg: 0 },
    });
    const simulationRoot = built.root.getObjectByName("simulation-packages")!;
    const shownPackages = () =>
      simulationRoot.children
        .filter((child) => child.visible)
        .map((child) => child.name);
    const layerVisibility = () =>
      built.layerRenders.map(({ solidMesh, solidEdges }) => [
        solidMesh.visible,
        solidEdges.visible,
      ]);

    // Layer 1 in progress: one placed package and one on the gripper.
    built.setSimulationState({
      packages: [
        placed("l1-a", 200, 53),
        {
          placementId: "l1-b",
          phase: "attached",
          pose: { positionMm: { x: 500, y: 200, z: 400 }, yawDeg: 0 },
        },
      ],
      completedPackageLayerIndexes: [],
    });
    expect(shownPackages()).toEqual([
      "simulation-package:l1-a",
      "simulation-package:l1-b",
    ]);
    expect(layerVisibility()).toEqual([
      [false, false],
      [false, false],
    ]);

    // Layer 1 complete, layer 2 in progress.
    built.setSimulationState({
      packages: [
        placed("l1-a", 200, 53),
        placed("l1-b", 500, 53),
        placed("l2-a", 300, 153),
      ],
      completedPackageLayerIndexes: [0],
    });
    expect(shownPackages()).toEqual(["simulation-package:l2-a"]);
    expect(simulationRoot.children).toHaveLength(1);
    expect(layerVisibility()).toEqual([
      [true, true],
      [false, false],
    ]);

    // Seeking back into layer 1 restores the individual packages.
    built.setSimulationState({
      packages: [placed("l1-a", 200, 53)],
      completedPackageLayerIndexes: [],
    });
    expect(shownPackages()).toEqual(["simulation-package:l1-a"]);
    expect(layerVisibility()).toEqual([
      [false, false],
      [false, false],
    ]);

    // Full stack: two merged meshes, no individual packages.
    built.setSimulationState({
      packages: [
        placed("l1-a", 200, 53),
        placed("l1-b", 500, 53),
        placed("l2-a", 300, 153),
      ],
      completedPackageLayerIndexes: [0, 1],
    });
    expect(simulationRoot.children).toHaveLength(0);
    expect(layerVisibility()).toEqual([
      [true, true],
      [true, true],
    ]);

    built.setSimulationState(null);
    expect(simulationRoot.children).toHaveLength(0);
    built.dispose();
  });

  it("renders world-space packages on the confirmed calibrated pallet pose", () => {
    const scene = new THREE.Scene();
    const palletPose = BUNDLED_ROBOT_CELL_SIMULATION_CALIBRATION.palletPose;
    const built = buildViewerScene(scene, palletData(), { palletPose });

    expect(built.root.position.toArray()).toEqual([789, -5, 0]);
    expect(built.root.rotation.z).toBeCloseTo(Math.PI / 2);
    expect(built.bounds?.min.x).toBeCloseTo(-11);
    expect(built.bounds?.max.y).toBeCloseTo(1_195);

    built.setSimulationState({
      packages: [
        {
          placementId: "calibrated-package",
          phase: "placed",
          pose: {
            positionMm: { x: 769, y: 5, z: 300 },
            yawDeg: 90,
          },
        },
      ],
      completedPackageLayerIndexes: [],
    });

    const packageGroup = built.root.getObjectByName(
      "simulation-package:calibrated-package",
    )!;
    expect(packageGroup.position.toArray()).toEqual([10, 20, 300]);
    expect(packageGroup.rotation.z).toBeCloseTo(0);
    const worldPosition = packageGroup.getWorldPosition(new THREE.Vector3());
    expect(worldPosition.x).toBeCloseTo(769);
    expect(worldPosition.y).toBeCloseTo(5);
    expect(worldPosition.z).toBeCloseTo(300);

    built.dispose();
  });

  it("reveals each upper interlayer only after its lower package layer is complete", () => {
    const scene = new THREE.Scene();
    const data = palletData();
    data.layers[1]!.zwischenlage = 1;
    const built = buildViewerScene(scene, data);
    const [baseSheet, betweenSheet, deckSheet] = built.interlayerRenders;

    built.setSimulationState({
      packages: [],
      completedPackageLayerIndexes: [],
    });
    expect(baseSheet?.mesh.visible).toBe(true);
    expect(betweenSheet?.mesh.visible).toBe(false);
    expect(deckSheet?.mesh.visible).toBe(false);

    built.setSimulationState({
      packages: [],
      completedPackageLayerIndexes: [0],
    });
    expect(baseSheet?.mesh.visible).toBe(true);
    expect(betweenSheet?.mesh.visible).toBe(true);
    expect(deckSheet?.mesh.visible).toBe(false);

    built.setSimulationState({
      packages: [],
      completedPackageLayerIndexes: [0, 1],
    });
    expect(betweenSheet?.mesh.visible).toBe(true);
    expect(deckSheet?.mesh.visible).toBe(true);

    built.setSimulationState({
      packages: [],
      completedPackageLayerIndexes: [],
    });
    expect(betweenSheet?.mesh.visible).toBe(false);
    expect(deckSheet?.mesh.visible).toBe(false);

    built.dispose();
  });

  it("reports the Zwischenlage directly above each package layer", () => {
    const scene = new THREE.Scene();
    const data = palletData();
    data.layers[1]!.zwischenlage = 1;
    data.trailingZwischenlage = 0;

    const built = buildViewerScene(scene, data);

    expect(built.pickEntries.map((entry) => entry.zwischenlage)).toEqual([
      1, 1, 0,
    ]);

    built.dispose();
  });

  it("renders exact variable base, interlayer, and deck thicknesses", () => {
    const scene = new THREE.Scene();
    const data = palletData();
    data.layers[0]!.interlayerThicknessesMm = [5];
    data.layers[1]!.zwischenlage = 1;
    data.layers[1]!.interlayerThicknessesMm = [7];
    data.trailingInterlayerThicknessesMm = [11];

    const built = buildViewerScene(scene, data);

    expect(
      built.pickEntries.map(({ zBottom, placeZ }) => [zBottom, placeZ]),
    ).toEqual([
      [5, 105],
      [5, 105],
      [112, 212],
    ]);
    expect(
      built.interlayerRenders.map(
        ({ mesh }) => (mesh.geometry as THREE.BoxGeometry).parameters.depth,
      ),
    ).toEqual([5, 7, 11]);

    built.dispose();
  });

  it("uses variable pallet and sheet footprints, lifted layer offsets, and optional labels", () => {
    const scene = new THREE.Scene();
    const data = palletData();
    data.pallet = { width: 1000, length: 700, height: 180 };
    data.interlayer = { width: 900, length: 650 };
    data.layers[0]!.interlayerDimensions = { width: 850, length: 600 };
    data.layers[1]!.zwischenlage = 1;
    data.layers[1]!.interlayerDimensions = { width: 825, length: 575 };
    data.trailingInterlayerDimensions = { width: 800, length: 550 };

    const built = buildViewerScene(scene, data, {
      layerOffsetsZMm: [0, 250],
      showLayerLabels: true,
    });

    expect(
      built.pickEntries.map(({ zBottom, placeZ }) => [zBottom, placeZ]),
    ).toEqual([
      [3, 103],
      [3, 103],
      [356, 456],
    ]);
    expect(built.layerLabels).toHaveLength(2);
    expect(built.layerLabels[1]?.object.position.z).toBe(406);
    expect(
      (built.root.getObjectByName("pallet") as THREE.Mesh<THREE.BoxGeometry>)
        .geometry.parameters,
    ).toMatchObject({ width: 1000, height: 700, depth: 180 });
    expect(
      built.interlayerRenders.map(({ mesh }) => {
        const parameters = (mesh.geometry as THREE.BoxGeometry).parameters;
        return [parameters.width, parameters.height, parameters.depth];
      }),
    ).toEqual([
      [850, 600, 3],
      [825, 575, 3],
      [800, 550, 3],
    ]);
    expect(built.bounds?.max.z).toBe(459);

    built.dispose();
  });

  it("removes its root and disposes shared scene resources idempotently", () => {
    const scene = new THREE.Scene();
    const built = buildViewerScene(scene, palletData(), {
      showLayerLabels: true,
    });
    const geometry = built.layerRenders[0]!.solidMesh.geometry;
    const material = built.layerRenders[0]!.solidMesh
      .material as THREE.Material;
    const labelMesh = built.layerLabels[0]!.object.children[1] as THREE.Mesh;
    const geometryDispose = vi.spyOn(geometry, "dispose");
    const materialDispose = vi.spyOn(material, "dispose");
    const labelGeometryDispose = vi.spyOn(labelMesh.geometry, "dispose");
    const labelMaterialDispose = vi.spyOn(
      labelMesh.material as THREE.Material,
      "dispose",
    );

    built.dispose();
    built.dispose();

    expect(scene.children).not.toContain(built.root);
    expect(geometryDispose).toHaveBeenCalledTimes(1);
    expect(materialDispose).toHaveBeenCalledTimes(1);
    expect(labelGeometryDispose).toHaveBeenCalledTimes(1);
    expect(labelMaterialDispose).toHaveBeenCalledTimes(1);
  });
});
