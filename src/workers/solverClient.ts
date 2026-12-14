import { appendSolverResult } from "~/domain/solver/appendResult";
import { PRODUCTION_REGION_SEARCH_BUDGET } from "~/domain/solver/solve";
import type {
  LayerSolverInput,
  SolverProgress,
  SolverResult,
} from "~/domain/solver/types";
import { primeDistinctCandidateLayouts } from "~/features/candidates/candidateLayoutSelection";
import {
  SOLVER_WORKER_PROTOCOL_VERSION,
  serializeSolverError,
  type SolverCancellationSignal,
  type SolverLayoutSelectionRequest,
  type SolverRunId,
  type SolverWorkerOptions,
  type SolverWorkerResponse,
} from "~/workers/solverProtocol";
import {
  createDefaultSolverTransport,
  type SolverWorkerTransport,
} from "~/workers/solverTransport";

export type SolverClientProgress = {
  runId: SolverRunId;
  sequence: number;
  progress: SolverProgress;
};

export type SolverClientRunOptions = SolverWorkerOptions & {
  runId?: SolverRunId;
  onProgress?: (update: SolverClientProgress) => void;
  /**
   * Distinct-layout selection computed in the worker and primed into
   * `selectDistinctCandidateLayouts`, so the UI thread finds it ready.
   * Defaults to selecting over this run's result; pass `appendTo` when the
   * result will be merged with `appendSolverResult(appendTo, result)`, or
   * `false` to skip it.
   */
  layoutSelection?: SolverLayoutSelectionRequest | false;
};

export type SolverRunHandle = {
  runId: SolverRunId;
  result: Promise<SolverResult>;
  cancel(): boolean;
};

export type SolverClientOptions = {
  transport?: SolverWorkerTransport;
  createRunId?: () => SolverRunId;
};

export type SolverCancellationReason = "cancelled" | "replaced" | "disposed";

export class SolverRunCancelledError extends Error {
  constructor(
    readonly runId: SolverRunId,
    readonly reason: SolverCancellationReason,
  ) {
    super(`Solver run ${runId} was ${reason}.`);
    this.name = "SolverRunCancelledError";
  }
}

export class SolverWorkerError extends Error {
  constructor(
    readonly runId: SolverRunId,
    remote: { name: string; message: string; stack?: string },
  ) {
    super(remote.message);
    this.name = remote.name || "SolverWorkerError";
    if (remote.stack) this.stack = remote.stack;
  }
}

type ActiveRun = {
  runId: SolverRunId;
  input: LayerSolverInput;
  layoutSelection?: SolverLayoutSelectionRequest;
  onProgress?: (update: SolverClientProgress) => void;
  cancellationView?: Int32Array;
  lastSequence: number;
  progressCompleted: Map<string, number>;
  resolve(result: SolverResult): void;
  reject(error: Error): void;
};

function createSharedCancellation():
  | { message: SolverCancellationSignal; view: Int32Array }
  | undefined {
  if (typeof SharedArrayBuffer !== "function") return undefined;
  try {
    const buffer = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT);
    return { message: { buffer }, view: new Int32Array(buffer) };
  } catch {
    return undefined;
  }
}

let generatedRunId = 0;
function defaultRunId(): string {
  generatedRunId += 1;
  return `solver-${Date.now().toString(36)}-${generatedRunId.toString(36)}`;
}

function progressKey(progress: SolverProgress): string {
  return `${progress.phase}:${progress.generator ?? ""}`;
}

export class LayerSolverClient {
  private readonly transport: SolverWorkerTransport;
  private readonly createRunId: () => SolverRunId;
  private readonly unsubscribe: () => void;
  private activeRun: ActiveRun | null = null;
  private disposed = false;

  constructor(options: SolverClientOptions = {}) {
    this.transport = options.transport ?? createDefaultSolverTransport();
    this.createRunId = options.createRunId ?? defaultRunId;
    this.unsubscribe = this.transport.subscribe((message) =>
      this.receive(message),
    );
  }

