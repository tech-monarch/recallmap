import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { AppError } from "../../platform/errors";
import { assertSafeKey, type ObjectMeta, type ObjectStore, type UploadTarget } from "./types";

/**
 * Development ObjectStore on the local disk. Keys are validated like a real store's (server-generated, no traversal) and
 * every resolved path is checked to stay inside the root. Writes are atomic (temp file then rename).
 * NOT durable storage for production: a free web host's disk is ephemeral. Cloudflare R2 is the chosen production
 * store; its adapter is not built yet (docs/engineering/DEFERRED_ENGINEERING.md).
 */
export class LocalDiskObjectStore implements ObjectStore {
  private readonly root: string;
  constructor(rootDir: string) {
    this.root = resolve(rootDir);
  }

  private path(key: string): string {
    assertSafeKey(key);
    const p = resolve(this.root, ...key.split("/"));
    if (!p.startsWith(this.root + sep)) throw new AppError("validation_failed", "Invalid storage key.");
    return p;
  }

  async createUploadTarget(): Promise<UploadTarget> {
    throw new AppError("not_configured", "Direct-to-storage uploads are not available with local storage; upload through the server endpoint.");
  }

  async head(key: string): Promise<ObjectMeta | null> {
    const p = this.path(key);
    try {
      const st = await stat(p);
      const contentType = await readFile(`${p}.type`, "utf8").catch(() => "application/octet-stream");
      return { key, size: st.size, contentType };
    } catch {
      return null;
    }
  }

  async get(key: string): Promise<Uint8Array | null> {
    try {
      return new Uint8Array(await readFile(this.path(key)));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw err;
    }
  }

  async put(key: string, body: Uint8Array, contentType: string): Promise<void> {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true });
    const tmp = `${p}.${randomBytes(4).toString("hex")}.tmp`;
    await writeFile(tmp, body);
    await rename(tmp, p);
    await writeFile(`${p}.type`, contentType.slice(0, 150));
  }

  async delete(key: string): Promise<void> {
    const p = this.path(key);
    await rm(p, { force: true });
    await rm(`${p}.type`, { force: true });
  }
}
