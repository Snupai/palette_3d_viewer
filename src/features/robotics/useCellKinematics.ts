"use client";

import { useEffect, useRef, useState } from "react";
import type {
  CellKinematicsRequest,
  CellKinematicsRun,
} from "~/features/robotics/cellKinematicsModel";
import {
  CellKinematicsClient,
  KinematicsRunCancelledError,
} from "~/workers/kinematicsClient";

/** Finished checks kept per request key, so switching a setting back is instant. */
const CACHED_RUNS = 4;

/**
 * Runs the UR10e check for `request` in the kinematics worker and returns the
 * latest finished run. The run may belong to an older request; pass it through
 * `applyCellKinematics`, which only attaches a run whose key matches.
 * A new key replaces the running check; a null request stops it.
 */
export function useCellKinematics(
  request: CellKinematicsRequest | null,
): CellKinematicsRun | null {
  const clientRef = useRef<CellKinematicsClient | null>(null);
  const cacheRef = useRef(new Map<string, CellKinematicsRun>());
  const requestRef = useRef(request);
  requestRef.current = request;
  const [run, setRun] = useState<CellKinematicsRun | null>(null);
  const key = request?.key ?? null;

  useEffect(
    () => () => {
      clientRef.current?.dispose();
      clientRef.current = null;
    },
    [],
  );

  useEffect(() => {
    const current = requestRef.current;
    if (key === null || !current) {
      clientRef.current?.cancel();
      return;
    }
    const cache = cacheRef.current;
    const cached = cache.get(key);
    if (cached) {
      clientRef.current?.cancel();
      setRun(cached);
      return;
    }
    clientRef.current ??= new CellKinematicsClient();
    const handle = clientRef.current.run({
      cycles: current.cycles,
      packageWeightKg: current.packageWeightKg,
    });
    const remember = (finished: CellKinematicsRun) => {
      cache.set(key, finished);
      while (cache.size > CACHED_RUNS) {
        cache.delete(cache.keys().next().value!);
      }
      setRun(finished);
    };
    handle.result.then(
      (outcome) => remember({ key, status: "checked", outcome }),
      (error: unknown) => {
        if (error instanceof KinematicsRunCancelledError) return;
        remember({
          key,
          status: "failed",
          message: error instanceof Error ? error.message : String(error),
        });
      },
    );
    return () => {
      handle.cancel();
    };
  }, [key]);

  return run;
}
