import {
  interpolateRobotPose,
  shortestYawDeltaDeg,
} from "~/domain/robotics/frames";
import {
  createRobotCycleMotionRoute,
  createRobotCycleTransitionRoute,
  type RobotMotionSegment,
  type RobotMotionSegmentKind,
} from "~/domain/robotics/motionRoute";
import type {
  RobotCycle,
  RobotDiagnostic,
  RobotPose,
} from "~/domain/robotics/types";
import type { Ur10eJoints } from "~/domain/robotics/ur10eKinematics";

export type RobotTimelineConfig = {
  linearSpeedMmPerSec: number;
  angularSpeedDegPerSec: number;
  pickDwellMs: number;
  placeDwellMs: number;
  betweenCycleDwellMs: number;
};

export const DEFAULT_ROBOT_TIMELINE_CONFIG: RobotTimelineConfig = {
  linearSpeedMmPerSec: 1_000,
  angularSpeedDegPerSec: 180,
  pickDwellMs: 250,
  placeDwellMs: 250,
  betweenCycleDwellMs: 0,
};

export type RobotTimelineSegmentKind =
  | RobotMotionSegmentKind
  | "pick-dwell"
  | "place-dwell"
  | "between-cycle-dwell"
  /** Taught joint position (home, pallet change) of a controller program. */
  | "home-move"
  /** Lift axis travel while the arm holds its posture. */
  | "lift-move";

/**
 * How a segment moves: `linear` is a straight TCP line (`movel`), `joint` an
 * interpolation in joint space (`movej`), `lift` a lift-axis travel with the
 * arm at rest. Segments of the generic route are all `linear`.
 */
export type RobotTimelineMotion = "linear" | "joint" | "lift" | "dwell";

export type RobotTimelineSegment = {
  id: string;
  index: number;
  kind: RobotTimelineSegmentKind;
  cycleId: string;
  cycleIndex: number;
  startMs: number;
  endMs: number;
  durationMs: number;
  fromPose: RobotPose;
  toPose: RobotPose;
  /** Absent on generic routes, which move linearly. */
  motion?: RobotTimelineMotion;
  /** Lift heights at the segment ends, for routes that plan the lift. */
  liftMm?: { from: number; to: number };
  /** Taught joint positions at the segment ends, where the program has them. */
  fromJoints?: Ur10eJoints;
  toJoints?: Ur10eJoints;
};

export type RobotTimelineCycleWindow = {
  cycleId: string;
  cycleIndex: number;
  startMs: number;
  pickupMs: number;
  placeMs: number;
  endMs: number;
};

export type RobotTimeline = {
  kind: "robot-timeline";
  cycles: readonly RobotCycle[];
  config: RobotTimelineConfig;
  segments: readonly RobotTimelineSegment[];
  cycleWindows: readonly RobotTimelineCycleWindow[];
  boundariesMs: readonly number[];
  durationMs: number;
  diagnostics: readonly RobotDiagnostic[];
  valid: boolean;
};

export type RobotTimelineSample = {
  requestedTimeMs: number;
  timeMs: number;
  direction: "forward" | "reverse";
  atBoundary: boolean;
  segment: RobotTimelineSegment;
  segmentProgress: number;
  pose: RobotPose;
};

function validatedConfig(input: Partial<RobotTimelineConfig>): {
  config: RobotTimelineConfig;
  diagnostics: RobotDiagnostic[];
} {
  const config = { ...DEFAULT_ROBOT_TIMELINE_CONFIG, ...input };
  const diagnostics: RobotDiagnostic[] = [];
  for (const field of [
    "linearSpeedMmPerSec",
    "angularSpeedDegPerSec",
  ] as const) {
    if (Number.isFinite(config[field]) && config[field] > 0) continue;
    diagnostics.push({
      severity: "error",
      phase: "timeline",
      code: "invalid-timeline-config",
      message: `${field} must be positive and finite.`,
      path: ["timeline", field],
    });
  }
  for (const field of [
    "pickDwellMs",
    "placeDwellMs",
    "betweenCycleDwellMs",
  ] as const) {
    if (Number.isFinite(config[field]) && config[field] >= 0) continue;
    diagnostics.push({
      severity: "error",
      phase: "timeline",
      code: "invalid-timeline-config",
      message: `${field} must be finite and non-negative.`,
      path: ["timeline", field],
    });
  }
  return { config, diagnostics };
}

