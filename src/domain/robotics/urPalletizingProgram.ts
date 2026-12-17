import {
  interpolateRobotPose,
  normalizeYawDeg,
} from "~/domain/robotics/frames";
import type {
  RobotTimelineMotion,
  RobotTimelineSegment,
  RobotTimelineSegmentKind,
} from "~/domain/robotics/timeline";
import type { RobotMotionWaypointName } from "~/domain/robotics/motionRoute";
import type { RobotCycle } from "~/domain/robotics/types";
import {
  BUNDLED_UR10E_CELL,
  solveUr10eCellPoseNearJoints,
  solveUr10eCellPoseOnBranch,
  ur10eBaseTransform,
  ur10eCellPoseFromJoints,
  ur10eHomeJoints,
  ur10ePreferredBranch,
  validateUr10eLegs,
  type Ur10eCellSolution,
  type Ur10eCellInstallation,
  type Ur10eCellKinematicsResult,
  type Ur10eCellPose,
  type Ur10eLayerLift,
} from "~/domain/robotics/ur10eCell";
import {
  multiplyTransforms,
  ur10eBranchOfJoints,
  ur10eForwardKinematics,
  type Transform4,
  type Ur10eJoints,
} from "~/domain/robotics/ur10eKinematics";

/**
 * Model of the palletizing program running on the real UR10e lift cell
 * (`Palette_test.urp`, Polyscope program with the Schmalz gripper and the
 * Ewellix LIFTKIT). The simulation and the UR10e checks of the bundled cell
 * replay its waypoints instead of a generic route:
 *
 * per layer   lift move (only when the stack outgrows `lift.palletHeightWithoutLiftMm`)
 * per grip    movej pick pre-position → movel down to contact → suction →
 *             movel retract → movej intermediate → movej over-pallet →
 *             movej place pre-position → movej lowered → movel place →
 *             release → movel retract → movej over-pallet → movej home
 * layer end   movej `Gst_Schmalz_nah`
 * pallet end  movej `Palettenwechsel`, lift to 0
 *
 * Poses of the program are UR `p[x, y, z, rx, ry, rz]` values in the robot
 * base frame; here they are in millimetres. The program reads every grip from
 * the `.rob` line (`PaketPos`: pick x/y/rotation, place x/y/rotation, count,
 * dx/dy), so the route is a pure function of the exported grip values.
 *
 * Deliberate deviations from the controller program:
 * - The place Z comes from the planned stack. The program adds
 *   `Akt_Anz_ZwLagen * Dicke_ZwLagen` with `Dicke_ZwLagen = 3` in metres (not
 *   0.003) and counts the interlayer of the current layer itself.
 * - Contact search ("Runter … until tool contact") ends on the package top
 *   face; the contact retract/retry and the slight lateral drift of the
 *   taught `Runter` vector are left out.
 * - Blend radii (`r=0.15`) and the tilt of the taught `Aufnahme` frame are
 *   ignored: cell poses carry only a yaw.
 */

const DEG = Math.PI / 180;

/** UR pose in the robot base frame: mm and rotation vector in rad. */
export type UrPoseMm = {
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
};

/** Controller joint angles in rad (UR convention, joint 6 as on the robot). */
export type UrControllerJoints = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
];

