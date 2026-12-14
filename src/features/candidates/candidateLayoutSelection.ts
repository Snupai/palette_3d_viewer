import {
  rectangleSizeForRotation,
  type RectangleSizeMm,
} from "~/domain/geometry";
import type { SolverCandidate } from "~/domain/solver";

// Pure layout de-duplication. Kept free of i18n/React so the solver worker can
// run it next to the solver and deliver the selection with the result.

export const CANDIDATE_LAYOUT_POSITION_TOLERANCE_MM = 0.001;

// The list groups spacing variants, while candidateLayoutsMatch retains exact
// physical-position semantics. Stay below a half-package stagger so a shifted
// row remains a distinct pattern rather than matching its neighbouring row.
const LAYOUT_SPACING_TOLERANCE_RATIO = 1 / 3;

// Representatives match a candidate only when every footprint lies within the
// tolerance, so their spatial cells differ by at most this many cells per axis.
const SPATIAL_CELL_REACH = 2;

type CandidateLabelSide = SolverCandidate["placements"][number]["labelSide"];
type CandidatePlacements = SolverCandidate["placements"];

type CandidateLayoutFootprint = {
  index: number;
  x: number;
  y: number;
  length: number;
  width: number;
  labelSide: CandidateLabelSide;
};

/**
 * One size/label group with lookup structures built once per descriptor, so a
 * pair comparison never allocates cell keys or maps.
 */
type FootprintGroup = {
  /** Sorted by compareFootprints; indices into it identify footprints. */
  footprints: CandidateLayoutFootprint[];
  sortedX: Float64Array;
  sortedY: Float64Array;
  /** Footprint indices ordered by y (then index) for range lookups. */
  indicesByY: Int32Array;
  maxAbsCoordinate: number;
};

type CandidateLayoutDescriptor = {
  groups: Map<string, FootprintGroup>;
  exactKey: string;
  coarseKey: string;
  spatialCell: readonly [number, number, number, number];
};

type SpatialEntry = {
  descriptor: CandidateLayoutDescriptor;
  cell: readonly [number, number, number, number];
};

/** Retained representatives (all four mirror variants), indexed for lookup. */
type RepresentativeIndex = {
  exactKeys: Set<string>;
  /** coarseKey → min-x cell → occupied entries. */
  spatial: Map<string, Map<number, SpatialEntry[]>>;
};

type RankedKey = { id: string; placements: CandidatePlacements };

/**
 * Selection progress for one package size. The selection over a rank-ordered
 * list depends only on its prefix, so a later list sharing that prefix (same
 * ids, same placement arrays) continues from the stored state instead of
 * starting over — e.g. when background candidates are appended.
 */
type SelectionState = {
  ranked: RankedKey[];
  keptPositions: number[];
  /** Null when primed from a worker result; rebuilt lazily on continuation. */
  index: RepresentativeIndex | null;
};

const candidateLayoutSelectionCache = new WeakMap<
  readonly SolverCandidate[],
  Map<string, SolverCandidate[]>
>();
const selectionStates = new Map<string, SelectionState[]>();
const MAX_SELECTION_STATES = 4;
const centeredDescriptorCache = new WeakMap<
  CandidatePlacements,
  Map<string, CandidateLayoutDescriptor>
>();

function normalizedNumber(value: number): number {
  if (!Number.isFinite(value)) {
    throw new Error("Candidate layout geometry must be finite.");
  }
  return Object.is(value, -0) ? 0 : value;
}

function compareLabelSides(
  left: CandidateLabelSide,
  right: CandidateLabelSide,
): number {
  const leftValue = left ?? "";
  const rightValue = right ?? "";
  return leftValue < rightValue ? -1 : leftValue > rightValue ? 1 : 0;
}

function compareFootprints(
  left: CandidateLayoutFootprint,
  right: CandidateLayoutFootprint,
): number {
  return (
    left.y - right.y ||
    left.x - right.x ||
    left.length - right.length ||
    left.width - right.width ||
    compareLabelSides(left.labelSide, right.labelSide) ||
    left.index - right.index
  );
}

