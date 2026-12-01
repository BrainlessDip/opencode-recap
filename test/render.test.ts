import { describe, expect, test } from "bun:test";
import { analyzeDeep } from "../src/analytics/analytics";
import { renderDeepReport } from "../src/analytics/render";
import { computeStats } from "../src/stats";
import type { CollectedData, MessageData, SessionData, StorageDiagnostics, ToolCallData } from "../src/types";

const diagnostics: StorageDiagnostics = {
  found: true,
  formats: ["sqlite-v2"],
  dataDir: "/data/opencode",
  database: "/data/opencode/opencode.db",
  legacyStorage: null,
  schemaVersion: null,
  opencodeVersion: "2.4.2",
  checked: [],
  counts: {
    sessions: 0,
    messages: 0,
    userMessages: 0,
    assistantMessages: 0,
    projects: 0,
    ignoredEvents: 0,
  },
  aggregation: "message",
  notes: [],
};

function buildReport() {
  const created = new Date(2025, 3, 2, 12).getTime();
  const session: SessionData = {
    id: "s1",
    version: "2.4.2",
    projectID: "p1",
    directory: "/work/private-project",
    title: "Private work",
    time: { created, updated: created + 1000 },
  };
  const messages: MessageData[] = Array.from({ length: 24 }, (_, index) => ({
    id: `m${index}`,
    sessionID: "s1",
    role: index % 4 === 0 ? "user" : "assistant",
    time: { created: created + index * 60000 },
    modelID: "model-1",
    providerID: "provider-1",
    tokens: { input: 10, output: 5, reasoning: 0, cache: { read: 10, write: 0 } },
    cost: 0.01,
  }));
  const tools: ToolCallData[] = Array.from({ length: 12 }, (_, index) => ({
    id: `t${index}`,
    sessionID: "s1",
    name: index % 2 === 0 ? "read" : "bash",
    status: index === 0 ? "error" : "success",
    time: created,
  }));
  const data: CollectedData = {
    sessions: [session],
    messages,
    projects: [
      {
        id: "p1",
        worktree: "/work/private-project",
        vcsDir: "/work/private-project",
        vcs: "git",
        time: { created: new Date(2024, 0, 1).getTime(), updated: created },
      },
    ],
    usageEvents: [],
    diagnostics,
    toolCalls: tools,
  };
  return analyzeDeep(2025, computeStats(2025, data), data);
}

describe("deep report renderer", () => {
  test("prints the expected sections", () => {
    const text = renderDeepReport(buildReport(), { columns: 80, unicode: true });

    for (const heading of [
      "DEVELOPER DNA",
      "ACTIVITY",
      "SCHEDULE",
      "MODELS",
      "TOOLS",
      "TOKENS & COST",
      "PROJECTS",
      "SESSIONS",
      "YEAR IN NUMBERS",
    ]) {
      expect(text).toContain(heading);
    }
  });

  test("respects a narrow terminal width", () => {
    const text = renderDeepReport(buildReport(), { columns: 50, unicode: true });

    for (const line of text.split("\n")) {
      expect(line.length).toBeLessThanOrEqual(50);
    }
  });

  test("falls back to ASCII glyphs", () => {
    const text = renderDeepReport(buildReport(), { columns: 80, unicode: false });

    expect(text).not.toMatch(/[▁▂▃▄▅▆▇█]/);
  });

  test("never prints project paths or session titles", () => {
    const text = renderDeepReport(buildReport(), { columns: 80, unicode: true });

    expect(text).not.toContain("/work/");
    expect(text).not.toContain("Private work");
  });

  test("stays a compact report", () => {
    const text = renderDeepReport(buildReport(), { columns: 80, unicode: true });

    expect(text.split("\n").length).toBeLessThanOrEqual(90);
  });
});
