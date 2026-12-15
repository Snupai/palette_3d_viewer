import { describe, expect, it } from "vitest";
import type { SolverCandidate } from "~/domain/solver";
import { solveLayer } from "~/domain/solver";
import {
  candidateLayoutKey,
  candidateLayoutsMatch,
  candidateRankReason,
  primeDistinctCandidateLayouts,
  selectDistinctCandidateLayouts,
} from "~/features/candidates/candidateListModel";

function candidate(
  rank: number,
  placements: SolverCandidate["placements"],
  provisionalCycleCount = placements.length,
): SolverCandidate {
  const packageCount = placements.length;
  return {
    rank,
    id: `candidate-${rank}`,
    geometryId: `geometry-${rank}`,
    identityFingerprint: `identity-${rank}`,
    geometryFingerprint: `geometry-fingerprint-${rank}`,
    orderDependencies: [],
    placements,
    grips: [],
    provenance: [],
    validation: { valid: true, issues: [] },
    metrics: {
      packageCount,
      occupiedAreaMm2: packageCount * 800,
      utilization: packageCount / 10,
      utilizationPercent: packageCount * 10,
      boundingBlockLengthMm: 100,
      boundingBlockWidthMm: 100,
      boundingBlockAreaMm2: 10_000,
      provisionalCycleCount,
      provisionalCycleBasis: "generated-grip-groups",
    },
    score: {
      value: packageCount,
      packageCount,
      utilizationMillionths: packageCount * 100_000,
      provisionalCycleCount,
      boundingBlockAreaMm2: 10_000,
      boundingBlockPerimeterMm: 400,
    },
  };
}