function footprintGroupKey({
  length,
  width,
  labelSide,
}: CandidateLayoutFootprint): string {
  return JSON.stringify([length, width, labelSide]);
}

function rawFootprintGroups(
  placements: CandidatePlacements,
  packageSize: RectangleSizeMm,
): Map<string, CandidateLayoutFootprint[]> {
  const groups = new Map<string, CandidateLayoutFootprint[]>();
  placements.forEach(({ positionMm, rotation, labelSide }, index) => {
    const footprint = rectangleSizeForRotation(packageSize, rotation);
    const entry: CandidateLayoutFootprint = {
      index,
      x: normalizedNumber(positionMm.x),
      y: normalizedNumber(positionMm.y),
      length: footprint.length,
      width: footprint.width,
      labelSide,
    };
    const key = footprintGroupKey(entry);
    const entries = groups.get(key) ?? [];
    entries.push(entry);
    groups.set(key, entries);
  });
  for (const entries of groups.values()) entries.sort(compareFootprints);
  return groups;
}

function flattenedFootprints(
  groups: Map<string, readonly CandidateLayoutFootprint[]>,
): CandidateLayoutFootprint[] {
  return [...groups.values()].flat().sort(compareFootprints);
}

function candidateLayoutExactKey(
  groups: Map<string, readonly CandidateLayoutFootprint[]>,
): string {
  return JSON.stringify(
    flattenedFootprints(groups).map(({ x, y, length, width, labelSide }) => ({
      x,
      y,
      length,
      width,
      labelSide,
    })),
  );
}

function candidateLayoutCoarseKey(
  groups: Map<string, readonly CandidateLayoutFootprint[]>,
): string {
  return JSON.stringify(
    [...groups.entries()]
      .map(([key, footprints]) => [key, footprints.length] as const)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)),
  );
}

function spatialCell(
  footprints: readonly CandidateLayoutFootprint[],
  toleranceMm: number,
): readonly [number, number, number, number] {
  if (footprints.length === 0) return [0, 0, 0, 0];
  let minX = footprints[0]!.x;
  let minY = footprints[0]!.y;
  let maxX = minX;
  let maxY = minY;
  for (let index = 1; index < footprints.length; index += 1) {
    const footprint = footprints[index]!;
    minX = Math.min(minX, footprint.x);
    minY = Math.min(minY, footprint.y);
    maxX = Math.max(maxX, footprint.x);
    maxY = Math.max(maxY, footprint.y);
  }
  return [minX, minY, maxX, maxY].map((value) =>
    Math.floor(value / toleranceMm),
  ) as [number, number, number, number];
}

function indexFootprintGroup(
  footprints: CandidateLayoutFootprint[],
): FootprintGroup {
  const count = footprints.length;
  const sortedX = new Float64Array(count);
  const sortedY = new Float64Array(count);
  const indicesByY = new Int32Array(count);
  let maxAbsCoordinate = 0;
  for (let index = 0; index < count; index += 1) {
    const { x, y } = footprints[index]!;
    sortedX[index] = x;
    sortedY[index] = y;
    indicesByY[index] = index;
    maxAbsCoordinate = Math.max(maxAbsCoordinate, Math.abs(x), Math.abs(y));
  }
  sortedX.sort();
  sortedY.sort();
  indicesByY.sort(
    (left, right) => footprints[left]!.y - footprints[right]!.y || left - right,
  );
  return { footprints, sortedX, sortedY, indicesByY, maxAbsCoordinate };
}

function describeFootprintGroups(
  groups: Map<string, CandidateLayoutFootprint[]>,
  toleranceMm: number,
): CandidateLayoutDescriptor {
  const indexed = new Map<string, FootprintGroup>();
  for (const [key, footprints] of groups) {
    indexed.set(key, indexFootprintGroup(footprints));
  }
  return {
    groups: indexed,
    exactKey: candidateLayoutExactKey(groups),
    coarseKey: candidateLayoutCoarseKey(groups),
    spatialCell: spatialCell(flattenedFootprints(groups), toleranceMm),
  };
}

