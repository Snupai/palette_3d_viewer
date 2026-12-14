import type { Corner, Rotation, Side } from "~/domain/palletTypes";

/**
 * Version of the operational candidate identity contract.
 *
 * Increment this whenever canonicalization changes in a way that can change an
 * identity fingerprint or compact candidate id.
 */
export const CANDIDATE_IDENTITY_VERSION = 1 as const;

/**
 * Version of the narrower placement-geometry equality contract.
 *
 * This version is intentionally independent from candidate identity because a
 * future release may refine one without changing the other.
 */
export const CANDIDATE_GEOMETRY_EQUALITY_VERSION = 1 as const;

export type CandidateLabelSide = Side | Corner;

export type CandidateIdentityPlacement = {
  /** Local ids are deliberately excluded from all fingerprints. */
  id?: string;
  /** Known placement/cycle order. Omission means unknown, not zero. */
  sequence?: number;
  positionMm: { x: number; y: number };
  rotation: Rotation;
  /** Omission means unknown; null means explicitly no label side. */
  labelSide?: CandidateLabelSide | null;
  /** Omission means unknown; null means explicitly not assigned to a grip. */
  gripId?: string | null;
};

export type CandidateIdentityGrip = {
  /** Local ids are canonicalized through membership and are not fingerprints. */
  id: string;
  /** Known robot/grip order. Omission means unknown. */
  sequence?: number;
  pickX: number;
  pickY: number;
  pickRotation: Rotation;
  x: number;
  y: number;
  rotation: Rotation;
  numPackages: number;
  dx: number;
  dy: number;
};

export type CandidateIdentityInput = {
  placements: readonly CandidateIdentityPlacement[];
  /** Omission means grip definitions are unknown; [] means known to be empty. */
  grips?: readonly CandidateIdentityGrip[];
};

type Presence<T> =
  | { state: "unknown" }
  | { state: "none" }
  | { state: "known"; value: T };

const rotations = new Set<Rotation>([0, 90, 180, 270]);

function finiteNumber(value: number, field: string): number {
  if (!Number.isFinite(value)) {
    throw new Error(`${field} must be finite.`);
  }
  return Object.is(value, -0) ? 0 : value;
}

function rotation(value: Rotation, field: string): Rotation {
  if (!rotations.has(value)) {
    throw new Error(`${field} must be one of 0, 90, 180, or 270.`);
  }
  return value;
}

function optionalSequence(
  value: { sequence?: number },
  field: string,
): Presence<number> {
  if (!Object.hasOwn(value, "sequence")) return { state: "unknown" };
  if (!Number.isInteger(value.sequence) || (value.sequence ?? -1) < 0) {
    throw new Error(`${field} must be a non-negative integer when known.`);
  }
  return { state: "known", value: value.sequence! };
}

function optionalNullable<T extends string>(
  value: object,
  key: string,
): Presence<T> {
  const record = value as Record<string, unknown>;
  if (!Object.hasOwn(record, key)) return { state: "unknown" };
  const property = record[key];
  if (property === null) return { state: "none" };
  if (typeof property !== "string" || property.length === 0) {
    throw new Error(`${key} must be a non-empty string, null, or omitted.`);
  }
  return { state: "known", value: property as T };
}

function geometryValue(placement: CandidateIdentityPlacement) {
  return {
    x: finiteNumber(placement.positionMm.x, "placement.positionMm.x"),
    y: finiteNumber(placement.positionMm.y, "placement.positionMm.y"),
    rotation: rotation(placement.rotation, "placement.rotation"),
  };
}

function stableValue(value: unknown): string {
  return JSON.stringify(value);
}

function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

type Keyed<T> = { key: string; value: T };

/**
 * Sorts by the serialized value without re-serializing inside the comparator.
 * The result equals sorting with `compareStrings(stableValue(a), stableValue(b))`.
 */
function sortByStableValue<T>(values: readonly T[]): Keyed<T>[] {
  return values
    .map((value) => ({ key: stableValue(value), value }))
    .sort((left, right) => compareStrings(left.key, right.key));
}

/** Joins pre-serialized array items exactly as `JSON.stringify` would. */
function stableArray(items: readonly Keyed<unknown>[]): string {
  return `[${items.map(({ key }) => key).join(",")}]`;
}