describe("candidate list model", () => {
  it("groups nearby physical footprints without mutating raw candidates", () => {
    const packageSize = { length: 40, width: 20 };
    const best = candidate(1, [
      {
        sequence: 0,
        positionMm: { x: 60, y: 50.0001 },
        rotation: 0,
        labelSide: "top",
        gripId: "best-1",
      },
      {
        sequence: 1,
        positionMm: { x: 160, y: 50.0004 },
        rotation: 90,
        labelSide: "right",
        gripId: "best-2",
      },
    ]);
    const duplicate = candidate(2, [
      {
        sequence: 0,
        positionMm: { x: 60, y: 50.0004 },
        rotation: 180,
        labelSide: "top",
        gripId: "duplicate-1",
      },
      {
        sequence: 1,
        positionMm: { x: 160, y: 50.0001 },
        rotation: 270,
        labelSide: "right",
        gripId: "duplicate-2",
      },
    ]);
    const distinctCrosswise = candidate(3, [
      {
        sequence: 0,
        positionMm: { x: 60, y: 50 },
        rotation: 90,
        labelSide: null,
        gripId: "crosswise-1",
      },
      {
        sequence: 1,
        positionMm: { x: 160, y: 50 },
        rotation: 0,
        labelSide: null,
        gripId: "crosswise-2",
      },
    ]);
    const differentLabel = candidate(
      4,
      best.placements.map((placement) => ({
        ...placement,
        labelSide: "bottom",
      })),
    );

    const rawCandidates = [distinctCrosswise, duplicate, best];
    const rawSnapshot = rawCandidates.map(({ id, rank, placements }) => ({
      id,
      rank,
      placements: placements.map(({ positionMm, rotation }) => ({
        positionMm,
        rotation,
      })),
    }));
    const distinct = selectDistinctCandidateLayouts(rawCandidates, packageSize);

    expect(selectDistinctCandidateLayouts(rawCandidates, packageSize)).toBe(
      distinct,
    );
    expect(candidateLayoutsMatch(best, duplicate, packageSize)).toBe(true);
    expect(candidateLayoutsMatch(distinctCrosswise, best, packageSize)).toBe(
      false,
    );
    expect(candidateLayoutsMatch(differentLabel, best, packageSize)).toBe(
      false,
    );
    expect(distinct.map(({ id, rank }) => ({ id, rank }))).toEqual([
      { id: "candidate-1", rank: 1 },
      { id: "candidate-3", rank: 3 },
    ]);
    expect(
      rawCandidates.map(({ id, rank, placements }) => ({
        id,
        rank,
        placements: placements.map(({ positionMm, rotation }) => ({
          positionMm,
          rotation,
        })),
      })),
    ).toEqual(rawSnapshot);
  });

  it("uses a real one-to-one 0.001 mm position tolerance", () => {
    const packageSize = { length: 40, width: 20 };
    const placementAt = (rank: number, x: number) =>
      candidate(rank, [
        {
          sequence: 0,
          positionMm: { x, y: 50 },
          rotation: 0,
          labelSide: null,
          gripId: `grip-${rank}`,
        },
      ]);
    const left = placementAt(1, 9.99951);
    const nearbyAcrossRoundingBoundary = placementAt(2, 10.00049);
    const muchCloserAcrossRoundingBoundary = placementAt(3, 10.00051);
    const outsideTolerance = placementAt(4, 10.0016);

    expect(
      candidateLayoutsMatch(left, nearbyAcrossRoundingBoundary, packageSize),
    ).toBe(true);
    expect(
      candidateLayoutsMatch(
        nearbyAcrossRoundingBoundary,
        muchCloserAcrossRoundingBoundary,
        packageSize,
      ),
    ).toBe(true);
    expect(candidateLayoutsMatch(left, outsideTolerance, packageSize)).toBe(
      false,
    );
    expect(
      candidateLayoutsMatch(
        placementAt(5, 0.009),
        placementAt(6, 0.01),
        packageSize,
      ),
    ).toBe(true);
    expect(
      selectDistinctCandidateLayouts(
        [outsideTolerance, nearbyAcrossRoundingBoundary, left],
        packageSize,
      ).map(({ id }) => id),
    ).toEqual(["candidate-1"]);
  });

  it("groups translated, slightly spaced and mirrored layouts, preserving the best candidate", () => {
    const size = { length: 204, width: 110 };
    const best = candidate(1, [
      {
        sequence: 0,
        positionMm: { x: 102, y: 55 },
        rotation: 0,
        labelSide: "bottom",
        gripId: "a",
      },
      {
        sequence: 1,
        positionMm: { x: 306, y: 55 },
        rotation: 0,
        labelSide: "bottom",
        gripId: "a",
      },
      {
        sequence: 2,
        positionMm: { x: 55, y: 212 },
        rotation: 90,
        labelSide: "left",
        gripId: "b",
      },
    ]);
    const shifted = candidate(
      2,
      best.placements.map((p, i) => ({
        ...p,
        positionMm: {
          x: p.positionMm.x + 73 + (i === 2 ? 16 : 0),
          y: p.positionMm.y - 27,
        },
      })),
    );
    const mirrored = candidate(
      3,
      shifted.placements
        .map((p) => ({
          ...p,
          positionMm: { x: 1200 - p.positionMm.x, y: p.positionMm.y },
          labelSide: p.labelSide === "left" ? "right" : p.labelSide,
        }))
        .reverse(),
    );
    const relabeled = candidate(
      4,
      best.placements.map((p, i) => ({
        ...p,
        labelSide: i === 0 ? "top" : p.labelSide,
      })),
    );
    const staggered = candidate(
      5,
      best.placements.map((p, i) => ({
        ...p,
        positionMm: {
          ...p.positionMm,
          x: p.positionMm.x + (i === 2 ? 110 : 0),
        },
      })),
    );
    const raw = [staggered, relabeled, mirrored, shifted, best];
    const snapshot = structuredClone(raw);
    expect(selectDistinctCandidateLayouts(raw, size)).toEqual([
      best,
      relabeled,
      staggered,
    ]);
    expect(selectDistinctCandidateLayouts([...raw].reverse(), size)).toEqual([
      best,
      relabeled,
      staggered,
    ]);
    expect(candidateLayoutsMatch(best, shifted, size)).toBe(false);
    expect(raw).toEqual(snapshot);
  });

  it("does not merge a chain of spacing variants beyond the representative tolerance", () => {
    const size = { length: 120, width: 60 };
    const layout = (rank: number, shift: number) =>
      candidate(rank, [
        {
          sequence: 0,
          positionMm: { x: 60, y: 30 },
          rotation: 0,
          labelSide: null,
          gripId: "a",
        },
        {
          sequence: 1,
          positionMm: { x: 180, y: 30 },
          rotation: 0,
          labelSide: null,
          gripId: "b",
        },
        {
          sequence: 2,
          positionMm: { x: 30 + shift, y: 120 },
          rotation: 90,
          labelSide: null,
          gripId: "c",
        },
      ]);
    const best = layout(1, 0);
    const nearby = layout(2, 20);
    const beyond = layout(3, 40);
    expect(
      selectDistinctCandidateLayouts([beyond, nearby, best], size),
    ).toEqual([best, beyond]);
    expect(
      selectDistinctCandidateLayouts(
        [best, nearby, beyond].map((c) => ({
          ...c,
          placements: c.placements.map((p) => ({
            ...p,
            positionMm: { x: p.positionMm.x / 10, y: p.positionMm.y / 10 },
          })),
        })),
        { length: 12, width: 6 },
      ).map((c) => c.id),
    ).toEqual([best.id, beyond.id]);
  });

  it("keeps the best-ranked operational square-yaw variant", () => {
    const packageSize = { length: 40, width: 40 };
    const worseTwoCycleVariant = candidate(
      2,
      [
        {
          sequence: 0,
          positionMm: { x: 100, y: 80 },
          rotation: 0,
          labelSide: null,
          gripId: "worse-1",
        },
        {
          sequence: 1,
          positionMm: { x: 100, y: 120 },
          rotation: 0,
          labelSide: null,
          gripId: "worse-2",
        },
      ],
      2,
    );
    const betterOneCycleVariant = candidate(
      1,
      [
        {
          sequence: 0,
          positionMm: { x: 100, y: 80 },
          rotation: 90,
          labelSide: null,
          gripId: "better-1",
        },
        {
          sequence: 1,
          positionMm: { x: 100, y: 120 },
          rotation: 90,
          labelSide: null,
          gripId: "better-2",
        },
      ],
      1,
    );

    const distinct = selectDistinctCandidateLayouts(
      [worseTwoCycleVariant, betterOneCycleVariant],
      packageSize,
    );

    expect(distinct).toHaveLength(1);
    expect(distinct[0]?.id).toBe("candidate-1");
    expect(distinct[0]?.metrics.provisionalCycleCount).toBe(1);
  });

  it("keeps a half-package row stagger even when centering halves the coordinate difference", () => {
    const size = { length: 100, width: 100 };
    const grid = candidate(
      1,
      Array.from({ length: 4 }, (_, index) => ({
        sequence: index,
        positionMm: {
          x: 50 + (index % 2) * 100,
          y: 50 + Math.floor(index / 2) * 100,
        },
        rotation: 0,
        labelSide: null,
        gripId: `grid-${index}`,
      })),
    );
    const staggered = candidate(
      2,
      grid.placements.map((p, index) => ({
        ...p,
        positionMm: {
          ...p.positionMm,
          x: p.positionMm.x + (index >= 2 ? 50 : 0),
        },
      })),
    );
    expect(selectDistinctCandidateLayouts([grid, staggered], size)).toEqual([
      grid,
      staggered,
    ]);
  });

  it("reduces the observed square-package UI case from 27 candidates to 4 layouts", () => {
    const bounds = { minX: 0, minY: 0, maxX: 1200, maxY: 800 };
    const result = solveLayer(
      {
        package: {
          shape: "cuboid",
          dimensionsMm: { length: 100, width: 100 },
          clearanceMm: 0,
          inletOrientation: "lengthwise",
        },
        physicalPalletBoundsMm: bounds,
        envelopeMm: bounds,
        generationBoundsMm: bounds,
        constraints: {
          allowedRotations: [0, 90, 180, 270],
          minimumPackageCount: 6,
          maximumPackageCount: 6,
          maxCandidatesPerGenerator: 500,
          provisionalPackagesPerCycle: 2,
          allowMixedPackageOrientations: true,
          unrotatedPackageLabelSide: null,
          requiredShape: "any",
          rectangularBlockFootprintPolicy: "compact-centered",
        },
      },
      {
        includeSymmetryVariants: true,
        includeExperimentalIncompleteBlocks: true,
        progressBatchSize: 25,
        generatorScope: "legacy",
      },
    );

    const packageSize = { length: 100, width: 100 };
    const distinct = selectDistinctCandidateLayouts(
      result.candidates,
      packageSize,
    );
    const rawLayoutKeys = new Set(
      result.candidates.map((item) => candidateLayoutKey(item, packageSize)),
    );
    const distinctLayoutKeys = new Set(
      distinct.map((item) => candidateLayoutKey(item, packageSize)),
    );

    expect(result.candidates).toHaveLength(27);
    expect(rawLayoutKeys.size).toBe(4);
    expect(distinct).toHaveLength(4);
    expect(distinctLayoutKeys).toEqual(rawLayoutKeys);
    expect(distinct.map(({ rank }) => rank)).toEqual([1, 3, 4, 5]);
    for (const representative of distinct) {
      const peerRanks = result.candidates
        .filter((item) =>
          candidateLayoutsMatch(representative, item, packageSize),
        )
        .map(({ rank }) => rank);
      expect(representative.rank).toBe(Math.min(...peerRanks));
    }
  }, 15_000);
});