function footprintsOf(
  descriptor: CandidateLayoutDescriptor,
): Map<string, CandidateLayoutFootprint[]> {
  const groups = new Map<string, CandidateLayoutFootprint[]>();
  for (const [key, group] of descriptor.groups) {
    groups.set(key, group.footprints);
  }
  return groups;
}

function centeredLayout(
  placements: CandidatePlacements,
  packageSize: RectangleSizeMm,
  toleranceMm: number,
): CandidateLayoutDescriptor {
  const groups = rawFootprintGroups(placements, packageSize);
  const footprints = flattenedFootprints(groups);
  if (footprints.length > 0) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of footprints) {
      minX = Math.min(minX, p.x - p.length / 2);
      maxX = Math.max(maxX, p.x + p.length / 2);
      minY = Math.min(minY, p.y - p.width / 2);
      maxY = Math.max(maxY, p.y + p.width / 2);
    }
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    // These footprints are copies; the selected candidate keeps its exact
    // coordinates, yaw, labels, grips, score and identity.
    for (const footprint of footprints) {
      footprint.x = normalizedNumber(footprint.x - centerX);
      footprint.y = normalizedNumber(footprint.y - centerY);
    }
  }
  return describeFootprintGroups(groups, toleranceMm);
}

function cachedCenteredLayout(
  placements: CandidatePlacements,
  packageSize: RectangleSizeMm,
  toleranceMm: number,
): CandidateLayoutDescriptor {
  const key = `${packageSize.length},${packageSize.width},${toleranceMm}`;
  let bySize = centeredDescriptorCache.get(placements);
  if (!bySize) {
    bySize = new Map();
    centeredDescriptorCache.set(placements, bySize);
  }
  let descriptor = bySize.get(key);
  if (!descriptor) {
    descriptor = centeredLayout(placements, packageSize, toleranceMm);
    bySize.set(key, descriptor);
  }
  return descriptor;
}

function reflectedLayouts(
  descriptor: CandidateLayoutDescriptor,
  toleranceMm: number,
): CandidateLayoutDescriptor[] {
  // These four transforms preserve every rectangular pallet's axes. Do not
  // exchange length and width without knowing whether the pallet is square.
  const variants = [descriptor];
  const footprints = flattenedFootprints(footprintsOf(descriptor));
  for (const [mirrorX, mirrorY] of [
    [true, false],
    [false, true],
    [true, true],
  ]) {
    const groups = new Map<string, CandidateLayoutFootprint[]>();
    for (const footprint of footprints) {
      let labelSide = footprint.labelSide;
      if (mirrorX && (labelSide === "left" || labelSide === "right")) {
        labelSide = labelSide === "left" ? "right" : "left";
      }
      if (mirrorY && (labelSide === "top" || labelSide === "bottom")) {
        labelSide = labelSide === "top" ? "bottom" : "top";
      }
      const reflected = {
        ...footprint,
        x: normalizedNumber(mirrorX ? -footprint.x : footprint.x),
        y: normalizedNumber(mirrorY ? -footprint.y : footprint.y),
        labelSide,
      };
      const key = footprintGroupKey(reflected);
      const entries = groups.get(key) ?? [];
      entries.push(reflected);
      groups.set(key, entries);
    }
    for (const entries of groups.values()) entries.sort(compareFootprints);
    variants.push(describeFootprintGroups(groups, toleranceMm));
  }
  return variants;
}

function coordinateEpsilon(left: number, right: number): number {
  return Number.EPSILON * Math.max(1, Math.abs(left), Math.abs(right)) * 8;
}

function withinTolerance(
  left: number,
  right: number,
  toleranceMm: number,
): boolean {
  return Math.abs(left - right) <= toleranceMm + coordinateEpsilon(left, right);
}

