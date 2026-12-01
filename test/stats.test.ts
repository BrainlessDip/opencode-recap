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

// Deterministic pricing so cost assertions do not depend on models.dev.
globalThis.fetch = (async () =>
  new Response(
    JSON.stringify({
      test: {
        name: "Test Provider",
        models: {
          "test-model": {
            name: "Test Model",
            cost: { input: 1, output: 2, cache_read: 0.5, cache_write: 0.25 },
          },
        },
      },
      opencode: {
        name: "OpenCode",
        models: { "zen-model": { name: "Zen Model", cost: { input: 1, output: 1 } } },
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
  fallbackSessions: 0,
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
    diagnostics,
    ...partial,
  };
}

describe("statistics", () => {
  test("counts sessions, messages and projects, filtering sessions by year", async () => {
    const data = collected({
      sessions: [session("s1", 2025), session("s2", 2024)],
      messages: [message("m1", "s1", 2025), message("m2", "s1", 2025, { role: "user" })],
      projects: [project("p1"), project("p2")],
    });

    const stats = await calculateStats(2025, data);

    expect(stats.totalSessions).toBe(1);
    expect(stats.totalMessages).toBe(2);
    expect(stats.totalProjects).toBe(2);
    expect(stats.firstSessionDate.getFullYear()).toBe(2024);
    expect(stats.diagnostics).toBe(diagnostics);
  });

  test("sums tokens, Zen cost and estimated cost from messages", async () => {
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
          tokens: usage(1_000_000, 1_000_000, 1_000_000, 0),
        }),
        message("free", "s1", 2025, { providerID: "test", modelID: "test-model" }),
      ],
    });

    const stats = await calculateStats(2025, data);

    expect(stats.totalInputTokens).toBe(1_000_100);
    expect(stats.totalOutputTokens).toBe(1_000_050);
    expect(stats.totalTokens).toBe(2_000_150);
    expect(stats.zenCost).toBe(0.5);
    expect(stats.estimatedCost).toBeCloseTo(3.5, 6);
    expect(stats.topModels.map((model) => model.id).sort()).toEqual([
      "test-model",
      "zen-model",
    ]);
    expect(stats.topProviders.map((provider) => provider.id).sort()).toEqual([
      "opencode",
      "test",
    ]);
  });

  test("uses session totals atomically only for sessions without message usage", async () => {
    const data = collected({
      sessions: [
        session("s1", 2025, {
          model: { id: "test-model", providerID: "test" },
          tokens: usage(10, 5),
        }),
        session("s2", 2025, {
          model: { id: "test-model", providerID: "opencode" },
          cost: 0.25,
          tokens: usage(1000, 2000),
        }),
        session("s3", 2025),
      ],
      messages: [
        message("m1", "s1", 2025, {
          providerID: "test",
          modelID: "test-model",
          tokens: usage(100, 50),
        }),
      ],
    });

    const stats = await calculateStats(2025, data);

    // s1 comes from its message, s2 from its session row, s3 has nothing.
    expect(stats.totalInputTokens).toBe(1100);
    expect(stats.totalOutputTokens).toBe(2050);
    expect(stats.zenCost).toBe(0.25);
    expect(stats.topModels.find((model) => model.id === "test-model")?.count).toBe(2);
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
    expect(stats.zenCost).toBe(0);
    expect(stats.estimatedCost).toBe(0);
    expect(Number.isNaN(stats.totalTokens)).toBe(false);
  });

  test("counts assistant messages for model and provider aggregation only", async () => {
    const data = collected({
      sessions: [session("s1", 2025)],
      messages: [
        message("m1", "s1", 2025, { modelID: "test-model", providerID: "test" }),
        message("m2", "s1", 2025, { role: "user", modelID: "test-model", providerID: "test" }),
      ],
    });

    const stats = await calculateStats(2025, data);

    expect(stats.topModels[0]).toMatchObject({ id: "test-model", count: 1 });
    expect(stats.topProviders[0]).toMatchObject({ id: "test", count: 1 });
  });
});
