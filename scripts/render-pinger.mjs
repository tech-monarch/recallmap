const targetUrl = process.argv[2] ?? "https://recallmap.onrender.com";
const intervalMs = 40_000;
const timeoutMs = 15_000;

let pingInProgress = false;

async function ping() {
  if (pingInProgress) {
    return;
  }

  pingInProgress = true;
  const startedAt = Date.now();
  const timestamp = new Date(startedAt).toISOString();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(targetUrl, {
      method: "GET",
      signal: controller.signal,
    });

    console.log(
      `${timestamp} status=${response.status} responseTimeMs=${Date.now() - startedAt}`,
    );
    await response.body?.cancel();
  } catch (error) {
    const status =
      error?.name === "AbortError"
        ? "TIMEOUT"
        : `ERROR (${error instanceof Error ? error.message : String(error)})`;

    console.log(
      `${timestamp} status=${status} responseTimeMs=${Date.now() - startedAt}`,
    );
  } finally {
    clearTimeout(timeout);
    pingInProgress = false;
  }
}

console.log(`Pinging ${targetUrl} every 40 seconds. Press Ctrl+C to stop.`);
void ping();
setInterval(() => {
  void ping();
}, intervalMs);
