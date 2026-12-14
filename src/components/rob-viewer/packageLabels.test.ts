import { describe, expect, it } from "vitest";
import {
  packageDangerousGoodsVertices,
  packageLabelVertices,
} from "~/components/rob-viewer/packageLabels";
import type { Box } from "~/domain/palletTypes";

// 100 mm along X, 50 mm along Y, 40 mm high, centred on the origin.
function box(labelSide: Box["labelSide"]): Box {
  return {
    blueNumber: 1,
    blueLine: null,
    rotation: 0,
    rect: { width: 50, length: 100, x: 0, y: 0 },
    height: 40,
    placeX: 0,
    placeY: 0,
    numPackages: 1,
    labelSide,
  };
}

function corners(vertices: number[]) {
  const points = [];
  for (let index = 0; index < vertices.length; index += 3) {
    points.push(vertices.slice(index, index + 3));
  }
  return points;
}

describe("package label patches", () => {
  it("puts the label on the face it points to, just outside the carton", () => {
    expect(corners(packageLabelVertices(box("right"), 100))).toEqual([
      [50.8, -15, 112],
      [50.8, 15, 112],
      [50.8, 15, 128],
      [50.8, -15, 112],
      [50.8, 15, 128],
      [50.8, -15, 128],
    ]);
    expect(
      corners(packageLabelVertices(box("bottom"), 0)).map(([, y]) => y),
    ).toEqual([-25.8, -25.8, -25.8, -25.8, -25.8, -25.8]);
  });

  it("splits a corner label over both faces next to the corner", () => {
    const points = corners(packageLabelVertices(box("top_left"), 0));
    expect(points).toHaveLength(12);
    // Top face: y just above the carton, x on the left half.
    expect(points.slice(0, 6).every(([x, y]) => y === 25.8 && x! < 0)).toBe(
      true,
    );
    // Left face: x just left of the carton, y on the upper half.
    expect(points.slice(6).every(([x, y]) => x === -50.8 && y! > 0)).toBe(true);
  });

  it("draws nothing without a label", () => {
    expect(packageLabelVertices(box(null), 0)).toEqual([]);
    expect(packageLabelVertices(box(undefined), 0)).toEqual([]);
  });

  it("draws the Gefahrgut diamond centred on each face it faces", () => {
    const hazardous = {
      ...box("left"),
      dangerousGoodsSides: ["right" as const],
    };
    // 50 mm deep face, 40 mm high: half-diagonal 40 × 0.22 = 8.8 mm.
    expect(corners(packageDangerousGoodsVertices(hazardous, 0))).toEqual([
      [50.8, 0, 28.8],
      [50.8, 8.8, 20],
      [50.8, 0, 11.2],
      [50.8, 0, 28.8],
      [50.8, 0, 11.2],
      [50.8, -8.8, 20],
    ]);
    expect(packageDangerousGoodsVertices(box("left"), 0)).toEqual([]);
  });
});