function movementDurationMs(
  from: RobotPose,
  to: RobotPose,
  config: RobotTimelineConfig,
): number {
  if (from.frame !== to.frame) return 0;
  const distanceMm = Math.hypot(
    to.positionMm.x - from.positionMm.x,
    to.positionMm.y - from.positionMm.y,
    to.positionMm.z - from.positionMm.z,
  );
  const linearMs = (distanceMm / config.linearSpeedMmPerSec) * 1_000;
  const angularMs =
    (Math.abs(shortestYawDeltaDeg(from.yawDeg, to.yawDeg)) /
      config.angularSpeedDegPerSec) *
    1_000;
  return Math.max(linearMs, angularMs);
}

export function createRobotTimeline(
  cycles: readonly RobotCycle[],
  configInput: Partial<RobotTimelineConfig> = {},
): RobotTimeline {
  const { config, diagnostics } = validatedConfig(configInput);
  const segments: RobotTimelineSegment[] = [];
  const cycleWindows: RobotTimelineCycleWindow[] = [];
  let cursorMs = 0;

  const append = (
    kind: RobotTimelineSegmentKind,
    cycle: RobotCycle,
    cycleIndex: number,
    fromPose: RobotPose,
    toPose: RobotPose,
    durationMs: number,
  ): void => {
    if (!Number.isFinite(durationMs) || durationMs <= 0) return;
    const segment: RobotTimelineSegment = {
      id: `${cycle.id}:${kind}:${segments.length}`,
      index: segments.length,
      kind,
      cycleId: cycle.id,
      cycleIndex,
      startMs: cursorMs,
      endMs: cursorMs + durationMs,
      durationMs,
      fromPose,
      toPose,
    };
    cursorMs = segment.endMs;
    segments.push(segment);
  };

  const appendMotionRoute = (
    routeSegments: readonly RobotMotionSegment[],
    cycle: RobotCycle,
    cycleIndex: number,
  ): void => {
    for (const segment of routeSegments) {
      append(
        segment.kind,
        cycle,
        cycleIndex,
        segment.from.pose,
        segment.to.pose,
        movementDurationMs(segment.from.pose, segment.to.pose, config),
      );
    }
  };

  if (!diagnostics.some(({ severity }) => severity === "error")) {
    for (let cycleIndex = 0; cycleIndex < cycles.length; cycleIndex += 1) {
      const cycle = cycles[cycleIndex]!;
      const previous = cycles[cycleIndex - 1];
      const startMs = cursorMs;
      try {
        if (previous) {
          appendMotionRoute(
            createRobotCycleTransitionRoute(previous, cycle).segments,
            cycle,
            cycleIndex,
          );
        }
        append(
          "pick-dwell",
          cycle,
          cycleIndex,
          cycle.pickPose,
          cycle.pickPose,
          config.pickDwellMs,
        );
        const pickupMs = cursorMs;
        appendMotionRoute(
          createRobotCycleMotionRoute(cycle).segments,
          cycle,
          cycleIndex,
        );
        const placeMs = cursorMs;
        append(
          "place-dwell",
          cycle,
          cycleIndex,
          cycle.placePose,
          cycle.placePose,
          config.placeDwellMs,
        );
        if (cycleIndex < cycles.length - 1) {
          append(
            "between-cycle-dwell",
            cycle,
            cycleIndex,
            cycle.placePose,
            cycle.placePose,
            config.betweenCycleDwellMs,
          );
        }
        cycleWindows.push({
          cycleId: cycle.id,
          cycleIndex,
          startMs,
          pickupMs,
          placeMs,
          endMs: cursorMs,
        });
      } catch (cause) {
        diagnostics.push({
          severity: "error",
          phase: "timeline",
          code: "timeline-frame-mismatch",
          message:
            cause instanceof Error
              ? cause.message
              : `Cycle "${cycle.id}" route uses incompatible frames.`,
          cycleId: cycle.id,
        });
        break;
      }
    }
  }

  const boundariesMs = [0, ...segments.map(({ endMs }) => endMs)].filter(
    (value, index, values) => index === 0 || value !== values[index - 1],
  );
  return {
    kind: "robot-timeline",
    cycles,
    config,
    segments,
    cycleWindows,
    boundariesMs,
    durationMs: cursorMs,
    diagnostics,
    valid: !diagnostics.some(({ severity }) => severity === "error"),
  };
}