/**
 * Necessary condition for a tolerance matching: if every footprint pairs with
 * one within the tolerance, the sorted coordinate lists agree element-wise
 * within it as well. The bound is loosened beyond any rounding so this only
 * rejects pairs the exact matching would reject too.
 */
function sortedCoordinatesAgree(
  left: Float64Array,
  right: Float64Array,
  boundMm: number,
): boolean {
  for (let index = 0; index < left.length; index += 1) {
    if (Math.abs(left[index]! - right[index]!) > boundMm) return false;
  }
  return true;
}

/** First position in `indicesByY` whose footprint y is not below `minY`. */
function lowerBoundByY(group: FootprintGroup, minY: number): number {
  let low = 0;
  let high = group.indicesByY.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (group.footprints[group.indicesByY[middle]!]!.y < minY) low = middle + 1;
    else high = middle;
  }
  return low;
}

type AdjacencyEntry = {
  candidateIndex: number;
  deltaX: number;
  deltaY: number;
};

function compareAdjacency(left: AdjacencyEntry, right: AdjacencyEntry): number {
  return (
    Math.max(left.deltaX, left.deltaY) - Math.max(right.deltaX, right.deltaY) ||
    left.deltaX + left.deltaY - (right.deltaX + right.deltaY) ||
    left.candidateIndex - right.candidateIndex
  );
}

function footprintsMatch(
  sourceGroup: FootprintGroup,
  candidateGroup: FootprintGroup,
  toleranceMm: number,
  matchedOffsets?: Array<{ x: number; y: number }>,
): boolean {
  const source = sourceGroup.footprints;
  const candidate = candidateGroup.footprints;
  if (source.length !== candidate.length) return false;

  const roundingSlack =
    4 *
    coordinateEpsilon(
      sourceGroup.maxAbsCoordinate,
      candidateGroup.maxAbsCoordinate,
    );
  const boundMm = toleranceMm + roundingSlack;
  if (
    !sortedCoordinatesAgree(
      sourceGroup.sortedX,
      candidateGroup.sortedX,
      boundMm,
    ) ||
    !sortedCoordinatesAgree(
      sourceGroup.sortedY,
      candidateGroup.sortedY,
      boundMm,
    )
  ) {
    return false;
  }

  // Every candidate footprint within the tolerance, in the same order the
  // matching always used; the chosen assignment decides the spacing check.
  const searchReachMm = boundMm * 1.5;
  const adjacency: AdjacencyEntry[][] = [];
  for (const sourceFootprint of source) {
    const entries: AdjacencyEntry[] = [];
    const { indicesByY } = candidateGroup;
    for (
      let position = lowerBoundByY(
        candidateGroup,
        sourceFootprint.y - searchReachMm,
      );
      position < indicesByY.length;
      position += 1
    ) {
      const candidateIndex = indicesByY[position]!;
      const candidateFootprint = candidate[candidateIndex]!;
      if (candidateFootprint.y > sourceFootprint.y + searchReachMm) break;
      if (
        withinTolerance(sourceFootprint.x, candidateFootprint.x, toleranceMm) &&
        withinTolerance(sourceFootprint.y, candidateFootprint.y, toleranceMm)
      ) {
        entries.push({
          candidateIndex,
          deltaX: Math.abs(sourceFootprint.x - candidateFootprint.x),
          deltaY: Math.abs(sourceFootprint.y - candidateFootprint.y),
        });
      }
    }
    // A footprint without any partner can never be matched.
    if (entries.length === 0) return false;
    if (entries.length > 1) entries.sort(compareAdjacency);
    adjacency.push(entries);
  }

  const sourceOrder = source
    .map((_, sourceIndex) => sourceIndex)
    .sort(
      (left, right) =>
        adjacency[left]!.length - adjacency[right]!.length ||
        compareFootprints(source[left]!, source[right]!),
    );
  const sourceForCandidate = new Int32Array(candidate.length).fill(-1);
  const visited = new Uint8Array(candidate.length);

  const assign = (sourceIndex: number): boolean => {
    for (const { candidateIndex } of adjacency[sourceIndex]!) {
      if (visited[candidateIndex]) continue;
      visited[candidateIndex] = 1;
      const displacedSource = sourceForCandidate[candidateIndex]!;
      if (displacedSource === -1 || assign(displacedSource)) {
        sourceForCandidate[candidateIndex] = sourceIndex;
        return true;
      }
    }
    return false;
  };

  for (const sourceIndex of sourceOrder) {
    visited.fill(0);
    if (!assign(sourceIndex)) return false;
  }
  if (matchedOffsets) {
    candidate.forEach((footprint, candidateIndex) => {
      const sourceFootprint = source[sourceForCandidate[candidateIndex]!]!;
      matchedOffsets.push({
        x: footprint.x - sourceFootprint.x,
        y: footprint.y - sourceFootprint.y,
      });
    });
  }
  return true;
}

