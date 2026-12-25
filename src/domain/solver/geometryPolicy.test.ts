import { describe, expect, it } from "vitest";
import { normalizeGeneratedCoordinateMm } from "~/domain/solver/geometryPolicy";

describe("generated coordinate normalization", () => {
  it.each([
    [402, 402],
    [-95.5, -95.5],
    [1 / 512, 0.001953125],
    [1 / 1024, 0.000976563],
    [0.1 + 0.2, 0.3],
    [600.0000000004, 600],
    [1e21, 1e21],
  ])("rounds %d to nine decimals", (value, expected) => {
    expect(normalizeGeneratedCoordinateMm(value, "x")).toBe(expected);
  });

  it.each([-0, -1e-12])("normalizes %d to positive zero", (value) => {
    expect(normalizeGeneratedCoordinateMm(value, "x")).toBe(0);
  });
});
