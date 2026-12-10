import type { AppConfig } from "../../platform/config";
import { InMemoryObjectStore } from "./fake";
import { LocalDiskObjectStore } from "./local";
import type { ObjectStore } from "./types";

export * from "./types";
export * from "./fake";
export * from "./local";

const KEY = Symbol.for("recallmap.storage");

/** One store per process. The web server and a standalone worker must use the same driver and directory. */
export function getObjectStore(config: AppConfig): ObjectStore {
  const g = globalThis as unknown as Record<symbol, ObjectStore | undefined>;
  return (g[KEY] ??= config.storage.driver === "memory" ? new InMemoryObjectStore() : new LocalDiskObjectStore(config.storage.localDir));
}
