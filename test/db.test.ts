import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { readDatabase } from "../src/storage/db";
import { createDatabase, tempDir, timestamp, tokens } from "./helpers";

function dbPath(): string {
  return join(tempDir(), "opencode.db");
}

describe("SQLite reader", () => {
  test("normalizes v2 sessions, messages, projects and usage", async () => {
    const path = dbPath();
    createDatabase(path, {
      sessions: [
        {
          id: "s1",
          created: timestamp(2025, 4, 2),
          parentID: "parent-1",
          model: { id: "model-1", providerID: "provider-1" },
          tokens: tokens(10, 20, 30, 40),
          cost: 0.5,
        },
      ],
      messages: [
        {
          id: "m1",
          sessionID: "s1",
          role: "assistant",
          created: timestamp(2025, 4, 2),
          modelID: "model-1",
          providerID: "provider-1",
          cost: 0.25,
          tokens: tokens(100, 50, 5, 6),
        },
        { id: "m2", sessionID: "s1", role: "user", created: timestamp(2025, 4, 2) },
      ],
      projects: [{ id: "p1" }],
      ignoredTypes: ["system", "idle", "synthetic"],
      usageEvents: [
        {
          sessionID: "s1",
          created: timestamp(2025, 4, 2),
          cost: 0.1,
          tokens: tokens(3, 4),
        },
      ],
    });

    const store = await readDatabase(path, 2025);

    expect(store.sessions).toHaveLength(1);
    const session = store.sessions[0]!;
    expect(session.parentID).toBe("parent-1");
    expect(session.model).toEqual({ id: "model-1", providerID: "provider-1" });
    expect(session.tokens?.input).toBe(10);
    expect(session.tokens?.cache.write).toBe(40);
    expect(session.cost).toBe(0.5);
    expect(session.summary).toEqual({ additions: 1, deletions: 2, files: 3 });

    expect(store.messages).toHaveLength(2);
    const assistant = store.messages.find((message) => message.role === "assistant")!;
    expect(assistant.tokens?.output).toBe(50);
    expect(assistant.modelID).toBe("model-1");
    expect(assistant.providerID).toBe("provider-1");
    expect(assistant.cost).toBe(0.25);

    expect(store.projects).toHaveLength(1);
    expect(store.ignoredEvents).toBe(3);
    expect(store.usageEvents).toHaveLength(1);
    expect(store.usageEvents[0]).toMatchObject({
      sessionID: "s1",
      source: "compaction",
      cost: 0.1,
      tokens: { input: 3, output: 4 },
    });
  });

  test("reads the legacy session/message tables", async () => {
    const path = dbPath();
    createDatabase(path, {
      v2: false,
      legacy: true,
      legacySessions: [{ id: "old-session", created: timestamp(2024), tokens: tokens(7, 8) }],
      legacyMessages: [
        {
          id: "old-message",
          sessionID: "old-session",
          role: "assistant",
          created: timestamp(2024),
          modelID: "legacy-model",
          providerID: "legacy-provider",
          tokens: tokens(11, 12),
        },
      ],
    });

    const store = await readDatabase(path);

    expect(store.sessions[0]?.version).toBe("1.0.150");
    expect(store.sessions[0]?.tokens?.input).toBe(7);
    expect(store.messages[0]?.role).toBe("assistant");
    expect(store.messages[0]?.modelID).toBe("legacy-model");
    expect(store.messages[0]?.tokens?.output).toBe(12);
  });

  test("deduplicates sessions and messages between v2 and legacy tables", async () => {
    const path = dbPath();
    createDatabase(path, {
      sessions: [{ id: "shared", created: timestamp(2025), title: "v2 title" }],
      messages: [
        {
          id: "shared-message",
          sessionID: "shared",
          role: "assistant",
          created: timestamp(2025),
          tokens: tokens(1, 2),
        },
      ],
      legacySessions: [{ id: "shared", created: timestamp(2025), title: "legacy title" }],
      legacyMessages: [
        {
          id: "shared-message",
          sessionID: "shared",
          role: "assistant",
          created: timestamp(2025),
          tokens: tokens(1, 2),
        },
      ],
    });

    const store = await readDatabase(path);

    expect(store.sessions).toHaveLength(1);
    expect(store.sessions[0]?.title).toBe("v2 title");
    expect(store.messages).toHaveLength(1);
    expect(store.notes.some((note) => note.includes("Ignored legacy message table"))).toBe(true);
  });

  test("filters messages by year and keeps sessions across years", async () => {
    const path = dbPath();
    createDatabase(path, {
      sessions: [
        { id: "s-old", created: timestamp(2024) },
        { id: "s-new", created: timestamp(2025) },
      ],
      messages: [
        { id: "m-old", sessionID: "s-old", created: timestamp(2024) },
        { id: "m-new", sessionID: "s-new", created: timestamp(2025) },
      ],
    });

    const store = await readDatabase(path, 2025);

    expect(store.sessions.map((session) => session.id).sort()).toEqual(["s-new", "s-old"]);
    expect(store.messages.map((message) => message.id)).toEqual(["m-new"]);
  });

  test("skips malformed legacy records without failing the read", async () => {
    const path = dbPath();
    createDatabase(path, {
      v2: false,
      legacyMessages: [
        { id: "good", sessionID: "s1", created: timestamp(2025), tokens: tokens(1, 1) },
      ],
    });
    const handle = new (await import("bun:sqlite")).Database(path);
    handle.run(
      "insert into message (id, session_id, time_created, data) values ('bad', 's1', ?, '{')",
      timestamp(2025)
    );
    handle.close();

    const store = await readDatabase(path);

    expect(store.messages.map((message) => message.id)).toEqual(["good"]);
    expect(store.notes.some((note) => note.includes("damaged") || note.includes("malformed"))).toBe(true);
  });
});
