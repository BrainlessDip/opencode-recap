import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { readDatabase } from "../src/storage/db";
import { readLegacyFiles } from "../src/storage/files";
import { createDatabase, createV1Storage, tempDir, timestamp } from "./helpers";

function dbPath(): string {
  return join(tempDir(), "opencode.db");
}

describe("tool part reader", () => {
  test("does not read tool parts without --more", async () => {
    const path = dbPath();
    createDatabase(path, {
      sessions: [{ id: "s1", created: timestamp(2025) }],
      tools: [{ id: "t1", sessionID: "s1", name: "read", created: timestamp(2025) }],
    });

    const store = await readDatabase(path, 2025);

    expect(store.toolCalls).toEqual([]);
  });

  test("normalizes v2 parts and maps status honestly", async () => {
    const path = dbPath();
    createDatabase(path, {
      sessions: [{ id: "s1", created: timestamp(2025) }],
      tools: [
        { id: "t1", sessionID: "s1", messageID: "m1", name: "read", created: timestamp(2025), status: "completed" },
        { id: "t2", sessionID: "s1", messageID: "m1", name: "bash", created: timestamp(2025), status: "error" },
        { id: "t3", sessionID: "s1", name: "grep", created: timestamp(2025), status: "pending" },
      ],
    });

    const store = await readDatabase(path, 2025, undefined, { includeTools: true });

    expect(store.toolCalls?.map((tool) => [tool.name, tool.status])).toEqual([
      ["read", "success"],
      ["bash", "error"],
      ["grep", "unknown"],
    ]);
    expect(store.toolCalls?.[0]).toMatchObject({ sessionID: "s1", messageID: "m1" });
  });

  test("filters tool parts by year", async () => {
    const path = dbPath();
    createDatabase(path, {
      sessions: [{ id: "s1", created: timestamp(2024) }],
      tools: [
        { id: "old", sessionID: "s1", name: "read", created: timestamp(2024) },
        { id: "new", sessionID: "s1", name: "edit", created: timestamp(2025) },
      ],
    });

    const store = await readDatabase(path, 2025, undefined, { includeTools: true });

    expect(store.toolCalls?.map((tool) => tool.id)).toEqual(["new"]);
  });

  test("reads the v1 part table when v2 is absent", async () => {
    const path = dbPath();
    createDatabase(path, {
      v2: false,
      sessions: [{ id: "s1", created: timestamp(2025) }],
      tools: [{ id: "t1", sessionID: "s1", name: "webfetch", created: timestamp(2025) }],
    });

    const store = await readDatabase(path, 2025, undefined, { includeTools: true });

    expect(store.toolCalls).toHaveLength(1);
    expect(store.toolCalls?.[0]).toMatchObject({ name: "webfetch", status: "success", sessionID: "s1" });
  });

  test("reads v1 JSON part files", async () => {
    const storage = createV1Storage(tempDir("oc-recap-files-"), {
      sessions: [{ id: "s1", created: timestamp(2025) }],
      messages: [{ id: "m1", sessionID: "s1", created: timestamp(2025) }],
      tools: [
        { id: "t1", sessionID: "s1", messageID: "m1", name: "read", created: timestamp(2025) },
        { id: "t2", sessionID: "s1", messageID: "m1", name: "bash", created: timestamp(2024), status: "error" },
      ],
    });

    const store = await readLegacyFiles(storage, 2025, undefined, undefined, { includeTools: true });

    expect(store.toolCalls?.map((tool) => [tool.id, tool.status])).toEqual([["t1", "success"]]);
  });
});
