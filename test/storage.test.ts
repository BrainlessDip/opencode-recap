import { describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { detectStorage } from "../src/storage/detect";
import { collectWithDetection } from "../src/storage";
import {
  createDatabase,
  createV1Storage,
  envFor,
  tempDir,
  timestamp,
  tokens,
} from "./helpers";

describe("collection and merging", () => {
  test("merges SQLite and legacy files without duplicate sessions", async () => {
    const dir = join(tempDir(), "opencode");
    mkdirSync(dir, { recursive: true });
    createDatabase(join(dir, "opencode.db"), {
      sessions: [{ id: "shared", created: timestamp(2025), title: "from database" }],
      projects: [{ id: "p1" }],
    });
    createV1Storage(join(dir, "storage"), {
      sessions: [{ id: "shared", created: timestamp(2025), title: "from files" }],
    });

    const detection = await detectStorage(envFor(dir));
    const data = await collectWithDetection(detection, 2025);

    expect(data.sessions).toHaveLength(1);
    expect(data.sessions[0]?.title).toBe("from database");
    expect(data.projects).toHaveLength(1);
    expect(data.diagnostics.found).toBe(true);
    expect(data.diagnostics.formats.sort()).toEqual(["files-v1", "sqlite-v2"]);
    expect(data.diagnostics.counts.sessions).toBe(1);
    expect(data.diagnostics.opencodeVersion).toBe("2.4.2");
  });

  test("missing storage reports not-found with the paths it checked", async () => {
    const root = tempDir();
    const detection = await detectStorage({
      platform: process.platform,
      homedir: join(root, "home"),
      env: { XDG_DATA_HOME: join(root, "absent") },
    });

    const data = await collectWithDetection(detection, 2025);

    expect(data.diagnostics.found).toBe(false);
    expect(data.diagnostics.reason).toBe("not-found");
    expect(data.diagnostics.checked.length).toBeGreaterThan(0);
    expect(data.diagnostics.counts.sessions).toBe(0);
  });

  test("an empty installation is distinguished from a missing one", async () => {
    const dir = join(tempDir(), "opencode");
    mkdirSync(dir, { recursive: true });
    createDatabase(join(dir, "opencode.db"));

    const detection = await detectStorage(envFor(dir));
    const data = await collectWithDetection(detection, 2025);

    expect(data.diagnostics.found).toBe(true);
    expect(data.diagnostics.reason).toBe("empty");
    expect(data.diagnostics.counts.sessions).toBe(0);
  });

  test("reports session-level aggregation when no messages carry usage", async () => {
    const dir = join(tempDir(), "opencode");
    mkdirSync(dir, { recursive: true });
    createDatabase(join(dir, "opencode.db"), {
      sessions: [{ id: "s1", created: timestamp(2025), tokens: tokens(10, 5) }],
    });

    const detection = await detectStorage(envFor(dir));
    const data = await collectWithDetection(detection, 2025);

    expect(data.diagnostics.aggregation).toBe("session-fallback");
    expect(data.diagnostics.fallbackSessions).toBe(1);
  });

  test("counts only user and assistant messages, excluding v2 event types", async () => {
    const dir = join(tempDir(), "opencode");
    mkdirSync(dir, { recursive: true });
    createDatabase(join(dir, "opencode.db"), {
      sessions: [{ id: "s1", created: timestamp(2025) }],
      messages: [
        { id: "u1", sessionID: "s1", created: timestamp(2025), role: "user" },
        { id: "a1", sessionID: "s1", created: timestamp(2025), role: "assistant" },
      ],
      ignoredTypes: ["system", "idle", "synthetic"],
    });

    const detection = await detectStorage(envFor(dir));
    const data = await collectWithDetection(detection, 2025);

    expect(data.diagnostics.counts.userMessages).toBe(1);
    expect(data.diagnostics.counts.assistantMessages).toBe(1);
    expect(data.diagnostics.counts.ignoredEvents).toBe(3);
    expect(data.messages).toHaveLength(2);
  });

  test("reports mixed aggregation when only some sessions have messages", async () => {
    const dir = join(tempDir(), "opencode");
    mkdirSync(dir, { recursive: true });
    createDatabase(join(dir, "opencode.db"), {
      sessions: [
        { id: "with-message", created: timestamp(2025), tokens: tokens(10, 5) },
        { id: "without-message", created: timestamp(2025), tokens: tokens(20, 6) },
      ],
      messages: [
        {
          id: "m1",
          sessionID: "with-message",
          created: timestamp(2025),
          tokens: tokens(1, 1),
        },
      ],
    });

    const detection = await detectStorage(envFor(dir));
    const data = await collectWithDetection(detection, 2025);

    expect(data.diagnostics.aggregation).toBe("mixed");
  });
});
