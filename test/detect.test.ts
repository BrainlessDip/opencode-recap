import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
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

  test("probes an absolute OPENCODE_DB even when no data dir is readable", async () => {
    const overrideDb = createDatabase(join(tempDir(), "elsewhere.db"));
    const root = tempDir();

    const result = await detectStorage({
      platform: process.platform,
      homedir: join(root, "home"),
      env: { XDG_DATA_HOME: join(root, "missing"), OPENCODE_DB: overrideDb },
    });

    expect(result.formats).toEqual(["sqlite-v2"]);
    expect(result.database).toBe(overrideDb);
    expect(result.checked.some((entry) => entry.status === "skipped")).toBe(true);
  });

  test("an invalid OPENCODE_DB fails instead of falling back", async () => {
    const dir = dataDir();
    mkdirSync(dir, { recursive: true });
    createDatabase(join(dir, "opencode.db"));
    const missing = join(dir, "missing.db");

    const result = await detectStorage({
      ...envFor(dir),
      env: { ...envFor(dir).env, OPENCODE_DB: missing },
    });

    expect(result.stores).toEqual([]);
    expect(result.reason).toBe("override-invalid");
    expect(result.database).toBeNull();
    expect(result.checked.find((entry) => entry.status === "invalid")?.path).toBe(missing);
  });

  test("OPENCODE_DB=:memory: is reported, not used", async () => {
    const dir = dataDir();
    const result = await detectStorage({
      ...envFor(dir),
      env: { ...envFor(dir).env, OPENCODE_DB: ":memory:" },
    });

    expect(result.reason).toBe("override-invalid");
    expect(result.checked[0]?.detail).toContain("in-memory");
  });

  test("rejects a database whose columns do not match the expected schema", async () => {
    const dir = dataDir();
    mkdirSync(dir, { recursive: true });
    const db = new Database(join(dir, "opencode.db"), { create: true });
    db.run(
      "create table session_v2 (id text, time_created integer, tokens_input integer, tokens_output integer)"
    );
    db.run(
      "create table session_message (id text, session_id text, time_created integer, data text)"
    );
    db.close();

    const result = await detectStorage(envFor(dir));

    expect(result.stores).toEqual([]);
    expect(result.reason).toBe("unsupported-format");
    expect(result.checked.find((entry) => entry.path.endsWith("opencode.db"))?.detail).toContain(
      "session_message.type"
    );
  });

  test("reports the last applied migration as the schema version", async () => {
    const dir = dataDir();
    mkdirSync(dir, { recursive: true });
    createDatabase(join(dir, "opencode.db"), { migrationId: "20261120004954_machine-key" });

    const result = await detectStorage(envFor(dir));

    expect(result.schemaVersion).toBe("20261120004954_machine-key");
    expect(result.stores[0]?.schemaVersion).toBe("20261120004954_machine-key");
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
