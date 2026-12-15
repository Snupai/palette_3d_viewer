import { describe, expect, it } from "vitest";
import {
  UR_PALETTE_TEST_PROGRAM,
  createRobotTimelineFromMoves,
  createUrProgramRoute,
  urControllerToCellJoints,
  urJointsToCellPose,
  multiplyTransforms,
  poseUrProgramSegment,
  solveUr10eCellPoseAtLift,
  solveUrProgramPose,
  ur10eForwardKinematics,
  urFrameInCell,
  urPoseTransform,
  urProgramLayerLiftMm,
  urProgramSafeHeightMm,
  validateUrProgramRoute,
  type RobotCycle,
  type RobotTimelineMove,
  type UrProgramCycleInput,
  type UrProgramRoute,
} from "~/domain/robotics";

const round = (value: number, digits = 3) =>
  Math.round(value * 10 ** digits) / 10 ** digits;

function rounded(pose: {
  positionMm: { x: number; y: number; z: number };
  yawDeg: number;
}) {
  return [
    round(pose.positionMm.x),
    round(pose.positionMm.y),
    round(pose.positionMm.z),
    round(pose.yawDeg),
  ];
}

describe("Palette_test program in the bundled cell", () => {
  it("maps the taught frames onto the calibrated cell", () => {
    // Palette_extend is the calibrated pallet frame (789, −5, 0, 90°) turned
    // by 180°; the base is 770.5 mm above it in the real cell.
    expect(urFrameInCell(UR_PALETTE_TEST_PROGRAM.paletteExtend)).toEqual({
      originMm: { x: 803.232614612, y: -6.87887075, z: -37.6 },
      yawDeg: 270.022813082,
    });
    // Aufnahme lies 4 mm above the CAD belt top (765.8 mm).
    expect(urFrameInCell(UR_PALETTE_TEST_PROGRAM.aufnahme)).toEqual({
      originMm: { x: 1330.97579958, y: -15.947174607, z: 769.863244704 },
      yawDeg: 87.964909183,
    });
  });

  it("reproduces the taught home TCP from its joints with the program TCP", () => {
    // Gst_Schmalz_nah_p of the program, recorded by the controller.
    const taught = [446.565087499, -329.209107419, 358.428484664];
    const tcp = multiplyTransforms(
      ur10eForwardKinematics(UR_PALETTE_TEST_PROGRAM.homes.near),
      urPoseTransform(UR_PALETTE_TEST_PROGRAM.tcpMm),
    );
    const deviation = Math.hypot(
      tcp[3]! - taught[0]!,
      tcp[7]! - taught[1]!,
      tcp[11]! - taught[2]!,
    );
    expect(round(deviation, 1)).toBe(0.8);
  });

  it("raises the lift one package per layer once the stack reaches 750 mm", () => {
    // 144 mm pallet, 250 mm packages: layer 3 is the first at 894 mm.
    let lift = 0;
    const lifts = [1, 2, 3, 4, 5, 6].map((layer) => {
      lift = urProgramLayerLiftMm(layer, lift, 250, 144);
      return lift;
    });
    expect(lifts).toEqual([0, 0, 250, 500, 750, 900]);
    expect(urProgramSafeHeightMm(1, 0, 250, 144)).toBe(375);
    expect(urProgramSafeHeightMm(3, 250, 250, 144)).toBe(375);
    // Below the stack top (870 mm + lift): stack top minus base plus one package.
    expect(urProgramSafeHeightMm(6, 0, 250, 144)).toBe(1_024);
  });
});

const PALLET = { originMm: { x: 789, y: -5, z: 0 }, yawDeg: 270 };
const PICK = { originMm: { x: 1_331, y: -16, z: 765.8 }, yawDeg: 88 };

function cycleInput(
  id: string,
  layerNumber: number,
  grip: Partial<UrProgramCycleInput["grip"]> = {},
): UrProgramCycleInput {
  return {
    cycleId: id,
    physicalLayerId: `layer-${layerNumber}`,
    layerNumber,
    grip: {
      pickX: 150,
      pickY: -200,
      pickRotation: 0,
      x: 200,
      y: 150,
      rotation: 0,
      count: 1,
      dx: 0,
      dy: 0,
      ...grip,
    },
    placeTcpZMm: 250 * layerNumber,
  };
}

function route(cycles: UrProgramCycleInput[]): UrProgramRoute {
  return createUrProgramRoute({
    cycles,
    frames: { pick: PICK, pallet: PALLET },
    packageHeightMm: 250,
    palletHeightMm: 144,
  });
}