export type UrPalletizingProgram = {
  id: string;
  /** `set_tcp`: TCP in the flange frame. */
  tcpMm: UrPoseMm;
  /** Taught pick frame `Aufnahme` (base frame, lift at 0). */
  aufnahme: UrPoseMm;
  /** Taught pallet frame `Palette_extend` (base frame, lift at 0). */
  paletteExtend: UrPoseMm;
  homes: {
    /** `Gst_Schmalz_nah`: program start, layer end, next grip single + near. */
    near: UrControllerJoints;
    /** `Gst_Schm_nah_Mu`: home before multi-package or far grips. */
    nearMulti: UrControllerJoints;
    /** `Palettenwechsel`: pallet change at the end. */
    palletChange: UrControllerJoints;
  };
  /** `pickup_z_vor`: pre-position above the package top face. */
  pickApproachMm: number;
  /** Contact search speed of `Runter` (`optimovel v=0.07`). */
  pickDescentSpeedMmPerSec: number;
  /** `retreat_z` along the tool axis after suction. */
  pickRetreatMm: { single: number; multi: number };
  /** `pose_zwischen`: retract pose shifted in base X/Y, at `sichere_hoehe`. */
  intermediateOffsetMm: { x: number; y: number };
  /** `pose_ueb_pal_2`: base-frame X/Y (`inter_x`, `inter_y`). */
  overPalletMm: {
    single: { x: number; y: number };
    multi: { x: number; y: number };
  };
  /** `place_rot_ueb = place rotation + 45°`. */
  overPalletYawOffsetDeg: number;
  /** `place_x_vor = place_x − x_vec · 0.040` (pallet axes). */
  placeApproachOffsetMm: number;
  /** `place_z_vor = place_z + karton_hoehe + 0.030`. */
  placeApproachClearanceMm: number;
  /** `Place_pos_vor_2`: joint move down by this fraction of the package height. */
  placeLowerFraction: number;
  /** `Freifahren Ablage`: tool-axis retract after release. */
  placeRetractMm: number;
  placeRetractSpeedMmPerSec: number;
  /** `Next_Place_near`: next place Y (`.rob` field 5) at most this. */
  nearPlaceMaxYMm: number;
  lift: {
    /** `max_palett_hoeh`: the lift starts moving once the stack reaches it. */
    palletHeightWithoutLiftMm: number;
    maxMm: number;
    /** Not in the program (the LIFTKIT URCap); assumed for the timeline. */
    speedMmPerSec: number;
    /** Two `sleep(0.5)` around every `move_liftkit`. */
    settleMs: number;
  };
  /** `sichere_hoehe`, from `offset_basis = (0.87 + lift) − Akt_pal_hoehe`. */
  safeHeight: { baseHeightMm: number; clearFactor: number };
  /**
   * Controller joint 6 minus the cell model's joint 6. The real gripper sits
   * on the flange with the suction centre along flange −Y (`set_tcp`), the
   * cell model measures the same offset along its tool X.
   */
  joint6OffsetDeg: number;
};

/** Values of `Palette_test.urp` / `Palette_test.script`. */
export const UR_PALETTE_TEST_PROGRAM: UrPalletizingProgram = {
  id: "Palette_test",
  tcpMm: { x: 0, y: -51, z: 131.4, rx: 0, ry: Math.PI, rz: 0 },
  aufnahme: {
    x: 627.785645540444,
    y: -242.588095712361,
    z: 36.96324470429001,
    rx: -0.041094845933710135,
    ry: 0.016197287493372892,
    rz: 2.3204089328971036,
  },
  paletteExtend: {
    x: 248.2026015742916,
    y: -609.3466213772699,
    z: -770.5000000000001,
    rx: 0,
    ry: 0,
    rz: -0.7849999999999997,
  },
  homes: {
    near: [
      2.168959617614746, -1.4834707540324708, 1.8139274756061,
      1.2423412042805175, 1.5721855163574219, 2.955994129180908,
    ],
    nearMulti: [
      2.0528907775878906, -1.3424323362163086, 1.8359888235675257,
      1.0946170526691894, 1.607877492904663, 1.289229393005371,
    ],
    palletChange: [
      2.2468180656433105, -1.2712996763041993, 1.6351097265826624,
      1.2134622770496826, 1.5856781005859375, 2.945037841796875,
    ],
  },
  pickApproachMm: 30,
  pickDescentSpeedMmPerSec: 70,
  pickRetreatMm: { single: 100, multi: 200 },
  intermediateOffsetMm: { x: -360, y: -360 },
  overPalletMm: {
    single: { x: -550, y: -650 },
    multi: { x: -605, y: -570 },
  },
  overPalletYawOffsetDeg: 45,
  placeApproachOffsetMm: 40,
  placeApproachClearanceMm: 30,
  placeLowerFraction: 4 / 6,
  placeRetractMm: 30,
  placeRetractSpeedMmPerSec: 250,
  nearPlaceMaxYMm: 400,
  lift: {
    palletHeightWithoutLiftMm: 750,
    maxMm: 900,
    speedMmPerSec: 50,
    settleMs: 1_000,
  },
  safeHeight: { baseHeightMm: 870, clearFactor: 1.5 },
  joint6OffsetDeg: 90,
};