function descriptorsMatch(
  left: CandidateLayoutDescriptor,
  right: CandidateLayoutDescriptor,
  toleranceMm: number,
  compareRelativeSpacing = false,
): boolean {
  if (left.coarseKey !== right.coarseKey) return false;
  const offsets = compareRelativeSpacing
    ? ([] as Array<{ x: number; y: number }>)
    : undefined;
  for (const [key, leftGroup] of left.groups) {
    const rightGroup = right.groups.get(key);
    if (
      !rightGroup ||
      !footprintsMatch(leftGroup, rightGroup, toleranceMm, offsets)
    ) {
      return false;
    }
  }
  // Centering splits a row's shift between both rows. Bound the relative
  // displacement as well so half-package offsets cannot disappear that way.
  if (offsets?.length) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const { x, y } of offsets) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    if (
      !withinTolerance(minX, maxX, toleranceMm) ||
      !withinTolerance(minY, maxY, toleranceMm)
    ) {
      return false;
    }
  }
  return true;
}

function createRepresentativeIndex(): RepresentativeIndex {
  return { exactKeys: new Set(), spatial: new Map() };
}

function addRepresentative(
  index: RepresentativeIndex,
  descriptor: CandidateLayoutDescriptor,
  toleranceMm: number,
): void {
  // Index only retained representatives. Approximate matches must not form
  // a chain that gradually swallows a genuinely different arrangement.
  for (const variant of reflectedLayouts(descriptor, toleranceMm)) {
    index.exactKeys.add(variant.exactKey);
    let byMinX = index.spatial.get(variant.coarseKey);
    if (!byMinX) {
      byMinX = new Map();
      index.spatial.set(variant.coarseKey, byMinX);
    }
    const cell = variant.spatialCell;
    const entries = byMinX.get(cell[0]) ?? [];
    entries.push({ descriptor: variant, cell });
    byMinX.set(cell[0], entries);
  }
}

function matchesRepresentative(
  index: RepresentativeIndex,
  descriptor: CandidateLayoutDescriptor,
  toleranceMm: number,
): boolean {
  if (index.exactKeys.has(descriptor.exactKey)) return true;
  const byMinX = index.spatial.get(descriptor.coarseKey);
  if (!byMinX) return false;
  const cell = descriptor.spatialCell;
  for (
    let minX = cell[0] - SPATIAL_CELL_REACH;
    minX <= cell[0] + SPATIAL_CELL_REACH;
    minX += 1
  ) {
    for (const entry of byMinX.get(minX) ?? []) {
      if (
        Math.abs(entry.cell[1] - cell[1]) <= SPATIAL_CELL_REACH &&
        Math.abs(entry.cell[2] - cell[2]) <= SPATIAL_CELL_REACH &&
        Math.abs(entry.cell[3] - cell[3]) <= SPATIAL_CELL_REACH &&
        descriptorsMatch(entry.descriptor, descriptor, toleranceMm, true)
      ) {
        return true;
      }
    }
  }
  return false;
}

