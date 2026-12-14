import { placementRectangleBounds } from "~/domain/geometry";
import type { RectangleSizeMm } from "~/domain/geometry";
import type { Rotation, Side } from "~/domain/palletTypes";
import type { CandidateLabelSide } from "~/domain/solver/candidateIdentity";

/**
 * Gefahrgut (dangerous goods): on every side of every layer one outer grip
 * shows the back of its packages — the face opposite the label — so the
 * hazard marking printed there is visible from outside the pallet. Only one
 * grip per side turns (one or two packages, depending on the grip); all other
 * packages keep their label outward.
 */

export const DANGEROUS_GOODS_SIDES = [
  "bottom",
  "right",
  "top",
  "left",
] as const satisfies readonly Side[];

/**
 * Sides that need a back side for this package, or null when the package is
 * not dangerous goods. Plans saved before the side choice mean all four.
 */
export function dangerousGoodsSidesOf(packageSpec: {
  dangerousGoods?: boolean;
  dangerousGoodsSides?: readonly Side[];
}): readonly Side[] | null {
  if (!packageSpec.dangerousGoods) return null;
  const chosen = new Set(
    packageSpec.dangerousGoodsSides ?? DANGEROUS_GOODS_SIDES,
  );
  return DANGEROUS_GOODS_SIDES.filter((side) => chosen.has(side));
}

export type DangerousGoodsPlacement = {
  positionMm: { x: number; y: number };
  rotation: Rotation;
  labelSide: CandidateLabelSide | null;
};

/** Tolerance for "touches the outline of the layer". */
const OUTER_EDGE_TOLERANCE_MM = 1;

const OPPOSITE_SIDE: Record<Side, Side> = {
  top: "bottom",
  bottom: "top",
  left: "right",
  right: "left",
};

export function oppositeSide(side: Side): Side {
  return OPPOSITE_SIDE[side];
}

function isSide(label: CandidateLabelSide | null): label is Side {
  return (
    label === "top" ||
    label === "bottom" ||
    label === "left" ||
    label === "right"
  );
}

/** Same footprint, label on the opposite face. */
export function flipDangerousGoodsPlacement<T extends DangerousGoodsPlacement>(
  placement: T,
): T {
  return {
    ...placement,
    rotation: ((placement.rotation + 180) % 360) as Rotation,
    labelSide: isSide(placement.labelSide)
      ? oppositeSide(placement.labelSide)
      : placement.labelSide,
  };
}

type Outline = { minX: number; minY: number; maxX: number; maxY: number };

function layerOutline(
  units: readonly (readonly DangerousGoodsPlacement[])[],
  packageSizeMm: RectangleSizeMm,
): Outline | null {
  let outline: Outline | null = null;
  for (const unit of units) {
    for (const placement of unit) {
      const bounds = placementRectangleBounds(placement, packageSizeMm);
      outline = outline
        ? {
            minX: Math.min(outline.minX, bounds.minX),
            minY: Math.min(outline.minY, bounds.minY),
            maxX: Math.max(outline.maxX, bounds.maxX),
            maxY: Math.max(outline.maxY, bounds.maxY),
          }
        : bounds;
    }
  }
  return outline;
}

function touchesSide(
  placement: DangerousGoodsPlacement,
  side: Side,
  outline: Outline,
  packageSizeMm: RectangleSizeMm,
): boolean {
  const bounds = placementRectangleBounds(placement, packageSizeMm);
  switch (side) {
    case "left":
      return bounds.minX <= outline.minX + OUTER_EDGE_TOLERANCE_MM;
    case "right":
      return bounds.maxX >= outline.maxX - OUTER_EDGE_TOLERANCE_MM;
    case "bottom":
      return bounds.minY <= outline.minY + OUTER_EDGE_TOLERANCE_MM;
    case "top":
      return bounds.maxY >= outline.maxY - OUTER_EDGE_TOLERANCE_MM;
  }
}

function unitFacesSide(
  unit: readonly DangerousGoodsPlacement[],
  side: Side,
  labelSide: Side,
  outline: Outline,
  packageSizeMm: RectangleSizeMm,
): boolean {
  return (
    unit.length > 0 &&
    unit.every(
      (placement) =>
        placement.labelSide === labelSide &&
        touchesSide(placement, side, outline, packageSizeMm),
    )
  );
}

/**
 * Picks, per pallet side, the outer grip that turns 180° to show its back.
 * Eligible are grips whose packages all touch that side of the layer outline
 * with their label facing out and whose half-turned yaw is allowed. Back
 * sides must stay the minority: a grip only turns if more outward labels
 * remain on that side than it turns, so a side whose only outward labels sit
 * in one grip keeps them (and the editor warns). Smaller grips win, then the
 * one closest to the middle of the side (ties: lower coordinate). Depends
 * only on geometry, never on the order of `units`. Returns the grip indices.
 */
