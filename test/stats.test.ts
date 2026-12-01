import { afterAll, describe, expect, test } from "bun:test";
import { calculateStats } from "../src/stats";
import type {
  CollectedData,
  MessageData,
  ProjectData,
  SessionData,
  StorageDiagnostics,
  TokenCounts,
} from "../src/types";

const realFetch = globalThis.fetch;

// Deterministic model names so display assertions do not depend on models.dev.
globalThis.fetch = (async () =>
  new Response(
    JSON.stringify({
      test: {
        name: "Test Provider",
        models: { "test-model": { name: "Test Model" } },
      },
      opencode: {
        name: "OpenCode",
        models: { "zen-model": { name: "Zen Model" } },
      },
    })
  )) as typeof fetch;

afterAll(() => {
  globalThis.fetch = realFetch;
});

const diagnostics: StorageDiagnostics = {
  found: true,
  formats: ["sqlite-v2"],
  dataDir: "/data/opencode",
  database: "/data/opencode/opencode.db",
  legacyStorage: null,
  schemaVersion: "20261120004954_machine-key",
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

function usage(input: number, output: number, cacheRead = 0, cacheWrite = 0): TokenCounts {
  return { input, output, reasoning: 0, cache: { read: cacheRead, write: cacheWrite } };
}

function session(id: string, year: number, extra: Partial<SessionData> = {}): SessionData {
  const created = new Date(year, 3, 2, 12).getTime();
  return {
    id,
    version: "2.4.2",
    projectID: "p1",
    directory: "/work/p1",
    title: id,
    time: { created, updated: created + 1000 },
    ...extra,
  };
}

function message(
  id: string,
  sessionID: string,
  year: number,
  extra: Partial<MessageData> = {}
): MessageData {
  const created = new Date(year, 3, 2, 12).getTime();
  return {
    id,
    sessionID,
    role: "assistant",
    time: { created },
    ...extra,
  };
}

function project(id: string): ProjectData {
  return {
    id,
    worktree: `/work/${id}`,
    vcsDir: `/work/${id}`,
    vcs: "git",
    time: { created: new Date(2024, 0, 1).getTime(), updated: new Date(2024, 0, 1).getTime() },
  };
}

function collected(partial: Partial<CollectedData>): CollectedData {
  return {
    sessions: [],
    messages: [],
    projects: [],
    usageEvents: [],
    diagnostics,
    ...partial,
  };
}

describe("statistics", () => {
  test("counts sessions, prompts and steps, filtering by message year", async () => {
    const data = collected({
      sessions: [session("s1", 2025), session("s2", 2024)],
      messages: [message("m1", "s1", 2025), message("m2", "s1", 2025, { role: "user" })],
      projects: [project("p1"), project("p2")],
    });

    const stats = await calculateStats(2025, data);

    expect(stats.totalSessions).toBe(1);
    expect(stats.totalSubagents).toBe(0);
    expect(stats.totalPrompts).toBe(1);
    expect(stats.totalSteps).toBe(1);
    expect(stats.totalMessages).toBe(2);
    expect(stats.totalProjects).toBe(2);
    expect(stats.firstSessionDate.getFullYear()).toBe(2024);
    expect(stats.diagnostics).toBe(diagnostics);
  });

  test("sums the five token fields and recorded cost from assistant messages", async () => {
    const data = collected({
      sessions: [session("s1", 2025)],
      messages: [
        message("zen", "s1", 2025, {
          providerID: "opencode",
          modelID: "zen-model",
          cost: 0.5,
          tokens: usage(100, 50),
        }),
        message("paid", "s1", 2025, {
          providerID: "test",
          modelID: "test-model",
          cost: 0.25,
          tokens: usage(1_000_000, 1_000_000, 1_000_000),
        }),
        message("free", "s1", 2025, { providerID: "test", modelID: "test-model" }),
      ],
    });

    const stats = await calculateStats(2025, data);

    expect(stats.totalInputTokens).toBe(1_000_100);
    expect(stats.totalOutputTokens).toBe(1_000_050);
    expect(stats.totalCacheReadTokens).toBe(1_000_000);
    expect(stats.totalTokens).toBe(3_000_150);
    expect(stats.totalCost).toBe(0.75);
    expect(stats.cachedInputPercent).toBeCloseTo(50, 1);
    expect(stats.topModels[0]).toMatchObject({
      id: "test/test-model#",
      name: "Test Model",
      steps: 2,
      tokens: 3_000_000,
      cost: 0.25,
    });
    expect(stats.topModels.map((model) => model.id)).toContain("opencode/zen-model#");
    expect(stats.topProviders.map((provider) => provider.id).sort()).toEqual([
      "opencode",
      "test",
    ]);
    expect(stats.topProviders[0]).toMatchObject({ id: "test", steps: 2, tokens: 3_000_000 });
  });

  test("ignores session-level totals even when they carry usage", async () => {
    const data = collected({
      sessions: [
        session("s1", 2025, {
          model: { id: "test-model", providerID: "test" },
          cost: 9,
          tokens: usage(10_000, 5_000),
        }),
      ],
    });

    const stats = await calculateStats(2025, data);

    expect(stats.totalSessions).toBe(0);
    expect(stats.totalTokens).toBe(0);
    expect(stats.totalCost).toBe(0);
    expect(stats.topModels).toEqual([]);
  });

  test("handles missing usage and cost without fabricating values", async () => {
    const data = collected({
      sessions: [session("s1", 2025)],
      messages: [
        message("m1", "s1", 2025, { role: "user" }),
        message("m2", "s1", 2025, { modelID: "test-model", providerID: "test" }),
      ],
    });

    const stats = await calculateStats(2025, data);

    expect(stats.totalInputTokens).toBe(0);
    expect(stats.totalOutputTokens).toBe(0);
    expect(stats.totalTokens).toBe(0);
    expect(stats.totalCost).toBe(0);
    expect(Number.isNaN(stats.totalTokens)).toBe(false);
    expect(stats.totalPrompts).toBe(1);
    expect(stats.totalSteps).toBe(1);
  });

  test("counts assistant steps for model and provider aggregation only", async () => {
    const data = collected({
      sessions: [session("s1", 2025)],
      messages: [
        message("m1", "s1", 2025, { modelID: "test-model", providerID: "test" }),
        message("m2", "s1", 2025, { role: "user", modelID: "test-model", providerID: "test" }),
      ],
    });

    const stats = await calculateStats(2025, data);

    expect(stats.topModels[0]).toMatchObject({ id: "test/test-model#", steps: 1 });
    expect(stats.topProviders[0]).toMatchObject({ id: "test", steps: 1 });
  });

  test("counts subagent steps but only root-session prompts", async () => {
    const data = collected({
      sessions: [session("root", 2025), session("child", 2025, { parentID: "root" })],
      messages: [
        message("user-child", "child", 2025, { role: "user" }),
        message("step-child", "child", 2025),
        message("step-root", "root", 2025),
      ],
    });

    const stats = await calculateStats(2025, data);

    expect(stats.totalSessions).toBe(1);
    expect(stats.totalSubagents).toBe(1);
    expect(stats.totalPrompts).toBe(0);
    expect(stats.totalSteps).toBe(2);
  });

  test("adds compaction usage events and ignores other event sources and years", async () => {
    const data = collected({
      sessions: [session("s1", 2025)],
      messages: [message("m1", "s1", 2025, { cost: 0.5, tokens: usage(10, 5) })],
      usageEvents: [
        {
          source: "compaction",
          time: new Date(2025, 4, 1).getTime(),
          cost: 1,
          tokens: usage(1_000, 500),
        },
        {
          source: "title",
          time: new Date(2025, 4, 1).getTime(),
          cost: 9,
          tokens: usage(999_999, 999_999),
        },
        {
          source: "compaction",
          time: new Date(2024, 4, 1).getTime(),
          cost: 9,
          tokens: usage(999_999, 999_999),
        },
      ],
    });

    const stats = await calculateStats(2025, data);

    expect(stats.totalInputTokens).toBe(1_010);
    expect(stats.totalOutputTokens).toBe(505);
    expect(stats.totalCost).toBe(1.5);
  });

  test("skips messages created before a fork session was created", async () => {
    const forkCreated = new Date(2025, 5, 1).getTime();
    const data = collected({
      sessions: [session("s1", 2025, { forkSessionID: "source", time: { created: forkCreated, updated: forkCreated } })],
      messages: [
        message("copied", "s1", 2025, {
          time: { created: new Date(2025, 3, 2).getTime() },
          tokens: usage(100, 100),
        }),
        message("fresh", "s1", 2025, {
          time: { created: new Date(2025, 6, 1).getTime() },
          tokens: usage(10, 5),
        }),
      ],
    });

    const stats = await calculateStats(2025, data);

    expect(stats.totalSteps).toBe(1);
    expect(stats.totalTokens).toBe(15);
  });
});
