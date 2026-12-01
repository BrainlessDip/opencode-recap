import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { readDatabase } from "../src/storage/db";
import { readLegacyFiles } from "../src/storage/files";
import { createProgress } from "../src/progress";
import { createDatabase, createV1Storage, tempDir, timestamp } from "./helpers";

function fakeStream(isTTY = true) {
  const chunks: string[] = [];
  const stream = {
    isTTY,
    columns: 80,
    write(chunk: string) {
      chunks.push(chunk);
      return true;
    },
  } as unknown as NodeJS.WriteStream;
  return { stream, output: () => chunks.join("") };
}

function withAscii<T>(run: () => T): T {
  const previous = process.env.OC_RECAP_ASCII;
  process.env.OC_RECAP_ASCII = "1";
  try {
    return run();
  } finally {
    if (previous === undefined) delete process.env.OC_RECAP_ASCII;
    else process.env.OC_RECAP_ASCII = previous;
  }
}

describe("progress rendering", () => {
  test("draws a real percentage bar, never 100% early", () => {
    withAscii(() => {
      const { stream, output } = fakeStream();
      const progress = createProgress(stream);

      progress.report({
        stage: "stats",
        label: "Calculating statistics",
        current: 38,
        total: 100,
      });
      expect(output()).toContain("38%");
      expect(output()).toContain("38 / 100");
      expect(output()).toContain("#");

      progress.report({
        stage: "stats",
        label: "Calculating statistics",
        current: 100,
        total: 100,
      });
      expect(output()).toContain("99%");
      expect(output()).not.toContain("100%");
    });
  });

  test("unknown totals show a spinner and counts, not a made-up percentage", () => {
    withAscii(() => {
      const { stream, output } = fakeStream();
      createProgress(stream).report({
        stage: "read",
        label: "Reading databases",
        detail: "1,284 messages",
      });
      expect(output()).toContain("Reading databases");
      expect(output()).toContain("1,284 messages");
      expect(output()).not.toContain("%");
    });
  });

  test("succeed clears the live line and writes one completed line", () => {
    withAscii(() => {
      const { stream, output } = fakeStream();
      const progress = createProgress(stream);
      progress.report({ stage: "discover", label: "Discovering" });
      progress.succeed("Analysis completed in 0.4s");
      expect(output().endsWith("+ Analysis completed in 0.4s\n")).toBe(true);
      expect(output()).toContain("\r");
    });
  });

  test("non-TTY output stays silent", () => {
    const { stream, output } = fakeStream(false);
    const progress = createProgress(stream);
    progress.report({ stage: "discover", label: "Discovering" });
    progress.succeed("Done");
    expect(output()).toBe("");
  });
});

describe("progress events match real work", () => {
  test("database reads report monotonically increasing message counts", async () => {
    const dir = tempDir();
    const path = join(dir, "opencode.db");
    createDatabase(path, {
      sessions: [{ id: "session-1", created: timestamp(2025) }],
      messages: Array.from({ length: 550 }, (_, index) => ({
        id: `message-${index}`,
        sessionID: "session-1",
        created: timestamp(2025, 0, 1 + (index % 20)),
      })),
    });

    const seen: number[] = [];
    await readDatabase(path, 2025, (progress) => seen.push(progress.messages));

    expect(seen.length).toBeGreaterThanOrEqual(3);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(seen.at(-1)).toBe(550);
  });

  test("legacy reads report every processed file", async () => {
    const dir = tempDir();
    const storage = createV1Storage(join(dir, "storage"), {
      sessions: [{ id: "session-1", created: timestamp(2025) }],
      messages: Array.from({ length: 60 }, (_, index) => ({
        id: `message-${index}`,
        sessionID: "session-1",
        created: timestamp(2025),
      })),
    });

    const seen: number[] = [];
    await readLegacyFiles(storage, undefined, undefined, (progress) => seen.push(progress.messages));

    expect(seen).toEqual([0, 50, 60]);
  });
});
