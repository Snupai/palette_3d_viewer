import { BUNDLED_ROBOT_CELL_SIMULATION_CALIBRATION } from "~/components/rob-viewer/bundledRobotCell";
import type { ViewerScenePose } from "~/components/rob-viewer/viewerTypes";
import type { Project } from "~/domain/project/projectSchema";
import {
  BUNDLED_UR10E_CELL,
  validateUr10eCellKinematics,
  type CellKinematicsStatus,
  type RobotCycle,
  type RobotCycleMaterialization,
  type RobotDiagnostic,
  type RobotPose,
  type Ur10eCellKinematicsResult,
  type Ur10eCellKinematicsSummary,
  type Ur10eLayerLift,
} from "~/domain/robotics";
import type { Translate } from "~/i18n";
import { createViewerSimulationCycles } from "~/features/simulation/viewerSimulationPlan";

/** Only guided projects run in the bundled UR10e lift cell (see SimulationWorkspace). */
export function usesBundledUr10eCell(
  project: Pick<Project, "source">,
): boolean {
  return project.source.kind === "new";
}

/**
 * Everything the UR10e check depends on: the cycles mapped into the
 * calibrated cell frame exactly as the viewer animates them, and the package
 * weight. `key` identifies that input; text that does not move the robot
 * (pickup provenance) is left out, so editing it never re-runs the check.
 */
export type CellKinematicsRequest = {
  key: string;
  cycles: readonly RobotCycle[];
  packageWeightKg: number | null;
};

/** What the workspace keeps from a check (the per-waypoint list is dropped). */
export type CellKinematicsOutcome = {
  summary: Ur10eCellKinematicsSummary;
  layerLifts: readonly Ur10eLayerLift[];
  diagnostics: readonly RobotDiagnostic[];
};

/** A finished check, tagged with the request key it was computed for. */
export type CellKinematicsRun =
  | { key: string; status: "checked"; outcome: CellKinematicsOutcome }
  | { key: string; status: "failed"; message: string };

function withoutProvenance(name: string, value: unknown): unknown {
  return name === "provenance" ? undefined : value;
}

/**
 * The check request for the bundled cell, or null when the plan does not run
 * there (imported plans) or has no cycles.
 */
export function createBundledCellKinematicsRequest(
  project: Project,
  materialization: RobotCycleMaterialization,
  toViewerPose: (pose: RobotPose) => ViewerScenePose,
): CellKinematicsRequest | null {
  if (!usesBundledUr10eCell(project) || materialization.cycles.length === 0) {
    return null;
  }
  const cycles = createViewerSimulationCycles(
    materialization.cycles,
    toViewerPose,
    BUNDLED_ROBOT_CELL_SIMULATION_CALIBRATION,
    project.package.dimensionsMm.height,
  );
  const packageWeightKg = project.package.weightKg;
  const key = JSON.stringify(
    [BUNDLED_UR10E_CELL, packageWeightKg, cycles],
    withoutProvenance,
  );
  return { key, cycles, packageWeightKg };
}

/** Runs the check for a request (in the kinematics worker or synchronously). */
export function runCellKinematics(
  request: Pick<CellKinematicsRequest, "cycles" | "packageWeightKg">,
): CellKinematicsOutcome {
  const result = validateUr10eCellKinematics(request.cycles, {
    packageWeightKg: request.packageWeightKg,
  });
  return {
    summary: result.summary,
    layerLifts: result.layerLifts,
    diagnostics: result.diagnostics,
  };
}

/**
 * Runs the UR10e checks for the cycles the simulation plays back: the
 * canonical cycles are mapped into the calibrated cell frame exactly as the
 * viewer does, so the checked poses are the animated ones.
 */
export function createBundledCellKinematics(
  project: Project,
  materialization: RobotCycleMaterialization,
  toViewerPose: (pose: RobotPose) => ViewerScenePose,
): Ur10eCellKinematicsResult | null {
  const request = createBundledCellKinematicsRequest(
    project,
    materialization,
    toViewerPose,
  );
  return request
    ? validateUr10eCellKinematics(request.cycles, {
        packageWeightKg: request.packageWeightKg,
      })
    : null;
}

/**
 * Attaches a check result to the cycles it belongs to. A run computed for
 * another request (stale cycles, weight or installation) is never attached:
 * the materialization then reports the check as pending, so Robotics,
 * Simulation and Report never show results of a previous plan state.
 */
