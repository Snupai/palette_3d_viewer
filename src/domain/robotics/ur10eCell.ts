import { interpolateRobotPose } from "~/domain/robotics/frames";
import {
  createRobotCycleMotionRoute,
  createRobotCycleTransitionRoute,
  type RobotMotionWaypoint,
} from "~/domain/robotics/motionRoute";
import type {
  RobotCycle,
  RobotDiagnostic,
  RobotDiagnosticCode,
  Vector3Mm,
} from "~/domain/robotics/types";
import {
  UR10E,
  downwardToolTransform,
  invertRigidTransform,
  jointDistance,
  multiplyTransforms,
  rotationZTransform,
  sameBranch,
  selectUr10eSolution,
  translationTransform,
  ur10eForwardKinematics,
  ur10eInverseKinematics,
  ur10eInverseKinematicsOnBranch,
  ur10eSingularityMargins,
  unwrapJointsNear,
  ur10eBranchOfJoints,
  type Transform4,
  type Ur10eBranch,
  type Ur10eIkSolution,
  type Ur10eJoints,
  type Ur10eSingularityMargins,
} from "~/domain/robotics/ur10eKinematics";

/**
 * Distance from the UR10e flange (`tool0`) to the gripper suction face along
 * the tool axis. Measured on `public/models/gripper/10_01_43_00016.obj`: the
 * Ø 63 mm flange adapter face sits at CAD y = 111.0 (the Ø 31.5 mm centring
 * spigot above it, up to y = 117.0, enters the robot flange recess), the
 * suction face at y = −20.4. This is the single place to change it.
 */
export const GRIPPER_FLANGE_TO_SUCTION_MM = 131.4;

/**
 * Horizontal offset of the flange axis from the suction-face centre along the
 * gripper's local X axis (which turns with the tool yaw). Measured on the same
 * model: flange adapter centre at CAD x = −102.0, suction face centre at
 * x = −51.1.
 */
export const GRIPPER_FLANGE_OFFSET_X_MM = -50.9;

export type Ur10eSingularityKind = "shoulder" | "elbow" | "wrist";

export type Ur10eCellInstallation = {
  id: string;
  /** UR base frame origin at zero lift travel, in the cell (viewer) frame. */
  baseMm: Vector3Mm;
  /** Rotation of the UR base frame about the cell Z axis. */
  baseYawDeg: number;
  /** Vertical lift axis carrying the robot base. */
  liftTravelMm: { min: number; max: number };
  flangeToSuctionMm: number;
  /** Flange axis offset from the suction centre along the tool's local X. */
  flangeOffsetXMm: number;
  /** Gripper mass counted against the payload; null when not recorded. */
  gripperMassKg: number | null;
  /** Reference posture for the configuration choice and joint unwrapping. */
  homeJointsDeg: readonly [number, number, number, number, number, number];
  /** Lift target: TCP height above the robot base the lift tries to keep. */
  preferredTcpHeightAboveBaseMm: number;
  liftSearchStepMm: number;
  singularityLimits: {
    shoulderMm: number;
    elbowDeg: number;
    wristDeg: number;
  };
};

/**
 * UR10e on the lift carriage of the bundled CAD cell
 * (`public/models/robot-cell/ur10-palletizer.glb`, node `eSeries_UR10e_1`).
 * Base position and yaw are the CAD mount node mapped into the viewer frame
 * (source (-141.4, 890.1, 1400.5) m·10⁻³, −45° about the vertical), lowered by
 * `UR10E_MOUNT_BELOW_CAD_NODE_MM` onto the carriage plate; the CAD
 * base part does not show the cable outlet reliably, so the base yaw is the
 * mount yaw. Lift travel is the CAD Ewellix column travel.
 */
/**
 * The CAD mount node sits 13.2 mm above the lift-carriage plate (plate top at
 * source y = 876.9 mm, node at 890.1 mm, measured in `ur10-palletizer.glb`).
 * The URDF base frame is the bottom face of the base, so the articulated arm
 * is lowered by this amount to stand on the plate.
 */
export const UR10E_MOUNT_BELOW_CAD_NODE_MM = -13.2;

export const BUNDLED_UR10E_CELL: Ur10eCellInstallation = {
  id: "bundled-ur10e-lift-cell",
  baseMm: { x: 1_058.6, y: 599.5, z: 746.1 + UR10E_MOUNT_BELOW_CAD_NODE_MM },
  baseYawDeg: -45,
  liftTravelMm: { min: 0, max: 900 },
  flangeToSuctionMm: GRIPPER_FLANGE_TO_SUCTION_MM,
  flangeOffsetXMm: GRIPPER_FLANGE_OFFSET_X_MM,
  gripperMassKg: null,
  // Tool-down posture; the base angle sits mid-way between the conveyor
  // (≈166°) and the far pallet side (≈−22°) so joint unwrapping never wraps
  // between pick and place.
  homeJointsDeg: [70, -90, 90, -90, -90, 0],
  preferredTcpHeightAboveBaseMm: -200,
  liftSearchStepMm: 10,
  singularityLimits: { shoulderMm: 100, elbowDeg: 10, wristDeg: 10 },
};

