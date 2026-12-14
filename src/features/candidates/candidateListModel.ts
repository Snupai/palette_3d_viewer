import type { SolverCandidate } from "~/domain/solver";
import { translateDe, type Translate } from "~/i18n";

// Layout de-duplication lives in an i18n-free module so the solver worker can
// run it; re-exported here for existing callers.
export {
  CANDIDATE_LAYOUT_POSITION_TOLERANCE_MM,
  candidateLayoutKey,
  candidateLayoutsMatch,
  distinctCandidateLayoutIds,
  primeDistinctCandidateLayouts,
  selectDistinctCandidateLayouts,
} from "~/features/candidates/candidateLayoutSelection";

/**
 * Explains why a candidate ranks above the next one using exactly the score
 * components the deterministic ranker compares, in the same order. Returns
 * null when there is no following candidate to compare against.
 */
export function candidateRankReason(
  candidate: SolverCandidate,
  following: SolverCandidate | null,
  t: Translate = translateDe,
): string | null {
  if (!following) return null;
  const current = candidate.score;
  const next = following.score;
  if (current.packageCount !== next.packageCount) {
    return t("candidates.rank.packages", {
      current: current.packageCount,
      next: next.packageCount,
    });
  }
  if (current.utilizationMillionths !== next.utilizationMillionths) {
    return t("candidates.rank.utilization", {
      current: (current.utilizationMillionths / 10_000).toFixed(1),
      next: (next.utilizationMillionths / 10_000).toFixed(1),
    });
  }
  if (current.provisionalCycleCount !== next.provisionalCycleCount) {
    return t("candidates.rank.cycles", {
      current: current.provisionalCycleCount,
      next: next.provisionalCycleCount,
    });
  }
  if (current.boundingBlockAreaMm2 !== next.boundingBlockAreaMm2) {
    return t("candidates.rank.boundingBlock", {
      currentLength: candidate.metrics.boundingBlockLengthMm,
      currentWidth: candidate.metrics.boundingBlockWidthMm,
      nextLength: following.metrics.boundingBlockLengthMm,
      nextWidth: following.metrics.boundingBlockWidthMm,
    });
  }
  if (current.boundingBlockPerimeterMm !== next.boundingBlockPerimeterMm) {
    return t("candidates.rank.perimeter", {
      current: current.boundingBlockPerimeterMm,
      next: next.boundingBlockPerimeterMm,
    });
  }
  return t("candidates.rank.tie");
}
