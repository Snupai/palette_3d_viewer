import { describe, expect, it } from "vitest";
import { boundingRectangleForPlacements } from "~/domain/geometry";
import {
  PRODUCTION_REGION_SEARCH_BUDGET,
  solveLayer,
} from "~/domain/solver/solve";
import { type LayerSolverInput } from "~/domain/solver/types";
import { yieldBetweenTests } from "~/domain/solver/solverTestSupport";

yieldBetweenTests();

describe("deterministic solve orchestration", () => {
  it.each([
    { packageCount: 102, candidateCount: 357, groupCapacity: 3 },
    { packageCount: 101, candidateCount: 563, groupCapacity: 2 },
  ])(
    "finds dense 121 × 76 mm layouts with exactly $packageCount packages on a EURO pallet",
    ({ packageCount, candidateCount, groupCapacity }) => {
      const bounds = { minX: 0, minY: 0, maxX: 1_200, maxY: 800 };
      const input: LayerSolverInput = {
        package: {
          shape: "cuboid",
          dimensionsMm: { length: 121, width: 76 },
          clearanceMm: 0,
        },
        physicalPalletBoundsMm: bounds,
        envelopeMm: bounds,
        generationBoundsMm: bounds,
        constraints: {
          allowedRotations: [0, 90, 180, 270],
          minimumPackageCount: packageCount,
          maximumPackageCount: packageCount,
          maxCandidatesPerGenerator: 500,
          provisionalPackagesPerCycle: groupCapacity,
          allowMixedPackageOrientations: true,
          requiredShape: "any",
          rectangularBlockFootprintPolicy: "compact-centered",
        },
      };
      const result = solveLayer(input, {
        regionTopologyBudget: PRODUCTION_REGION_SEARCH_BUDGET,
      });

      expect(result.status).toBe("completed");
      expect(result.candidates).toHaveLength(candidateCount);
      expect([
        ...new Set(
          result.candidates.map(({ metrics }) => metrics.packageCount),
        ),
      ]).toEqual([packageCount]);
      expect(
        result.candidates.every(({ validation }) => validation.valid),
      ).toBe(true);
      expect(
        result.candidates.map(({ placements }) =>
          boundingRectangleForPlacements(
            placements,
            input.package.dimensionsMm,
          ),
        ),
      ).toContainEqual({ minX: 0.5, minY: 6, maxX: 1_199.5, maxY: 794 });
    },
    30_000,
  );
});
