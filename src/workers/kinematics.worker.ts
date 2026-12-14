import { runCellKinematics } from "~/features/robotics/cellKinematicsModel";
import {
  KINEMATICS_WORKER_PROTOCOL_VERSION,
  serializeKinematicsError,
  type KinematicsWorkerRequest,
  type KinematicsWorkerResponse,
} from "~/workers/kinematicsProtocol";

type KinematicsWorkerScope = {
  addEventListener(
    type: "message",
    listener: (event: MessageEvent<KinematicsWorkerRequest>) => void,
  ): void;
  postMessage(message: KinematicsWorkerResponse): void;
};

const workerScope = globalThis as unknown as KinematicsWorkerScope;

workerScope.addEventListener("message", (event) => {
  const request = event.data;
  if (
    request.protocolVersion !== KINEMATICS_WORKER_PROTOCOL_VERSION ||
    request.type !== "start"
  ) {
    return;
  }
  try {
    workerScope.postMessage({
      protocolVersion: KINEMATICS_WORKER_PROTOCOL_VERSION,
      type: "complete",
      runId: request.runId,
      outcome: runCellKinematics(request.input),
    });
  } catch (error) {
    workerScope.postMessage({
      protocolVersion: KINEMATICS_WORKER_PROTOCOL_VERSION,
      type: "error",
      runId: request.runId,
      error: serializeKinematicsError(error),
    });
  }
});