const SYNTHETIC_LABELS = [null, "top", "bottom", "left", "right"] as const;

/**
 * Deterministic EURO-pallet layouts of 150 × 100 mm packages: crosswise and
 * lengthwise rows, spacing variants, half-package staggers, small jitter,
 * mirroring and label sides — the variety the selection has to group.
 */
function syntheticCandidates(count: number, seed: number): SolverCandidate[] {
  const length = 150;
  const width = 100;
  let state = seed >>> 0;
  const random = () =>
    (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  return Array.from({ length: count }, (_, index) => {
    const placements: SolverCandidate["placements"][number][] = [];
    const crossRows = Math.floor(random() * 4);
    const gap = random() < 0.5 ? 0 : Math.floor(random() * 4) * 5;
    const stagger = random() < 0.2 ? length / 2 : 0;
    const labelSide =
      SYNTHETIC_LABELS[
        Math.floor(random() * 2) * (1 + Math.floor(random() * 4))
      ]!;
    const mirror = random() < 0.3;
    const jitter = () =>
      random() < 0.2 ? Math.round((random() - 0.5) * 20) : 0;
    let y = 0;
    for (let row = 0; ; row += 1) {
      const crosswise = row < crossRows;
      const rowLength = crosswise ? width : length;
      const rowWidth = crosswise ? length : width;
      if (y + rowWidth > 800) break;
      for (
        let x = row % 2 === 1 ? stagger : 0;
        x + rowLength <= 1200;
        x += rowLength + gap
      ) {
        const centerX = x + rowLength / 2 + jitter();
        placements.push({
          sequence: placements.length,
          positionMm: {
            x: mirror ? 1200 - centerX : centerX,
            y: y + rowWidth / 2,
          },
          rotation: crosswise ? 90 : 0,
          labelSide,
          gripId: `synthetic-${index}-${placements.length}`,
        });
      }
      y += rowWidth + gap;
    }
    return candidate(index + 1, placements);
  });
}

describe("candidate layout selection on a larger set", () => {
  const packageSize = { length: 150, width: 100 };
  // Pinned from the pre-optimisation implementation (pairwise matching over a
  // 625-key neighbourhood); the indexed selection must keep it bit for bit.
  const expectedRanks = [
    1, 2, 3, 4, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 22, 23, 24,
    25, 28, 31, 32, 33, 36, 37, 38, 40, 41, 43, 44, 48, 49, 50, 51, 53, 55, 60,
    63, 67, 72, 75, 80, 81, 82, 85, 87, 93, 98, 102, 104, 106, 115, 116, 117,
    120, 125, 129, 131, 142, 154, 155,
  ];

  it("keeps the same representatives in the same order, independent of input order", () => {
    const candidates = syntheticCandidates(160, 11);
    expect(new Set(candidates.map((item) => item.placements.length)).size).toBe(
      13,
    );
    expect(
      selectDistinctCandidateLayouts(candidates, packageSize).map(
        ({ rank }) => rank,
      ),
    ).toEqual(expectedRanks);
    expect(
      selectDistinctCandidateLayouts(
        structuredClone(candidates).reverse(),
        packageSize,
      ).map(({ rank }) => rank),
    ).toEqual(expectedRanks);
  });

  it("continues an appended list exactly like a from-scratch run", () => {
    const candidates = syntheticCandidates(160, 11);
    const first = candidates.slice(0, 70);
    const firstSelection = selectDistinctCandidateLayouts(first, packageSize);
    expect(firstSelection.map(({ rank }) => rank)).toEqual(
      expectedRanks.filter((rank) => rank <= 70),
    );

    // Same objects, new array: the background append case.
    const appended = selectDistinctCandidateLayouts(
      [...candidates],
      packageSize,
    );
    const fromScratch = selectDistinctCandidateLayouts(
      structuredClone(candidates),
      packageSize,
    );
    expect(appended.map(({ rank }) => rank)).toEqual(expectedRanks);
    expect(fromScratch.map(({ id }) => id)).toEqual(
      appended.map(({ id }) => id),
    );
    expect(appended.slice(0, firstSelection.length)).toEqual(firstSelection);
    expect(appended[0]).toBe(candidates[0]);

    // A changed prefix must not reuse the stale selection.
    const replaced = [
      candidate(1, candidates[5]!.placements),
      ...candidates.slice(1),
    ];
    expect(
      selectDistinctCandidateLayouts(replaced, packageSize).map(({ id }) => id),
    ).toEqual(
      selectDistinctCandidateLayouts(
        structuredClone(replaced),
        packageSize,
      ).map(({ id }) => id),
    );
  });

  it("uses a worker-computed selection and continues from it", () => {
    const candidates = syntheticCandidates(160, 11);
    const first = candidates.slice(0, 70);
    const ids = expectedRanks
      .filter((rank) => rank <= 70)
      .map((rank) => `candidate-${rank}`);

    expect(primeDistinctCandidateLayouts(first, packageSize, ids)).toBe(true);
    expect(
      selectDistinctCandidateLayouts(first, packageSize).map(({ id }) => id),
    ).toEqual(ids);
    expect(
      selectDistinctCandidateLayouts([...candidates], packageSize).map(
        ({ rank }) => rank,
      ),
    ).toEqual(expectedRanks);

    expect(
      primeDistinctCandidateLayouts(first, packageSize, ["candidate-2"]),
    ).toBe(false);
    expect(primeDistinctCandidateLayouts(first, packageSize, ["unknown"])).toBe(
      false,
    );
  });
});

describe("candidateRankReason", () => {
  const placement = {
    sequence: 0,
    positionMm: { x: 0, y: 0 },
    rotation: 0 as const,
    labelSide: null,
    gripId: "grip-1",
  };

  it("returns null without a following candidate", () => {
    expect(candidateRankReason(candidate(1, [placement]), null)).toBeNull();
  });

  it("names the first differing score component in ranker order", () => {
    const six = candidate(1, [placement, placement, placement]);
    const five = candidate(2, [placement, placement]);
    expect(candidateRankReason(six, five)).toBe(
      "Mehr Pakete je Lage (3 statt 2)",
    );
  });

  it("compares utilization when the package count ties", () => {
    const best = candidate(1, [placement, placement]);
    const worse = candidate(2, [placement, placement]);
    worse.score = { ...worse.score, utilizationMillionths: 150_000 };
    expect(candidateRankReason(best, worse)).toBe(
      "Höhere Flächenauslastung (20.0 % statt 15.0 %)",
    );
  });

  it("compares cycle counts when utilization ties", () => {
    const best = candidate(1, [placement, placement], 3);
    const worse = candidate(2, [placement, placement], 4);
    expect(candidateRankReason(best, worse)).toBe(
      "Weniger Roboterzyklen (3 statt 4)",
    );
  });

  it("compares the bounding block when cycles tie", () => {
    const best = candidate(1, [placement, placement]);
    const worse = candidate(2, [placement, placement]);
    worse.score = { ...worse.score, boundingBlockAreaMm2: 12_000 };
    worse.metrics = {
      ...worse.metrics,
      boundingBlockLengthMm: 120,
      boundingBlockAreaMm2: 12_000,
    };
    expect(candidateRankReason(best, worse)).toBe(
      "Kleinerer Begrenzungsblock (100 × 100 mm statt 120 × 100 mm)",
    );
  });

  it("compares the perimeter when the bounding block area ties", () => {
    const best = candidate(1, [placement, placement]);
    const worse = candidate(2, [placement, placement]);
    worse.score = { ...worse.score, boundingBlockPerimeterMm: 440 };
    expect(candidateRankReason(best, worse)).toBe(
      "Kürzerer Umfang des Begrenzungsblocks (400 mm statt 440 mm)",
    );
  });

  it("labels full ties as an equivalent score with a deterministic tie-break", () => {
    const best = candidate(1, [placement, placement]);
    const tied = candidate(2, [placement, placement]);
    expect(candidateRankReason(best, tied)).toBe(
      "Gleichwertige Bewertung — durch den deterministischen Identitäts-Tiebreak vorn gereiht",
    );
  });
});