describe("program route", () => {
  it("replays the program's moves of one grip in order", () => {
    const { moves } = route([cycleInput("c1", 1)]);
    expect(
      moves.map(({ kind, motion, to }) => `${kind}/${motion}/${to.name}`),
    ).toEqual([
      "cycle-traverse/joint/pick-approach",
      "pick-approach/linear/pick",
      "pick-dwell/dwell/pick",
      "pick-lift/linear/pick-retract",
      "pick-traverse/joint/intermediate",
      "transfer-traverse/joint/over-pallet",
      "transfer-traverse/joint/place-approach-above",
      "place-approach/joint/place-approach",
      "place-slide/linear/place",
      "place-dwell/dwell/place",
      "cycle-retract/linear/place-retract",
      "cycle-traverse/joint/over-pallet",
      "home-move/joint/home",
      "home-move/joint/pallet-change",
    ]);
    const at = (name: string) => moves.find(({ to }) => to.name === name)!.to;
    // Pick 30 mm above the package top, retract 100 mm for a single package.
    expect(rounded(at("pick-approach").pose)).toEqual([
      1_536.113, 126.929, 1_045.8, 358,
    ]);
    expect(rounded(at("pick").pose)).toEqual([
      1_536.113, 126.929, 1_015.8, 358,
    ]);
    expect(rounded(at("pick-retract").pose)).toEqual([
      1_536.113, 126.929, 1_115.8, 358,
    ]);
    // pose_zwischen: −360/−360 mm in base axes at sichere_hoehe (375 mm).
    expect(rounded(at("intermediate").pose)).toEqual([
      1_026.996, 126.929, 1_107.9, 358,
    ]);
    // Place p[−x, −y] in Palette_extend = (x, y) on the calibrated pallet;
    // pre-position 30 mm above the package height, lowered by 4/6 of it.
    expect(rounded(at("place").pose)).toEqual([639, 195, 250, 180]);
    expect(rounded(at("place-approach-above").pose)).toEqual([
      639, 195, 530, 180,
    ]);
    expect(rounded(at("place-approach").pose)).toEqual([
      639, 195, 363.333, 180,
    ]);
    expect(rounded(at("place-retract").pose)).toEqual([639, 195, 280, 180]);
  });

  it("offsets the place pre-position 40 mm against dx/dy in pallet axes", () => {
    const { cyclePoses } = route([cycleInput("c1", 1, { dx: 1, dy: -1 })]);
    // Pallet (x, y) = (200, 150) → pre-position (240, 110).
    expect(rounded(cyclePoses[0]!.place)).toEqual([639, 195, 250, 180]);
    expect(rounded(cyclePoses[0]!.placeApproach)).toEqual([
      679, 235, 363.333, 180,
    ]);
  });

  it("carries the joints from move to move like the controller", () => {
    // A 180° single place: the return to the taught home must start at the
    // joints the place left, not at an IK solution near the home posture.
    const { moves } = route([
      cycleInput("c1", 1, { rotation: 180 }),
      cycleInput("c2", 1),
    ]);
    for (let index = 1; index < moves.length; index += 1) {
      expect(moves[index]!.from.joints).toEqual(moves[index - 1]!.to.joints);
    }
    expect(moves.every(({ to }) => to.joints !== undefined)).toBe(true);
  });

  it("never flips the arm configuration to reach a place", () => {
    // The far corner at layer 1 is reachable only with the shoulder turned
    // over (base −97°, shoulder 128°); the program's posture cannot get there.
    const { moves } = route([
      cycleInput("c1", 1, { x: 100, y: 700, dx: 1, dy: 1 }),
    ]);
    const place = moves.find((move) => move.kind === "place-slide")!;
    expect(place.to.joints).toBeUndefined();
    const arm = poseUrProgramSegment(
      {
        motion: "linear",
        fromPose: { frame: "pallet", ...place.from.pose },
        toPose: { frame: "pallet", ...place.to.pose },
        liftMm: { from: 0, to: 0 },
        fromJoints: place.from.joints,
      },
      1,
    );
    expect(arm).toBeNull();
    // Another configuration reaches it; the program's does not.
    expect(solveUr10eCellPoseAtLift(place.to.pose, 0).status).toBe("solved");
    expect(solveUrProgramPose(place.to.pose, 0, place.from.joints).status).toBe(
      "unreachable",
    );
  });

  it("turns multi-package grips by 90° and lifts the layer before its first grip", () => {
    const { moves, layerLifts } = route([
      cycleInput("c1", 2),
      cycleInput("c2", 3, { count: 2 }),
    ]);
    expect(layerLifts).toEqual([
      { layerId: "layer-2", liftMm: 0 },
      { layerId: "layer-3", liftMm: 250 },
    ]);
    const second = moves.filter(({ cycleIndex }) => cycleIndex === 1);
    // The simulation's pause between grips closes the first grip.
    expect(
      moves.filter(({ cycleIndex }) => cycleIndex === 0).at(-1)!.kind,
    ).toBe("between-cycle-dwell");
    // Layer end home, then the lift raises the arm in place.
    expect(second[0]!.kind).toBe("lift-move");
    expect([second[0]!.from.liftMm, second[0]!.to.liftMm]).toEqual([0, 250]);
    const pick = second.find(({ to }) => to.name === "pick")!.to;
    expect(round(pick.pose.yawDeg)).toBe(88);
    expect(pick.liftMm).toBe(250);
    // Multi grip retract is 200 mm; the route ends with the lift back at 0.
    expect(
      round(
        second.find(({ to }) => to.name === "pick-retract")!.to.pose.positionMm
          .z,
      ),
    ).toBe(1_215.8);
    expect(second.at(-1)).toMatchObject({ kind: "lift-move" });
    expect(second.at(-1)!.to.liftMm).toBe(0);
  });

  it("solves every waypoint of a grip in the program's arm configuration", () => {
    const result = validateUrProgramRoute(route([cycleInput("c1", 1)]), {
      packageWeightKg: 5,
    });
    expect(result.summary).toMatchObject({
      cycleCount: 1,
      waypointCount: 13,
      solvedWaypointCount: 13,
      configurationChangeCount: 0,
      singularWaypointCount: 0,
      pathSampleCount: 12,
      unsolvedPathSampleCount: 0,
    });
    expect(result.diagnostics).toEqual([]);
  });
});

