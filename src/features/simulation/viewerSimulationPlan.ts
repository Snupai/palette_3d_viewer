import type {
  ViewerSceneCalibrationConfig,
  ViewerScenePose,
} from "~/components/rob-viewer/viewerTypes";
import {
  composeViewerPoses,
  interpolateViewerYawDeg,
  viewerFrameFromReference,
} from "~/components/rob-viewer/viewerPoseMath";
import {
  UR_PALETTE_TEST_PROGRAM,
  createUrProgramRoute,
  robGripForCycle,
  urFrameInCell,
  type RobotCycle,
  type RobotCycleMaterialization,
  type RobotPose,
  type RobotTimelineMove,
  type Ur10eCellPose,
  type UrPalletizingProgram,
  type UrProgramRoute,
} from "~/domain/robotics";
import type { Project } from "~/domain/project/projectSchema";

function asTimelinePose(pose: ViewerScenePose): RobotPose {
  return {
    frame: "pallet",
    positionMm: { ...pose.positionMm },
    yawDeg: pose.yawDeg,
  };
}

function cleanNumber(value: number): number {
  const rounded = Math.round(value * 1_000_000_000) / 1_000_000_000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Horizontal transfer point. Without a robot pivot it is the pick/place
 * midpoint; with one it lies on the arc around the robot base (mean radius,
 * mean bearing on the shorter side), so the animated straight moves swing
 * around the robot instead of cutting through its base.
 */
function transferPoint(
  pick: ViewerScenePose["positionMm"],
  place: ViewerScenePose["positionMm"],
  pivot: { x: number; y: number } | undefined,
): { x: number; y: number } {
  if (!pivot) {
    return { x: (pick.x + place.x) / 2, y: (pick.y + place.y) / 2 };
  }
  const pickBearing = Math.atan2(pick.y - pivot.y, pick.x - pivot.x);
  const placeBearing = Math.atan2(place.y - pivot.y, place.x - pivot.x);
  const delta = Math.atan2(
    Math.sin(placeBearing - pickBearing),
    Math.cos(placeBearing - pickBearing),
  );
  const bearing = pickBearing + delta / 2;
  const radius =
    (Math.hypot(pick.x - pivot.x, pick.y - pivot.y) +
      Math.hypot(place.x - pivot.x, place.y - pivot.y)) /
    2;
  return {
    x: cleanNumber(pivot.x + radius * Math.cos(bearing)),
    y: cleanNumber(pivot.y + radius * Math.sin(bearing)),
  };
}

function calibratedTransferPose(
  localPick: ViewerScenePose,
  localTransfer: ViewerScenePose,
  localPlace: ViewerScenePose,
  worldPick: ViewerScenePose,
  worldPlace: ViewerScenePose,
  pivot: { x: number; y: number } | undefined,
): ViewerScenePose {
  const clearanceMm = Math.max(
    0,
    localTransfer.positionMm.z -
      Math.max(localPick.positionMm.z, localPlace.positionMm.z),
  );
  return {
    positionMm: {
      ...transferPoint(worldPick.positionMm, worldPlace.positionMm, pivot),
      z:
        Math.max(worldPick.positionMm.z, worldPlace.positionMm.z) + clearanceMm,
    },
    yawDeg: interpolateViewerYawDeg(worldPick.yawDeg, worldPlace.yawDeg, 0.5),
  };
}

/**
 * Creates simulation-only cycles in one viewer/world frame. Canonical cycles stay
 * untouched so validation, reporting, and .rob export retain their source values.
 */
export function createViewerSimulationCycles(
  cycles: readonly RobotCycle[],
  toViewerPose: (pose: RobotPose) => ViewerScenePose,
  calibration: ViewerSceneCalibrationConfig | null,
  packageHeightMm?: number,
): readonly RobotCycle[] {
  const referencePick = cycles[0] ? toViewerPose(cycles[0].pickPose) : null;
  const pickupTarget =
    calibration?.pickupSurfaceZMm !== undefined && packageHeightMm !== undefined
      ? {
          ...calibration.pickupPose,
          positionMm: {
            ...calibration.pickupPose.positionMm,
            z: calibration.pickupSurfaceZMm + packageHeightMm,
          },
        }
      : calibration?.pickupPose;
  const pickupFrame =
    pickupTarget && referencePick
      ? viewerFrameFromReference(referencePick, pickupTarget)
      : null;

  const mapped = cycles.map((cycle) => {
    const localPick = toViewerPose(cycle.pickPose);
    const localTransfer = toViewerPose(cycle.transferPose);
    const localPlace = toViewerPose(cycle.placePose);
    const worldPick = pickupFrame
      ? composeViewerPoses(pickupFrame, localPick)
      : localPick;
    const worldPlace = calibration
      ? composeViewerPoses(calibration.palletPose, localPlace)
      : localPlace;
    const worldTransfer = calibration
      ? calibratedTransferPose(
          localPick,
          localTransfer,
          localPlace,
          worldPick,
          worldPlace,
          calibration.robotBaseMm,
        )
      : localTransfer;
    // The place pre-position is a pallet-side pose like the place itself.
    const localApproach = cycle.placeApproachPose
      ? toViewerPose(cycle.placeApproachPose)
      : null;
    const worldApproach =
      localApproach && calibration
        ? composeViewerPoses(calibration.palletPose, localApproach)
        : localApproach;
    return { cycle, worldPick, worldTransfer, worldPlace, worldApproach };
  });

  const pivot = calibration?.robotBaseMm;
  return mapped.map(
    ({ cycle, worldPick, worldTransfer, worldPlace, worldApproach }, index) => {
      const previousPlace = mapped[index - 1]?.worldPlace;
      // The empty return swings around the robot base like the carried move;
      // its height is lifted to the route's safe Z by the transition route.
      const returnTransferPose =
        pivot && previousPlace
          ? asTimelinePose({
              positionMm: {
                ...transferPoint(
                  previousPlace.positionMm,
                  worldPick.positionMm,
                  pivot,
                ),
                z: worldTransfer.positionMm.z,
              },
              yawDeg: interpolateViewerYawDeg(
                previousPlace.yawDeg,
                worldPick.yawDeg,
                0.5,
              ),
            })
          : undefined;
      return {
        ...cycle,
        pickPose: asTimelinePose(worldPick),
        transferPose: asTimelinePose(worldTransfer),
        placePose: asTimelinePose(worldPlace),
        placeApproachPose: worldApproach ? asTimelinePose(worldApproach) : null,
        ...(returnTransferPose ? { returnTransferPose } : {}),
      };
    },
  );
}

export function timelinePoseToViewerPose(pose: RobotPose): ViewerScenePose {
  return {
    positionMm: { ...pose.positionMm },
    yawDeg: pose.yawDeg,
  };
}

/**
 * Route of the cell's controller program (`Palette_test`) for a plan in the
 * calibrated bundled cell. The program reads every grip from the exported
 * `.rob` line; its pick frame `Aufnahme` sits on the belt top, its pallet
 * frame `Palette_extend` is the calibrated pallet frame turned by 180°
 * (`p[-x, -y, …]`). Place heights come from the planned stack. Null without
 * a pallet, a stack or cycles.
 */
export function createBundledCellProgramRoute(
  project: Pick<Project, "package" | "pallet">,
  materialization: Pick<RobotCycleMaterialization, "cycles" | "stack">,
  calibration: ViewerSceneCalibrationConfig,
  program: UrPalletizingProgram = UR_PALETTE_TEST_PROGRAM,
): UrProgramRoute | null {
  const stack = materialization.stack;
  if (!project.pallet || !stack || materialization.cycles.length === 0) {
    return null;
  }
  const inputDirection =
    project.package.inletOrientation === "crosswise" ? 1 : 0;
  const layers = new Map(
    stack.packageLayers.map((layer) => [layer.packageLayerIndex, layer]),
  );
  const layerNumbers = new Map<string, number>();
  const cycles = [];
  for (const cycle of materialization.cycles) {
    const layer = layers.get(cycle.physicalLayerIndex);
    if (!layer) return null;
    if (!layerNumbers.has(cycle.physicalLayerId)) {
      layerNumbers.set(cycle.physicalLayerId, layerNumbers.size + 1);
    }
    const grip = robGripForCycle(cycle, inputDirection);
    cycles.push({
      cycleId: cycle.id,
      physicalLayerId: cycle.physicalLayerId,
      layerNumber: layerNumbers.get(cycle.physicalLayerId)!,
      grip: {
        pickX: grip.pickX,
        pickY: grip.pickY,
        pickRotation: grip.pickRotation,
        x: grip.x,
        y: grip.y,
        rotation: grip.rotation,
        count: grip.numPackages,
        dx: grip.dx,
        dy: grip.dy,
      },
      placeTcpZMm: calibration.palletPose.positionMm.z + layer.zTopMm,
    });
  }
  const aufnahme = urFrameInCell(program.aufnahme);
  return createUrProgramRoute({
    cycles,
    frames: {
      pick: {
        originMm: {
          ...aufnahme.originMm,
          z: calibration.pickupSurfaceZMm ?? aufnahme.originMm.z,
        },
        yawDeg: aufnahme.yawDeg,
      },
      pallet: {
        originMm: { ...calibration.palletPose.positionMm },
        yawDeg: calibration.palletPose.yawDeg + 180,
      },
    },
    packageHeightMm: project.package.dimensionsMm.height,
    palletHeightMm: project.pallet.dimensionsMm.height,
    program,
  });
}

function cellTimelinePose(pose: Ur10eCellPose): RobotPose {
  return {
    frame: "pallet",
    positionMm: { ...pose.positionMm },
    yawDeg: pose.yawDeg,
  };
}

/**
 * Simulation cycles and timeline moves of a program route: each cycle's pick
 * and place are the program's, so packages ride with the programmed TCP.
 */
export function programSimulationPlan(
  route: UrProgramRoute,
  viewerCycles: readonly RobotCycle[],
): { cycles: readonly RobotCycle[]; moves: readonly RobotTimelineMove[] } {
  const cycles = viewerCycles.map((cycle, index) => {
    const poses = route.cyclePoses[index];
    if (!poses) return cycle;
    return {
      ...cycle,
      pickPose: cellTimelinePose(poses.pick),
      transferPose: cellTimelinePose(poses.overPallet),
      placePose: cellTimelinePose(poses.place),
      placeApproachPose: cellTimelinePose(poses.placeApproach),
    };
  });
  const moves = route.moves.map(
    (move): RobotTimelineMove => ({
      cycleIndex: move.cycleIndex,
      kind: move.kind,
      motion: move.motion,
      fromPose: cellTimelinePose(move.from.pose),
      toPose: cellTimelinePose(move.to.pose),
      liftMm: { from: move.from.liftMm, to: move.to.liftMm },
      ...(move.speedMmPerSec !== undefined
        ? { speedMmPerSec: move.speedMmPerSec }
        : {}),
      ...(move.from.joints ? { fromJoints: move.from.joints } : {}),
      ...(move.to.joints ? { toJoints: move.to.joints } : {}),
    }),
  );
  return { cycles, moves };
}