export function candidateLayoutKey(
  candidate: SolverCandidate,
  packageSize: RectangleSizeMm,
): string {
  return candidateLayoutExactKey(
    rawFootprintGroups(candidate.placements, packageSize),
  );
}

export function candidateLayoutsMatch(
  left: SolverCandidate,
  right: SolverCandidate,
  packageSize: RectangleSizeMm,
  toleranceMm = CANDIDATE_LAYOUT_POSITION_TOLERANCE_MM,
): boolean {
  if (!Number.isFinite(toleranceMm) || toleranceMm < 0) {
    throw new Error(
      "Candidate layout tolerance must be finite and non-negative.",
    );
  }
  if (left.placements.length !== right.placements.length) return false;
  if (toleranceMm === 0) {
    return (
      candidateLayoutKey(left, packageSize) ===
      candidateLayoutKey(right, packageSize)
    );
  }
  const describe = (candidate: SolverCandidate) =>
    describeFootprintGroups(
      rawFootprintGroups(candidate.placements, packageSize),
      CANDIDATE_LAYOUT_POSITION_TOLERANCE_MM,
    );
  return descriptorsMatch(describe(left), describe(right), toleranceMm);
}

function selectionTolerance(packageSize: RectangleSizeMm): number {
  return Math.max(
    CANDIDATE_LAYOUT_POSITION_TOLERANCE_MM,
    Math.min(packageSize.length, packageSize.width) *
      LAYOUT_SPACING_TOLERANCE_RATIO,
  );
}

function packageSizeKey(packageSize: RectangleSizeMm): string {
  return `${packageSize.length},${packageSize.width}`;
}

function rankCandidates(
  candidates: readonly SolverCandidate[],
): SolverCandidate[] {
  return [...candidates].sort(
    (left, right) =>
      left.rank - right.rank ||
      (left.id < right.id ? -1 : left.id > right.id ? 1 : 0),
  );
}

function cacheSelection(
  candidates: readonly SolverCandidate[],
  sizeKey: string,
  representatives: SolverCandidate[],
): void {
  const cachedByPackageSize =
    candidateLayoutSelectionCache.get(candidates) ??
    new Map<string, SolverCandidate[]>();
  cachedByPackageSize.set(sizeKey, representatives);
  candidateLayoutSelectionCache.set(candidates, cachedByPackageSize);
}

function storeSelectionState(sizeKey: string, state: SelectionState): void {
  const states = selectionStates.get(sizeKey) ?? [];
  states.push(state);
  if (states.length > MAX_SELECTION_STATES) states.shift();
  selectionStates.set(sizeKey, states);
  // Bound the number of package sizes as well (oldest first).
  selectionStates.delete(sizeKey);
  selectionStates.set(sizeKey, states);
  while (selectionStates.size > MAX_SELECTION_STATES) {
    selectionStates.delete(selectionStates.keys().next().value!);
  }
}

function sharedPrefixLength(
  state: SelectionState,
  rankedCandidates: readonly SolverCandidate[],
): number {
  const limit = Math.min(state.ranked.length, rankedCandidates.length);
  let length = 0;
  while (
    length < limit &&
    state.ranked[length]!.id === rankedCandidates[length]!.id &&
    state.ranked[length]!.placements === rankedCandidates[length]!.placements
  ) {
    length += 1;
  }
  return length;
}

/**
 * Picks the best-ranked candidate of every distinct layout. A candidate is
 * kept unless one already kept representative — or one of its mirror images —
 * matches it within the spacing tolerance; matches never chain transitively.
 */