function forwardSegment(
  timeline: RobotTimeline,
  timeMs: number,
): RobotTimelineSegment | null {
  if (timeline.segments.length === 0) return null;
  if (timeMs >= timeline.durationMs) return timeline.segments.at(-1) ?? null;
  return (
    timeline.segments.find(
      ({ startMs, endMs }) => timeMs >= startMs && timeMs < endMs,
    ) ?? null
  );
}

function reverseSegment(
  timeline: RobotTimeline,
  timeMs: number,
): RobotTimelineSegment | null {
  if (timeline.segments.length === 0) return null;
  if (timeMs <= 0) return timeline.segments[0] ?? null;
  for (let index = timeline.segments.length - 1; index >= 0; index -= 1) {
    const segment = timeline.segments[index]!;
    if (timeMs > segment.startMs && timeMs <= segment.endMs) return segment;
  }
  return null;
}

/**
 * Exact boundary rule: forward seeks select the segment starting at a boundary;
 * reverse seeks select the segment ending there. Both return the same boundary pose.
 */
export function seekRobotTimeline(
  timeline: RobotTimeline,
  requestedTimeMs: number,
  direction: "forward" | "reverse" = "forward",
): RobotTimelineSample | null {
  if (!Number.isFinite(requestedTimeMs)) {
    throw new Error("requestedTimeMs must be finite.");
  }
  const timeMs = Math.max(0, Math.min(timeline.durationMs, requestedTimeMs));
  const segment =
    direction === "forward"
      ? forwardSegment(timeline, timeMs)
      : reverseSegment(timeline, timeMs);
  if (!segment) return null;
  const progress = Math.max(
    0,
    Math.min(1, (timeMs - segment.startMs) / segment.durationMs),
  );
  return {
    requestedTimeMs,
    timeMs,
    direction,
    atBoundary: timeline.boundariesMs.includes(timeMs),
    segment,
    segmentProgress: progress,
    pose: interpolateRobotPose(segment.fromPose, segment.toPose, progress),
  };
}

export function nextRobotTimelineBoundary(
  timeline: RobotTimeline,
  timeMs: number,
): number {
  const clamped = Math.max(0, Math.min(timeline.durationMs, timeMs));
  return (
    timeline.boundariesMs.find((boundary) => boundary > clamped) ??
    timeline.durationMs
  );
}

export function previousRobotTimelineBoundary(
  timeline: RobotTimeline,
  timeMs: number,
): number {
  const clamped = Math.max(0, Math.min(timeline.durationMs, timeMs));
  for (let index = timeline.boundariesMs.length - 1; index >= 0; index -= 1) {
    const boundary = timeline.boundariesMs[index]!;
    if (boundary < clamped) return boundary;
  }
  return 0;
}

/** One move of an explicit (controller program) route. */
export type RobotTimelineMove = {
  cycleIndex: number;
  kind: RobotTimelineSegmentKind;
  motion: RobotTimelineMotion;
  fromPose: RobotPose;
  toPose: RobotPose;
  liftMm: { from: number; to: number };
  /** Programmed TCP speed of a linear move; the config speed otherwise. */
  speedMmPerSec?: number;
  fromJoints?: Ur10eJoints;
  toJoints?: Ur10eJoints;
};

