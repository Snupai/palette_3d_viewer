import { describe, expect, it } from "vitest";
import { createProject } from "~/domain/project/projectFactory";
import { getPalletTemplate } from "~/domain/project/palletTemplates";
import type { LayerSolverInput, SolverCandidate } from "~/domain/solver";
import { createCompositionSequence } from "~/domain/stack";
import {
  candidatePatternRef,
  createInitialStackWorkspaceState,
  materializeStackWorkspace,
  referencedPatternRefs,
  referencedStackPatterns,
  type StackWorkspaceState,
} from "~/features/stack/stackWorkspaceModel";

const solverInput: LayerSolverInput = {
  package: {
    shape: "cuboid",
    dimensionsMm: { length: 100, width: 100 },
    clearanceMm: 0,
  },
  envelopeMm: { minX: 0, minY: 0, maxX: 1200, maxY: 800 },
};

function candidate(
  rank: number,
  count: number,
  id = `ws-candidate-${rank}`,
): SolverCandidate {
  return {
    rank,
    id,
    geometryId: `ws-geometry-${rank}`,
    identityFingerprint: `identity-${rank}`,
    geometryFingerprint: `geometry-${rank}`,
    orderDependencies: [],
    placements: Array.from({ length: count }, (_, index) => ({
      sequence: index,
      positionMm: { x: 100 + index * 150, y: 100 },
      rotation: 0 as const,
      labelSide: "top" as const,
      gripId: `generated-grip:${index + 1}`,
    })),
    grips: Array.from({ length: count }, (_, index) => ({
      id: `generated-grip:${index + 1}`,
      groupNumber: index + 1,
      sequence: index,
      pickX: 0,
      pickY: 0,
      pickRotation: 0 as const,
      x: 100 + index * 150,
      y: 100,
      rotation: 0 as const,
      numPackages: 1,
      dx: 0,
      dy: 0,
    })),
    provenance: [],
    validation: { valid: true, issues: [] },
    metrics: {
      packageCount: count,
      occupiedAreaMm2: count * 10_000,
      utilization: count / 96,
      utilizationPercent: (count / 96) * 100,
      boundingBlockLengthMm: count * 150,
      boundingBlockWidthMm: 100,
      boundingBlockAreaMm2: count * 15_000,
      provisionalCycleCount: count,
      provisionalCycleBasis: "generated-grip-groups",
    },
    score: {
      value: count,
      packageCount: count,
      utilizationMillionths: Math.round((count / 96) * 1_000_000),
      provisionalCycleCount: count,
      boundingBlockAreaMm2: count * 15_000,
      boundingBlockPerimeterMm: count * 300,
    },
  };
}

const project = createProject(
  {
    id: "ws-project",
    package: {
      dimensionsMm: { length: 100, width: 100, height: 100 },
      weightKg: 1,
    },
    pallet: getPalletTemplate("euro"),
  },
  { now: () => 1, createId: (kind) => `${kind}-ws` },
);

const candidates = [
  candidate(1, 2),
  candidate(2, 3),
  candidate(3, 4),
  candidate(4, 5),
  candidate(5, 6),
];

function towerOf(
  primary: SolverCandidate,
  layerCount: number,
  overrides: Partial<StackWorkspaceState> = {},
): StackWorkspaceState {
  const patternARef = candidatePatternRef(primary);
  return {
    ...createInitialStackWorkspaceState([primary]),
    patternARef,
    requestedLayerCount: layerCount,
    layers: createCompositionSequence({
      mode: "tower",
      layerCount,
      primaryPatternRef: patternARef,
      secondaryPatternRef: null,
    }),
    ...overrides,
  };
}

