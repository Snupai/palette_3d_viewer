import { footprintSize } from "~/domain/palletGeometry";
import type { Box } from "~/domain/palletTypes";

/** Gap between the carton face and the label so the two never z-fight. */
const LABEL_FACE_OFFSET_MM = 0.8;
/** Label patch as a share of the face: centred, 60 % wide, 40 % high. */
const LABEL_HALF_SPAN = 0.3;
const LABEL_BOTTOM = 0.3;
const LABEL_TOP = 0.7;

type Face = "top" | "right" | "bottom" | "left";

/**
 * Triangle vertices (x, y, z triples, two triangles per patch) of the printed
 * label on the carton face it points to. A corner label covers the half of
 * both adjacent faces next to that corner. Empty when the box has no label.
 */
export function packageLabelVertices(box: Box, zBottom: number): number[] {
  const label = box.labelSide;
  if (!label) return [];
  const { width, length } = footprintSize(box);
  const cx = box.rect.x;
  const cy = box.rect.y;
  const z0 = zBottom + box.height * LABEL_BOTTOM;
  const z1 = zBottom + box.height * LABEL_TOP;
  const faces: Array<{ face: Face; from: number; to: number }> =
    label === "top" ||
    label === "right" ||
    label === "bottom" ||
    label === "left"
      ? [{ face: label, from: -LABEL_HALF_SPAN, to: LABEL_HALF_SPAN }]
      : (() => {
          const [vertical, horizontal] = label.split("_") as [Face, Face];
          // Along the vertical face (top/bottom) the patch runs in X towards
          // the horizontal side, and the other way round.
          const towardsX = horizontal === "right" ? 1 : -1;
          const towardsY = vertical === "top" ? 1 : -1;
          const span = (sign: number) =>
            sign > 0 ? { from: 0.05, to: 0.4 } : { from: -0.4, to: -0.05 };
          return [
            { face: vertical, ...span(towardsX) },
            { face: horizontal, ...span(towardsY) },
          ];
        })();

  const vertices: number[] = [];
  for (const { face, from, to } of faces) {
    if (face === "left" || face === "right") {
      const x =
        cx + (face === "right" ? 1 : -1) * (width / 2 + LABEL_FACE_OFFSET_MM);
      const y0 = cy + from * length;
      const y1 = cy + to * length;
      vertices.push(x, y0, z0, x, y1, z0, x, y1, z1);
      vertices.push(x, y0, z0, x, y1, z1, x, y0, z1);
    } else {
      const y =
        cy + (face === "top" ? 1 : -1) * (length / 2 + LABEL_FACE_OFFSET_MM);
      const x0 = cx + from * width;
      const x1 = cx + to * width;
      vertices.push(x0, y, z0, x1, y, z0, x1, y, z1);
      vertices.push(x0, y, z0, x1, y, z1, x0, y, z1);
    }
  }
  return vertices;
}

/** Gefahrgut diamond: centred on the face, half-diagonal of this share. */
const HAZARD_HALF_SPAN = 0.22;

/**
 * Triangle vertices of the Gefahrgut label: a diamond (hazard placard shape)
 * centred on every carton face it faces, just outside the carton.
 */
export function packageDangerousGoodsVertices(
  box: Box,
  zBottom: number,
): number[] {
  const sides = box.dangerousGoodsSides;
  if (!sides || sides.length === 0) return [];
  const { width, length } = footprintSize(box);
  const cx = box.rect.x;
  const cy = box.rect.y;
  const zc = zBottom + box.height / 2;
  const vertices: number[] = [];
  for (const face of sides) {
    const across = face === "left" || face === "right" ? length : width;
    const h = Math.min(across, box.height) * HAZARD_HALF_SPAN;
    if (face === "left" || face === "right") {
      const x =
        cx + (face === "right" ? 1 : -1) * (width / 2 + LABEL_FACE_OFFSET_MM);
      vertices.push(x, cy, zc + h, x, cy + h, zc, x, cy, zc - h);
      vertices.push(x, cy, zc + h, x, cy, zc - h, x, cy - h, zc);
    } else {
      const y =
        cy + (face === "top" ? 1 : -1) * (length / 2 + LABEL_FACE_OFFSET_MM);
      vertices.push(cx, y, zc + h, cx + h, y, zc, cx, y, zc - h);
      vertices.push(cx, y, zc + h, cx, y, zc - h, cx - h, y, zc);
    }
  }
  return vertices;
}