/**
 * The bundled lift cell running `Palette_test`: the same installation, but
 * the IK prefers the arm configuration of the program's taught home
 * `Gst_Schmalz_nah` (shoulder left, elbow up, wrist with joint 5 at +90°),
 * which every `movej` of the program stays in.
 */
export const UR_PALETTE_TEST_INSTALLATION: Ur10eCellInstallation = {
  ...BUNDLED_UR10E_CELL,
  homeJointsDeg: urControllerToCellJoints(
    UR_PALETTE_TEST_PROGRAM.homes.near,
    UR_PALETTE_TEST_PROGRAM,
  ).map(
    (angle) => Math.round((angle / DEG) * 1_000) / 1_000,
  ) as unknown as Ur10eCellInstallation["homeJointsDeg"],
};

/** One `.rob` coordinate line as the program reads it (`PaketPos`). */
export type UrProgramGrip = {
  pickX: number;
  pickY: number;
  pickRotation: number;
  x: number;
  y: number;
  rotation: number;
  count: number;
  dx: number;
  dy: number;
};

/** Z-up frame in the cell: origin and yaw of its X axis. */
export type UrCellFrame = {
  originMm: { x: number; y: number; z: number };
  yawDeg: number;
};

export type UrProgramCycleInput = {
  cycleId: string;
  physicalLayerId: string;
  /** `Akt_Lage`: 1-based stacking position of the cycle's layer. */
  layerNumber: number;
  grip: UrProgramGrip;
  /** TCP height of the final place in the cell frame (top of the placed packages). */
  placeTcpZMm: number;
};

export type UrProgramRouteInput = {
  cycles: readonly UrProgramCycleInput[];
  /** Pick frame (`Aufnahme`) and pallet frame (`Palette_extend`) in the cell. */
  frames: { pick: UrCellFrame; pallet: UrCellFrame };
  packageHeightMm: number;
  palletHeightMm: number;
  program?: UrPalletizingProgram;
  installation?: Ur10eCellInstallation;
};

export type UrProgramWaypoint = {
  name: RobotMotionWaypointName;
  pose: Ur10eCellPose;
  liftMm: number;
  /** Cell-model joints for taught joint positions (homes). */
  joints?: Ur10eJoints;
};

export type UrProgramMove = {
  cycleIndex: number;
  kind: RobotTimelineSegmentKind;
  motion: RobotTimelineMotion;
  from: UrProgramWaypoint;
  to: UrProgramWaypoint;
  /** Programmed TCP speed of a linear move; the timeline default otherwise. */
  speedMmPerSec?: number;
};

export type UrProgramCyclePoses = {
  pick: Ur10eCellPose;
  overPallet: Ur10eCellPose;
  placeApproach: Ur10eCellPose;
  place: Ur10eCellPose;
};

export type UrProgramRoute = {
  programId: string;
  /** Cycle facts the payload check needs, in route order. */
  cycles: readonly Pick<
    RobotCycle,
    "id" | "physicalLayerId" | "packageCount"
  >[];
  moves: readonly UrProgramMove[];
  /** Per-cycle key poses, for drawing the packages relative to the TCP. */
  cyclePoses: readonly UrProgramCyclePoses[];
  layerLifts: readonly Ur10eLayerLift[];
};