export function selectDangerousGoodsFlips(
  units: readonly (readonly DangerousGoodsPlacement[])[],
  packageSizeMm: RectangleSizeMm,
  allowedRotations: readonly Rotation[],
  sides: readonly Side[] = DANGEROUS_GOODS_SIDES,
  excluded: ReadonlySet<number> = new Set(),
): Set<number> {
  const flips = new Set<number>();
  const outline = layerOutline(units, packageSizeMm);
  if (!outline) return flips;
  const allowed = new Set(allowedRotations);
  for (const side of DANGEROUS_GOODS_SIDES) {
    if (!sides.includes(side)) continue;
    const alongX = side === "top" || side === "bottom";
    const middle = alongX
      ? (outline.minX + outline.maxX) / 2
      : (outline.minY + outline.maxY) / 2;
    // Outward labels on this side, counted per package.
    const outwardLabels = units.reduce(
      (count, unit, index) =>
        flips.has(index)
          ? count
          : count +
            unit.filter(
              (placement) =>
                placement.labelSide === side &&
                touchesSide(placement, side, outline, packageSizeMm),
            ).length,
      0,
    );
    let best: {
      index: number;
      size: number;
      distance: number;
      along: number;
    } | null = null;
    units.forEach((unit, index) => {
      if (flips.has(index) || excluded.has(index)) return;
      if (!unitFacesSide(unit, side, side, outline, packageSizeMm)) return;
      if (outwardLabels - unit.length <= unit.length) return;
      if (
        !unit.every((placement) =>
          allowed.has(((placement.rotation + 180) % 360) as Rotation),
        )
      )
        return;
      const along =
        unit.reduce(
          (sum, { positionMm }) => sum + (alongX ? positionMm.x : positionMm.y),
          0,
        ) / unit.length;
      const distance = Math.abs(along - middle);
      if (
        !best ||
        unit.length < best.size ||
        (unit.length === best.size &&
          (distance < best.distance - 1e-9 ||
            (Math.abs(distance - best.distance) <= 1e-9 && along < best.along)))
      ) {
        best = { index, size: unit.length, distance, along };
      }
    });
    if (best) flips.add((best as { index: number }).index);
  }
  return flips;
}

/**
 * Sides of the layer without any outer grip that shows its back, for the
 * editor's Gefahrgut check. A layer without labels has nothing to check.
 */
export function dangerousGoodsMissingSides(
  units: readonly (readonly DangerousGoodsPlacement[])[],
  packageSizeMm: RectangleSizeMm,
  sides: readonly Side[] = DANGEROUS_GOODS_SIDES,
): Side[] {
  if (!units.some((unit) => unit.some(({ labelSide }) => labelSide !== null)))
    return [];
  const outline = layerOutline(units, packageSizeMm);
  if (!outline) return [];
  return DANGEROUS_GOODS_SIDES.filter(
    (side) =>
      sides.includes(side) &&
      !units.some((unit) =>
        unitFacesSide(unit, side, oppositeSide(side), outline, packageSizeMm),
      ),
  );
}

/**
 * Sides of the layer where no outer package shows its label: Gefahrgut keeps
 * the label outward everywhere except the few turned grips.
 */
export function dangerousGoodsUnlabelledSides(
  units: readonly (readonly DangerousGoodsPlacement[])[],
  packageSizeMm: RectangleSizeMm,
  sides: readonly Side[] = DANGEROUS_GOODS_SIDES,
): Side[] {
  if (!units.some((unit) => unit.some(({ labelSide }) => labelSide !== null)))
    return [];
  const outline = layerOutline(units, packageSizeMm);
  if (!outline) return [];
  return DANGEROUS_GOODS_SIDES.filter(
    (side) =>
      sides.includes(side) &&
      !units.some((unit) =>
        unit.some(
          (placement) =>
            placement.labelSide === side &&
            touchesSide(placement, side, outline, packageSizeMm),
        ),
      ),
  );
}

/**
 * For a mirrored or rotated copy of a pattern: the transform carries the
 * back-side grips to other sides. Grips showing their back on a side that
 * does not need one turn back, then every chosen side without a back side
 * gets one by the usual rule. Returns the grip indices to turn 180°.
 */
export function retargetDangerousGoodsFlips(
  units: readonly (readonly DangerousGoodsPlacement[])[],
  packageSizeMm: RectangleSizeMm,
  allowedRotations: readonly Rotation[],
  sides: readonly Side[],
): Set<number> {
  const outline = layerOutline(units, packageSizeMm);
  if (!outline) return new Set();
  const restore = new Set<number>();
  for (const side of DANGEROUS_GOODS_SIDES) {
    if (sides.includes(side)) continue;
    units.forEach((unit, index) => {
      if (unitFacesSide(unit, side, oppositeSide(side), outline, packageSizeMm))
        restore.add(index);
    });
  }
  const restored = units.map((unit, index) =>
    restore.has(index) ? unit.map(flipDangerousGoodsPlacement) : unit,
  );
  const missing = dangerousGoodsMissingSides(restored, packageSizeMm, sides);
  const added = selectDangerousGoodsFlips(
    restored,
    packageSizeMm,
    allowedRotations,
    missing,
    restore,
  );
  return new Set([...restore, ...added]);
}