function canonicalGeometry(input: CandidateIdentityInput) {
  const placements = sortByStableValue(input.placements.map(geometryValue));

  for (let index = 1; index < placements.length; index += 1) {
    if (placements[index - 1]!.key === placements[index]!.key) {
      throw new Error(
        "Candidate geometry contains duplicate placement coordinates and orientation.",
      );
    }
  }

  return placements;
}

function canonicalGrip(
  grip: CandidateIdentityGrip,
  memberGeometry: readonly string[],
) {
  if (!Number.isInteger(grip.numPackages) || grip.numPackages <= 0) {
    throw new Error("grip.numPackages must be a positive integer.");
  }
  return {
    members: [...memberGeometry].sort(compareStrings),
    sequence: optionalSequence(grip, "grip.sequence"),
    pick: {
      x: finiteNumber(grip.pickX, "grip.pickX"),
      y: finiteNumber(grip.pickY, "grip.pickY"),
      rotation: rotation(grip.pickRotation, "grip.pickRotation"),
    },
    place: {
      x: finiteNumber(grip.x, "grip.x"),
      y: finiteNumber(grip.y, "grip.y"),
      rotation: rotation(grip.rotation, "grip.rotation"),
    },
    numPackages: grip.numPackages,
    labelOffset: {
      x: finiteNumber(grip.dx, "grip.dx"),
      y: finiteNumber(grip.dy, "grip.dy"),
    },
  };
}

function canonicalIdentity(input: CandidateIdentityInput) {
  const geometryByPlacement = new Map<CandidateIdentityPlacement, string>();
  const geometryKeys = new Set<string>();
  for (const placement of input.placements) {
    const key = stableValue(geometryValue(placement));
    if (geometryKeys.has(key)) {
      throw new Error(
        "Candidate geometry contains duplicate placement coordinates and orientation.",
      );
    }
    geometryKeys.add(key);
    geometryByPlacement.set(placement, key);
  }

  const membersByGripId = new Map<string, string[]>();
  for (const placement of input.placements) {
    const grip = optionalNullable<string>(placement, "gripId");
    if (grip.state !== "known") continue;
    const members = membersByGripId.get(grip.value) ?? [];
    members.push(geometryByPlacement.get(placement)!);
    membersByGripId.set(grip.value, members);
  }

  const canonicalGripById = new Map<string, ReturnType<typeof canonicalGrip>>();
  if (input.grips !== undefined) {
    for (const grip of input.grips) {
      if (canonicalGripById.has(grip.id)) {
        throw new Error(`Duplicate grip id "${grip.id}".`);
      }
      canonicalGripById.set(
        grip.id,
        canonicalGrip(grip, membersByGripId.get(grip.id) ?? []),
      );
    }
  }

  const placements = sortByStableValue(
    input.placements.map((placement) => {
      const grip = optionalNullable<string>(placement, "gripId");
      const canonicalGripValue =
        grip.state !== "known"
          ? grip
          : canonicalGripById.has(grip.value)
            ? {
                state: "known" as const,
                value: canonicalGripById.get(grip.value)!,
              }
            : {
                state: "unresolved" as const,
                reference: grip.value,
              };

      return {
        geometry: geometryValue(placement),
        sequence: optionalSequence(placement, "placement.sequence"),
        label: optionalNullable<CandidateLabelSide>(placement, "labelSide"),
        grip: canonicalGripValue,
      };
    }),
  );

  // Serialized in the same key order as the former object literal
  // `{ placements, gripDefinitions: { state, value? } }`.
  const gripDefinitions =
    input.grips === undefined
      ? stableValue({ state: "unknown" })
      : `{"state":"known","value":${stableArray(
          sortByStableValue([...canonicalGripById.values()]),
        )}}`;
  return `{"placements":${stableArray(placements)},"gripDefinitions":${gripDefinitions}}`;
}

/**
 * Canonical exact geometry. Orientation is retained even for square packages;
 * no tolerance, symmetry transform, or pallet-axis mirroring is applied.
 */
export function candidateGeometryFingerprint(
  input: CandidateIdentityInput,
): string {
  return `geometry-v${CANDIDATE_GEOMETRY_EQUALITY_VERSION}:${stableArray(
    canonicalGeometry(input),
  )}`;
}

/**
 * Canonical operational identity. In addition to exact geometry it preserves
 * known placement order, labels, grip partitions, pick/place data, and dx/dy.
 */
export function candidateIdentityFingerprint(
  input: CandidateIdentityInput,
): string {
  return `candidate-v${CANDIDATE_IDENTITY_VERSION}:${canonicalIdentity(input)}`;
}