export function selectDistinctCandidateLayouts(
  candidates: readonly SolverCandidate[],
  packageSize: RectangleSizeMm,
): SolverCandidate[] {
  const sizeKey = packageSizeKey(packageSize);
  const cached = candidateLayoutSelectionCache.get(candidates)?.get(sizeKey);
  if (cached !== undefined) return cached;

  const rankedCandidates = rankCandidates(candidates);
  const toleranceMm = selectionTolerance(packageSize);
  // Continue from the stored selection sharing the longest rank-order prefix.
  const states = selectionStates.get(sizeKey) ?? [];
  let previous: SelectionState | undefined;
  let reusable = 0;
  for (const state of states) {
    const length = sharedPrefixLength(state, rankedCandidates);
    if (length > reusable) {
      previous = state;
      reusable = length;
    }
  }

  let keptPositions: number[];
  let index: RepresentativeIndex | null;
  if (previous && reusable === rankedCandidates.length) {
    // Nothing new to examine (e.g. a list the worker already selected).
    // The index stays with its owner so no two states share a mutable one.
    keptPositions = previous.keptPositions.filter(
      (position) => position < reusable,
    );
    index = null;
  } else if (
    previous &&
    reusable === previous.ranked.length &&
    previous.index
  ) {
    // Take the state over; the extended list supersedes it.
    keptPositions = previous.keptPositions;
    index = previous.index;
    states.splice(states.indexOf(previous), 1);
  } else {
    keptPositions = (previous?.keptPositions ?? []).filter(
      (position) => position < reusable,
    );
    index = createRepresentativeIndex();
    for (const position of keptPositions) {
      addRepresentative(
        index,
        cachedCenteredLayout(
          rankedCandidates[position]!.placements,
          packageSize,
          toleranceMm,
        ),
        toleranceMm,
      );
    }
  }

  for (
    let position = reusable;
    position < rankedCandidates.length;
    position += 1
  ) {
    index ??= createRepresentativeIndex();
    const descriptor = cachedCenteredLayout(
      rankedCandidates[position]!.placements,
      packageSize,
      toleranceMm,
    );
    if (matchesRepresentative(index, descriptor, toleranceMm)) continue;
    addRepresentative(index, descriptor, toleranceMm);
    keptPositions.push(position);
  }

  storeSelectionState(sizeKey, {
    ranked: rankedCandidates.map(({ id, placements }) => ({ id, placements })),
    keptPositions,
    index,
  });
  const representatives = keptPositions.map(
    (position) => rankedCandidates[position]!,
  );
  cacheSelection(candidates, sizeKey, representatives);
  return representatives;
}

/** Ids of `selectDistinctCandidateLayouts`, in order, for the worker wire. */
export function distinctCandidateLayoutIds(
  candidates: readonly SolverCandidate[],
  packageSize: RectangleSizeMm,
): string[] {
  return selectDistinctCandidateLayouts(candidates, packageSize).map(
    ({ id }) => id,
  );
}

/**
 * Seeds the selection with ids computed elsewhere (the solver worker) for
 * exactly this candidate array, so the UI thread does not recompute it and a
 * later appended list continues from it. Ids that do not resolve to unique
 * candidates in rank order are ignored.
 */
export function primeDistinctCandidateLayouts(
  candidates: readonly SolverCandidate[],
  packageSize: RectangleSizeMm,
  selectedIds: readonly string[],
): boolean {
  const rankedCandidates = rankCandidates(candidates);
  const positionById = new Map<string, number>();
  rankedCandidates.forEach(({ id }, position) => {
    positionById.set(id, positionById.has(id) ? -1 : position);
  });
  const keptPositions: number[] = [];
  for (const id of selectedIds) {
    const position = positionById.get(id);
    if (
      position === undefined ||
      position < 0 ||
      (keptPositions.length > 0 && position <= keptPositions.at(-1)!)
    ) {
      return false;
    }
    keptPositions.push(position);
  }
  if (rankedCandidates.length > 0 && keptPositions[0] !== 0) return false;

  const sizeKey = packageSizeKey(packageSize);
  storeSelectionState(sizeKey, {
    ranked: rankedCandidates.map(({ id, placements }) => ({ id, placements })),
    keptPositions,
    index: null,
  });
  cacheSelection(
    candidates,
    sizeKey,
    keptPositions.map((position) => rankedCandidates[position]!),
  );
  return true;
}
