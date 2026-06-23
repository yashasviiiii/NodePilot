import Docker from "dockerode";

// Windows uses a named pipe; Linux/macOS use the Unix socket
const isWindows = process.platform === "win32";

export const docker = new Docker(
  isWindows
    ? { socketPath: "//./pipe/docker_engine" }
    : { socketPath: "/var/run/docker.sock" }
);