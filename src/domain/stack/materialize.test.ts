import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/domain/stack/patternTransforms", async (importOriginal) => {
  const actual = await importOriginal<typeof PatternTransforms>();
  return {
    ...actual,
    transformStackPattern: vi.fn(actual.transformStackPattern),
  };
});

import { transformStackPattern } from "~/domain/stack/patternTransforms";
import type * as PatternTransforms from "~/domain/stack/patternTransforms";
import { materializeStack } from "~/domain/stack/materialize";
import type {
  EditableStackLayer,
  StackLayerTransform,
  StackMaterializationInput,
  StackPattern,
} from "~/domain/stack/types";

const transformSpy = vi.mocked(transformStackPattern);

const derived = {
  status: "derived" as const,
  source: "test",
  detail: "Synthetic executable test input.",
};

/** 2 × 2 grid with imported (project-defined) grips, order and one cycle per grip. */
function importedGridPattern(): StackPattern {
  const grips = [
    ["right-bottom", 150, 50, 1, 0, 0],
    ["right-top", 150, 150, 2, 0, -1],
    ["left-bottom", 50, 50, 3, 1, 0],
    ["left-top", 50, 150, 4, 1, -1],
  ] as const;
  return {
    ref: "imported-grid",
    name: "imported-grid",
    placements: grips.map(([sourceGripId, x, y], sequence) => ({
      sourcePlacementId: `${sourceGripId}-placement`,
      sequence,
      positionMm: { x, y },
      rotation: 0,
      gripId: sourceGripId,
      labelSide: "top",
    })),
    grips: grips.map(([sourceGripId, x, y, groupNumber, dx, dy], sequence) => ({
      sourceGripId,
      groupNumber,
      sequence,
      pickX: 0,
      pickY: 0,
      pickRotation: 0,
      x,
      y,
      rotation: 0,
      numPackages: 1,
      dx,
      dy,
    })),
    groupOrder: grips.map(([sourceGripId]) => sourceGripId),
    orderDependencies: [
      { beforeGripId: "right-bottom", afterGripId: "right-top" },
      { beforeGripId: "right-bottom", afterGripId: "left-bottom" },
      { beforeGripId: "right-top", afterGripId: "left-top" },
      { beforeGripId: "left-bottom", afterGripId: "left-top" },
    ],
    cycles: grips.map(([sourceGripId, x, y, , dx, dy], sequence) => ({
      sourceCycleId: `${sourceGripId}-cycle`,
      sequence,
      gripId: sourceGripId,
      placementIds: [`${sourceGripId}-placement`],
      gripperId: "gripper",
      pickPose: { x: 0, y: 0, z: null, rotation: 0 },
      placePose: { x, y, z: null, rotation: 0 },
      placeApproachDirection: { dx, dy },
    })),
    cycleCount: 4,
    cycleCountProvenance: derived,
    transformFrameMm: { minX: 0, minY: 0, maxX: 200, maxY: 200 },
    transformFrameProvenance: derived,
    generatedGripPolicy: null,
    provenance: {
      kind: "project-pattern",
      projectSchemaVersion: 3,
      projectId: "project",
      solutionId: "solution",
      solutionOrigin: "imported",
      patternId: "imported-pattern",
    },
  };
}

/** 3 × 2 packages of 100 × 50; the bottom row's middle package shows its back. */
function hazardousPattern(): StackPattern {
  const box = (
    x: number,
    y: number,
    labelSide: "top" | "bottom",
    rotation: 0 | 180 = 0,
  ) => ({
    sourcePlacementId: `p-${x}-${y}`,
    sequence: 0,
    positionMm: { x, y },
    rotation,
    gripId: null,
    labelSide,
  });
  return {
    ...importedGridPattern(),
    ref: "hazardous",
    name: "hazardous",
    placements: [
      box(50, 25, "bottom"),
      box(150, 25, "top", 180),
      box(250, 25, "bottom"),
      box(50, 75, "top"),
      box(150, 75, "top"),
      box(250, 75, "top"),
    ],
    grips: [],
    groupOrder: [],
    orderDependencies: [],
    cycles: [],
    cycleCount: 0,
    transformFrameMm: { minX: 0, minY: 0, maxX: 300, maxY: 100 },
  };
}

function layer(
  id: string,
  patternRef: string,
  transform: StackLayerTransform = "identity",
): EditableStackLayer {
  return {
    id,
    patternRef,
    transform,
    provenance: { kind: "manual", reason: "test" },
  };
}

