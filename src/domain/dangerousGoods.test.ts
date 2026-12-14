import { describe, expect, it } from "vitest";
import {
  dangerousGoodsMissingSides,
  dangerousGoodsSidesOf,
  retargetDangerousGoodsFlips,
  dangerousGoodsUnlabelledSides,
  flipDangerousGoodsPlacement,
  selectDangerousGoodsFlips,
  type DangerousGoodsPlacement,
} from "~/domain/dangerousGoods";

const size = { length: 100, width: 50 };
const all = [0, 90, 180, 270] as const;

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

describe("dangerous goods (Gefahrgut)", () => {
  it("turns one outer grip per side, closest to the middle of that side", () => {
    // Left and right each have a single outward label: they keep it.
    expect([...selectDangerousGoodsFlips(grid, size, all)].sort()).toEqual([
      1, 9,
    ]);
  });

  it("does not depend on the order of the grips", () => {
    const reversed = [...grid].reverse();
    const flipped = [...selectDangerousGoodsFlips(reversed, size, all)]
      .map((index) => reversed[index]![0]!.positionMm)
      .sort((a, b) => a.x - b.x || a.y - b.y);
    expect(flipped).toEqual([
      { x: 150, y: 25 },
      { x: 150, y: 125 },
    ]);
  });

  it("never turns a side's only outward labels", () => {
    // The whole bottom edge is one three-package grip, the top edge too.
    const units = [
      [box(50, 25, "bottom"), box(150, 25, "bottom"), box(250, 25, "bottom")],
      [box(50, 75, "top"), box(150, 75, "top"), box(250, 75, "top")],
    ];
    expect(selectDangerousGoodsFlips(units, size, all).size).toBe(0);
    // Turning it by hand anyway leaves that side without any label.
    expect(dangerousGoodsUnlabelledSides(units, size)).toEqual([
      "right",
      "left",
    ]);
    expect(
      dangerousGoodsUnlabelledSides(
        [units[0]!.map(flipDangerousGoodsPlacement), units[1]!],
        size,
      ),
    ).toEqual(["bottom", "right", "left"]);
  });

  it("turns a two-package grip as a whole and prefers smaller grips", () => {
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
        ),
      ].sort(),
    ).toEqual([1, 4]);
    // A single next to pairs is turned instead of a pair.
    expect([
      ...selectDangerousGoodsFlips(
        [...pairs(25, "bottom"), [box(650, 25, "bottom")]],
        size,
        all,
      ),
    ]).toEqual([3]);
  });

  it("skips grips whose half-turned yaw the gripper may not place", () => {
    expect(selectDangerousGoodsFlips(grid, size, [0, 90]).size).toBe(0);
  });

  it("reports the sides without a back-side grip", () => {
    expect(dangerousGoodsMissingSides(grid, size)).toEqual([
      "bottom",
      "right",
      "top",
      "left",
    ]);
    const flips = selectDangerousGoodsFlips(grid, size, all);
    const flipped = grid.map((unit, index) =>
      flips.has(index) ? unit.map(flipDangerousGoodsPlacement) : unit,
    );
    expect(dangerousGoodsMissingSides(flipped, size)).toEqual([
      "right",
      "left",
    ]);
    expect(flipped[1]).toEqual([
      { positionMm: { x: 150, y: 25 }, rotation: 180, labelSide: "top" },
    ]);
  });

  it("has nothing to check on a layer without labels", () => {
    expect(dangerousGoodsMissingSides([[box(50, 25, null)]], size)).toEqual([]);
  });

  it("only works on the chosen sides", () => {
    expect([...selectDangerousGoodsFlips(grid, size, all, ["top"])]).toEqual([
      9,
    ]);
    expect(dangerousGoodsMissingSides(grid, size, ["top", "left"])).toEqual([
      "top",
      "left",
    ]);
    expect(dangerousGoodsSidesOf({ dangerousGoods: false })).toBeNull();
    expect(dangerousGoodsSidesOf({ dangerousGoods: true })).toEqual([
      "bottom",
      "right",
      "top",
      "left",
    ]);
    expect(
      dangerousGoodsSidesOf({
        dangerousGoods: true,
        dangerousGoodsSides: ["left", "bottom"],
      }),
    ).toEqual(["bottom", "left"]);
  });

  it("moves a back side a mirror carried away back onto the chosen side", () => {
    // Pattern with its bottom back side at x = 150, mirrored top ↔ bottom.
    const flips = selectDangerousGoodsFlips(grid, size, all, ["bottom"]);
    const mirrored = grid.map((unit, index) =>
      (flips.has(index) ? unit.map(flipDangerousGoodsPlacement) : unit).map(
        (placement) => ({
          ...placement,
          positionMm: {
            x: placement.positionMm.x,
            y: 150 - placement.positionMm.y,
          },
          labelSide:
            placement.labelSide === "top"
              ? ("bottom" as const)
              : placement.labelSide === "bottom"
                ? ("top" as const)
                : placement.labelSide,
        }),
      ),
    );
    expect(dangerousGoodsMissingSides(mirrored, size, ["bottom"])).toEqual([
      "bottom",
    ]);

    const retarget = retargetDangerousGoodsFlips(mirrored, size, all, [
      "bottom",
    ]);
    const fixed = mirrored.map((unit, index) =>
      retarget.has(index) ? unit.map(flipDangerousGoodsPlacement) : unit,
    );
    // The top one turns back, a bottom one turns instead.
    expect([...retarget].sort()).toEqual([1, 9]);
    expect(dangerousGoodsMissingSides(fixed, size, ["bottom", "top"])).toEqual([
      "top",
    ]);
  });
});