  run(
    input: LayerSolverInput,
    options: SolverClientRunOptions = {},
  ): SolverRunHandle {
    if (this.disposed)
      throw new Error("Cannot start a disposed solver client.");
    if (this.activeRun) this.cancelRun(this.activeRun, "replaced");

    const runId = options.runId ?? this.createRunId();
    const sharedCancellation = createSharedCancellation();
    let resolve!: (result: SolverResult) => void;
    let reject!: (error: Error) => void;
    const result = new Promise<SolverResult>(
      (resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
      },
    );
    const layoutSelection =
      options.layoutSelection === false
        ? undefined
        : (options.layoutSelection ?? {});
    const activeRun: ActiveRun = {
      runId,
      input,
      layoutSelection,
      onProgress: options.onProgress,
      cancellationView: sharedCancellation?.view,
      lastSequence: -1,
      progressCompleted: new Map(),
      resolve,
      reject,
    };
    this.activeRun = activeRun;

    const solverOptions: SolverWorkerOptions = {
      generatorOrder: options.generatorOrder,
      generatorScope: options.generatorScope,
      includeSymmetryVariants: options.includeSymmetryVariants,
      regionTopologyBudget:
        options.regionTopologyBudget ?? PRODUCTION_REGION_SEARCH_BUDGET,
      progressBatchSize: options.progressBatchSize,
    };
    try {
      this.transport.postMessage({
        protocolVersion: SOLVER_WORKER_PROTOCOL_VERSION,
        type: "start",
        runId,
        input,
        options: solverOptions,
        cancellation: sharedCancellation?.message,
        ...(layoutSelection ? { layoutSelection } : {}),
      });
    } catch (error) {
      this.activeRun = null;
      reject(new SolverWorkerError(runId, serializeSolverError(error)));
    }

    return {
      runId,
      result,
      cancel: () => this.cancel(runId),
    };
  }

  solve(
    input: LayerSolverInput,
    options: SolverClientRunOptions = {},
  ): Promise<SolverResult> {
    return this.run(input, options).result;
  }

  cancel(runId = this.activeRun?.runId): boolean {
    if (!runId || this.activeRun?.runId !== runId) return false;
    this.cancelRun(this.activeRun, "cancelled");
    return true;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.activeRun) this.cancelRun(this.activeRun, "disposed");
    this.unsubscribe();
    this.transport.dispose();
  }

  private cancelRun(run: ActiveRun, reason: SolverCancellationReason): void {
    if (this.activeRun !== run) return;
    if (run.cancellationView) Atomics.store(run.cancellationView, 0, 1);
    this.activeRun = null;
    try {
      this.transport.postMessage({
        protocolVersion: SOLVER_WORKER_PROTOCOL_VERSION,
        type: "cancel",
        runId: run.runId,
      });
    } catch {
      // Cancellation still settles locally if the transport has already failed.
    }
    run.reject(new SolverRunCancelledError(run.runId, reason));
  }

  private receive(message: SolverWorkerResponse): void {
    if (
      this.disposed ||
      message.protocolVersion !== SOLVER_WORKER_PROTOCOL_VERSION
    ) {
      return;
    }
    const run = this.activeRun;
    if (!run || message.runId !== run.runId) return;
    if (!Number.isSafeInteger(message.sequence)) return;
    if (message.sequence <= run.lastSequence) return;
    run.lastSequence = message.sequence;

    if (message.type === "progress") {
      const key = progressKey(message.progress);
      const previousCompleted = run.progressCompleted.get(key) ?? -1;
      if (message.progress.completed < previousCompleted) return;
      run.progressCompleted.set(key, message.progress.completed);
      run.onProgress?.({
        runId: run.runId,
        sequence: message.sequence,
        progress: message.progress,
      });
      return;
    }

    this.activeRun = null;
    if (message.type === "complete") {
      primeLayoutSelection(run, message.result, message.distinctLayoutIds);
      run.resolve(message.result);
    } else {
      run.reject(new SolverWorkerError(run.runId, message.error));
    }
  }
}

function primeLayoutSelection(
  run: ActiveRun,
  result: SolverResult,
  distinctLayoutIds: readonly string[] | undefined,
): void {
  if (!run.layoutSelection || !distinctLayoutIds) return;
  // Only the (id, placements) order matters for later reuse; the caller's own
  // merge keeps the same placement arrays, so its selection becomes a lookup.
  const candidates = run.layoutSelection.appendTo
    ? appendSolverResult(run.layoutSelection.appendTo, result).candidates
    : result.candidates;
  try {
    primeDistinctCandidateLayouts(
      candidates,
      run.input.package.dimensionsMm,
      distinctLayoutIds,
    );
  } catch {
    // A malformed selection only costs the UI thread a recomputation.
  }
}

export function createLayerSolverClient(
  options: SolverClientOptions = {},
): LayerSolverClient {
  return new LayerSolverClient(options);
}
