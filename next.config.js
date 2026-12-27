/**
 * Run `build` or `dev` with `SKIP_ENV_VALIDATION` to skip env validation. This is especially useful
 * for Docker builds.
 */
import "./src/env.js";

/** @type {import("next").NextConfig} */
const config = {
  // Self-contained server bundle in `.next/standalone` for the container
  // image (`Dockerfile`, issue #49). `next start` keeps working locally.
  output: "standalone",
  // Next maps .obj to application/x-tgif, which skips compression. The
  // gripper is a text Wavefront OBJ and the viewer reads it as text.
  async headers() {
    return [
      {
        source: "/models/gripper/10_01_43_00016.obj",
        headers: [{ key: "Content-Type", value: "text/plain; charset=utf-8" }],
      },
    ];
  },
};

export default config;
