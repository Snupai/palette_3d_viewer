import { placementRectangleBounds } from "~/domain/geometry";
import type { RectangleSizeMm } from "~/domain/geometry";
import type { Rotation, Side } from "~/domain/palletTypes";
import type { CandidateLabelSide } from "~/domain/solver/candidateIdentity";

/**
 * Gefahrgut (dangerous goods): the Gefahrgut label sits on chosen faces of the
 * box (by default the face opposite the product label). On every side of every
 * layer at least one outer package must show such a face. Where a side does
 * not already show one, one grip at that edge turns 180° in place; all other
 * packages keep their product label outward.
 */

export const DANGEROUS_GOODS_SIDES = [
  "bottom",
  "right",
  "top",
  "left",
] as const satisfies readonly Side[];

/** Sides in counter-clockwise order, as used for package yaw. */
const COUNTERCLOCKWISE: readonly Side[] = ["right", "top", "left", "bottom"];

const OPPOSITE_SIDE: Record<Side, Side> = {
  top: "bottom",
  bottom: "top",
  left: "right",
  right: "left",
};

export function oppositeSide(side: Side): Side {
  return OPPOSITE_SIDE[side];
}

function turnSide(side: Side, quarterTurns: number): Side {
  return COUNTERCLOCKWISE[(COUNTERCLOCKWISE.indexOf(side) + quarterTurns) % 4]!;
}

function isSide(label: CandidateLabelSide | null): label is Side {
  return (
    label === "top" ||
    label === "bottom" ||
    label === "left" ||
    label === "right"
  );
}

/**
 * Where the Gefahrgut label sits relative to the product label, as quarter
 * turns counter-clockwise from the label face (2 = opposite face). Null when
 * the package is not dangerous goods or has no single product label face to
 * measure from. Faces use the package frame of `labelSidesAtPickup`.
 */
export function dangerousGoodsFaceTurnsOf(packageSpec: {
  dangerousGoods?: boolean;
  dangerousGoodsFaces?: readonly Side[];
  labelSidesAtPickup: readonly Side[];
}): readonly number[] | null {
  if (!packageSpec.dangerousGoods) return null;
  if (packageSpec.labelSidesAtPickup.length !== 1) return null;
  const label = packageSpec.labelSidesAtPickup[0]!;
  const faces = packageSpec.dangerousGoodsFaces ?? [oppositeSide(label)];
  const turns = [
    ...new Set(
      faces.map(
        (face) =>
          (COUNTERCLOCKWISE.indexOf(face) -
            COUNTERCLOCKWISE.indexOf(label) +
            4) %
          4,
      ),
    ),
  ]
    .filter((turn) => turn !== 0)
    .sort((left, right) => left - right);
  return turns.length > 0 ? turns : null;
}

export type DangerousGoodsPlacement = {
  positionMm: { x: number; y: number };
  rotation: Rotation;
  labelSide: CandidateLabelSide | null;
};

/** Tolerance for "touches the outline of the layer". */
const OUTER_EDGE_TOLERANCE_MM = 1;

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

/** World sides on which a package with this label shows a Gefahrgut label. */
export function dangerousGoodsSidesForLabel(
  labelSide: CandidateLabelSide | null,
  faceTurns: readonly number[],
): Side[] {
  return isSide(labelSide)
    ? faceTurns.map((turn) => turnSide(labelSide, turn))
    : [];
}