describe("program timeline and arm posture", () => {
  const cycle = { id: "c1" } as RobotCycle;
  const pose = (x: number, z: number) => ({
    frame: "pallet" as const,
    positionMm: { x, y: 300, z },
    yawDeg: 180,
  });
  const move = (
    kind: RobotTimelineMove["kind"],
    motion: RobotTimelineMove["motion"],
    from: number,
    to: number,
    lift = { from: 0, to: 0 },
  ): RobotTimelineMove => ({
    cycleIndex: 0,
    kind,
    motion,
    fromPose: pose(800, from),
    toPose: pose(800, to),
    liftMm: lift,
  });

  it("attaches the package after the pick dwell and places it at the slide end", () => {
    const timeline = createRobotTimelineFromMoves(
      [cycle],
      [
        move("pick-approach", "linear", 600, 500),
        move("pick-dwell", "dwell", 500, 500),
        move("lift-move", "lift", 500, 500, { from: 0, to: 250 }),
        move("place-slide", "linear", 500, 300),
        move("place-dwell", "dwell", 300, 300),
      ],
      { pickDwellMs: 300, placeDwellMs: 200 },
      { speedMmPerSec: 50, settleMs: 1_000 },
    );
    // 100 mm at 1 m/s, 300 ms dwell, 250 mm lift at 50 mm/s + 1 s settle.
    expect(timeline.segments.map(({ durationMs }) => durationMs)).toEqual([
      100, 300, 6_000, 200, 200,
    ]);
    expect(timeline.cycleWindows).toEqual([
      {
        cycleId: "c1",
        cycleIndex: 0,
        startMs: 0,
        pickupMs: 400,
        placeMs: 6_600,
        endMs: 6_800,
      },
    ]);
  });

  it("ends a joint move on a taught home at its exact joints", () => {
    const home = urControllerToCellJoints(
      UR_PALETTE_TEST_PROGRAM.homes.nearMulti,
    );
    // Gst_Schm_nah_Mu has wrist 3 at −16.1°; start almost a full turn away,
    // as after a 90° double grip. The nearest turn would end at +343.9°.
    const from = [...home.slice(0, 5), home[5] + 5.5] as unknown as typeof home;
    const arm = poseUrProgramSegment(
      {
        motion: "joint",
        fromPose: { frame: "pallet", ...urJointsToCellPose(from as never, 0) },
        toPose: {
          frame: "pallet",
          ...urJointsToCellPose(UR_PALETTE_TEST_PROGRAM.homes.nearMulti, 0),
        },
        liftMm: { from: 0, to: 0 },
        fromJoints: from,
        toJoints: home,
      },
      1,
    )!;
    expect(arm.joints).toEqual(home);
  });

  it("moves linearly on movel, blends joints on movej and holds them on lift moves", () => {
    const linear = poseUrProgramSegment(
      {
        motion: "linear",
        fromPose: pose(800, 600),
        toPose: pose(800, 400),
        liftMm: { from: 0, to: 0 },
      },
      0.5,
    )!;
    expect(rounded(linear.tcpPose)).toEqual([800, 300, 500, 180]);

    const joint = poseUrProgramSegment(
      {
        motion: "joint",
        fromPose: pose(800, 600),
        toPose: { ...pose(600, 600), yawDeg: 90 },
        liftMm: { from: 0, to: 0 },
      },
      0.5,
    )!;
    // Joint midpoint leaves the straight line between the ends.
    expect(rounded(joint.tcpPose)).not.toEqual([700, 300, 600, 135]);
    expect(joint.solution.status).toBe("solved");

    const lifted = poseUrProgramSegment(
      {
        motion: "lift",
        fromPose: pose(800, 600),
        toPose: pose(800, 850),
        liftMm: { from: 0, to: 250 },
      },
      0.4,
    )!;
    expect(lifted.liftMm).toBe(100);
    expect(rounded(lifted.tcpPose)).toEqual([800, 300, 700, 180]);
    const start = poseUrProgramSegment(
      {
        motion: "lift",
        fromPose: pose(800, 600),
        toPose: pose(800, 850),
        liftMm: { from: 0, to: 250 },
      },
      0,
    )!;
    expect(lifted.joints).toEqual(start.joints);
  });
});
