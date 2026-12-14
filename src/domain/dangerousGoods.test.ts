import { describe, expect, it } from "vitest";
import {
  dangerousGoodsFaceTurnsOf,
  dangerousGoodsMissingSides,
  dangerousGoodsUnlabelledSides,
  flipDangerousGoodsPlacement,
  selectDangerousGoodsFlips,
  type DangerousGoodsPlacement,
} from "~/domain/dangerousGoods";

const size = { length: 100, width: 50 };
const all = [0, 90, 180, 270] as const;
/** Gefahrgut label opposite the product label. */
const opposite = [2];

function box(
  x: number,
  y: number,
  labelSide: DangerousGoodsPlacement["labelSide"],
): DangerousGoodsPlacement {
  return { positionMm: { x, y }, rotation: 0, labelSide };
}

// 4 × 3 grid of 100 × 50 packages, labels facing the nearest edge.
const grid: DangerousGoodsPlacement[][] = [
  [box(50, 25, "bottom")],
  [box(150, 25, "bottom")],
  [box(250, 25, "bottom")],
  [box(350, 25, "bottom")],
  [box(50, 75, "left")],
  [box(150, 75, "left")],
  [box(250, 75, "right")],
  [box(350, 75, "right")],
  [box(50, 125, "top")],
  [box(150, 125, "top")],
  [box(250, 125, "top")],
  [box(350, 125, "top")],
];

function turned(
  units: readonly (readonly DangerousGoodsPlacement[])[],
  flips: ReadonlySet<number>,
) {
  return units.map((unit, index) =>
    flips.has(index) ? unit.map(flipDangerousGoodsPlacement) : unit,
  );
}

describe("dangerous goods (Gefahrgut)", () => {
  it("measures the Gefahrgut faces from the product label", () => {
    const pkg = {
      dangerousGoods: true,
      labelSidesAtPickup: ["bottom" as const],
    };
    expect(dangerousGoodsFaceTurnsOf(pkg)).toEqual([2]);
    expect(
      dangerousGoodsFaceTurnsOf({ ...pkg, dangerousGoodsFaces: ["left"] }),
    ).toEqual([3]);
    expect(
      dangerousGoodsFaceTurnsOf({
        ...pkg,
        dangerousGoodsFaces: ["right", "top"],
      }),
    ).toEqual([1, 2]);
    expect(
      dangerousGoodsFaceTurnsOf({ ...pkg, dangerousGoods: false }),
    ).toBeNull();
    expect(
      dangerousGoodsFaceTurnsOf({ ...pkg, labelSidesAtPickup: [] }),
    ).toBeNull();
  });

  it("turns one outer grip per side, closest to the middle of that side", () => {
    // Left and right each have a single outward label: they keep it.
    expect(
      [...selectDangerousGoodsFlips(grid, size, all, opposite)].sort(),
    ).toEqual([1, 9]);
  });

  it("does not depend on the order of the grips", () => {
    const reversed = [...grid].reverse();
    const flipped = [
      ...selectDangerousGoodsFlips(reversed, size, all, opposite),
    ]
      .map((index) => reversed[index]![0]!.positionMm)
      .sort((a, b) => a.x - b.x || a.y - b.y);
    expect(flipped).toEqual([
      { x: 150, y: 25 },
      { x: 150, y: 125 },
    ]);
  });

  it("also turns a grip that runs inward from the edge", () => {
    // Left column: labels face left; the middle grip is two packages deep.
    const units = [
      [box(50, 25, "left")],
      [box(50, 75, "left"), box(150, 75, "left")],
      [box(50, 125, "left")],
    ];
    expect([...selectDangerousGoodsFlips(units, size, all, opposite)]).toEqual([
      1,
    ]);
  });

  it("never turns a side's only outward labels", () => {
    // The whole bottom edge is one three-package grip, the top edge too.
    const units = [
      [box(50, 25, "bottom"), box(150, 25, "bottom"), box(250, 25, "bottom")],
      [box(50, 75, "top"), box(150, 75, "top"), box(250, 75, "top")],
    ];
    expect(selectDangerousGoodsFlips(units, size, all, opposite).size).toBe(0);
  });

  it("allows half Gefahrgut, half labels on a side", () => {
    // The left edge is two three-package grips along the edge.
    const left = (y: number) => [
      box(50, y, "left"),
      box(50, y + 50, "left"),
      box(50, y + 100, "left"),
    ];
    expect([
      ...selectDangerousGoodsFlips([left(25), left(175)], size, all, opposite),
    ]).toEqual([0]);
  });

  it("prefers grips with fewer packages on the edge", () => {
    const pairs = (y: number, label: "top" | "bottom") => [
      [box(50, y, label), box(150, y, label)],
      [box(250, y, label), box(350, y, label)],
      [box(450, y, label), box(550, y, label)],
    ];
    expect(
      [
        ...selectDangerousGoodsFlips(
          [...pairs(25, "bottom"), ...pairs(75, "top")],
          size,
          all,
          opposite,
        ),
      ].sort(),
    ).toEqual([1, 4]);
    expect([
      ...selectDangerousGoodsFlips(
        [...pairs(25, "bottom"), [box(650, 25, "bottom")]],
        size,
        all,
        opposite,
      ),
    ]).toEqual([3]);
  });

  it("needs no turn where a side already shows a Gefahrgut face", () => {
    // Gefahrgut label one quarter turn counter-clockwise from the label:
    // label right → Gefahrgut on top, so the top row already shows it.
    const units = [
      [box(50, 25, "right")],
      [box(150, 25, "right")],
      [box(50, 75, "right")],
      [box(150, 75, "right")],
    ];
    expect(dangerousGoodsMissingSides(units, size, [1])).toEqual([
      "bottom",
      "right",
      "left",
    ]);
  });

  it("skips grips whose half-turned yaw the gripper may not place", () => {
    expect(selectDangerousGoodsFlips(grid, size, [0, 90], opposite).size).toBe(
      0,
    );
  });

  it("reports sides without a Gefahrgut face and sides left without labels", () => {
    expect(dangerousGoodsMissingSides(grid, size, opposite)).toEqual([
      "bottom",
      "right",
      "top",
      "left",
    ]);
    const flipped = turned(
      grid,
      selectDangerousGoodsFlips(grid, size, all, opposite),
    );
    expect(dangerousGoodsMissingSides(flipped, size, opposite)).toEqual([
      "right",
      "left",
    ]);
    expect(flipped[1]).toEqual([
      { positionMm: { x: 150, y: 25 }, rotation: 180, labelSide: "top" },
    ]);
    expect(dangerousGoodsUnlabelledSides(flipped, size)).toEqual([]);
    // Turning the whole bottom row by hand leaves that side without labels.
    expect(
      dangerousGoodsUnlabelledSides(turned(grid, new Set([0, 1, 2, 3])), size),
    ).toEqual(["bottom"]);
  });

  it("has nothing to check on a layer without labels", () => {
    expect(
      dangerousGoodsMissingSides([[box(50, 25, null)]], size, opposite),
    ).toEqual([]);
  });
});