/** Whether the package shows a Gefahrgut face towards `side`. */
function showsDangerousGoods(
  placement: DangerousGoodsPlacement,
  side: Side,
  faceTurns: readonly number[],
): boolean {
  const label = placement.labelSide;
  return (
    isSide(label) && faceTurns.some((turn) => turnSide(label, turn) === side)
  );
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

function hasLabels(
  units: readonly (readonly DangerousGoodsPlacement[])[],
): boolean {
  return units.some((unit) => unit.some(({ labelSide }) => isSide(labelSide)));
}

/**
 * Picks, per pallet side without a visible Gefahrgut face, the grip at that
 * edge that turns 180° in place so one of its edge packages shows a Gefahrgut
 * face. Grips may run inward; only their edge packages are visible. Product
 * labels never become the minority: counting edge packages, a grip only turns
 * if at least as many outward labels remain on that side as it turns away
 * (half and half is fine), so a side whose only outward labels sit in one grip
 * keeps them (and the editor warns). Fewer
 * edge packages win, then the grip closest to the middle of the side (ties:
 * lower coordinate). Depends only on geometry, never on the order of `units`.
 * Returns the grip indices to turn.
 */
export function selectDangerousGoodsFlips(
  units: readonly (readonly DangerousGoodsPlacement[])[],
  packageSizeMm: RectangleSizeMm,
  allowedRotations: readonly Rotation[],
  faceTurns: readonly number[],
  /**
   * Sides allowed to lose all their outward labels in this layer: sides that
   * show no Gefahrgut label on any layer of the stack otherwise.
   */
  relaxedSides: readonly Side[] = [],
): Set<number> {
  const flips = new Set<number>();
  const outline = layerOutline(units, packageSizeMm);
  if (!outline || faceTurns.length === 0) return flips;
  const allowed = new Set(allowedRotations);
  const current = (index: number) =>
    flips.has(index)
      ? units[index]!.map(flipDangerousGoodsPlacement)
      : units[index]!;
  for (const side of DANGEROUS_GOODS_SIDES) {
    const edgeOf = (unit: readonly DangerousGoodsPlacement[]) =>
      unit.filter((placement) =>
        touchesSide(placement, side, outline, packageSizeMm),
      );
    const alreadyShown = units.some((_, index) =>
      edgeOf(current(index)).some((placement) =>
        showsDangerousGoods(placement, side, faceTurns),
      ),
    );
    if (alreadyShown) continue;
    const outwardLabels = units.reduce(
      (count, _, index) =>
        count +
        edgeOf(current(index)).filter(({ labelSide }) => labelSide === side)
          .length,
      0,
    );
    const alongX = side === "top" || side === "bottom";
    const middle = alongX
      ? (outline.minX + outline.maxX) / 2
      : (outline.minY + outline.maxY) / 2;
    let best: {
      index: number;
      size: number;
      distance: number;
      along: number;
    } | null = null;
    units.forEach((unit, index) => {
      if (flips.has(index)) return;
      const edge = edgeOf(unit);
      if (edge.length === 0) return;
      if (
        !edge.some((placement) =>
          showsDangerousGoods(
            flipDangerousGoodsPlacement(placement),
            side,
            faceTurns,
          ),
        )
      )
        return;
      const turnedAway = edge.filter(
        ({ labelSide }) => labelSide === side,
      ).length;
      if (
        turnedAway > 0 &&
        !relaxedSides.includes(side) &&
        outwardLabels - turnedAway < turnedAway
      )
        return;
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
        edge.length < best.size ||
        (edge.length === best.size &&
          (distance < best.distance - 1e-9 ||
            (Math.abs(distance - best.distance) <= 1e-9 && along < best.along)))
      ) {
        best = { index, size: edge.length, distance, along };
      }
    });
    if (best) flips.add((best as { index: number }).index);
  }
  return flips;
}

/**
 * Sides of the layer where no outer package shows a Gefahrgut face, for the
 * editor's check. A layer without labels has nothing to check.
 */
export function dangerousGoodsMissingSides(
  units: readonly (readonly DangerousGoodsPlacement[])[],
  packageSizeMm: RectangleSizeMm,
  faceTurns: readonly number[],
): Side[] {
  if (!hasLabels(units)) return [];
  const outline = layerOutline(units, packageSizeMm);
  if (!outline) return [];
  return DANGEROUS_GOODS_SIDES.filter(
    (side) =>
      !units.some((unit) =>
        unit.some(
          (placement) =>
            touchesSide(placement, side, outline, packageSizeMm) &&
            showsDangerousGoods(placement, side, faceTurns),
        ),
      ),
  );
}

/**
 * Sides where outer packages were turned so that no product label faces out
 * any more (an edge package's label faces inward and none faces out).
 */
export function dangerousGoodsUnlabelledSides(
  units: readonly (readonly DangerousGoodsPlacement[])[],
  packageSizeMm: RectangleSizeMm,
): Side[] {
  if (!hasLabels(units)) return [];
  const outline = layerOutline(units, packageSizeMm);
  if (!outline) return [];
  const edge = (side: Side) =>
    units.flatMap((unit) =>
      unit.filter((placement) =>
        touchesSide(placement, side, outline, packageSizeMm),
      ),
    );
  return DANGEROUS_GOODS_SIDES.filter((side) => {
    const packages = edge(side);
    return (
      packages.some(({ labelSide }) => labelSide === oppositeSide(side)) &&
      !packages.some(({ labelSide }) => labelSide === side)
    );
  });
}

/** Packages grouped as they turn: per grip, ungripped packages alone. */
export function dangerousGoodsUnits<
  T extends DangerousGoodsPlacement & { gripId: string | null },
>(placements: readonly T[]): T[][] {
  const byGrip = new Map<string, T[]>();
  const units: T[][] = [];
  for (const placement of placements) {
    if (placement.gripId === null) {
      units.push([placement]);
      continue;
    }
    const unit = byGrip.get(placement.gripId);
    if (unit) unit.push(placement);
    else {
      const created = [placement];
      byGrip.set(placement.gripId, created);
      units.push(created);
    }
  }
  return units;
}