function clean(value: number): number {
  const rounded = Math.round(value * 1_000_000_000) / 1_000_000_000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function cellPose(x: number, y: number, z: number, yawDeg: number) {
  return {
    positionMm: { x: clean(x), y: clean(y), z: clean(z) },
    yawDeg: clean(normalizeYawDeg(yawDeg)),
  };
}

/** Rodrigues: UR pose (mm, rotation vector) as a row-major transform. */
export function urPoseTransform(pose: UrPoseMm): Transform4 {
  const angle = Math.hypot(pose.rx, pose.ry, pose.rz);
  const [kx, ky, kz] =
    angle < 1e-12
      ? [0, 0, 1]
      : [pose.rx / angle, pose.ry / angle, pose.rz / angle];
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const v = 1 - c;
  return [
    kx * kx * v + c,
    kx * ky * v - kz * s,
    kx * kz * v + ky * s,
    pose.x,
    ky * kx * v + kz * s,
    ky * ky * v + c,
    ky * kz * v - kx * s,
    pose.y,
    kz * kx * v - ky * s,
    kz * ky * v + kx * s,
    kz * kz * v + c,
    pose.z,
    0,
    0,
    0,
    1,
  ];
}

/**
 * Cell pose of a program TCP transform (tool Z up, as `set_tcp` flips it)
 * given in the robot base frame at a lift position. The cell model's yaw is
 * the direction from the flange axis to the suction centre reversed, which
 * is the program TCP's −Y axis: yaw = TCP X angle − 90°.
 */
export function urTcpToCellPose(
  tcpInBase: Transform4,
  liftMm: number,
  installation: Ur10eCellInstallation = BUNDLED_UR10E_CELL,
): Ur10eCellPose {
  const cell = multiplyTransforms(
    ur10eBaseTransform(installation, liftMm),
    tcpInBase,
  );
  const xAngleDeg = Math.atan2(cell[4]!, cell[0]!) / DEG;
  return cellPose(cell[3]!, cell[7]!, cell[11]!, xAngleDeg - 90);
}

/** Z-up frame (origin, X-axis yaw) of a taught base-frame pose at lift 0. */
export function urFrameInCell(
  pose: UrPoseMm,
  installation: Ur10eCellInstallation = BUNDLED_UR10E_CELL,
): UrCellFrame {
  const cell = multiplyTransforms(
    ur10eBaseTransform(installation, 0),
    urPoseTransform(pose),
  );
  return {
    originMm: { x: clean(cell[3]!), y: clean(cell[7]!), z: clean(cell[11]!) },
    yawDeg: clean(normalizeYawDeg(Math.atan2(cell[4]!, cell[0]!) / DEG)),
  };
}

/** Cell-model joints for controller joints (joint 6 differs by the gripper mount). */
export function urControllerToCellJoints(
  joints: UrControllerJoints,
  program: UrPalletizingProgram = UR_PALETTE_TEST_PROGRAM,
): Ur10eJoints {
  return [
    joints[0],
    joints[1],
    joints[2],
    joints[3],
    joints[4],
    joints[5] - program.joint6OffsetDeg * DEG,
  ];
}

/** TCP pose of taught controller joints at a lift position. */
export function urJointsToCellPose(
  joints: UrControllerJoints,
  liftMm: number,
  program: UrPalletizingProgram = UR_PALETTE_TEST_PROGRAM,
  installation: Ur10eCellInstallation = BUNDLED_UR10E_CELL,
): Ur10eCellPose {
  const tcp = multiplyTransforms(
    ur10eForwardKinematics(joints),
    urPoseTransform(program.tcpMm),
  );
  return urTcpToCellPose(tcp, liftMm, installation);
}

/** Pose `p[x, y, z, 0, 0, rot]` in a Z-up cell frame (TCP yaw in the program sense). */
function inFrame(
  frame: UrCellFrame,
  x: number,
  y: number,
  z: number,
  tcpRotationDeg: number,
): Ur10eCellPose {
  const yaw = frame.yawDeg * DEG;
  return cellPose(
    frame.originMm.x + x * Math.cos(yaw) - y * Math.sin(yaw),
    frame.originMm.y + x * Math.sin(yaw) + y * Math.cos(yaw),
    frame.originMm.z + z,
    frame.yawDeg + tcpRotationDeg - 90,
  );
}

/** Base-frame pose `p[x, y, z, 0, 0, rot]` at a lift position. */
function inBase(
  x: number,
  y: number,
  z: number,
  tcpRotationDeg: number,
  liftMm: number,
  installation: Ur10eCellInstallation,
): Ur10eCellPose {
  return inFrame(
    {
      originMm: {
        x: installation.baseMm.x,
        y: installation.baseMm.y,
        z: installation.baseMm.z + liftMm,
      },
      yawDeg: installation.baseYawDeg,
    },
    x,
    y,
    z,
    tcpRotationDeg,
  );
}

/**
 * Lift height of a layer (`Liftachse fahren`): zero until the stack height
 * `pallet + package height · layer` reaches `palletHeightWithoutLiftMm`, then
 * one package height per further layer, capped at `lift.maxMm`. The program
 * never lowers the lift within a pallet.
 */
export function urProgramLayerLiftMm(
  layerNumber: number,
  previousLiftMm: number,
  packageHeightMm: number,
  palletHeightMm: number,
  program: UrPalletizingProgram = UR_PALETTE_TEST_PROGRAM,
): number {
  const stackHeight = palletHeightMm + packageHeightMm * layerNumber;
  if (stackHeight < program.lift.palletHeightWithoutLiftMm) {
    return previousLiftMm;
  }
  const layersWithoutLift = Math.floor(
    (program.lift.palletHeightWithoutLiftMm - palletHeightMm) / packageHeightMm,
  );
  const lift = (layerNumber - layersWithoutLift) * packageHeightMm;
  return clean(Math.min(program.lift.maxMm, Math.max(0, lift)));
}

/** `sichere_hoehe`: base-frame Z of the intermediate and over-pallet poses. */
export function urProgramSafeHeightMm(
  layerNumber: number,
  liftMm: number,
  packageHeightMm: number,
  palletHeightMm: number,
  program: UrPalletizingProgram = UR_PALETTE_TEST_PROGRAM,
): number {
  const stackHeight = palletHeightMm + packageHeightMm * layerNumber;
  const offset = program.safeHeight.baseHeightMm + liftMm - stackHeight;
  return clean(
    offset > 0
      ? packageHeightMm * program.safeHeight.clearFactor
      : -offset + packageHeightMm,
  );
}

/**
 * The program's moves for a whole pallet, in execution order. Moves before a
 * cycle's pick (homes, lift) belong to that cycle; the pallet change belongs
 * to the last cycle.
 */
export function createUrProgramRoute(
  input: UrProgramRouteInput,
): UrProgramRoute {
  const program = input.program ?? UR_PALETTE_TEST_PROGRAM;
  const installation = input.installation ?? UR_PALETTE_TEST_INSTALLATION;
  const kh = input.packageHeightMm;
  const { pick: pickFrame, pallet: palletFrame } = input.frames;
  const moves: UrProgramMove[] = [];
  const cyclePoses: UrProgramCyclePoses[] = [];
  const layerLifts: Ur10eLayerLift[] = [];

  const home = (
    name: "home" | "pallet-change",
    joints: UrControllerJoints,
    liftMm: number,
  ): UrProgramWaypoint => ({
    name,
    pose: urJointsToCellPose(joints, liftMm, program, installation),
    liftMm,
    joints: urControllerToCellJoints(joints, program),
  });

  let liftMm = 0;
  let current: UrProgramWaypoint | null = null;
  const go = (
    cycleIndex: number,
    kind: RobotTimelineSegmentKind,
    motion: RobotTimelineMotion,
    to: UrProgramWaypoint,
    speedMmPerSec?: number,
  ) => {
    if (current) {
      moves.push({
        cycleIndex,
        kind,
        motion,
        from: current,
        to,
        ...(speedMmPerSec !== undefined ? { speedMmPerSec } : {}),
      });
    }
    current = to;
  };
  const dwell = (cycleIndex: number, kind: RobotTimelineSegmentKind) => {
    if (current) {
      moves.push({
        cycleIndex,
        kind,
        motion: "dwell",
        from: current,
        to: current,
      });
    }
  };

  input.cycles.forEach((cycle, index) => {
    const previous = input.cycles[index - 1];
    const next = input.cycles[index + 1];
    const firstInLayer =
      !previous || previous.physicalLayerId !== cycle.physicalLayerId;
    const lastInLayer = !next || next.physicalLayerId !== cycle.physicalLayerId;
    const layer = cycle.layerNumber;

    if (!previous) {
      current = home("home", program.homes.near, liftMm);
    }
    if (firstInLayer) {
      const layerLift = urProgramLayerLiftMm(
        layer,
        liftMm,
        kh,
        input.palletHeightMm,
        program,
      );
      if (layerLift !== liftMm) {
        liftMm = layerLift;
        go(
          index,
          "lift-move",
          "lift",
          home("home", program.homes.near, liftMm),
        );
      }
      layerLifts.push({ layerId: cycle.physicalLayerId, liftMm });
    }
    const safeZ = urProgramSafeHeightMm(
      layer,
      liftMm,
      kh,
      input.palletHeightMm,
      program,
    );
    const { grip } = cycle;
    const multi = grip.count >= 2;

    // Pick: the package top face lies `kh` above the pick frame.
    const pickupRot = multi ? grip.pickRotation + 90 : grip.pickRotation;
    const pick = inFrame(pickFrame, grip.pickX, grip.pickY, kh, pickupRot);
    const lifted = (pose: Ur10eCellPose, dz: number) =>
      cellPose(
        pose.positionMm.x,
        pose.positionMm.y,
        pose.positionMm.z + dz,
        pose.yawDeg,
      );
    go(index, "cycle-traverse", "joint", {
      name: "pick-approach",
      pose: lifted(pick, program.pickApproachMm),
      liftMm,
    });
    go(
      index,
      "pick-approach",
      "linear",
      { name: "pick", pose: pick, liftMm },
      program.pickDescentSpeedMmPerSec,
    );
    dwell(index, "pick-dwell");
    const retract = lifted(
      pick,
      multi ? program.pickRetreatMm.multi : program.pickRetreatMm.single,
    );
    go(index, "pick-lift", "linear", {
      name: "pick-retract",
      pose: retract,
      liftMm,
    });
    // pose_zwischen: retract + (dx, dy) in base axes, Z = sichere_hoehe.
    const baseYaw = installation.baseYawDeg * DEG;
    const { x: ox, y: oy } = program.intermediateOffsetMm;
    go(index, "pick-traverse", "joint", {
      name: "intermediate",
      pose: cellPose(
        retract.positionMm.x + ox * Math.cos(baseYaw) - oy * Math.sin(baseYaw),
        retract.positionMm.y + ox * Math.sin(baseYaw) + oy * Math.cos(baseYaw),
        installation.baseMm.z + liftMm + safeZ,
        retract.yawDeg,
      ),
      liftMm,
    });
    const over = multi
      ? program.overPalletMm.multi
      : program.overPalletMm.single;
    const overPallet: UrProgramWaypoint = {
      name: "over-pallet",
      pose: inBase(
        over.x,
        over.y,
        safeZ,
        grip.rotation + program.overPalletYawOffsetDeg,
        liftMm,
        installation,
      ),
      liftMm,
    };
    go(index, "transfer-traverse", "joint", overPallet);

    // Place: Palette_extend p[-x, -y, …]; the pallet frame is turned by 180°.
    const placeRot = multi ? grip.rotation + 90 : grip.rotation;
    const placeZ = cycle.placeTcpZMm - palletFrame.originMm.z;
    const place = inFrame(palletFrame, -grip.x, -grip.y, placeZ, placeRot);
    const approachZ = placeZ + kh + program.placeApproachClearanceMm;
    const approachAbove = inFrame(
      palletFrame,
      -grip.x - Math.sign(grip.dx) * program.placeApproachOffsetMm,
      -grip.y - Math.sign(grip.dy) * program.placeApproachOffsetMm,
      approachZ,
      placeRot,
    );
    const approach = lifted(approachAbove, -kh * program.placeLowerFraction);
    go(index, "transfer-traverse", "joint", {
      name: "place-approach-above",
      pose: approachAbove,
      liftMm,
    });
    go(index, "place-approach", "joint", {
      name: "place-approach",
      pose: approach,
      liftMm,
    });
    go(index, "place-slide", "linear", { name: "place", pose: place, liftMm });
    dwell(index, "place-dwell");
    go(
      index,
      "cycle-retract",
      "linear",
      {
        name: "place-retract",
        pose: lifted(place, program.placeRetractMm),
        liftMm,
      },
      program.placeRetractSpeedMmPerSec,
    );
    go(index, "cycle-traverse", "joint", overPallet);

    // Zurueck zur Aufnahmeposition: home by the next grip of the layer.
    const nextGrip = lastInLayer ? grip : next.grip;
    const near = lastInLayer || nextGrip.y <= program.nearPlaceMaxYMm;
    go(
      index,
      "home-move",
      "joint",
      home(
        "home",
        near && nextGrip.count === 1
          ? program.homes.near
          : program.homes.nearMulti,
        liftMm,
      ),
    );
    if (lastInLayer) {
      go(index, "home-move", "joint", home("home", program.homes.near, liftMm));
    }
    // Simulation pause between grips (not part of the program).
    if (next) dwell(index, "between-cycle-dwell");
    if (!next) {
      go(
        index,
        "home-move",
        "joint",
        home("pallet-change", program.homes.palletChange, liftMm),
      );
      if (liftMm !== 0) {
        go(
          index,
          "lift-move",
          "lift",
          home("pallet-change", program.homes.palletChange, 0),
        );
      }
    }
    cyclePoses.push({
      pick,
      overPallet: overPallet.pose,
      placeApproach: approach,
      place,
    });
  });

  return {
    programId: program.id,
    cycles: input.cycles.map((cycle) => ({
      id: cycle.cycleId,
      physicalLayerId: cycle.physicalLayerId,
      packageCount: cycle.grip.count,
    })),
    moves: chainJoints(
      moves.filter(
        (move) =>
          move.motion === "dwell" ||
          move.from.liftMm !== move.to.liftMm ||
          move.from.pose.yawDeg !== move.to.pose.yawDeg ||
          move.from.pose.positionMm.x !== move.to.pose.positionMm.x ||
          move.from.pose.positionMm.y !== move.to.pose.positionMm.y ||
          move.from.pose.positionMm.z !== move.to.pose.positionMm.z,
      ),
      installation,
    ),
    cyclePoses,
    layerLifts,
  };
}

/**
 * IK of a program pose on a `movel` (and while dwelling): in the arm
 * configuration the arm is in at `near`, which a straight move cannot change,
 * unwrapped next to it. Without `near`, the configuration of the taught homes
 * that every move of `Palette_test` starts from. A pose the arm reaches only
 * in another configuration is unreachable here, not flipped.
 */
export function solveUrProgramPose(
  pose: Ur10eCellPose,
  liftMm: number,
  near: Ur10eJoints | undefined,
  installation: Ur10eCellInstallation = UR_PALETTE_TEST_INSTALLATION,
): Ur10eCellSolution {
  return solveUr10eCellPoseOnBranch(
    pose,
    liftMm,
    near ? ur10eBranchOfJoints(near) : ur10ePreferredBranch(installation),
    near ?? ur10eHomeJoints(installation),
    installation,
  );
}

/**
 * IK of a `movej(pose)` target as the controller picks it: the solution
 * nearest the joints the move starts from (`qnear`), in any arm
 * configuration, so the wrist turns over where the current configuration runs
 * out of reach. Without start joints, as `solveUrProgramPose`.
 */
export function solveUrProgramJointTarget(
  pose: Ur10eCellPose,
  liftMm: number,
  from: Ur10eJoints | undefined,
  installation: Ur10eCellInstallation = UR_PALETTE_TEST_INSTALLATION,
): Ur10eCellSolution {
  return from
    ? solveUr10eCellPoseNearJoints(pose, liftMm, from, installation)
    : solveUrProgramPose(pose, liftMm, undefined, installation);
}

/**
 * Joint angles along the route as the controller carries them: every move
 * starts at the previous move's end joints, a taught position ends at its
 * taught joints, a `movej` end takes the IK solution nearest the start in any
 * arm configuration (`qnear`) and a `movel` end the one in the start's
 * configuration. Unreachable ends stay without joints; the next move starts
 * from the joints the arm last reached.
 */
function chainJoints(
  moves: readonly UrProgramMove[],
  installation: Ur10eCellInstallation,
): UrProgramMove[] {
  let previous: Ur10eJoints | undefined;
  return moves.map((move) => {
    const fromJoints = previous ?? move.from.joints;
    let toJoints = move.to.joints;
    if (move.motion === "dwell" || move.motion === "lift") {
      toJoints = move.to.joints ?? fromJoints;
    } else if (!toJoints) {
      const solution = (
        move.motion === "joint" ? solveUrProgramJointTarget : solveUrProgramPose
      )(move.to.pose, move.to.liftMm, fromJoints, installation);
      toJoints = solution.status === "solved" ? solution.joints : undefined;
    }
    // An unreached target leaves the arm where it last was.
    previous = toJoints ?? fromJoints;
    return {
      ...move,
      from: { ...move.from, ...(fromJoints ? { joints: fromJoints } : {}) },
      to: { ...move.to, ...(toJoints ? { joints: toJoints } : {}) },
    };
  });
}

/**
 * UR10e checks of a program route: every waypoint at its own lift height,
 * interior samples on the linear (`movel`) moves only.
 */
export function validateUrProgramRoute(
  route: UrProgramRoute,
  options: {
    packageWeightKg: number | null;
    installation?: Ur10eCellInstallation;
  },
): Ur10eCellKinematicsResult {
  const legs = route.cycles.map((cycle, cycleIndex) => {
    const moves = route.moves.filter(
      (move) => move.cycleIndex === cycleIndex && move.motion !== "dwell",
    );
    return {
      cycleId: cycle.id,
      layerId: cycle.physicalLayerId,
      waypoints: [
        ...(moves[0] ? [moves[0].from] : []),
        ...moves.map(({ to }) => to),
      ],
      linearMoves: moves.map(({ motion }) => motion === "linear"),
      carriedJoints: true,
    };
  });
  return validateUr10eLegs(legs, route.cycles, route.layerLifts, {
    installation: options.installation ?? UR_PALETTE_TEST_INSTALLATION,
    packageWeightKg: options.packageWeightKg,
  });
}

export type UrProgramArmPose = {
  liftMm: number;
  joints: Ur10eJoints;
  /** TCP of the posed arm; off the straight line on joint moves. */
  tcpPose: Ur10eCellPose;
  /** IK status of the frame's target (linear) or of the move's end (joint, lift). */
  solution: Ur10eCellSolution;
};

/**
 * Arm posture during a program timeline segment, as the controller moves it:
 * `movel` and dwells solve the IK on the straight TCP line in the start's arm
 * configuration (`solveUrProgramPose`), `movej` blends the joints of both ends
 * (taught joints as they are; an IK end as the controller's nearest solution
 * in any configuration, `solveUrProgramJointTarget`), and a lift
 * move keeps the joints while the base travels. Null when an end of the move has no IK solution.
 */
export function poseUrProgramSegment(
  segment: Pick<
    RobotTimelineSegment,
    "motion" | "fromPose" | "toPose" | "liftMm" | "fromJoints" | "toJoints"
  >,
  progress: number,
  installation: Ur10eCellInstallation = UR_PALETTE_TEST_INSTALLATION,
): UrProgramArmPose | null {
  const t = Math.min(1, Math.max(0, Number.isFinite(progress) ? progress : 0));
  const lift = segment.liftMm ?? { from: 0, to: 0 };
  const liftMm = lift.from + (lift.to - lift.from) * t;
  if (segment.motion !== "joint" && segment.motion !== "lift") {
    const target = interpolateRobotPose(segment.fromPose, segment.toPose, t);
    const solution = solveUrProgramPose(
      target,
      liftMm,
      segment.fromJoints,
      installation,
    );
    if (solution.status === "solved") {
      return {
        liftMm,
        joints: solution.joints,
        tcpPose: {
          positionMm: { ...target.positionMm },
          yawDeg: target.yawDeg,
        },
        solution,
      };
    }
    // Leaves the workspace mid-line: keep moving in joint space instead,
    // only towards an end the route reached in this configuration.
    const blended = segment.toJoints
      ? poseUrProgramSegment({ ...segment, motion: "joint" }, t, installation)
      : null;
    return blended ? { ...blended, solution } : null;
  }
  const start = solveUrProgramPose(
    segment.fromPose,
    lift.from,
    segment.fromJoints,
    installation,
  );
  // Carried joints are where the arm is: taught homes exactly, and the last
  // reached joints after a target the route could not reach.
  const startJoints =
    segment.fromJoints ?? (start.status === "solved" ? start.joints : null);
  if (!startJoints) return null;
  if (segment.motion === "lift") {
    return {
      liftMm,
      joints: startJoints,
      tcpPose: ur10eCellPoseFromJoints(startJoints, liftMm, installation),
      solution: start,
    };
  }
  const end = solveUrProgramJointTarget(
    segment.toPose,
    lift.to,
    startJoints,
    installation,
  );
  if (end.status !== "solved") return null;
  // A taught target is a joint position; only IK ends take the nearest one.
  const endJoints = segment.toJoints ?? end.joints;
  const joints = startJoints.map(
    (angle, index) => angle + (endJoints[index]! - angle) * t,
  ) as unknown as Ur10eJoints;
  return {
    liftMm,
    joints,
    tcpPose: ur10eCellPoseFromJoints(joints, liftMm, installation),
    solution: end,
  };
}
