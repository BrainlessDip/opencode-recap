import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { detectStorage } from "../src/storage/detect";
import type { StorageIo } from "../src/storage/io";
import { createDatabase, createV1Storage, envFor, tempDir } from "./helpers";

function dataDir(): string {
  return join(tempDir(), "opencode");
}

describe("storage detection", () => {
  test("detects a v2 SQLite database", async () => {
    const dir = dataDir();
    mkdirSync(dir, { recursive: true });
    createDatabase(join(dir, "opencode.db"));

    const result = await detectStorage(envFor(dir));

    expect(result.reason).toBeUndefined();
    expect(result.formats).toEqual(["sqlite-v2"]);
    expect(result.dataDir).toBe(dir);
    expect(result.database).toBe(join(dir, "opencode.db"));
  });

  test("detects legacy JSON storage", async () => {
    const dir = dataDir();
    createV1Storage(join(dir, "storage"), { sessions: [] });

    const result = await detectStorage(envFor(dir));

    expect(result.formats).toEqual(["files-v1"]);
    expect(result.legacyStorage).toBe(join(dir, "storage"));
    expect(result.database).toBeNull();
  });

  test("reports not-found when no candidate exists", async () => {
    const root = tempDir();
    const result = await detectStorage({
      platform: process.platform,
      homedir: join(root, "home"),
      env: { XDG_DATA_HOME: join(root, "missing") },
    });

    expect(result.stores).toEqual([]);
    expect(result.reason).toBe("not-found");
    expect(result.checked.some((entry) => entry.status === "missing")).toBe(true);
  });

  test("rejects a SQLite database without OpenCode tables and keeps looking", async () => {
    const dir = dataDir();
    mkdirSync(dir, { recursive: true });
    createDatabase(join(dir, "opencode.db"), { v2: false, legacy: false });
    createV1Storage(join(dir, "storage"), { sessions: [] });

    const result = await detectStorage(envFor(dir));

    expect(result.formats).toEqual(["files-v1"]);
    expect(result.checked.find((entry) => entry.path.endsWith("opencode.db"))?.status).toBe("invalid");
  });

  test("skips a corrupt database file", async () => {
    const dir = dataDir();
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "opencode.db"), "not a sqlite database");

    const result = await detectStorage(envFor(dir));

    expect(result.stores).toEqual([]);
    expect(result.reason).toBe("unsupported-format");
    expect(result.checked.find((entry) => entry.path.endsWith("opencode.db"))?.status).toBe("invalid");
  });

  test("OPENCODE_DB override selects a non-standard filename", async () => {
    const dir = dataDir();
    mkdirSync(dir, { recursive: true });
    createDatabase(join(dir, "custom.db"));

    const result = await detectStorage({
      ...envFor(dir),
      env: { ...envFor(dir).env, OPENCODE_DB: "custom.db" },
    });

    expect(result.database).toBe(join(dir, "custom.db"));
  });

  test("collects stores from multiple data directories", async () => {
    const root = tempDir();
    const xdg = join(root, "xdg", "opencode");
    const homeData = join(root, "home", ".local", "share", "opencode");
    mkdirSync(xdg, { recursive: true });
    mkdirSync(homeData, { recursive: true });
    createDatabase(join(xdg, "opencode.db"));
    createV1Storage(join(homeData, "storage"));

    const result = await detectStorage({
      platform: process.platform,
      homedir: join(root, "home"),
      env: { XDG_DATA_HOME: join(root, "xdg") },
    });

    expect(result.formats.sort()).toEqual(["files-v1", "sqlite-v2"]);
    expect(result.stores).toHaveLength(2);
  });

  test("permission errors are reported, not crashed on", async () => {
    const dir = dataDir();
    const denied: StorageIo = {
      readdir: async () => {
        throw Object.assign(new Error("denied"), { code: "EACCES" });
      },
      stat: async () => {
        throw Object.assign(new Error("denied"), { code: "EACCES" });
      },
    };

    const result = await detectStorage(envFor(dir), denied);

    expect(result.stores).toEqual([]);
    expect(result.reason).toBe("unreadable");
    expect(result.checked.every((entry) => entry.status === "unreadable")).toBe(true);
  });
});
