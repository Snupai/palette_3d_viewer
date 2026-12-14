import type { SuctionRemainderPolicy } from "~/domain/robotics/grouping";
import type { PlacementGeometry, RectangleBoundsMm } from "~/domain/geometry";
import type { LayerSymmetry } from "~/domain/geometry/transforms";
import type { RegionSearchBudget } from "~/domain/solver/region-topology/model";
import type {
  CandidateIdentityGrip,
  CandidateIdentityPlacement,
} from "~/domain/solver/candidateIdentity";
import type { Rotation, Side } from "~/domain/palletTypes";

export const BASE_GENERATOR_FAMILIES = [
  "row",
  "block",
  "justified-grid",
  "pinwheel",
  "nested-side",
  "edge-ring",
  "mixed-orientation",
  "crossed-strip",
  "stepped-strip",
  "stepped-block",
  "slice-grid",
  "paired-grid",
  "mosaic",
  "rounded-slice",
  "anchored-ring",
  "capped-ring",
  "asymmetric-ring",
  "nested-edge",
  "nested-strip",
  "staircase",
  "staircase-variable",
  "staircase-exchange",
  "block-plan",
] as const;

export type BaseGeneratorFamily = (typeof BASE_GENERATOR_FAMILIES)[number];
export type GeneratorFamily = BaseGeneratorFamily | "symmetry";

export type PackageInletOrientation = "lengthwise" | "crosswise";

export type SolverPackageInput = {
  shape: string;
  dimensionsMm: {
    length: number;
    width: number;
  };
  clearanceMm: number;
  inletOrientation?: PackageInletOrientation;
};

export type RequiredCandidateShape = "any" | "rectangular-block";

export type RectangularBlockFootprintPolicy =
  | "fill-generation-bounds"
  | "compact-centered";

export type SolverInputConstraints = {
  allowedRotations?: readonly Rotation[];
  edgeClearanceMm?: number;
  minimumPackageCount?: number;
  maximumPackageCount?: number;
  maxPlacements?: number;
  maxBands?: number;
  maxCandidatesPerGenerator?: number;
  provisionalPackagesPerCycle?: number;
  suctionRemainderPolicy?: SuctionRemainderPolicy;
  allowMixedPackageOrientations?: boolean;
  /** Physical side carrying the label when package yaw is 0; null disables nearest-edge yaw preference. */
  unrotatedPackageLabelSide?: Side | null;
  /** Gefahrgut: turn one outer grip per side so its back faces outward. */
  dangerousGoods?: boolean;
  /** Gefahrgut faces as quarter turns from the label; absent = opposite (2). */
  dangerousGoodsFaceTurns?: readonly number[];
  requiredShape?: RequiredCandidateShape;
  rectangularBlockFootprintPolicy?: RectangularBlockFootprintPolicy;
};

export type LayerSolverInput = {
  package: SolverPackageInput;
  /** Physical pallet deck, independent of overhang, underhang, and generation bounds. */
  physicalPalletBoundsMm?: RectangleBoundsMm;
  envelopeMm: RectangleBoundsMm;
  generationBoundsMm?: RectangleBoundsMm;
  constraints?: SolverInputConstraints;
};

export type NormalizedSolverConstraints = {
  allowedRotations: readonly Rotation[];
  edgeClearanceMm: number;
  minimumPackageCount: number;
  maximumPackageCount: number;
  maxPlacements: number;
  maxBands: number;
  maxCandidatesPerGenerator: number;
  provisionalPackagesPerCycle: number;
  suctionRemainderPolicy: SuctionRemainderPolicy;
  allowMixedPackageOrientations: boolean;
  unrotatedPackageLabelSide: Side | null;
  /** Gefahrgut; absent means off. */
  dangerousGoods?: boolean;
  dangerousGoodsFaceTurns?: readonly number[];
  requiredShape: RequiredCandidateShape;
  rectangularBlockFootprintPolicy: RectangularBlockFootprintPolicy;
};

export type NormalizedLayerSolverInput = Omit<
  LayerSolverInput,
  "package" | "constraints" | "generationBoundsMm" | "physicalPalletBoundsMm"
> & {
  package: Omit<SolverPackageInput, "inletOrientation"> & {
    inletOrientation: PackageInletOrientation;
  };
  constraints: NormalizedSolverConstraints;
  physicalPalletBoundsMm: RectangleBoundsMm | null;
  usableEnvelopeMm: RectangleBoundsMm;
  generationBoundsMm: RectangleBoundsMm;
};

export type GeneratorParameter = string | number | boolean | null;

export type GeneratorProvenance = {
  family: GeneratorFamily;
  variant: string;
  symmetry?: LayerSymmetry;
  sourceGeometryKey?: string;
  parameters?: Readonly<Record<string, GeneratorParameter>>;
};

export type GeneratedPlacement = PlacementGeometry & {
  /** Deliberately excluded from canonical geometry and candidate identity. */
  transientId?: string;
};

