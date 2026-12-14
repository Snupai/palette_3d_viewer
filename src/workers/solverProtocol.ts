import { appendSolverResult } from "~/domain/solver/appendResult";
import type {
  LayerSolverInput,
  SolverOptions,
  SolverProgress,
  SolverResult,
} from "~/domain/solver/types";
import { distinctCandidateLayoutIds } from "~/features/candidates/candidateLayoutSelection";

export const SOLVER_WORKER_PROTOCOL_VERSION = 1 as const;

export type SolverRunId = string;

export type SolverWorkerOptions = Pick<
  SolverOptions,
  | "generatorOrder"
  | "generatorScope"
  | "includeSymmetryVariants"
  | "regionTopologyBudget"
  | "progressBatchSize"
>;

export type SolverCancellationSignal = {
  /**
   * Shared when the browser supports it so the synchronous domain solver can
   * observe cancellation while the worker event loop is occupied.
   */
  buffer: SharedArrayBuffer;
};

/**
 * Ask the worker to also select the distinct candidate layouts (for the
 * input's package size) so the UI thread does not have to.
 */
export type SolverLayoutSelectionRequest = {
  /**
   * The caller appends this run to an earlier result with
   * `appendSolverResult(appendTo, result)`; select over that merged list.
   */
  appendTo?: SolverResult;
};

export type SolverStartMessage = {
  protocolVersion: typeof SOLVER_WORKER_PROTOCOL_VERSION;
  type: "start";
  runId: SolverRunId;
  input: LayerSolverInput;
  options?: SolverWorkerOptions;
  cancellation?: SolverCancellationSignal;
  layoutSelection?: SolverLayoutSelectionRequest;
};

export type SolverCancelMessage = {
  protocolVersion: typeof SOLVER_WORKER_PROTOCOL_VERSION;
  type: "cancel";
  runId: SolverRunId;
};

export type SolverWorkerRequest = SolverStartMessage | SolverCancelMessage;

export type SolverProgressMessage = {
  protocolVersion: typeof SOLVER_WORKER_PROTOCOL_VERSION;
  type: "progress";
  runId: SolverRunId;
  sequence: number;
  progress: SolverProgress;
};

export type SolverCompleteMessage = {
  protocolVersion: typeof SOLVER_WORKER_PROTOCOL_VERSION;
  type: "complete";
  runId: SolverRunId;
  sequence: number;
  result: SolverResult;
  /**
   * Ids of `selectDistinctCandidateLayouts` over the result (or over the
   * merged list when `appendTo` was given), in order.
   */
  distinctLayoutIds?: string[];
};

export type SerializedSolverError = {
  name: string;
  message: string;
  stack?: string;
};

export type SolverErrorMessage = {
  protocolVersion: typeof SOLVER_WORKER_PROTOCOL_VERSION;
  type: "error";
  runId: SolverRunId;
  sequence: number;
  error: SerializedSolverError;
};

export type SolverWorkerResponse =
  | SolverProgressMessage
  | SolverCompleteMessage
  | SolverErrorMessage;

export function serializeSolverError(error: unknown): SerializedSolverError {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
      ...(error.stack ? { stack: error.stack } : {}),
    };
  }
  return {
    name: "Error",
    message: typeof error === "string" ? error : "Unknown solver worker error.",
  };
}

/** Runs the requested layout selection next to the solver, off the UI thread. */
export function solverDistinctLayoutIds(
  request: SolverStartMessage,
  result: SolverResult,
): string[] | undefined {
  const selection = request.layoutSelection;
  if (!selection) return undefined;
  const candidates = selection.appendTo
    ? appendSolverResult(selection.appendTo, result).candidates
    : result.candidates;
  return distinctCandidateLayoutIds(
    candidates,
    request.input.package.dimensionsMm,
  );
}
