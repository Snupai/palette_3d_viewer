import { describe, expect, it } from "vitest";
import { stableRegionTopologyValue } from "~/domain/solver/region-topology/canonicalValue";

describe("canonical region topology serialization", () => {
  it("sorts keys at every depth and drops undefined members", () => {
    expect(
      stableRegionTopologyValue({
        b: [{ y: -0, x: 1.5 }, undefined, null],
        a: { skipped: undefined, 'quo"te': "ä\n" },
      }),
    ).toBe('{"a":{"quo\\"te":"ä\\n"},"b":[{"x":1.5,"y":0},null,null]}');
  });

  it("keeps integer-like keys in the established numeric order", () => {
    expect(
      stableRegionTopologyValue({ b: 1, "10": 2, "9": { d: 3, c: 4 } }),
    ).toBe('{"9":{"c":4,"d":3},"10":2,"b":1}');
  });

  it("rejects values without a JSON form", () => {
    expect(() => stableRegionTopologyValue(undefined)).toThrow(
      "Region topology value is not JSON-serializable.",
    );
  });
});
