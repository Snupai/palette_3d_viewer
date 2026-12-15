import { describe, expect, it } from "vitest";
import type { CellKinematicsOutcome } from "~/features/robotics/cellKinematicsModel";
import {
  CellKinematicsClient,
  KinematicsRunCancelledError,
  KinematicsWorkerError,
  ResilientKinematicsTransport,
  SynchronousKinematicsTransport,
  type KinematicsWorkerListener,
  type KinematicsWorkerTransport,
} from "~/workers/kinematicsClient";
import {
  KINEMATICS_WORKER_PROTOCOL_VERSION,
  type KinematicsStartMessage,
  type KinematicsWorkerResponse,
} from "~/workers/kinematicsProtocol";

class FakeTransport implements KinematicsWorkerTransport {
  readonly started: KinematicsStartMessage[] = [];
  readonly cancelled: string[] = [];
  disposed = false;
  private listeners = new Set<KinematicsWorkerListener>();
  constructor(private readonly failOnStart = false) {}

  start(message: KinematicsStartMessage): void {
    if (this.failOnStart) throw new Error("no module workers");
    this.started.push(message);
  }
  cancel(runId: string): void {
    this.cancelled.push(runId);
  }
  subscribe(listener: KinematicsWorkerListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  emit(message: KinematicsWorkerResponse): void {
    for (const listener of this.listeners) listener(message);
  }
  dispose(): void {
    this.disposed = true;
    this.listeners.clear();
  }
}

const EMPTY_ROUTE = {
  programId: "Palette_test",
  cycles: [],
  moves: [],
  cyclePoses: [],
  layerLifts: [],
};

const outcome = (cycleCount: number): CellKinematicsOutcome => ({
  summary: {
    robot: "UR10e",
    installationId: "bundled-ur10e-lift-cell",
    cycleCount,
    waypointCount: 0,
    solvedWaypointCount: 0,
    unreachableWaypointCount: 0,
    jointLimitWaypointCount: 0,
    singularWaypointCount: 0,
    configurationChangeCount: 0,
    pathSampleCount: 0,
    unsolvedPathSampleCount: 0,
    liftUsedMm: null,
    payload: { status: "not-checked" },
  } as CellKinematicsOutcome["summary"],
  layerLifts: [{ layerId: "layer-1", liftMm: cycleCount }],
  diagnostics: [],
});

const complete = (
  runId: string,
  value: CellKinematicsOutcome,
): KinematicsWorkerResponse => ({
  protocolVersion: KINEMATICS_WORKER_PROTOCOL_VERSION,
  type: "complete",
  runId,
  outcome: value,
});

function clientWith(transport: KinematicsWorkerTransport) {
  let next = 0;
  return new CellKinematicsClient({
    transport,
    createRunId: () => `run-${++next}`,
  });
}

describe("CellKinematicsClient", () => {
  it("replaces the running check and ignores the replaced run's late result", async () => {
    const transport = new FakeTransport();
    const client = clientWith(transport);
    const first = client.run({ route: EMPTY_ROUTE, packageWeightKg: 5 });
    const second = client.run({ route: EMPTY_ROUTE, packageWeightKg: 6 });

    await expect(first.result).rejects.toEqual(
      new KinematicsRunCancelledError("run-1", "replaced"),
    );
    expect(transport.cancelled).toEqual(["run-1"]);
    expect(transport.started.map(({ runId, input }) => [runId, input])).toEqual(
      [
        ["run-1", { route: EMPTY_ROUTE, packageWeightKg: 5 }],
        ["run-2", { route: EMPTY_ROUTE, packageWeightKg: 6 }],
      ],
    );

    transport.emit(complete("run-1", outcome(1)));
    transport.emit(complete("run-2", outcome(2)));
    await expect(second.result).resolves.toEqual(outcome(2));
    // A finished run cannot be cancelled anymore.
    expect(second.cancel()).toBe(false);
  });

  it("rejects with the worker's error and settles disposed runs", async () => {
    const transport = new FakeTransport();
    const client = clientWith(transport);
    const failing = client.run({ route: EMPTY_ROUTE, packageWeightKg: null });
    transport.emit({
      protocolVersion: KINEMATICS_WORKER_PROTOCOL_VERSION,
      type: "error",
      runId: "run-1",
      error: { name: "RangeError", message: "IK diverged" },
    });
    const error = await failing.result.catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(KinematicsWorkerError);
    expect((error as Error).message).toBe("IK diverged");

    const pending = client.run({ route: EMPTY_ROUTE, packageWeightKg: null });
    client.dispose();
    await expect(pending.result).rejects.toEqual(
      new KinematicsRunCancelledError("run-2", "disposed"),
    );
    expect(transport.disposed).toBe(true);
  });

  it("falls back to the deferred synchronous check when the worker cannot start", async () => {
    const primary = new FakeTransport(true);
    const fallback = new SynchronousKinematicsTransport();
    const client = clientWith(
      new ResilientKinematicsTransport(primary, () => fallback),
    );
    const result = await client.run({ route: EMPTY_ROUTE, packageWeightKg: 5 })
      .result;

    expect(primary.disposed).toBe(true);
    expect(result.layerLifts).toEqual([]);
    expect(result.summary.cycleCount).toBe(0);
    expect(result.diagnostics).toEqual([]);
  });

  it("restarts a run on the fallback when the worker fails to load", async () => {
    const primary = new FakeTransport();
    const fallback = new FakeTransport();
    const client = clientWith(
      new ResilientKinematicsTransport(primary, () => fallback),
    );
    const handle = client.run({ route: EMPTY_ROUTE, packageWeightKg: 5 });
    primary.emit({
      protocolVersion: KINEMATICS_WORKER_PROTOCOL_VERSION,
      type: "error",
      runId: "run-1",
      error: { name: "WorkerError", message: "chunk not found" },
    });
    expect(fallback.started.map(({ runId }) => runId)).toEqual(["run-1"]);
    fallback.emit(complete("run-1", outcome(3)));
    await expect(handle.result).resolves.toEqual(outcome(3));
  });
});