/** Pose in the cell frame: Z up, mm, yaw about Z in degrees; tool points down. */
export type Ur10eCellPose = {
  positionMm: Vector3Mm;
  yawDeg: number;
};

export type Ur10eCellSolution =
  | {
      status: "solved";
      liftMm: number;
      joints: Ur10eJoints;
      branch: Ur10eBranch;
      margins: Ur10eSingularityMargins;
      singularities: readonly Ur10eSingularityKind[];
    }
  | {
      /** IK solutions exist only outside the joint limits. */
      status: "joint-limit";
      liftMm: number;
    }
  | {
      status: "unreachable";
      /** Lift position closest to the target that was tried first. */
      liftMm: number;
      /** Wrist-centre distance from the shoulder at that lift. */
      wristDistanceMm: number;
    };

const DEG = Math.PI / 180;

function degToRad(values: readonly number[]): Ur10eJoints {
  return values.map((value) => value * DEG) as unknown as Ur10eJoints;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

export function ur10eHomeJoints(
  installation: Ur10eCellInstallation,
): Ur10eJoints {
  return degToRad(installation.homeJointsDeg);
}

/** Branch of the home posture; the configuration the cell prefers. */
export function ur10ePreferredBranch(
  installation: Ur10eCellInstallation,
): Ur10eBranch {
  return { ...installationReference(installation).branch };
}

type InstallationReference = {
  homeJointsDeg: readonly number[];
  home: Ur10eJoints;
  branch: Ur10eBranch;
};

/**
 * Home joints and preferred branch are constant per installation but cost
 * about half of a pose solve, so they are computed once per installation
 * object (and again if its home posture is changed in place).
 */
const installationReferences = new WeakMap<
  Ur10eCellInstallation,
  InstallationReference
>();

function installationReference(
  installation: Ur10eCellInstallation,
): InstallationReference {
  const cached = installationReferences.get(installation);
  if (
    cached?.homeJointsDeg.every(
      (value, index) => value === installation.homeJointsDeg[index],
    )
  ) {
    return cached;
  }
  const home = ur10eHomeJoints(installation);
  const reference = {
    homeJointsDeg: [...installation.homeJointsDeg],
    home,
    branch: computePreferredBranch(home),
  };
  installationReferences.set(installation, reference);
  return reference;
}

function computePreferredBranch(home: Ur10eJoints): Ur10eBranch {
  // The home posture itself is one of the IK solutions of its own flange pose.
  const solution = ur10eInverseKinematics(ur10eForwardKinematics(home))
    .map((candidate) => ({
      branch: candidate.branch,
      joints: unwrapJointsNear(candidate.joints, home),
    }))
    .filter(({ joints }) => joints !== null)
    .sort(
      (left, right) =>
        jointDistance(left.joints!, home) - jointDistance(right.joints!, home),
    )[0];
  if (!solution) throw new Error("UR10e home posture has no IK solution.");
  return solution.branch;
}

/** Robot base transform in the cell frame at a lift position. */
export function ur10eBaseTransform(
  installation: Ur10eCellInstallation,
  liftMm: number,
): Transform4 {
  return multiplyTransforms(
    translationTransform(
      installation.baseMm.x,
      installation.baseMm.y,
      installation.baseMm.z + liftMm,
    ),
    rotationZTransform(installation.baseYawDeg * DEG),
  );
}

/** Flange target in the UR base frame for a TCP pose in the cell frame. */
export function ur10eFlangeTarget(
  pose: Ur10eCellPose,
  installation: Ur10eCellInstallation,
  liftMm: number,
): Transform4 {
  const yawRad = pose.yawDeg * DEG;
  const flangeInCell = downwardToolTransform(
    {
      x: pose.positionMm.x + installation.flangeOffsetXMm * Math.cos(yawRad),
      y: pose.positionMm.y + installation.flangeOffsetXMm * Math.sin(yawRad),
      z: pose.positionMm.z + installation.flangeToSuctionMm,
    },
    yawRad,
  );
  return multiplyTransforms(
    invertRigidTransform(ur10eBaseTransform(installation, liftMm)),
    flangeInCell,
  );
}

/**
 * TCP pose in the cell frame for joint angles at a lift position; the inverse
 * of `ur10eFlangeTarget` for a tool pointing down.
 */
export function ur10eCellPoseFromJoints(
  joints: Ur10eJoints,
  liftMm: number,
  installation: Ur10eCellInstallation = BUNDLED_UR10E_CELL,
): Ur10eCellPose {
  const flange = multiplyTransforms(
    ur10eBaseTransform(installation, liftMm),
    ur10eForwardKinematics(joints),
  );
  const yawRad = Math.atan2(flange[4]!, flange[0]!);
  return {
    positionMm: {
      x: flange[3]! - installation.flangeOffsetXMm * Math.cos(yawRad),
      y: flange[7]! - installation.flangeOffsetXMm * Math.sin(yawRad),
      z: flange[11]! - installation.flangeToSuctionMm,
    },
    yawDeg: yawRad / DEG,
  };
}

export function ur10eSingularities(
  margins: Ur10eSingularityMargins,
  limits: Ur10eCellInstallation["singularityLimits"],
): Ur10eSingularityKind[] {
  const result: Ur10eSingularityKind[] = [];
  if (margins.shoulderMm < limits.shoulderMm) result.push("shoulder");
  if (margins.elbowDeg < limits.elbowDeg) result.push("elbow");
  if (margins.wristDeg < limits.wristDeg) result.push("wrist");
  return result;
}

/** Lift positions in search order: preferred first, then outward, lower first on ties. */
export function ur10eLiftCandidates(
  pose: Ur10eCellPose,
  installation: Ur10eCellInstallation,
): number[] {
  const { min, max } = installation.liftTravelMm;
  const preferred = clamp(
    pose.positionMm.z +
      installation.flangeToSuctionMm -
      installation.baseMm.z -
      installation.preferredTcpHeightAboveBaseMm,
    min,
    max,
  );
  const step = installation.liftSearchStepMm;
  const candidates = [preferred];
  for (let offset = step; offset <= max - min + step; offset += step) {
    for (const value of [preferred - offset, preferred + offset]) {
      const bounded = clamp(value, min, max);
      if (!candidates.includes(bounded)) candidates.push(bounded);
    }
  }
  return candidates;
}

function wristDistanceMm(target: Transform4): number {
  const { d1, d6 } = UR10E.dhMm;
  // Wrist point above the flange along the tool axis, measured from the shoulder.
  const x = target[3]! - target[2]! * d6;
  const y = target[7]! - target[6]! * d6;
  const z = target[11]! - target[10]! * d6 - d1;
  return Math.hypot(x, y, z);
}

/**
 * Lift position and joint angles for one TCP pose. Deterministic and
 * independent of any other pose: the lift starts at the height that keeps the
 * TCP `preferredTcpHeightAboveBaseMm` above the base and searches outward in
 * `liftSearchStepMm` steps for a solution clear of singularities.
 */
export function solveUr10eCellPose(
  pose: Ur10eCellPose,
  installation: Ur10eCellInstallation = BUNDLED_UR10E_CELL,
): Ur10eCellSolution {
  const candidates = ur10eLiftCandidates(pose, installation);
  let firstSingular: Extract<Ur10eCellSolution, { status: "solved" }> | null =
    null;
  let firstJointLimit: number | null = null;
  for (const liftMm of candidates) {
    const solution = solveUr10eCellPoseAtLift(pose, liftMm, installation);
    if (solution.status === "unreachable") continue;
    if (solution.status === "joint-limit") {
      firstJointLimit ??= liftMm;
      continue;
    }
    if (solution.singularities.length === 0) return solution;
    firstSingular ??= solution;
  }
  if (firstSingular) return firstSingular;
  if (firstJointLimit !== null) {
    return { status: "joint-limit", liftMm: firstJointLimit };
  }
  const liftMm = candidates[0]!;
  return {
    status: "unreachable",
    liftMm,
    wristDistanceMm: wristDistanceMm(
      ur10eFlangeTarget(pose, installation, liftMm),
    ),
  };
}

/** Joint angles for one TCP pose at a given lift position, without lift search. */
export function solveUr10eCellPoseAtLift(
  pose: Ur10eCellPose,
  liftMm: number,
  installation: Ur10eCellInstallation = BUNDLED_UR10E_CELL,
): Ur10eCellSolution {
  const { min, max } = installation.liftTravelMm;
  const lift = clamp(liftMm, min, max);
  const target = ur10eFlangeTarget(pose, installation, lift);
  const { home, branch } = installationReference(installation);
  // The preferred branch wins the selection whenever it has an in-limit
  // solution, so the full eight-solution search is only needed without one.
  const preferred = ur10eInverseKinematicsOnBranch(target, branch);
  const preferredJoints = preferred
    ? unwrapJointsNear(preferred.joints, home)
    : null;
  let selected: Ur10eIkSolution | null =
    preferred && preferredJoints
      ? { joints: preferredJoints, branch: preferred.branch }
      : null;
  if (!selected) {
    const solutions = ur10eInverseKinematics(target);
    if (solutions.length === 0) {
      return {
        status: "unreachable",
        liftMm: lift,
        wristDistanceMm: wristDistanceMm(target),
      };
    }
    selected = selectUr10eSolution(solutions, home, branch);
  }
  if (!selected) return { status: "joint-limit", liftMm: lift };
  const margins = ur10eSingularityMargins(selected.joints);
  return {
    status: "solved",
    liftMm: lift,
    joints: selected.joints,
    branch: selected.branch,
    margins,
    singularities: ur10eSingularities(margins, installation.singularityLimits),
  };
}

/**
 * Joint angles for one TCP pose at a given lift position, restricted to one
 * arm configuration (`branch`) and unwrapped next to `near`. A controller
 * that keeps its configuration (a `movel`, or a program taught in one
 * posture) cannot switch to another branch, so a pose without a solution on
 * `branch` is unreachable here even when another configuration reaches it.
 */
export function solveUr10eCellPoseOnBranch(
  pose: Ur10eCellPose,
  liftMm: number,
  branch: Ur10eBranch,
  near: Ur10eJoints,
  installation: Ur10eCellInstallation = BUNDLED_UR10E_CELL,
): Ur10eCellSolution {
  const { min, max } = installation.liftTravelMm;
  const lift = clamp(liftMm, min, max);
  const target = ur10eFlangeTarget(pose, installation, lift);
  const solution = ur10eInverseKinematicsOnBranch(target, branch);
  if (!solution) {
    return {
      status: "unreachable",
      liftMm: lift,
      wristDistanceMm: wristDistanceMm(target),
    };
  }
  const joints = unwrapJointsNear(solution.joints, near);
  if (!joints) return { status: "joint-limit", liftMm: lift };
  const margins = ur10eSingularityMargins(joints);
  return {
    status: "solved",
    liftMm: lift,
    joints,
    branch: solution.branch,
    margins,
    singularities: ur10eSingularities(margins, installation.singularityLimits),
  };
}

/**
 * Joint angles for one TCP pose as the UR controller picks them for
 * `movej(pose)`: the IK solution nearest the current joints (`qnear`), in
 * whatever arm configuration that is. The wrist may turn over where the
 * current configuration runs out of reach; a `movel` cannot do that (use
 * `solveUr10eCellPoseOnBranch` there).
 */
export function solveUr10eCellPoseNearJoints(
  pose: Ur10eCellPose,
  liftMm: number,
  near: Ur10eJoints,
  installation: Ur10eCellInstallation = BUNDLED_UR10E_CELL,
): Ur10eCellSolution {
  const { min, max } = installation.liftTravelMm;
  const lift = clamp(liftMm, min, max);
  const target = ur10eFlangeTarget(pose, installation, lift);
  const solutions = ur10eInverseKinematics(target);
  if (solutions.length === 0) {
    return {
      status: "unreachable",
      liftMm: lift,
      wristDistanceMm: wristDistanceMm(target),
    };
  }
  const selected = selectUr10eSolution(solutions, near, null);
  if (!selected) return { status: "joint-limit", liftMm: lift };
  const margins = ur10eSingularityMargins(selected.joints);
  return {
    status: "solved",
    liftMm: lift,
    joints: selected.joints,
    branch: selected.branch,
    margins,
    singularities: ur10eSingularities(margins, installation.singularityLimits),
  };
}

export type Ur10eLayerLift = { layerId: string; liftMm: number };

/**
 * Memoizing pose solver for one installation and one run. Solutions are cached
 * by the exact pose and clamped lift, so the lift plan and the checks of the
 * same cycles never solve a (pose, lift) pair twice. Create one per run: the
 * cache is not shared between projects.
 */
export type Ur10eCellSolver = {
  readonly installation: Ur10eCellInstallation;
  solveAtLift(pose: Ur10eCellPose, liftMm: number): Ur10eCellSolution;
  /** Distinct (pose, lift) pairs actually solved so far. */
  readonly solveCount: number;
};

/** Exact number key; keeps −0 apart from 0 since it can flip `atan2` signs. */
function exactKey(value: number): string {
  return Object.is(value, -0) ? "-0" : String(value);
}

export function createUr10eCellSolver(
  installation: Ur10eCellInstallation = BUNDLED_UR10E_CELL,
): Ur10eCellSolver {
  const { min, max } = installation.liftTravelMm;
  const cache = new Map<string, Ur10eCellSolution>();
  return {
    installation,
    get solveCount() {
      return cache.size;
    },
    solveAtLift(pose, liftMm) {
      const lift = clamp(liftMm, min, max);
      const { x, y, z } = pose.positionMm;
      const key = `${exactKey(x)}|${exactKey(y)}|${exactKey(z)}|${exactKey(pose.yawDeg)}|${exactKey(lift)}`;
      let solution = cache.get(key);
      if (!solution) {
        solution = solveUr10eCellPoseAtLift(pose, lift, installation);
        cache.set(key, solution);
      }
      return solution;
    },
  };
}

/**
 * Lift height per physical layer in stacking order. The lift starts at the
 * bottom of its travel and only moves up: each layer takes the lowest height
 * (from the previous layer's height, in `liftSearchStepMm` steps) at which
 * every waypoint of its cycles is solvable clear of singularities. Without such
 * a height it takes the lowest one where every waypoint is at least solvable,
 * then the one solving the most waypoints; the checks report the rest.
 */
export function planUr10eLayerLifts(
  cycles: readonly RobotCycle[],
  installation: Ur10eCellInstallation = BUNDLED_UR10E_CELL,
  solver: Ur10eCellSolver = createUr10eCellSolver(installation),
): Ur10eLayerLift[] {
  if (solver.installation !== installation) {
    throw new Error("UR10e solver belongs to another installation.");
  }
  return planLayerLifts(
    cycles,
    cycles.map((_, index) => cycleWaypoints(cycles, index)),
    solver,
  );
}

function planLayerLifts(
  cycles: readonly RobotCycle[],
  routes: readonly (readonly RobotMotionWaypoint[])[],
  solver: Ur10eCellSolver,
): Ur10eLayerLift[] {
  const { installation } = solver;
  // Distinct poses per layer with their multiplicity; the fallback ranking
  // counts every waypoint, duplicates included.
  const layers: {
    layerId: string;
    poses: Map<string, { pose: Ur10eCellPose; count: number }>;
  }[] = [];
  const layerIndex = new Map<string, number>();
  cycles.forEach((cycle, index) => {
    let position = layerIndex.get(cycle.physicalLayerId);
    if (position === undefined) {
      position = layers.length;
      layerIndex.set(cycle.physicalLayerId, position);
      layers.push({ layerId: cycle.physicalLayerId, poses: new Map() });
    }
    const { poses } = layers[position]!;
    for (const waypoint of routes[index]!) {
      const { x, y, z } = waypoint.pose.positionMm;
      const key = `${exactKey(x)}|${exactKey(y)}|${exactKey(z)}|${exactKey(waypoint.pose.yawDeg)}`;
      const entry = poses.get(key);
      if (entry) {
        entry.count += 1;
        continue;
      }
      poses.set(key, {
        pose: { positionMm: { x, y, z }, yawDeg: waypoint.pose.yawDeg },
        count: 1,
      });
    }
  });
  const { min, max } = installation.liftTravelMm;
  const step = installation.liftSearchStepMm;
  const isClear = (solution: Ur10eCellSolution) =>
    solution.status === "solved" && solution.singularities.length === 0;
  let floor = min;
  return layers.map(({ layerId, poses }) => {
    const lifts: number[] = [];
    for (let lift = floor; lift < max; lift += step) lifts.push(lift);
    lifts.push(max);
    const entries = [...poses.values()];
    const lowestWhere = (accept: (solution: Ur10eCellSolution) => boolean) => {
      // Stop at the first rejected pose and check that pose first at the next
      // height, where it most likely fails again.
      const order = entries.map((_, index) => index);
      for (const liftMm of lifts) {
        const failing = order.findIndex(
          (index) => !accept(solver.solveAtLift(entries[index]!.pose, liftMm)),
        );
        if (failing === -1) return liftMm;
        if (failing > 0) order.unshift(...order.splice(failing, 1));
      }
      return null;
    };
    // Lowest height clearing every pose, else the lowest solving every pose.
    let liftMm =
      lowestWhere(isClear) ??
      lowestWhere((solution) => solution.status === "solved");
    if (liftMm === null) {
      // Else the lowest height solving the most waypoints, duplicates counted.
      let best = { liftMm: floor, solved: -1 };
      for (const lift of lifts) {
        let solved = 0;
        for (const { pose, count } of entries) {
          if (solver.solveAtLift(pose, lift).status === "solved") {
            solved += count;
          }
        }
        if (solved > best.solved) best = { liftMm: lift, solved };
      }
      liftMm = best.liftMm;
    }
    floor = liftMm;
    return { layerId, liftMm };
  });
}

/** Lift of a cycle's layer from a plan; the bottom of travel if unplanned. */
export function ur10eCycleLiftMm(
  plan: readonly Ur10eLayerLift[],
  cycle: Pick<RobotCycle, "physicalLayerId">,
  installation: Ur10eCellInstallation = BUNDLED_UR10E_CELL,
): number {
  return (
    plan.find(({ layerId }) => layerId === cycle.physicalLayerId)?.liftMm ??
    installation.liftTravelMm.min
  );
}

export type Ur10eWaypointResult = {
  cycleId: string;
  name: RobotMotionWaypoint["name"];
  pose: Ur10eCellPose;
  solution: Ur10eCellSolution;
};

export type Ur10ePayloadCheck =
  | {
      status: "checked";
      maxPayloadKg: number;
      limitKg: number;
      gripperMassIncluded: boolean;
      exceededCycleCount: number;
    }
  | { status: "not-checked"; reason: "missing-package-weight" };

export type Ur10eCellKinematicsSummary = {
  robot: typeof UR10E.model;
  installationId: string;
  cycleCount: number;
  waypointCount: number;
  solvedWaypointCount: number;
  unreachableWaypointCount: number;
  jointLimitWaypointCount: number;
  singularWaypointCount: number;
  configurationChangeCount: number;
  /** Interior samples of the straight moves between consecutive waypoints. */
  pathSampleCount: number;
  /** Path samples without a solution (out of reach or outside joint limits). */
  unsolvedPathSampleCount: number;
  liftUsedMm: { min: number; max: number } | null;
  payload: Ur10ePayloadCheck;
};

export type Ur10eCellKinematicsResult = {
  summary: Ur10eCellKinematicsSummary;
  /** Lift height per layer; every waypoint of a layer is solved at it. */
  layerLifts: readonly Ur10eLayerLift[];
  waypoints: readonly Ur10eWaypointResult[];
  diagnostics: readonly RobotDiagnostic[];
};

function cycleWaypoints(
  cycles: readonly RobotCycle[],
  index: number,
): readonly RobotMotionWaypoint[] {
  const cycle = cycles[index]!;
  const carried = createRobotCycleMotionRoute(cycle).waypoints;
  const previous = cycles[index - 1];
  if (!previous) return carried;
  const transition = createRobotCycleTransitionRoute(previous, cycle).waypoints;
  // The transition starts at the previous place and ends at this pick, which
  // the previous cycle and the carried route already cover.
  return [...transition.slice(1, -1), ...carried];
}

/** Interior fractions sampled on every straight move between waypoints. */
export const UR10E_PATH_SAMPLE_FRACTIONS = [0.25, 0.5, 0.75] as const;

const SINGULARITY_CODES: Record<Ur10eSingularityKind, RobotDiagnosticCode> = {
  shoulder: "kinematics-singularity-shoulder",
  elbow: "kinematics-singularity-elbow",
  wrist: "kinematics-singularity-wrist",
};

function round3(value: number): number {
  return Math.round(value * 1_000) / 1_000;
}

/** Waypoints of one cycle in execution order, each with its lift height. */
export type Ur10eCheckLeg = {
  cycleId: string;
  layerId: string;
  waypoints: readonly {
    name: RobotMotionWaypoint["name"];
    pose: Ur10eCellPose;
    liftMm: number;
    /** Joints a controller route carries there (see `carriedJoints`). */
    joints?: Ur10eJoints;
  }[];
  /**
   * Per move between consecutive waypoints: true for a straight TCP line,
   * whose interior is sampled; joint moves stay solvable between solvable ends.
   */
  linearMoves: readonly boolean[];
  /**
   * The waypoints carry the joints a controller route moves through (a
   * `movej` may change the arm configuration, a `movel` keeps it). Each pose
   * is then checked in the configuration the arm is in there; a waypoint
   * without joints from the joints the arm last held, as the route solved it,
   * instead of in any configuration that reaches it.
   */
  carriedJoints?: boolean;
};

type Ur10eLegChecks = {
  waypoints: Ur10eWaypointResult[];
  diagnostics: RobotDiagnostic[];
  configurationChangeCount: number;
  pathSampleCount: number;
  unsolvedPathSampleCount: number;
};

/**
 * Reach, joint-limit, singularity and configuration checks of waypoint legs,
 * plus the reachability of sampled points on their straight moves.
 */
function checkUr10eLegs(
  legs: readonly Ur10eCheckLeg[],
  solver: Ur10eCellSolver,
): Ur10eLegChecks {
  const { installation } = solver;
  const diagnostics: RobotDiagnostic[] = [];
  const waypoints: Ur10eWaypointResult[] = [];
  let configurationChangeCount = 0;
  let pathSampleCount = 0;
  let unsolvedPathSampleCount = 0;

  for (const leg of legs) {
    const route = leg.waypoints;
    // Joints the arm holds at each waypoint on a carried route: its own, or
    // where the arm last was when the route could not reach it.
    const armJoints: Ur10eJoints[] = [];
    if (leg.carriedJoints) {
      let held = ur10eHomeJoints(installation);
      for (const waypoint of route) {
        held = waypoint.joints ?? held;
        armJoints.push(held);
      }
    }
    const solve = (
      pose: Ur10eCellPose,
      liftMm: number,
      near: Ur10eJoints | undefined,
    ) =>
      near
        ? solveUr10eCellPoseOnBranch(
            pose,
            liftMm,
            ur10eBranchOfJoints(near),
            near,
            installation,
          )
        : solver.solveAtLift(pose, liftMm);
    const context = {
      cycleId: leg.cycleId,
      layerId: leg.layerId,
      resourceId: installation.id,
    };
    // Straight moves between waypoints: report the first unsolved interior
    // sample per move, since the animation interpolates the TCP linearly.
    for (let step = 1; step < route.length; step += 1) {
      if (!leg.linearMoves[step - 1]) continue;
      const from = route[step - 1]!;
      const to = route[step]!;
      const liftMm = from.liftMm;
      let reported = false;
      // A movel keeps the configuration it starts in.
      let near = armJoints[step - 1];
      for (const fraction of UR10E_PATH_SAMPLE_FRACTIONS) {
        pathSampleCount += 1;
        const sample = interpolateRobotPose(
          { frame: "pallet", ...from.pose },
          { frame: "pallet", ...to.pose },
          fraction,
        );
        const solution = solve(sample, liftMm, near);
        if (solution.status === "solved") {
          if (near) near = solution.joints;
          continue;
        }
        unsolvedPathSampleCount += 1;
        if (reported) continue;
        reported = true;
        const p = sample.positionMm;
        diagnostics.push({
          severity: "warning",
          phase: "kinematics",
          code:
            solution.status === "unreachable"
              ? "kinematics-unreachable"
              : "kinematics-joint-limit",
          message: `Cycle "${leg.cycleId}" move ${from.name} → ${to.name} passes TCP (${round3(p.x)}, ${round3(p.y)}, ${round3(p.z)}) mm, which the ${UR10E.model} cannot reach${solution.status === "joint-limit" ? " within its joint limits" : ""} at the layer lift of ${round3(liftMm)} mm.`,
          ...context,
          details: {
            phase: `${from.name}→${to.name}`,
            check: "path-sample",
            fraction,
          },
        });
      }
    }
    let previous: Ur10eWaypointResult | null = null;
    for (const [index, waypoint] of route.entries()) {
      const pose = {
        positionMm: { ...waypoint.pose.positionMm },
        yawDeg: waypoint.pose.yawDeg,
      };
      const solution = solve(pose, waypoint.liftMm, armJoints[index]);
      const result = {
        cycleId: leg.cycleId,
        name: waypoint.name,
        pose,
        solution,
      };
      waypoints.push(result);
      const where = `Cycle "${leg.cycleId}" ${waypoint.name} TCP (${round3(pose.positionMm.x)}, ${round3(pose.positionMm.y)}, ${round3(pose.positionMm.z)}) mm`;
      if (solution.status === "unreachable") {
        diagnostics.push({
          severity: "warning",
          phase: "kinematics",
          code: "kinematics-unreachable",
          message: `${where} is outside the ${UR10E.model} reach at the layer lift of ${round3(solution.liftMm)} mm (wrist ${round3(solution.wristDistanceMm)} mm from the shoulder).`,
          ...context,
          details: {
            phase: waypoint.name,
            liftMm: round3(solution.liftMm),
            wristDistanceMm: round3(solution.wristDistanceMm),
            reachMm: UR10E.reachMm,
          },
        });
      } else if (solution.status === "joint-limit") {
        diagnostics.push({
          severity: "warning",
          phase: "kinematics",
          code: "kinematics-joint-limit",
          message: `${where} is reachable only outside the ${UR10E.model} joint limits at the layer lift of ${round3(solution.liftMm)} mm.`,
          ...context,
          details: { phase: waypoint.name, liftMm: round3(solution.liftMm) },
        });
      } else {
        for (const kind of solution.singularities) {
          const margin =
            kind === "shoulder"
              ? `${round3(solution.margins.shoulderMm)} mm`
              : `${round3(kind === "elbow" ? solution.margins.elbowDeg : solution.margins.wristDeg)}°`;
          diagnostics.push({
            severity: "warning",
            phase: "kinematics",
            code: SINGULARITY_CODES[kind],
            message: `${where} is near the ${UR10E.model} ${kind} singularity (margin ${margin}).`,
            ...context,
            details: {
              phase: waypoint.name,
              liftMm: round3(solution.liftMm),
              marginMm:
                kind === "shoulder"
                  ? round3(solution.margins.shoulderMm)
                  : null,
              marginDeg:
                kind === "shoulder"
                  ? null
                  : round3(
                      kind === "elbow"
                        ? solution.margins.elbowDeg
                        : solution.margins.wristDeg,
                    ),
            },
          });
        }
        if (
          previous?.solution.status === "solved" &&
          !sameBranch(previous.solution.branch, solution.branch)
        ) {
          configurationChangeCount += 1;
          diagnostics.push({
            severity: "warning",
            phase: "kinematics",
            code: "kinematics-configuration-change",
            message: `Cycle "${leg.cycleId}" changes the ${UR10E.model} arm configuration between ${previous.name} and ${waypoint.name}.`,
            ...context,
            details: { from: previous.name, to: waypoint.name },
          });
        }
      }
      previous = result;
    }
  }
  return {
    waypoints,
    diagnostics,
    configurationChangeCount,
    pathSampleCount,
    unsolvedPathSampleCount,
  };
}

function checkUr10ePayload(
  cycles: readonly Pick<
    RobotCycle,
    "id" | "physicalLayerId" | "packageCount"
  >[],
  weight: number | null,
  installation: Ur10eCellInstallation,
  diagnostics: RobotDiagnostic[],
): Ur10ePayloadCheck {
  if (weight === null || !Number.isFinite(weight)) {
    if (cycles.length > 0) {
      diagnostics.push({
        severity: "warning",
        phase: "kinematics",
        code: "kinematics-payload-not-checked",
        message: `Package weight is not set, so the ${UR10E.model} payload of ${UR10E.payloadKg} kg was not checked.`,
        resourceId: installation.id,
      });
    }
    return { status: "not-checked", reason: "missing-package-weight" };
  }
  const gripperKg = installation.gripperMassKg ?? 0;
  let maxPayloadKg = 0;
  let exceededCycleCount = 0;
  for (const cycle of cycles) {
    const payloadKg = gripperKg + cycle.packageCount * weight;
    maxPayloadKg = Math.max(maxPayloadKg, payloadKg);
    if (payloadKg <= UR10E.payloadKg + 1e-9) continue;
    exceededCycleCount += 1;
    diagnostics.push({
      severity: "warning",
      phase: "kinematics",
      code: "kinematics-payload-exceeded",
      message: `Cycle "${cycle.id}" carries ${round3(payloadKg)} kg (${cycle.packageCount} × ${round3(weight)} kg${installation.gripperMassKg === null ? ", gripper mass not recorded" : ` + ${round3(gripperKg)} kg gripper`}), above the ${UR10E.model} payload of ${UR10E.payloadKg} kg.`,
      cycleId: cycle.id,
      layerId: cycle.physicalLayerId,
      resourceId: installation.id,
      details: {
        payloadKg: round3(payloadKg),
        limitKg: UR10E.payloadKg,
        packageCount: cycle.packageCount,
        gripperMassIncluded: installation.gripperMassKg !== null,
      },
    });
  }
  return {
    status: "checked",
    maxPayloadKg: round3(maxPayloadKg),
    limitKg: UR10E.payloadKg,
    gripperMassIncluded: installation.gripperMassKg !== null,
    exceededCycleCount,
  };
}

/**
 * UR10e checks of explicit waypoint legs (one per cycle, e.g. a controller
 * program's route) whose lift heights are already fixed.
 */
export function validateUr10eLegs(
  legs: readonly Ur10eCheckLeg[],
  cycles: readonly Pick<
    RobotCycle,
    "id" | "physicalLayerId" | "packageCount"
  >[],
  layerLifts: readonly Ur10eLayerLift[],
  options: {
    installation?: Ur10eCellInstallation;
    packageWeightKg: number | null;
  },
): Ur10eCellKinematicsResult {
  const installation = options.installation ?? BUNDLED_UR10E_CELL;
  const checks = checkUr10eLegs(legs, createUr10eCellSolver(installation));
  return summarizeUr10eChecks(
    checks,
    cycles,
    layerLifts,
    installation,
    options.packageWeightKg,
  );
}

function summarizeUr10eChecks(
  checks: Ur10eLegChecks,
  cycles: readonly Pick<
    RobotCycle,
    "id" | "physicalLayerId" | "packageCount"
  >[],
  layerLifts: readonly Ur10eLayerLift[],
  installation: Ur10eCellInstallation,
  packageWeightKg: number | null,
): Ur10eCellKinematicsResult {
  const { waypoints } = checks;
  const diagnostics = [...checks.diagnostics];
  const payload = checkUr10ePayload(
    cycles,
    packageWeightKg,
    installation,
    diagnostics,
  );
  const solved = waypoints.flatMap(({ solution }) =>
    solution.status === "solved" ? [solution] : [],
  );
  const lifts = solved.map(({ liftMm }) => liftMm);
  return {
    summary: {
      robot: UR10E.model,
      installationId: installation.id,
      cycleCount: cycles.length,
      waypointCount: waypoints.length,
      solvedWaypointCount: solved.length,
      unreachableWaypointCount: waypoints.filter(
        ({ solution }) => solution.status === "unreachable",
      ).length,
      jointLimitWaypointCount: waypoints.filter(
        ({ solution }) => solution.status === "joint-limit",
      ).length,
      singularWaypointCount: solved.filter(
        ({ singularities }) => singularities.length > 0,
      ).length,
      configurationChangeCount: checks.configurationChangeCount,
      pathSampleCount: checks.pathSampleCount,
      unsolvedPathSampleCount: checks.unsolvedPathSampleCount,
      liftUsedMm:
        lifts.length > 0
          ? { min: Math.min(...lifts), max: Math.max(...lifts) }
          : null,
      payload,
    },
    layerLifts,
    waypoints,
    diagnostics,
  };
}

/**
 * UR10e checks for cycles whose poses are expressed in the cell frame: reach
 * (an IK solution exists at the layer's lift height from
 * `planUr10eLayerLifts`), joint limits, proximity to the shoulder/elbow/wrist
 * singularities, configuration changes between consecutive route waypoints,
 * and payload (gripper + packages).
 */
export function validateUr10eCellKinematics(
  cycles: readonly RobotCycle[],
  options: {
    installation?: Ur10eCellInstallation;
    packageWeightKg: number | null;
    /** Solver for this run (shared with the lift plan); a fresh one by default. */
    solver?: Ur10eCellSolver;
  },
): Ur10eCellKinematicsResult {
  const installation =
    options.installation ?? options.solver?.installation ?? BUNDLED_UR10E_CELL;
  const solver = options.solver ?? createUr10eCellSolver(installation);
  if (solver.installation !== installation) {
    throw new Error("UR10e solver belongs to another installation.");
  }
  const routes = cycles.map((_, index) => cycleWaypoints(cycles, index));
  const layerLifts = planLayerLifts(cycles, routes, solver);
  const legs = cycles.map((cycle, index): Ur10eCheckLeg => {
    const liftMm = ur10eCycleLiftMm(layerLifts, cycle, installation);
    const route = routes[index]!;
    return {
      cycleId: cycle.id,
      layerId: cycle.physicalLayerId,
      waypoints: route.map(({ name, pose }) => ({ name, pose, liftMm })),
      linearMoves: route.slice(1).map(() => true),
    };
  });
  return summarizeUr10eChecks(
    checkUr10eLegs(legs, solver),
    cycles,
    layerLifts,
    installation,
    options.packageWeightKg,
  );
}