export function applyCellKinematics(
  materialization: RobotCycleMaterialization,
  request: CellKinematicsRequest | null,
  run: CellKinematicsRun | null,
): RobotCycleMaterialization {
  const base = {
    ...materialization,
    cellKinematics: null,
    cellLayerLifts: null,
  };
  if (!request) return { ...base, cellKinematicsStatus: "not-applicable" };
  if (!run || run.key !== request.key) {
    return { ...base, cellKinematicsStatus: "pending" };
  }
  if (run.status === "failed") {
    return {
      ...base,
      cellKinematicsStatus: "failed",
      diagnostics: [
        ...materialization.diagnostics,
        {
          severity: "warning",
          phase: "kinematics",
          code: "materialization-invalid",
          message: `UR10e kinematics check failed: ${run.message}`,
        },
      ],
    };
  }
  return {
    ...materialization,
    diagnostics: [...materialization.diagnostics, ...run.outcome.diagnostics],
    cellKinematics: run.outcome.summary,
    cellLayerLifts: run.outcome.layerLifts,
    cellKinematicsStatus: "checked",
  };
}

/** Status of a materialization, also for ones built before the field existed. */
export function cellKinematicsStatusOf(
  materialization: Pick<
    RobotCycleMaterialization,
    "cellKinematics" | "cellKinematicsStatus"
  >,
): CellKinematicsStatus {
  return (
    materialization.cellKinematicsStatus ??
    (materialization.cellKinematics ? "checked" : "skipped")
  );
}

export type CellKinematicsDescription = {
  status: "complete" | "warning" | "not-checked" | "pending";
  /** Translated result sentences, in report order. */
  lines: readonly string[];
  /** What the UR10e checks still leave out. */
  limitations: string;
};

/** Readable UR10e check result for the readiness panel and the report. */
export function describeCellKinematics(
  summary: Ur10eCellKinematicsSummary | null | undefined,
  t: Translate,
  status?: CellKinematicsStatus,
): CellKinematicsDescription {
  const limitations = t("robotics.kinematics.limitations");
  if (status === "pending") {
    return {
      status: "pending",
      lines: [t("robotics.kinematics.pending")],
      limitations,
    };
  }
  if (status === "failed") {
    return {
      status: "warning",
      lines: [t("robotics.kinematics.failed")],
      limitations,
    };
  }
  if (!summary || summary.cycleCount === 0) {
    return {
      status: "not-checked",
      lines: [t("robotics.kinematics.notChecked")],
      limitations,
    };
  }
  const kg = (value: number) =>
    value.toFixed(1).replace(".", t("robotics.kinematics.decimalSeparator"));
  const lines = [
    t("robotics.kinematics.reach", {
      solved: summary.solvedWaypointCount,
      count: summary.waypointCount,
    }),
  ];
  if (summary.unreachableWaypointCount > 0) {
    lines.push(
      t("robotics.kinematics.unreachable", {
        count: summary.unreachableWaypointCount,
      }),
    );
  }
  if (summary.jointLimitWaypointCount > 0) {
    lines.push(
      t("robotics.kinematics.jointLimit", {
        count: summary.jointLimitWaypointCount,
      }),
    );
  }
  lines.push(
    summary.unsolvedPathSampleCount > 0
      ? t("robotics.kinematics.pathUnsolved", {
          count: summary.unsolvedPathSampleCount,
          total: summary.pathSampleCount,
        })
      : t("robotics.kinematics.pathOk", { count: summary.pathSampleCount }),
  );
  lines.push(
    summary.singularWaypointCount > 0
      ? t("robotics.kinematics.singular", {
          count: summary.singularWaypointCount,
        })
      : t("robotics.kinematics.noSingularity"),
  );
  if (summary.configurationChangeCount > 0) {
    lines.push(
      t("robotics.kinematics.configuration", {
        count: summary.configurationChangeCount,
      }),
    );
  }
  const payload = summary.payload;
  if (payload.status === "not-checked") {
    lines.push(t("robotics.kinematics.payloadNotChecked"));
  } else {
    const values = {
      max: kg(payload.maxPayloadKg),
      limit: kg(payload.limitKg),
    };
    lines.push(
      payload.exceededCycleCount > 0
        ? t("robotics.kinematics.payloadExceeded", {
            ...values,
            count: payload.exceededCycleCount,
          })
        : t("robotics.kinematics.payload", values),
    );
    if (!payload.gripperMassIncluded) {
      lines.push(t("robotics.kinematics.payloadNoGripper"));
    }
  }
  const clean =
    summary.solvedWaypointCount === summary.waypointCount &&
    summary.unsolvedPathSampleCount === 0 &&
    summary.singularWaypointCount === 0 &&
    summary.configurationChangeCount === 0 &&
    payload.status === "checked" &&
    payload.exceededCycleCount === 0;
  return { status: clean ? "complete" : "warning", lines, limitations };
}
