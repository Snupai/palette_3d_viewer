import { describe, expect, it } from "vitest";
import {
  gripDeltaArrow,
  labelTagRect,
} from "~/components/layer-editor/gripVisualGeometry";

const footprint = [{ left: 0, right: 100, top: 0, bottom: 100 }];

describe("grip delta arrow", () => {
  it.each([
    [
      { dx: 1, dy: 0 },
      { endX: 10, endY: 50 },
    ],
    [
      { dx: -1, dy: 0 },
      { endX: 90, endY: 50 },
    ],
    [
      { dx: 0, dy: 1 },
      { endX: 50, endY: 90 },
    ],
    [
      { dx: 0, dy: -1 },
      { endX: 50, endY: 10 },
    ],
  ])(
    "shows the physical approach direction for ROB offset %o",
    (delta, expectedEnd) => {
      expect(gripDeltaArrow({ x: 50, y: 50 }, delta, footprint)).toMatchObject(
        expectedEnd,
      );
    },
  );

  it("does not draw an arrow for a zero delta", () => {
    expect(
      gripDeltaArrow({ x: 50, y: 50 }, { dx: 0, dy: 0 }, footprint),
    ).toBeNull();
  });
});

describe("label tag", () => {
  const box = { left: 0, right: 400, top: 0, bottom: 200 };

  it.each([
    ["top", { x: 100, y: 12, width: 200, height: 32 }],
    ["bottom", { x: 100, y: 156, width: 200, height: 32 }],
    ["left", { x: 12, y: 50, width: 32, height: 100 }],
    ["right", { x: 356, y: 50, width: 32, height: 100 }],
    ["top_left", { x: 12, y: 12, width: 56, height: 56 }],
    ["bottom_right", { x: 332, y: 132, width: 56, height: 56 }],
  ] as const)("presses the %s label against that side", (side, expected) => {
    expect(labelTagRect(side, box)).toEqual(expected);
  });

  it("draws nothing for a package without label", () => {
    expect(labelTagRect(null, box)).toBeNull();
  });
});