function input(
  overrides: Partial<StackMaterializationInput> & {
    packageSize?: { length: number; width: number; height: number };
    dangerousGoodsFaceTurns?: readonly number[] | null;
  },
): StackMaterializationInput {
  const { packageSize, dangerousGoodsFaceTurns, ...rest } = overrides;
  return {
    package: {
      shape: "cuboid",
      dimensionsMm: packageSize ?? { length: 100, width: 100, height: 20 },
      weightKg: 1,
      weightProvenance: derived,
      inletOrientation: "lengthwise",
      dangerousGoodsFaceTurns: dangerousGoodsFaceTurns ?? null,
    },
    pallet: null,
    resources: {
      selectedGripperId: "gripper",
      selectedPalletStationId: "station",
      availableMaterialResourceIds: [],
    },
    patterns: [],
    layers: [],
    interlayers: { mode: "individual", beforeLayer: {} },
    ...rest,
  };
}

beforeEach(() => {
  transformSpy.mockClear();
});

describe("materializeStack transform reuse", () => {
  it("transforms each (pattern, transform) pair once and keeps per-layer ids, Z and interlayers", () => {
    const pattern = importedGridPattern();
    const result = materializeStack(
      input({
        patterns: [pattern],
        layers: [
          layer("L1", pattern.ref),
          layer("L2", pattern.ref),
          layer("L3", pattern.ref, "mirror-x"),
          layer("L4", pattern.ref),
          layer("L5", pattern.ref, "mirror-x"),
        ],
        interlayers: {
          mode: "individual",
          beforeLayer: { L3: { thicknessMm: 3 }, L5: { thicknessMm: 5 } },
          baseSheet: { thicknessMm: 2 },
          deckSheet: null,
        },
      }),
    );

    expect(transformSpy).toHaveBeenCalledTimes(2);
    expect(transformSpy.mock.calls.map((call) => call[1])).toEqual([
      "identity",
      "mirror-x",
    ]);
    expect(
      result.packageLayers.map(
        ({ id, zBottomMm, zTopMm, interlayerBeforeIds }) => [
          id,
          zBottomMm,
          zTopMm,
          interlayerBeforeIds,
        ],
      ),
    ).toEqual([
      ["L1", 2, 22, ["base-sheet:L1:1"]],
      ["L2", 22, 42, []],
      ["L3", 45, 65, ["between-layers:L3:1"]],
      ["L4", 65, 85, []],
      ["L5", 90, 110, ["between-layers:L5:1"]],
    ]);
    expect(result.packageLayers[3]!.grips.map(({ id }) => id)).toEqual([
      "L4:grip:1",
      "L4:grip:2",
      "L4:grip:3",
      "L4:grip:4",
    ]);
    expect(
      result.packageLayers[3]!.robotCycles.map(
        ({ id, gripId, placementIds, physicalLayerIndex, placePose }) => [
          id,
          gripId,
          placementIds,
          physicalLayerIndex,
          placePose.z,
        ],
      )[0],
    ).toEqual(["L4:cycle:1", "L4:grip:1", ["L4:placement:1"], 3, 85]);
    expect(result.robotCycles).toHaveLength(20);
    expect(
      result.warnings.filter(({ layerId }) => layerId !== undefined),
    ).toEqual([]);
  });

  it("yields exactly the uncached per-layer geometry for imported grips", () => {
    const pattern = importedGridPattern();
    const layers = [
      layer("L1", pattern.ref),
      layer("L2", pattern.ref, "mirror-x"),
      layer("L3", pattern.ref),
      layer("L4", pattern.ref, "mirror-x"),
    ];
    const result = materializeStack(input({ patterns: [pattern], layers }));
    const size = { length: 100, width: 100, height: 20 };
    const reference = (transform: StackLayerTransform) =>
      transformStackPattern(pattern, transform, size, "lengthwise", {
        dangerousGoodsFaceTurns: null,
      });
    const strip = (layerId: string, value: unknown) =>
      JSON.parse(
        JSON.stringify(value).replaceAll(`${layerId}:`, "LAYER:"),
      ) as unknown;

    result.packageLayers.forEach((physical) => {
      const expected = reference(physical.transform);
      expect(
        physical.grips.map(({ id: _id, physicalLayerId: _l, ...grip }) => grip),
      ).toEqual(expected.grips);
      expect(
        physical.placements.map(({ positionMm, rotation, labelSide }) => [
          positionMm.x,
          positionMm.y,
          rotation,
          labelSide,
        ]),
      ).toEqual(
        expected.placements.map(({ positionMm, rotation, labelSide }) => [
          positionMm.x,
          positionMm.y,
          rotation,
          labelSide,
        ]),
      );
      expect(physical.groupOrder).toEqual(expected.groupOrder);
      expect(physical.orderDependencies).toEqual(expected.orderDependencies);
    });
    // Same transform → identical content apart from the layer id prefix.
    expect(
      strip(
        "L3",
        result.packageLayers[2]!.robotCycles.map(
          ({
            placePose: _p,
            physicalLayerIndex: _i,
            physicalLayerId: _l,
            ...rest
          }) => rest,
        ),
      ),
    ).toEqual(
      strip(
        "L1",
        result.packageLayers[0]!.robotCycles.map(
          ({
            placePose: _p,
            physicalLayerIndex: _i,
            physicalLayerId: _l,
            ...rest
          }) => rest,
        ),
      ),
    );
    expect(
      result.packageLayers[1]!.grips.map(({ x, y, dx, dy }) => [x, y, dx, dy]),
    ).toEqual([
      [50, 50, 0, 0],
      [50, 150, 0, -1],
      [150, 50, -1, 0],
      [150, 150, -1, -1],
    ]);
  });

  it("never shares mutable nested data between layers of the same variant", () => {
    const pattern = importedGridPattern();
    const result = materializeStack(
      input({
        patterns: [pattern],
        layers: [layer("L1", pattern.ref), layer("L2", pattern.ref)],
      }),
    );
    const [first, second] = result.packageLayers;
    expect(second!.placements[0]!.positionMm).not.toBe(
      first!.placements[0]!.positionMm,
    );
    expect(second!.groupOrder).not.toBe(first!.groupOrder);
    expect(second!.orderDependencies[0]).not.toBe(first!.orderDependencies[0]);
    expect(second!.robotCycles[0]!.pickPose).not.toBe(
      first!.robotCycles[0]!.pickPose,
    );
    expect(second!.transformTrace.frameMm).not.toBe(
      first!.transformTrace.frameMm,
    );

    (first!.placements[0]!.positionMm as { x: number }).x = 999;
    (first!.groupOrder as string[]).reverse();
    (first!.robotCycles[0]!.pickPose as { x: number }).x = 999;
    expect(second!.placements[0]!.positionMm.x).toBe(150);
    expect(second!.groupOrder[0]).toBe("right-bottom");
    expect(second!.robotCycles[0]!.pickPose.x).toBe(0);
    expect(pattern.placements[0]!.positionMm.x).toBe(150);
  });

  it("keeps Gefahrgut back sides on every mirrored layer while reusing the transform", () => {
    const pattern = hazardousPattern();
    const labels = (faceTurns: readonly number[] | null) =>
      materializeStack(
        input({
          packageSize: { length: 100, width: 50, height: 10 },
          dangerousGoodsFaceTurns: faceTurns,
          patterns: [pattern],
          layers: [
            layer("L1", pattern.ref),
            layer("L2", pattern.ref, "mirror-y"),
            layer("L3", pattern.ref),
            layer("L4", pattern.ref, "mirror-y"),
          ],
        }),
      ).packageLayers.map(({ placements }) =>
        placements.map(({ positionMm, labelSide, rotation }) => [
          positionMm.x,
          positionMm.y,
          labelSide,
          rotation,
        ]),
      );
    const mirroredWithBottom = [
      [50, 75, "top", 0],
      [150, 75, "bottom", 180],
      [250, 75, "top", 0],
      [50, 25, "bottom", 0],
      [150, 25, "top", 180],
      [250, 25, "bottom", 0],
    ];
    const mirroredPlain = [
      [50, 75, "top", 0],
      [150, 75, "bottom", 180],
      [250, 75, "top", 0],
      [50, 25, "bottom", 0],
      [150, 25, "bottom", 0],
      [250, 25, "bottom", 0],
    ];

    const withSides = labels([2]);
    // Identity and mirror once each; then the mirrored layers 2 and 4 share
    // one relaxed transform, because no layer can show Gefahrgut on the
    // left/right ends (boxes there show only their sides with labels up/down).
    expect(transformSpy).toHaveBeenCalledTimes(3);
    expect(transformSpy.mock.calls[1]![4]).toEqual({
      dangerousGoodsFaceTurns: [2],
    });
    expect(transformSpy.mock.calls[2]![4]).toEqual({
      dangerousGoodsFaceTurns: [2],
      dangerousGoodsRelaxedSides: ["right", "left"],
    });
    expect(withSides[1]).toEqual(mirroredWithBottom);
    expect(withSides[3]).toEqual(mirroredWithBottom);
    // A separate call without Gefahrgut does not reuse the earlier result.
    const plain = labels(null);
    expect(transformSpy).toHaveBeenCalledTimes(5);
    expect(plain[1]).toEqual(mirroredPlain);
    expect(plain[3]).toEqual(mirroredPlain);
  });

  it("shows Gefahrgut on alternate layers where one layer cannot share labels", () => {
    // Every layer: the left edge has a single labelled package (label left),
    // so turning it within one layer would leave that side without label.
    const box = (
      x: number,
      y: number,
      labelSide: "left" | "right" | "bottom" | "top",
    ) => ({
      sourcePlacementId: `p-${x}-${y}`,
      sequence: 0,
      positionMm: { x, y },
      rotation: 0 as const,
      gripId: null,
      labelSide,
    });
    const pattern: StackPattern = {
      ...hazardousPattern(),
      ref: "sparse-left",
      placements: [
        box(50, 25, "bottom"),
        box(50, 75, "left"),
        box(50, 125, "top"),
        box(150, 25, "bottom"),
        box(150, 75, "right"),
        box(150, 125, "top"),
      ],
      transformFrameMm: { minX: 0, minY: 0, maxX: 200, maxY: 150 },
    };
    const result = materializeStack(
      input({
        packageSize: { length: 100, width: 50, height: 10 },
        dangerousGoodsFaceTurns: [2],
        patterns: [pattern],
        layers: ["L1", "L2", "L3", "L4"].map((id) => layer(id, pattern.ref)),
      }),
    );
    const leftLabel = (index: number) =>
      result.packageLayers[index]!.placements.find(
        ({ positionMm }) => positionMm.x === 50 && positionMm.y === 75,
      )!.labelSide;
    // Layers 1 and 3 keep the label on the left, layers 2 and 4 turn it so
    // the Gefahrgut label (opposite) faces left.
    expect([0, 1, 2, 3].map(leftLabel)).toEqual([
      "left",
      "right",
      "left",
      "right",
    ]);
  });

  it("resolves the special top layer and reports missing references per layer", () => {
    const pattern = importedGridPattern();
    const top = { ...importedGridPattern(), ref: "top-pattern" };
    const result = materializeStack(
      input({
        patterns: [pattern, top],
        layers: [
          layer("L1", pattern.ref),
          layer("L2", "missing"),
          layer("L3", "missing"),
          layer("L4", pattern.ref),
        ],
        specialTopLayer: {
          enabled: true,
          patternRef: top.ref,
          transform: "mirror-x",
        },
      }),
    );

    expect(
      result.packageLayers.map(
        ({ id, patternRef, transform, patternResolution }) => [
          id,
          patternRef,
          transform,
          patternResolution,
        ],
      ),
    ).toEqual([
      ["L1", "imported-grid", "identity", "resolved"],
      ["L2", "missing", "identity", "missing"],
      ["L3", "missing", "identity", "missing"],
      ["L4", "top-pattern", "mirror-x", "resolved"],
    ]);
    expect(transformSpy).toHaveBeenCalledTimes(2);
    expect(
      result.warnings
        .map(({ id }) => id)
        .filter((id) => id.startsWith("missing-resource:pattern:")),
    ).toEqual(["missing-resource:pattern:L2", "missing-resource:pattern:L3"]);
  });

  it("retries a failing transform per layer and warns for each", () => {
    const pattern = importedGridPattern();
    transformSpy.mockImplementation(() => {
      throw new Error("no authorized yaw");
    });
    try {
      const result = materializeStack(
        input({
          patterns: [pattern],
          layers: [layer("L1", pattern.ref), layer("L2", pattern.ref)],
        }),
      );
      expect(transformSpy).toHaveBeenCalledTimes(2);
      expect(
        result.warnings
          .filter(({ code }) => code === "invalid-stack-input")
          .map(({ id }) => id),
      ).toEqual([
        "invalid-stack-input:transform:L1",
        "invalid-stack-input:transform:L2",
      ]);
      expect(result.packageLayers[1]!.grips.map(({ id }) => id)).toEqual([
        "L2:grip:1",
        "L2:grip:2",
        "L2:grip:3",
        "L2:grip:4",
      ]);
    } finally {
      transformSpy.mockRestore();
    }
  });
});