export type GeneratedCandidateDraft = {
  placements: readonly GeneratedPlacement[];
  provenance: readonly GeneratorProvenance[];
  /** Stable family-local preference used only when equivalent layouts are merged. */
  representativePriority?: Readonly<{
    family: GeneratorFamily;
    index: number;
  }>;
  candidateSelectionPreferences?: readonly Readonly<{
    groupKey: string;
    priority: number;
  }>[];
};

export type SolverIssueCode =
  | "unsupported-package-shape"
  | "invalid-package-dimensions"
  | "invalid-clearance"
  | "invalid-envelope"
  | "invalid-physical-pallet-bounds"
  | "invalid-input-constraint"
  | "duplicate-allowed-rotation"
  | "package-does-not-fit"
  | "empty-candidate"
  | "non-finite-placement"
  | "unsupported-rotation"
  | "placement-out-of-bounds"
  | "placement-overlap"
  | "mixed-package-orientations-disallowed"
  | "outward-label-yaw-unavailable"
  | "non-rectangular-block"
  | "package-count-below-minimum"
  | "package-count-above-maximum";

export type SolverIssue = {
  code: SolverIssueCode;
  message: string;
  placementIndices?: readonly number[];
};

export type CandidateValidation = {
  valid: boolean;
  issues: readonly SolverIssue[];
};

export type CandidateMetrics = {
  packageCount: number;
  occupiedAreaMm2: number;
  utilization: number;
  utilizationPercent: number;
  boundingBlockLengthMm: number;
  boundingBlockWidthMm: number;
  boundingBlockAreaMm2: number;
  provisionalCycleCount: number;
  provisionalCycleBasis: "generated-grip-groups";
};

export type CandidateScore = {
  value: number;
  packageCount: number;
  utilizationMillionths: number;
  provisionalCycleCount: number;
  boundingBlockAreaMm2: number;
  boundingBlockPerimeterMm: number;
};

export type SolverCandidatePlacement = CandidateIdentityPlacement & {
  sequence: number;
  labelSide: Side | null;
  gripId: string;
};

export type SolverCandidateGrip = CandidateIdentityGrip & {
  groupNumber: number;
  sequence: number;
};

/** Hard ordering implied by vertical overlap geometry or derived dx/dy references. */
export type SolverCandidateOrderDependency = {
  beforeGripId: string;
  afterGripId: string;
};

export type SolverCandidate = {
  rank: number;
  id: string;
  geometryId: string;
  identityFingerprint: string;
  geometryFingerprint: string;
  placements: readonly SolverCandidatePlacement[];
  grips: readonly SolverCandidateGrip[];
  orderDependencies: readonly SolverCandidateOrderDependency[];
  provenance: readonly GeneratorProvenance[];
  validation: CandidateValidation;
  metrics: CandidateMetrics;
  score: CandidateScore;
};

export type SolverExclusionReason =
  | "candidate-invalid"
  | "geometric-duplicate"
  | "generation-limit"
  | "topology-dominated"
  | "sparse-layout";

export type SolverExclusion = {
  reason: SolverExclusionReason;
  geometryFingerprint?: string;
  duplicateOfGeometryFingerprint?: string;
  provenance: readonly GeneratorProvenance[];
  issues: readonly SolverIssue[];
  message: string;
};

export type SolverPhase =
  | "input-validation"
  | "generation"
  | "symmetry"
  | "candidate-validation"
  | "deduplication"
  | "metrics"
  | "ranking"
  | "complete"
  | "cancelled";

export type SolverProgress = {
  phase: SolverPhase;
  completed: number;
  total: number | null;
  generator?: GeneratorFamily;
  message: string;
};

export type SolverDiagnostic = {
  severity: "info" | "warning" | "error";
  phase: SolverPhase;
  code: string;
  message: string;
  generator?: GeneratorFamily;
  count?: number;
};

export type SolverStatistics = {
  generatedDraftCount: number;
  validDraftCount: number;
  invalidDraftCount: number;
  geometricDuplicateCount: number;
  candidateCount: number;
  generatedByFamily: Record<GeneratorFamily, number>;
};

export type SolverResult = {
  status: "completed" | "cancelled";
  candidates: readonly SolverCandidate[];
  diagnostics: readonly SolverDiagnostic[];
  exclusions: readonly SolverExclusion[];
  statistics: SolverStatistics;
};

export type SolverOptions = {
  /** Preserve directed placements and generated grip identities for exact reference comparisons. */
  candidateEquivalence?: "pallet-symmetry" | "identity";
  generatorOrder?: readonly BaseGeneratorFamily[];
  /**
   * Restrict the run to the block-plan family
   * (`"block-plan"`) or to every other generator (`"legacy"`). Omitted runs
   * both.
   */
  generatorScope?: "block-plan" | "legacy";
  includeSymmetryVariants?: boolean;
  includeExperimentalIncompleteBlocks?: boolean;
  regionTopologyBudget?: RegionSearchBudget;
  progressBatchSize?: number;
  onProgress?: (progress: SolverProgress) => void;
  shouldCancel?: () => boolean;
};
