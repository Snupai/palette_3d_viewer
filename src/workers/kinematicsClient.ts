/**
 * Main-thread handle on the UR10e kinematics worker. The check is one long
 * synchronous computation (seconds on full stacks), so it never runs on the UI
 * thread in the browser. Only the latest run counts: starting a run replaces
 * (and terminates) the previous one, and responses of other runs are ignored.
 */
import {
  runCellKinematics,
  type CellKinematicsOutcome,
} from "~/features/robotics/cellKinematicsModel";
import {
  KINEMATICS_WORKER_PROTOCOL_VERSION,
  serializeKinematicsError,
  type KinematicsRunId,
  type KinematicsStartMessage,
  type KinematicsWorkerInput,
  type KinematicsWorkerResponse,
} from "~/workers/kinematicsProtocol";

export type KinematicsWorkerListener = (
  message: KinematicsWorkerResponse,
) => void;

export interface KinematicsWorkerTransport {
  start(message: KinematicsStartMessage): void;
  /** Stops a run; its response, if any, must no longer be dispatched. */
  cancel(runId: KinematicsRunId): void;
  subscribe(listener: KinematicsWorkerListener): () => void;
  dispose(): void;
}

abstract class SubscribableKinematicsTransport
  implements KinematicsWorkerTransport
{
  private readonly listeners = new Set<KinematicsWorkerListener>();

  abstract start(message: KinematicsStartMessage): void;
  abstract cancel(runId: KinematicsRunId): void;

  subscribe(listener: KinematicsWorkerListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  protected dispatch(message: KinematicsWorkerResponse): void {
    for (const listener of this.listeners) listener(message);
  }

  dispose(): void {
    this.listeners.clear();
  }
}

/** Browser transport: one module worker per run, terminated on cancel. */
export class BrowserKinematicsWorkerTransport extends SubscribableKinematicsTransport {
  private readonly workers = new Map<KinematicsRunId, Worker>();

  start(message: KinematicsStartMessage): void {
    const worker = new Worker(
      new URL("./kinematics.worker.ts", import.meta.url),
      { type: "module", name: `ur10e-kinematics-${message.runId}` },
    );
    this.workers.set(message.runId, worker);
    worker.addEventListener(
      "message",
      (event: MessageEvent<KinematicsWorkerResponse>) => {
        if (!this.workers.has(event.data.runId)) return;
        this.release(event.data.runId);
        this.dispatch(event.data);
      },
    );
    worker.addEventListener("error", (event) => {
      if (!this.workers.has(message.runId)) return;
      this.release(message.runId);
      this.dispatch({
        protocolVersion: KINEMATICS_WORKER_PROTOCOL_VERSION,
        type: "error",
        runId: message.runId,
        error: {
          name: "WorkerError",
          message:
            event.message || "The kinematics worker failed to load or run.",
        },
      });
    });
    try {
      worker.postMessage(message);
    } catch (error) {
      this.release(message.runId);
      throw error;
    }
  }

  cancel(runId: KinematicsRunId): void {
    this.release(runId);
  }

  private release(runId: KinematicsRunId): void {
    this.workers.get(runId)?.terminate();
    this.workers.delete(runId);
  }

  override dispose(): void {
    for (const worker of this.workers.values()) worker.terminate();
    this.workers.clear();
    super.dispose();
  }
}

/**
 * Deferred synchronous fallback for SSR, tests and browsers without module
 * workers: same entry point and wire behaviour, but on the calling thread.
 */
export class SynchronousKinematicsTransport extends SubscribableKinematicsTransport {
  private readonly runs = new Set<KinematicsRunId>();

  start(message: KinematicsStartMessage): void {
    this.runs.add(message.runId);
    queueMicrotask(() => {
      if (!this.runs.delete(message.runId)) return;
      let response: KinematicsWorkerResponse;
      try {
        response = {
          protocolVersion: KINEMATICS_WORKER_PROTOCOL_VERSION,
          type: "complete",
          runId: message.runId,
          outcome: runCellKinematics(message.input),
        };
      } catch (error) {
        response = {
          protocolVersion: KINEMATICS_WORKER_PROTOCOL_VERSION,
          type: "error",
          runId: message.runId,
          error: serializeKinematicsError(error),
        };
      }
      this.dispatch(response);
    });
  }

  cancel(runId: KinematicsRunId): void {
    this.runs.delete(runId);
  }

  override dispose(): void {
    this.runs.clear();
    super.dispose();
  }
}

/**
 * Restarts a run on the fallback when the worker never starts (stale chunk,
 * blocked script, no module workers); later runs go to the fallback directly.
 */
export class ResilientKinematicsTransport extends SubscribableKinematicsTransport {
  private readonly pending = new Map<KinematicsRunId, KinematicsStartMessage>();
  private fallback: KinematicsWorkerTransport | null = null;
  private primaryFailed = false;
  private unsubscribePrimary: (() => void) | null;

  constructor(
    private readonly primary: KinematicsWorkerTransport,
    private readonly createFallback: () => KinematicsWorkerTransport = () =>
      new SynchronousKinematicsTransport(),
  ) {
    super();
    this.unsubscribePrimary = primary.subscribe((message) => {
      const start = this.pending.get(message.runId);
      this.pending.delete(message.runId);
      if (
        start &&
        message.type === "error" &&
        message.error.name === "WorkerError"
      ) {
        this.degrade();
        this.ensureFallback().start(start);
        return;
      }
      this.dispatch(message);
    });
  }

  start(message: KinematicsStartMessage): void {
    if (this.primaryFailed) {
      this.ensureFallback().start(message);
      return;
    }
    this.pending.set(message.runId, message);
    try {
      this.primary.start(message);
    } catch {
      this.pending.delete(message.runId);
      this.degrade();
      this.ensureFallback().start(message);
    }
  }

  cancel(runId: KinematicsRunId): void {
    this.pending.delete(runId);
    if (!this.primaryFailed) this.primary.cancel(runId);
    this.fallback?.cancel(runId);
  }

  private ensureFallback(): KinematicsWorkerTransport {
    if (!this.fallback) {
      this.fallback = this.createFallback();
      this.fallback.subscribe((message) => this.dispatch(message));
    }
    return this.fallback;
  }

  private degrade(): void {
    if (this.primaryFailed) return;
    this.primaryFailed = true;
    this.unsubscribePrimary?.();
    this.unsubscribePrimary = null;
    this.primary.dispose();
  }

  override dispose(): void {
    this.unsubscribePrimary?.();
    this.unsubscribePrimary = null;
    this.primary.dispose();
    this.fallback?.dispose();
    this.fallback = null;
    this.pending.clear();
    super.dispose();
  }
}

export function createDefaultKinematicsTransport(): KinematicsWorkerTransport {
  return typeof window !== "undefined" && typeof Worker !== "undefined"
    ? new ResilientKinematicsTransport(new BrowserKinematicsWorkerTransport())
    : new SynchronousKinematicsTransport();
}

export type KinematicsCancellationReason =
  | "replaced"
  | "cancelled"
  | "disposed";

export class KinematicsRunCancelledError extends Error {
  constructor(
    readonly runId: KinematicsRunId,
    readonly reason: KinematicsCancellationReason,
  ) {
    super(`Kinematics run ${runId} was ${reason}.`);
    this.name = "KinematicsRunCancelledError";
  }
}

export class KinematicsWorkerError extends Error {
  constructor(
    readonly runId: KinematicsRunId,
    remote: { name: string; message: string; stack?: string },
  ) {
    super(remote.message);
    this.name = remote.name || "KinematicsWorkerError";
    if (remote.stack) this.stack = remote.stack;
  }
}

export type KinematicsRunHandle = {
  runId: KinematicsRunId;
  result: Promise<CellKinematicsOutcome>;
  cancel(): boolean;
};

type ActiveRun = {
  runId: KinematicsRunId;
  resolve(outcome: CellKinematicsOutcome): void;
  reject(error: Error): void;
};

let generatedRunId = 0;
function defaultRunId(): KinematicsRunId {
  generatedRunId += 1;
  return `kinematics-${Date.now().toString(36)}-${generatedRunId.toString(36)}`;
}

export class CellKinematicsClient {
  private readonly transport: KinematicsWorkerTransport;
  private readonly createRunId: () => KinematicsRunId;
  private readonly unsubscribe: () => void;
  private activeRun: ActiveRun | null = null;
  private disposed = false;

  constructor(
    options: {
      transport?: KinematicsWorkerTransport;
      createRunId?: () => KinematicsRunId;
    } = {},
  ) {
    this.transport = options.transport ?? createDefaultKinematicsTransport();
    this.createRunId = options.createRunId ?? defaultRunId;
    this.unsubscribe = this.transport.subscribe((message) =>
      this.receive(message),
    );
  }

  run(input: KinematicsWorkerInput): KinematicsRunHandle {
    if (this.disposed) {
      throw new Error("Cannot start a disposed kinematics client.");
    }
    if (this.activeRun) this.cancelRun(this.activeRun, "replaced");
    const runId = this.createRunId();
    let resolve!: (outcome: CellKinematicsOutcome) => void;
    let reject!: (error: Error) => void;
    const result = new Promise<CellKinematicsOutcome>((ok, fail) => {
      resolve = ok;
      reject = fail;
    });
    const run: ActiveRun = { runId, resolve, reject };
    this.activeRun = run;
    try {
      this.transport.start({
        protocolVersion: KINEMATICS_WORKER_PROTOCOL_VERSION,
        type: "start",
        runId,
        input,
      });
    } catch (error) {
      this.activeRun = null;
      reject(new KinematicsWorkerError(runId, serializeKinematicsError(error)));
    }
    return { runId, result, cancel: () => this.cancel(runId) };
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

  private cancelRun(run: ActiveRun, reason: KinematicsCancellationReason) {
    if (this.activeRun !== run) return;
    this.activeRun = null;
    try {
      this.transport.cancel(run.runId);
    } catch {
      // The run still settles locally if the transport already failed.
    }
    run.reject(new KinematicsRunCancelledError(run.runId, reason));
  }

  private receive(message: KinematicsWorkerResponse): void {
    if (
      this.disposed ||
      message.protocolVersion !== KINEMATICS_WORKER_PROTOCOL_VERSION
    ) {
      return;
    }
    const run = this.activeRun;
    if (!run || message.runId !== run.runId) return;
    this.activeRun = null;
    if (message.type === "complete") run.resolve(message.outcome);
    else run.reject(new KinematicsWorkerError(run.runId, message.error));
  }
}
