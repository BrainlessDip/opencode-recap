// Test fixtures. Everything is created under the OS temp directory; no test
// ever reads or writes the developer's real OpenCode data.

import { Database } from "bun:sqlite";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { TokenCounts } from "../src/types";

export function tempDir(prefix = "oc-recap-test-"): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value));
}

export function timestamp(year: number, month = 0, day = 1, hour = 12): number {
  return new Date(year, month, day, hour).getTime();
}

export function tokens(
  input: number,
  output: number,
  cacheRead = 0,
  cacheWrite = 0,
  reasoning = 0
): TokenCounts {
  return {
    input,
    output,
    reasoning,
    cache: { read: cacheRead, write: cacheWrite },
  };
}

export interface SessionFixture {
  id: string;
  created: number;
  projectID?: string;
  parentID?: string;
  forkSessionID?: string;
  title?: string;
  model?: { id: string; providerID: string; variant?: string };
  cost?: number;
  tokens?: TokenCounts;
}

export interface MessageFixture {
  id: string;
  sessionID: string;
  created: number;
  role?: string;
  modelID?: string;
  providerID?: string;
  variant?: string;
  cost?: number;
  tokens?: TokenCounts;
}

export interface ProjectFixture {
  id: string;
  worktree?: string;
  created?: number;
}

export interface ToolCallFixture {
  id: string;
  sessionID: string;
  messageID?: string;
  name: string;
  created: number;
  /** Raw OpenCode state status; mapped to success/error/unknown by the reader. */
  status?: string;
}

export interface DatabaseFixture {
  v2?: boolean;
  legacy?: boolean;
  sessions?: SessionFixture[];
  messages?: MessageFixture[];
  legacySessions?: SessionFixture[];
  legacyMessages?: MessageFixture[];
  projects?: ProjectFixture[];
  ignoredTypes?: string[];
  usageEvents?: UsageEventFixture[];
  tools?: ToolCallFixture[];
  migrationId?: string;
}

export interface UsageEventFixture {
  sessionID: string;
  source?: string;
  created: number;
  cost?: number;
  tokens?: TokenCounts;
}

const SESSION_COLUMNS = `
  id text primary key,
  project_id text,
  parent_id text,
  fork_session_id text,
  slug text,
  directory text,
  title text,
  version text,
  agent text,
  model text,
  cost real,
  tokens_input integer,
  tokens_output integer,
  tokens_reasoning integer,
  tokens_cache_read integer,
  tokens_cache_write integer,
  summary_additions integer,
  summary_deletions integer,
  summary_files integer,
  time_created integer,
  time_updated integer
`;

