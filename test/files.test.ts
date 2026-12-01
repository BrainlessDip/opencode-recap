import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { readLegacyFiles } from "../src/storage/files";
import type { StorageIo } from "../src/storage/io";
import { createV1Storage, tempDir, timestamp, tokens, writeJson } from "./helpers";

describe("legacy JSON reader", () => {
  test("reads nested and flat sessions, messages and projects", async () => {
    const storage = join(tempDir(), "storage");
    createV1Storage(storage, {
      nested: true,
      sessions: [
        { id: "nested", created: timestamp(2025), projectID: "p1", parentID: "root" },
      ],
      messages: [
        {
          id: "m1",
          sessionID: "nested",
          role: "assistant",
          created: timestamp(2025),
          modelID: "model-1",
          providerID: "provider-1",
          tokens: tokens(100, 50),
          cost: 0.1,
        },
        { id: "m2", sessionID: "nested", role: "system", created: timestamp(2025) },
      ],
      projects: [{ id: "p1" }],
    });
    createV1Storage(storage, {
      nested: false,
      sessions: [{ id: "flat", created: timestamp(2024), projectID: "p2" }],
    });

    const store = await readLegacyFiles(storage);

    expect(store.sessions.map((session) => session.id).sort()).toEqual(["flat", "nested"]);
    expect(store.sessions.find((session) => session.id === "nested")?.parentID).toBe("root");
    expect(store.messages).toHaveLength(1);
    expect(store.messages[0]?.sessionID).toBe("nested");
    expect(store.messages[0]?.tokens?.input).toBe(100);
    expect(store.ignoredEvents).toBe(1);
    expect(store.projects).toHaveLength(1);
  });

  test("filters messages by year", async () => {
    const storage = join(tempDir(), "storage");
    createV1Storage(storage, {
      sessions: [
        { id: "s1", created: timestamp(2024) },
        { id: "s2", created: timestamp(2025) },
      ],
      messages: [
        { id: "old", sessionID: "s1", created: timestamp(2024) },
        { id: "new", sessionID: "s2", created: timestamp(2025) },
      ],
    });

    const store = await readLegacyFiles(storage, 2025);

    expect(store.sessions).toHaveLength(2);
    expect(store.messages.map((message) => message.id)).toEqual(["new"]);
  });

  test("skips truncated JSON and reports it", async () => {
    const storage = join(tempDir(), "storage");
    createV1Storage(storage, {
      sessions: [{ id: "good", created: timestamp(2025) }],
      malformed: true,
    });

    const store = await readLegacyFiles(storage);

    expect(store.sessions.map((session) => session.id)).toEqual(["good"]);
    expect(store.notes.some((note) => note.includes("malformed"))).toBe(true);
  });

  test("missing storage is empty with a note, not a crash", async () => {
    const storage = join(tempDir(), "nothing-here");

    const store = await readLegacyFiles(storage);

    expect(store.sessions).toEqual([]);
    expect(store.messages).toEqual([]);
    expect(store.notes.some((note) => note.includes("Cannot read session storage"))).toBe(true);
  });

  test("permission errors are reported as notes", async () => {
    const denied: StorageIo = {
      readdir: async () => {
        throw Object.assign(new Error("denied"), { code: "EACCES" });
      },
      stat: async () => {
        throw Object.assign(new Error("denied"), { code: "EACCES" });
      },
    };

    const store = await readLegacyFiles(join(tempDir(), "storage"), undefined, denied);

    expect(store.sessions).toEqual([]);
    expect(store.notes.length).toBeGreaterThan(0);
    expect(store.notes.every((note) => note.includes("EACCES"))).toBe(true);
  });
});