/**
 * FNV-1a 64 over the UTF-8 bytes of `value`, bit-identical to the BigInt
 * reference. The hash lives in four 16-bit limbs so every product stays a
 * small exact integer. The prime is 2^40 + 0x1b3: each limb is multiplied by
 * 0x1b3 and limbs 0/1 additionally feed limbs 2/3 shifted left by 8 bits.
 * UTF-8 is encoded inline like `TextEncoder` (lone surrogates become U+FFFD).
 */
function fnv1a64(value: string): string {
  let h0 = 0x2325;
  let h1 = 0x8422;
  let h2 = 0x9ce4;
  let h3 = 0xcbf2;
  const mix = (byte: number) => {
    h0 ^= byte;
    const t0 = h0 * 0x1b3;
    const t1 = h1 * 0x1b3 + (t0 >>> 16);
    const t2 = h2 * 0x1b3 + (h0 << 8) + (t1 >>> 16);
    h3 = (h3 * 0x1b3 + (h1 << 8) + (t2 >>> 16)) & 0xffff;
    h0 = t0 & 0xffff;
    h1 = t1 & 0xffff;
    h2 = t2 & 0xffff;
  };
  for (let index = 0; index < value.length; index += 1) {
    let code = value.charCodeAt(index);
    if (code < 0x80) {
      // ASCII fast path; same arithmetic as `mix`, inlined for speed.
      h0 ^= code;
      const t0 = h0 * 0x1b3;
      const t1 = h1 * 0x1b3 + (t0 >>> 16);
      const t2 = h2 * 0x1b3 + (h0 << 8) + (t1 >>> 16);
      h3 = (h3 * 0x1b3 + (h1 << 8) + (t2 >>> 16)) & 0xffff;
      h0 = t0 & 0xffff;
      h1 = t1 & 0xffff;
      h2 = t2 & 0xffff;
      continue;
    }
    if (code < 0x800) {
      mix(0xc0 | (code >> 6));
      mix(0x80 | (code & 0x3f));
      continue;
    }
    if (code >= 0xd800 && code <= 0xdfff) {
      const next = value.charCodeAt(index + 1);
      if (code <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        index += 1;
        mix(0xf0 | (code >> 18));
        mix(0x80 | ((code >> 12) & 0x3f));
        mix(0x80 | ((code >> 6) & 0x3f));
        mix(0x80 | (code & 0x3f));
        continue;
      }
      code = 0xfffd;
    }
    mix(0xe0 | (code >> 12));
    mix(0x80 | ((code >> 6) & 0x3f));
    mix(0x80 | (code & 0x3f));
  }
  const hex = (limb: number) => limb.toString(16).padStart(4, "0");
  return hex(h3) + hex(h2) + hex(h1) + hex(h0);
}

/** Compact geometry id for an already computed geometry fingerprint. */
export function candidateGeometryIdFromFingerprint(
  geometryFingerprint: string,
): string {
  return `geometry-v${CANDIDATE_GEOMETRY_EQUALITY_VERSION}-${fnv1a64(
    geometryFingerprint,
  )}`;
}

/** Compact candidate id for an already computed identity fingerprint. */
export function candidateIdFromFingerprint(
  identityFingerprint: string,
): string {
  return `candidate-v${CANDIDATE_IDENTITY_VERSION}-${fnv1a64(
    identityFingerprint,
  )}`;
}

/** Compact geometry id; compare the full fingerprint if a hash collision occurs. */
export function createCandidateGeometryId(
  input: CandidateIdentityInput,
): string {
  return candidateGeometryIdFromFingerprint(
    candidateGeometryFingerprint(input),
  );
}

/** Compact id for tables and fixtures; the full fingerprint remains canonical. */
export function createCandidateId(input: CandidateIdentityInput): string {
  return candidateIdFromFingerprint(candidateIdentityFingerprint(input));
}

export function areCandidatesGeometricallyEqual(
  left: CandidateIdentityInput,
  right: CandidateIdentityInput,
): boolean {
  return (
    candidateGeometryFingerprint(left) === candidateGeometryFingerprint(right)
  );
}

export function haveSameCandidateIdentity(
  left: CandidateIdentityInput,
  right: CandidateIdentityInput,
): boolean {
  return (
    candidateIdentityFingerprint(left) === candidateIdentityFingerprint(right)
  );
}