export function createDatabase(path: string, fixture: DatabaseFixture = {}): string {
  const db = new Database(path, { create: true });

  if (fixture.v2 !== false) {
    db.run(`create table if not exists session_v2 (${SESSION_COLUMNS})`);
    db.run(
      `create table if not exists session_message (
        id text primary key,
        session_id text,
        type text,
        seq integer,
        time_created integer,
        time_updated integer,
        data text
      )`
    );
  }

  if (fixture.legacy !== false) {
    db.run(`create table if not exists session (${SESSION_COLUMNS})`);
    db.run(
      `create table if not exists message (
        id text primary key,
        session_id text,
        time_created integer,
        time_updated integer,
        data text
      )`
    );
  }

  db.run(
    `create table if not exists project (
      id text primary key,
      worktree text,
      vcs text,
      vcs_dir text,
      time_created integer,
      time_updated integer,
      time_initialized integer
    )`
  );

  if (fixture.v2 !== false) {
    db.run(
      `create table if not exists session_part (
        id text primary key,
        session_id text,
        message_id text,
        type text,
        time_created integer,
        data text
      )`
    );
  }

  if (fixture.legacy !== false) {
    db.run(
      `create table if not exists part (
        id text primary key,
        session_id text,
        message_id text,
        time_created integer,
        data text
      )`
    );
  }

  db.run(
    `create table if not exists event (
      id text primary key,
      aggregate_id text,
      seq integer,
      type text,
      data text,
      created integer
    )`
  );

  if (fixture.migrationId) {
    db.run(
      `create table if not exists migration (id text primary key, time_completed integer not null)`
    );
    db.run(
      `insert into migration (id, time_completed) values (?, ?)`,
      fixture.migrationId,
      timestamp(2025)
    );
  }

  const sessionTable = fixture.v2 === false ? "session" : "session_v2";
  for (const session of fixture.sessions ?? []) {
    db.run(
      `insert into ${sessionTable}
        (id, project_id, parent_id, fork_session_id, directory, title, version, model, cost,
         tokens_input, tokens_output, tokens_reasoning, tokens_cache_read, tokens_cache_write,
         summary_additions, summary_deletions, summary_files, time_created, time_updated)
       values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 2, 3, ?, ?)`,
      session.id,
      session.projectID ?? "project-1",
      session.parentID ?? null,
      session.forkSessionID ?? null,
      `/work/${session.projectID ?? "project-1"}`,
      session.title ?? `Session ${session.id}`,
      "2.4.2",
      session.model ? JSON.stringify(session.model) : null,
      session.cost ?? null,
      session.tokens?.input ?? null,
      session.tokens?.output ?? null,
      session.tokens?.reasoning ?? null,
      session.tokens?.cache.read ?? null,
      session.tokens?.cache.write ?? null,
      session.created,
      session.created + 1000
    );
  }

  for (const message of fixture.messages ?? []) {
    db.run(
      `insert into ${sessionTable === "session" ? "message" : "session_message"}
        (id, session_id, type, time_created, time_updated, data)
       values (?, ?, ?, ?, ?, ?)`,
      message.id,
      message.sessionID,
      message.role ?? "assistant",
      message.created,
      message.created + 10,
      JSON.stringify({
        role: message.role ?? "assistant",
        model: { id: message.modelID, providerID: message.providerID, variant: message.variant },
        cost: message.cost,
        tokens: message.tokens,
        finish: "stop",
      })
    );
  }

  for (const tool of fixture.tools ?? []) {
    if (fixture.v2 !== false) {
      db.run(
        `insert into session_part (id, session_id, message_id, type, time_created, data)
         values (?, ?, ?, 'tool', ?, ?)`,
        tool.id,
        tool.sessionID,
        tool.messageID ?? null,
        tool.created,
        JSON.stringify({
          type: "tool",
          name: tool.name,
          state: { status: tool.status ?? "completed" },
          time: { created: tool.created },
        })
      );
    }
    if (fixture.legacy !== false) {
      db.run(
        `insert into part (id, session_id, message_id, time_created, data)
         values (?, ?, ?, ?, ?)`,
        tool.id,
        tool.sessionID,
        tool.messageID ?? null,
        tool.created,
        JSON.stringify({
          type: "tool",
          sessionID: tool.sessionID,
          messageID: tool.messageID,
          tool: tool.name,
          callID: tool.id,
          state: { status: tool.status ?? "completed" },
          time: { created: tool.created },
        })
      );
    }
  }

  for (const type of fixture.ignoredTypes ?? []) {
    db.run(
      `insert into session_message (id, session_id, type, time_created, data)
       values (?, 'session-1', ?, ?, '{}')`,
      `ignored-${type}`,
      type,
      timestamp(2025)
    );
  }

  for (const session of fixture.legacySessions ?? []) {
    db.run(
      `insert into session
        (id, project_id, directory, title, version, model, cost,
         tokens_input, tokens_output, time_created, time_updated)
       values (?, ?, ?, ?, '1.0.150', ?, ?, ?, ?, ?, ?)`,
      session.id,
      session.projectID ?? "project-1",
      `/work/${session.projectID ?? "project-1"}`,
      session.title ?? `Legacy ${session.id}`,
      session.model ? JSON.stringify(session.model) : null,
      session.cost ?? null,
      session.tokens?.input ?? null,
      session.tokens?.output ?? null,
      session.created,
      session.created + 1000
    );
  }

  for (const message of fixture.legacyMessages ?? []) {
    db.run(
      `insert into message (id, session_id, time_created, time_updated, data)
       values (?, ?, ?, ?, ?)`,
      message.id,
      message.sessionID,
      message.created,
      message.created + 10,
      JSON.stringify({
        role: message.role ?? "assistant",
        model: { id: message.modelID, providerID: message.providerID, variant: message.variant },
        modelID: message.modelID,
        providerID: message.providerID,
        cost: message.cost,
        tokens: message.tokens,
        time: { created: message.created },
        finish: "stop",
      })
    );
  }

  (fixture.usageEvents ?? []).forEach((event, index) => {
    db.run(
      `insert into event (id, aggregate_id, seq, type, data, created)
       values (?, ?, ?, 'session.usage.recorded.1', ?, ?)`,
      `event-${index}`,
      event.sessionID,
      index,
      JSON.stringify({
        source: event.source ?? "compaction",
        cost: event.cost ?? 0,
        tokens: event.tokens ?? tokens(0, 0),
      }),
      event.created
    );
  });

  for (const project of fixture.projects ?? []) {
    db.run(
      `insert into project (id, worktree, vcs, vcs_dir, time_created, time_updated)
       values (?, ?, 'git', ?, ?, ?)`,
      project.id,
      project.worktree ?? `/work/${project.id}`,
      `/work/${project.id}`,
      project.created ?? timestamp(2024),
      project.created ?? timestamp(2024)
    );
  }

  db.close();
  return path;
}