/** Lift-axis speed and settle time for `lift` moves. */
export type RobotTimelineLiftConfig = {
  speedMmPerSec: number;
  settleMs: number;
};

/**
 * Timeline of an explicit move list in execution order. Dwell moves take the
 * config's pick/place dwell; a cycle's package is attached at the end of its
 * pick dwell and placed when its `place-slide` ends.
 */
export function createRobotTimelineFromMoves(
  cycles: readonly RobotCycle[],
  moves: readonly RobotTimelineMove[],
  configInput: Partial<RobotTimelineConfig> = {},
  lift: RobotTimelineLiftConfig = { speedMmPerSec: 50, settleMs: 1_000 },
): RobotTimeline {
  const { config, diagnostics } = validatedConfig(configInput);
  const segments: RobotTimelineSegment[] = [];
  const windows = new Map<
    number,
    {
      startMs: number;
      pickupMs: number | null;
      placeMs: number | null;
      endMs: number;
    }
  >();
  let cursorMs = 0;
  const valid = !diagnostics.some(({ severity }) => severity === "error");
  for (const move of valid ? moves : []) {
    const cycle = cycles[move.cycleIndex];
    if (!cycle) continue;
    let durationMs: number;
    if (move.motion === "dwell") {
      durationMs =
        move.kind === "pick-dwell"
          ? config.pickDwellMs
          : move.kind === "place-dwell"
            ? config.placeDwellMs
            : config.betweenCycleDwellMs;
    } else if (move.motion === "lift") {
      durationMs =
        (Math.abs(move.liftMm.to - move.liftMm.from) / lift.speedMmPerSec) *
          1_000 +
        lift.settleMs;
    } else {
      durationMs = movementDurationMs(move.fromPose, move.toPose, {
        ...config,
        linearSpeedMmPerSec: move.speedMmPerSec ?? config.linearSpeedMmPerSec,
      });
    }
    const window = windows.get(move.cycleIndex) ?? {
      startMs: cursorMs,
      pickupMs: null,
      placeMs: null,
      endMs: cursorMs,
    };
    windows.set(move.cycleIndex, window);
    if (Number.isFinite(durationMs) && durationMs > 0) {
      segments.push({
        id: `${cycle.id}:${move.kind}:${segments.length}`,
        index: segments.length,
        kind: move.kind,
        cycleId: cycle.id,
        cycleIndex: move.cycleIndex,
        startMs: cursorMs,
        endMs: cursorMs + durationMs,
        durationMs,
        fromPose: move.fromPose,
        toPose: move.toPose,
        motion: move.motion,
        liftMm: { ...move.liftMm },
        ...(move.fromJoints ? { fromJoints: move.fromJoints } : {}),
        ...(move.toJoints ? { toJoints: move.toJoints } : {}),
      });
      cursorMs += durationMs;
    }
    if (move.kind === "pick-dwell") window.pickupMs = cursorMs;
    if (move.kind === "place-slide") window.placeMs = cursorMs;
    window.endMs = cursorMs;
  }
  const cycleWindows: RobotTimelineCycleWindow[] = [...windows.entries()]
    .sort(([left], [right]) => left - right)
    .map(([cycleIndex, window]) => ({
      cycleId: cycles[cycleIndex]!.id,
      cycleIndex,
      startMs: window.startMs,
      pickupMs: window.pickupMs ?? window.startMs,
      placeMs: window.placeMs ?? window.endMs,
      endMs: window.endMs,
    }));
  const boundariesMs = [0, ...segments.map(({ endMs }) => endMs)].filter(
    (value, index, values) => index === 0 || value !== values[index - 1],
  );
  return {
    kind: "robot-timeline",
    cycles,
    config,
    segments,
    cycleWindows,
    boundariesMs,
    durationMs: cursorMs,
    diagnostics,
    valid,
  };
}
