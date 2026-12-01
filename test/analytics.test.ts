import { describe, expect, test } from "bun:test";
import { analyzeDeep } from "../src/analytics/analytics";
import { computeStats } from "../src/stats";
import type {
  CollectedData,
  MessageData,
  ProjectData,
  SessionData,
  StorageDiagnostics,
  ToolCallData,
} from "../src/types";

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

function session(id: string, extra: Partial<SessionData> = {}): SessionData {
  const created = new Date(2025, 3, 2, 12).getTime();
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
  extra: Partial<MessageData> = {}
): MessageData {
  return {
    id,
    sessionID,
    role: "assistant",
    time: { created: new Date(2025, 3, 2, 12).getTime() },
    ...extra,
  };
}

function project(id: string, created = new Date(2024, 0, 1).getTime()): ProjectData {
  return {
    id,
    worktree: `/work/${id}`,
    vcsDir: `/work/${id}`,
    vcs: "git",
    time: { created, updated: created },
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

function analyze(data: CollectedData, year = 2025) {
  const stats = computeStats(year, data);
  return analyzeDeep(year, stats, data);
}

function steps(count: number, at: Date, sessionID = "s1"): MessageData[] {
  return Array.from({ length: count }, (_, index) =>
    message(`m${index}`, sessionID, {
      time: { created: at.getTime() + index },
      modelID: "model-1",
      providerID: "provider-1",
    })
  );
}

describe("developer DNA", () => {
  test("detects a night owl", () => {
    const report = analyze(
      collected({ sessions: [session("s1")], messages: steps(20, new Date(2025, 3, 2, 23)) })
    );

    expect(report.dna.map((trait) => trait.name)).toContain("Night Owl");
  });

  test("detects an early bird", () => {
    const report = analyze(
      collected({ sessions: [session("s1")], messages: steps(20, new Date(2025, 3, 2, 6)) })
    );

    expect(report.dna.map((trait) => trait.name)).toContain("Early Bird");
  });

  test("detects a specialist on one model", () => {
    const report = analyze(
      collected({ sessions: [session("s1")], messages: steps(20, new Date(2025, 3, 2, 12)) })
    );

    const names = report.dna.map((trait) => trait.name);
    expect(names).toContain("Specialist");
    expect(names).not.toContain("Experimenter");
    expect(report.models.favorite?.share).toBe(1);
  });

  test("detects an experimenter across four models", () => {
    const messages = Array.from({ length: 20 }, (_, index) =>
      message(`m${index}`, "s1", {
        time: { created: new Date(2025, 3, 2, 12).getTime() + index },
        modelID: `model-${index % 4}`,
        providerID: "provider-1",
      })
    );
    const report = analyze(collected({ sessions: [session("s1")], messages }));

    const names = report.dna.map((trait) => trait.name);
    expect(names).toContain("Experimenter");
    expect(names).not.toContain("Specialist");
    expect(report.models.switches).toBe(19);
  });

  test("detects marathon sessions and tool explorers", () => {
    const sessions: SessionData[] = [];
    const messages: MessageData[] = [];
    for (let index = 0; index < 5; index++) {
      const id = `s${index}`;
      sessions.push(session(id));
      const start = new Date(2025, 3, 2, 10).getTime();
      messages.push(
        message(`${id}-a`, id, { time: { created: start } }),
        message(`${id}-b`, id, { time: { created: start + 130 * 60000 } })
      );
    }
    const tools: ToolCallData[] = Array.from({ length: 30 }, (_, index) => ({
      id: `t${index}`,
      sessionID: "s0",
      name: ["read", "edit", "bash", "grep", "glob", "write", "patch", "webfetch"][index % 8]!,
      status: "success",
      time: new Date(2025, 3, 2, 12).getTime(),
    }));

    const report = analyze(collected({ sessions, messages, toolCalls: tools }));
    const names = report.dna.map((trait) => trait.name);

    expect(names).toContain("Marathon Coder");
    expect(names).toContain("Tool Explorer");
  });

  test("detects multiple active projects", () => {
    const projects = [project("p1"), project("p2"), project("p3")];
    const sessions = [session("s1", { projectID: "p1" }), session("s2", { projectID: "p2" }), session("s3", { projectID: "p3" })];
    const messages: MessageData[] = [];
    for (const id of ["s1", "s2", "s3"]) {
      for (let index = 0; index < 5; index++) {
        messages.push(message(`${id}-${index}`, id));
      }
    }

    const report = analyze(collected({ projects, sessions, messages }));

    expect(report.projects.meaningful).toBe(3);
    expect(report.dna.map((trait) => trait.name)).toContain("Multi-Project");
  });

  test("stays neutral when samples are too small", () => {
    const report = analyze(collected({ sessions: [session("s1")], messages: steps(3, new Date(2025, 3, 2, 23)) }));

    expect(report.dna).toEqual([]);
  });
});

describe("activity and schedule", () => {
  test("reports weekday and month distributions without inventing growth", () => {
    const report = analyze(
      collected({ sessions: [session("s1")], messages: steps(20, new Date(2025, 0, 6, 9)) })
    );

    expect(report.activity.busyWeekday.name).toBe("Monday");
    expect(report.activity.monthlyGrowth).toBeNull();
    expect(report.activity.activeDays).toBe(1);
  });

  test("computes growth against a previous month with activity", () => {
    const messages = [
      ...steps(5, new Date(2025, 0, 6, 9), "s1"),
      ...steps(10, new Date(2025, 1, 6, 9), "s2"),
    ];
    const report = analyze(collected({ sessions: [session("s1"), session("s2")], messages }));

    expect(report.activity.monthlyGrowth?.month).toBe("February");
    expect(report.activity.monthlyGrowth?.percent).toBeCloseTo(100, 5);
  });

  test("only claims weekend share with enough samples on both sides", () => {
    const small = analyze(collected({ sessions: [session("s1")], messages: steps(5, new Date(2025, 5, 7, 12)) }));
    expect(small.schedule.weekendShare).toBeNull();

    const weekend = steps(10, new Date(2025, 5, 7, 12), "s1");
    const weekday = steps(10, new Date(2025, 5, 9, 12), "s1");
    const report = analyze(collected({ sessions: [session("s1")], messages: [...weekend, ...weekday] }));

    expect(report.schedule.weekendShare).toBeCloseTo(0.5, 5);
  });

  test("skips copied fork messages", () => {
    const created = new Date(2025, 5, 1).getTime();
    const report = analyze(
      collected({
        sessions: [session("s1", { forkSessionID: "source", time: { created, updated: created } })],
        messages: [
          message("copied", "s1", { time: { created: new Date(2025, 3, 2, 23).getTime() } }),
          message("fresh", "s1", { time: { created: new Date(2025, 5, 2, 12).getTime() } }),
        ],
      })
    );

    expect(report.schedule.sample).toBe(1);
  });
});

describe("sessions", () => {
  test("measures durations from observed messages only", () => {
    const start = new Date(2025, 3, 2, 10).getTime();
    const report = analyze(
      collected({
        sessions: [session("s1")],
        messages: [
          message("a", "s1", { time: { created: start } }),
          message("b", "s1", { role: "user", time: { created: start + 30 * 60000 } }),
        ],
      })
    );

    expect(report.sessions.measured).toBe(1);
    expect(report.sessions.medianMinutes).toBe(30);
    expect(report.sessions.categories.find((category) => category.label === "15–59m")?.count).toBe(1);
  });

  test("omits durations for single-message sessions", () => {
    const report = analyze(collected({ sessions: [session("s1")], messages: [message("a", "s1")] }));

    expect(report.sessions.measured).toBe(0);
    expect(report.sessions.medianMinutes).toBeNull();
    expect(report.sessions.longestMinutes).toBeNull();
  });
});

describe("tokens and tools", () => {
  test("reuses verified totals and cache percentage", () => {
    const report = analyze(
      collected({
        sessions: [session("s1")],
        messages: [
          message("a", "s1", {
            tokens: { input: 100, output: 50, reasoning: 0, cache: { read: 100, write: 0 } },
            modelID: "model-1",
            providerID: "provider-1",
            cost: 1,
          }),
        ],
      })
    );

    expect(report.tokens.totalTokens).toBe(250);
    expect(report.tokens.cachedInputPercent).toBeCloseTo(50, 5);
    expect(report.tokens.priciestModel?.cost).toBe(1);
  });

  test("excludes unknown statuses from the success rate and requires 10 calls", () => {
    const tools: ToolCallData[] = [
      ...Array.from({ length: 9 }, (_, index) => ({
        id: `ok${index}`,
        sessionID: "s1",
        name: "read",
        status: "success" as const,
        time: new Date(2025, 3, 2).getTime(),
      })),
      { id: "bad", sessionID: "s1", name: "read", status: "error", time: new Date(2025, 3, 2).getTime() },
      { id: "unknown", sessionID: "s1", name: "bash", status: "unknown", time: new Date(2025, 3, 2).getTime() },
    ];

    const report = analyze(collected({ sessions: [session("s1")], messages: [message("a", "s1")], toolCalls: tools }));

    expect(report.tools?.successRate).toBeCloseTo(9 / 10, 5);
    expect(report.tools?.unknownCount).toBe(1);
    expect(report.tools?.reliable?.name).toBe("read");
    expect(report.tools?.unreliable).toBeNull();
  });

  test("omits the tools section when no tool parts were collected", () => {
    const report = analyze(collected({ sessions: [session("s1")], messages: [message("a", "s1")] }));

    expect(report.tools).toBeNull();
  });
});