describe("stack workspace materialization", () => {
  it("converts only the candidates the layers reference", () => {
    const result = materializeStackWorkspace(
      project,
      candidates,
      solverInput,
      towerOf(candidates[1]!, 3),
    );

    expect(result.patterns.map(({ ref }) => ref)).toEqual([
      "solver-candidate:ws-candidate-2",
    ]);
    expect(
      result.packageLayers.map(({ placements }) => placements.length),
    ).toEqual([3, 3, 3]);
    expect(result.packageLayers.map(({ zTopMm }) => zTopMm)).toEqual([
      100, 200, 300,
    ]);
  });

  it("adds the active special top layer's pattern, in candidate order", () => {
    const state = towerOf(candidates[3]!, 3, {
      specialTopEnabled: true,
      specialTopPatternRef: candidatePatternRef(candidates[0]!),
      specialTopTransform: "mirror-x",
    });
    expect(referencedPatternRefs(state)).toEqual([
      "solver-candidate:ws-candidate-4",
      "solver-candidate:ws-candidate-1",
    ]);
    const result = materializeStackWorkspace(
      project,
      candidates,
      solverInput,
      state,
    );

    expect(result.patterns.map(({ ref }) => ref)).toEqual([
      "solver-candidate:ws-candidate-1",
      "solver-candidate:ws-candidate-4",
    ]);
    expect(
      result.packageLayers.map(({ patternRef, transform, placements }) => [
        patternRef,
        transform,
        placements.length,
      ]),
    ).toEqual([
      ["solver-candidate:ws-candidate-4", "identity", 5],
      ["solver-candidate:ws-candidate-4", "identity", 5],
      ["solver-candidate:ws-candidate-1", "mirror-x", 2],
    ]);
  });

  it("ignores a disabled special top layer's pattern", () => {
    const state = towerOf(candidates[3]!, 2, {
      specialTopEnabled: false,
      specialTopPatternRef: candidatePatternRef(candidates[0]!),
    });
    expect(referencedPatternRefs(state)).toEqual([
      "solver-candidate:ws-candidate-4",
    ]);
  });

  it("reports a layer whose candidate is gone as a missing pattern", () => {
    const state = towerOf(candidate(9, 2), 2);
    const result = materializeStackWorkspace(
      project,
      candidates,
      solverInput,
      state,
    );

    expect(result.patterns).toEqual([]);
    expect(
      result.packageLayers.map(({ patternResolution }) => patternResolution),
    ).toEqual(["missing", "missing"]);
    expect(
      result.warnings
        .map(({ id }) => id)
        .filter((id) => id.startsWith("missing-resource:pattern:")),
    ).toEqual([
      "missing-resource:pattern:composed-layer-1",
      "missing-resource:pattern:composed-layer-2",
    ]);
  });

  it("still reports duplicate candidate ids for a referenced pattern", () => {
    const duplicate = candidate(6, 7, "ws-candidate-2");
    const result = materializeStackWorkspace(
      project,
      [...candidates, duplicate],
      solverInput,
      towerOf(candidates[1]!, 1),
    );

    expect(result.patterns.map(({ ref }) => ref)).toEqual([
      "solver-candidate:ws-candidate-2",
      "solver-candidate:ws-candidate-2",
    ]);
    expect(
      result.warnings
        .map(({ id }) => id)
        .filter((id) => id.startsWith("invalid-stack-input:duplicate")),
    ).toEqual([
      "invalid-stack-input:duplicate-pattern:solver-candidate:ws-candidate-2",
    ]);
    expect(result.packageLayers[0]!.placements).toHaveLength(3);
  });

  it("keeps a draft's result and reuses conversions while a background run appends candidates", () => {
    const draft = towerOf(candidates[2]!, 4, {
      interlayerMode: "individual",
      individualBeforeLayer: {
        "composed-layer-3": { enabled: true, thicknessMm: 5 },
      },
    });
    const before = materializeStackWorkspace(
      project,
      candidates,
      solverInput,
      draft,
    );
    const appended = [...candidates, candidate(6, 7), candidate(7, 8)];
    const after = materializeStackWorkspace(
      project,
      appended,
      solverInput,
      draft,
    );

    // The converted pattern is reused, not rebuilt from the candidate.
    expect(after.patterns[0]).toBe(before.patterns[0]);
    expect(after.packageLayers).toEqual(before.packageLayers);
    expect(after.packageLayers.map(({ zBottomMm }) => zBottomMm)).toEqual([
      0, 100, 205, 305,
    ]);
    expect(after.sheets.map(({ id }) => id)).toEqual([
      "between-layers:composed-layer-3:1",
    ]);

    // Another solver input converts again (frame and label policy may differ).
    const otherInput = { ...solverInput };
    const rerun = referencedStackPatterns(appended, otherInput, draft);
    expect(rerun[0]).not.toBe(before.patterns[0]);
    expect(rerun[0]).toEqual(before.patterns[0]);
  });
});
