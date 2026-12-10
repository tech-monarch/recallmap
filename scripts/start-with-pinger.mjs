import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const nextCli = fileURLToPath(
  new URL("../node_modules/next/dist/bin/next", import.meta.url),
);
const pingerScript = fileURLToPath(
  new URL("./render-pinger.mjs", import.meta.url),
);
const targetUrl = process.argv[2] ?? "https://recallmap.onrender.com";

const server = spawn(process.execPath, [nextCli, "start"], {
  cwd: projectRoot,
  stdio: "inherit",
});
const pinger = spawn(process.execPath, [pingerScript, targetUrl], {
  cwd: projectRoot,
  stdio: "inherit",
});

let stopping = false;

function stopChildren(signal) {
  if (stopping) {
    return;
  }

  stopping = true;
  for (const child of [server, pinger]) {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill(signal);
    }
  }
}

for (const [name, child] of [
  ["Next.js server", server],
  ["Render pinger", pinger],
]) {
  child.on("error", (error) => {
    console.error(`Failed to start ${name}: ${error.message}`);
    process.exitCode = 1;
    stopChildren("SIGTERM");
  });
}

server.on("close", (code, signal) => {
  stopChildren("SIGTERM");
  if (process.exitCode !== 1) {
    process.exitCode = code ?? (signal ? 1 : 0);
  }
});

process.on("SIGINT", () => stopChildren("SIGINT"));
process.on("SIGTERM", () => stopChildren("SIGTERM"));