export interface FilesFixture {
  sessions?: SessionFixture[];
  messages?: MessageFixture[];
  projects?: ProjectFixture[];
  tools?: ToolCallFixture[];
  nested?: boolean;
  malformed?: boolean;
}

/** Creates `<storage>/session|message|project` in the v1 JSON layout. */
export function createV1Storage(storagePath: string, fixture: FilesFixture = {}): string {
  for (const name of ["session", "message", "project"]) {
    mkdirSync(join(storagePath, name), { recursive: true });
  }

  for (const session of fixture.sessions ?? []) {
    const file = fixture.nested === false
      ? join(storagePath, "session", `${session.id}.json`)
      : join(storagePath, "session", session.projectID ?? "project-1", `${session.id}.json`);
    writeJson(file, {
      id: session.id,
      projectID: session.projectID ?? "project-1",
      parentID: session.parentID,
      forkSessionID: session.forkSessionID,
      directory: `/work/${session.projectID ?? "project-1"}`,
      title: session.title ?? `Session ${session.id}`,
      version: "1.0.150",
      model: session.model,
      cost: session.cost,
      tokens: session.tokens,
      time: { created: session.created, updated: session.created + 1000 },
      summary: { additions: 1, deletions: 2, files: 3 },
    });
  }

  for (const message of fixture.messages ?? []) {
    writeJson(join(storagePath, "message", message.sessionID, `${message.id}.json`), {
      id: message.id,
      role: message.role ?? "assistant",
      model: { id: message.modelID, providerID: message.providerID, variant: message.variant },
      modelID: message.modelID,
      providerID: message.providerID,
      variant: message.variant,
      cost: message.cost,
      tokens: message.tokens,
      time: { created: message.created, completed: message.created + 10 },
      finish: "stop",
    });
  }

  for (const project of fixture.projects ?? []) {
    writeJson(join(storagePath, "project", `${project.id}.json`), {
      id: project.id,
      worktree: project.worktree ?? `/work/${project.id}`,
      vcs: "git",
      time: { created: project.created ?? timestamp(2024), updated: timestamp(2024) },
    });
  }

  for (const tool of fixture.tools ?? []) {
    writeJson(join(storagePath, "part", tool.messageID ?? tool.sessionID, `${tool.id}.json`), {
      id: tool.id,
      sessionID: tool.sessionID,
      messageID: tool.messageID,
      type: "tool",
      tool: tool.name,
      callID: tool.id,
      state: { status: tool.status ?? "completed" },
      time: { created: tool.created },
    });
  }

  if (fixture.malformed) {
    writeJson(join(storagePath, "session", "project-1", "broken.json"), "{not json");
  }

  return storagePath;
}

export function envFor(dataDir: string): {
  platform: NodeJS.Platform;
  homedir: string;
  env: Record<string, string | undefined>;
} {
  return {
    platform: process.platform,
    homedir: join(dataDir, "home"),
    env: { XDG_DATA_HOME: dirname(dataDir) },
  };
}
