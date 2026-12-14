import type {
  CellKinematicsOutcome,
  CellKinematicsRequest,
} from "~/features/robotics/cellKinematicsModel";

export const KINEMATICS_WORKER_PROTOCOL_VERSION = 1 as const;

export type KinematicsRunId = string;

/** The check input; the request key stays on the main thread. */
export type KinematicsWorkerInput = Pick<
  CellKinematicsRequest,
  "cycles" | "packageWeightKg"
>;

/**
 * Starts one UR10e check. There is no cancel message: the check is one
 * synchronous computation, so a replaced run's worker is terminated instead.
 */
export type KinematicsStartMessage = {
  protocolVersion: typeof KINEMATICS_WORKER_PROTOCOL_VERSION;
  type: "start";
  runId: KinematicsRunId;
  input: KinematicsWorkerInput;
};

export type KinematicsWorkerRequest = KinematicsStartMessage;

export type KinematicsCompleteMessage = {
  protocolVersion: typeof KINEMATICS_WORKER_PROTOCOL_VERSION;
  type: "complete";
  runId: KinematicsRunId;
  outcome: CellKinematicsOutcome;
};

export type SerializedKinematicsError = {
  name: string;
  message: string;
  stack?: string;
};

export type KinematicsErrorMessage = {
  protocolVersion: typeof KINEMATICS_WORKER_PROTOCOL_VERSION;
  type: "error";
  runId: KinematicsRunId;
  error: SerializedKinematicsError;
};

export type KinematicsWorkerResponse =
  | KinematicsCompleteMessage
  | KinematicsErrorMessage;

export function serializeKinematicsError(
  error: unknown,
): SerializedKinematicsError {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
      ...(error.stack ? { stack: error.stack } : {}),
    };
  }
  return {
    name: "Error",
    message:
      typeof error === "string" ? error : "Unknown kinematics worker error.",
  };
}
