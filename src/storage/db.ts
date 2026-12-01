// Reader for OpenCode's SQLite databases.
//
// v2 installations store sessions in `session_v2` and messages in
// `session_message`. Databases that were upgraded from v1 also keep the legacy
// `session` / `message` tables. Both are read and merged by message id, with v2
// winning, so an upgraded installation is never counted twice.

import { Database } from "bun:sqlite";
import type {
  MessageData,
  ProjectData,
  RawStore,
  SessionData,
  SessionModel,
  TokenCounts,
} from "../types";
import { errorMessage } from "./io";

type Row = Record<string, unknown>;

const USER_FACING_TYPES = new Set(["user", "assistant"]);

function asRecord(value: unknown): Row | null {
  return value && typeof value === "object" ? (value as Row) : null;
}

function parseJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function text(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function number(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function readTokens(value: unknown): TokenCounts | undefined {
  const tokens = asRecord(value);
  if (!tokens) return undefined;
  const cache = asRecord(tokens.cache) ?? {};
  const result: TokenCounts = {
    input: number(tokens.input) ?? 0,
    output: number(tokens.output) ?? 0,
    reasoning: number(tokens.reasoning) ?? 0,
    cache: {
      read: number(cache.read) ?? 0,
      write: number(cache.write) ?? 0,
    },
  };
  const total =
    result.input +
    result.output +
    result.reasoning +
    result.cache.read +
    result.cache.write;
  return total > 0 ? result : undefined;
}

function readSessionTokens(row: Row): TokenCounts | undefined {
  return readTokens({
    input: row.tokens_input,
    output: row.tokens_output,
    reasoning: row.tokens_reasoning,
    cache: { read: row.tokens_cache_read, write: row.tokens_cache_write },
  });
}

function readModel(value: unknown): SessionModel | undefined {
  const model = asRecord(parseJson(value));
  if (!model) return undefined;
  const id = text(model.id) ?? text(model.modelID);
  const providerID = text(model.providerID);
  return id && providerID ? { id, providerID } : undefined;
}

function readMessageModel(data: Row): SessionModel | undefined {
  return readModel(data.model) ?? readModel({
    id: data.modelID,
    providerID: data.providerID,
  });
}

function sessionFromRow(row: Row): SessionData | null {
  const id = text(row.id);
  const created = number(row.time_created);
  if (!id || created === undefined) return null;

  const additions = number(row.summary_additions);
  const deletions = number(row.summary_deletions);
  const files = number(row.summary_files);
  const summary =
    additions !== undefined || deletions !== undefined || files !== undefined
      ? {
          additions: additions ?? 0,
          deletions: deletions ?? 0,
          files: files ?? 0,
        }
      : undefined;

  return {
    id,
    version: text(row.version) ?? "",
    projectID: text(row.project_id) ?? text(row.projectID) ?? "",
    directory: text(row.directory) ?? "",
    title: text(row.title) ?? "",
    parentID: text(row.parent_id) ?? text(row.parentID),
    model: readModel(row.model),
    time: {
      created,
      updated: number(row.time_updated) ?? created,
    },
    summary,
    cost: number(row.cost),
    tokens: readSessionTokens(row),
  };
}

function messageFromRow(row: Row): MessageData | null {
  const id = text(row.id);
  const sessionID = text(row.session_id) ?? text(row.sessionID);
  const data = asRecord(parseJson(row.data)) ?? {};
  const role =
    text(row.type) ??
    text(row.role) ??
    text(data.role);

  if (!id || !sessionID || !role) return null;

  const created = number(row.time_created) ?? number(asRecord(data.time)?.created);
  if (created === undefined) return null;

  const model = readMessageModel(data);

  return {
    id,
    sessionID,
    role: role as MessageData["role"],
    time: {
      created,
      completed: number(asRecord(data.time)?.completed),
    },
    parentID: text(data.parentID),
    modelID: model?.id ?? text(data.modelID),
    providerID: model?.providerID ?? text(data.providerID),
    mode: text(data.mode),
    agent: text(data.agent),
    cost: number(data.cost),
    tokens: readTokens(data.tokens),
    finish: text(data.finish),
  };
}

function projectFromRow(row: Row): ProjectData | null {
  const id = text(row.id);
  if (!id) return null;
  const created = number(row.time_created) ?? 0;
  return {
    id,
    worktree: text(row.worktree) ?? "",
    vcsDir: text(row.vcs_dir) ?? text(row.vcsDir) ?? "",
    vcs: text(row.vcs) ?? "",
    time: {
      created,
      updated: number(row.time_updated) ?? created,
      initialized: number(row.time_initialized),
    },
  };
}

function query(db: Database, sql: string, params: Array<string | number>): Row[] {
  return db.query(sql).all(...params) as Row[];
}

function yearBounds(year?: number): [number, number] | null {
  if (year === undefined) return null;
  return [new Date(year, 0, 1).getTime(), new Date(year + 1, 0, 1).getTime()];
}

export async function readDatabase(dbPath: string, year?: number): Promise<RawStore> {
  const store: RawStore = {
    sessions: [],
    messages: [],
    projects: [],
    ignoredEvents: 0,
    notes: [],
  };

  let db: Database;
  try {
    db = new Database(dbPath, { readonly: true });
  } catch (error) {
    store.notes.push(`Could not open ${dbPath}: ${errorMessage(error)}`);
    return store;
  }

  try {
    const tables = new Set(
      query(db, "select name from sqlite_master where type = 'table'", []).map(
        (row) => String(row.name)
      )
    );

    const sessions = new Map<string, SessionData>();
    if (tables.has("session_v2")) {
      for (const row of query(db, "select * from session_v2", [])) {
        const session = sessionFromRow(row);
        if (session) sessions.set(session.id, session);
      }
    }
    if (tables.has("session")) {
      for (const row of query(db, "select * from session", [])) {
        const session = sessionFromRow(row);
        if (session && !sessions.has(session.id)) sessions.set(session.id, session);
      }
    }
    store.sessions = [...sessions.values()];

    const bounds = yearBounds(year);
    const messages = new Map<string, MessageData>();
    let skipped = 0;

    if (tables.has("session_message")) {
      const sql = bounds
        ? "select * from session_message where type in ('user', 'assistant') and time_created >= ? and time_created < ?"
        : "select * from session_message where type in ('user', 'assistant')";
      for (const row of query(db, sql, bounds ?? [])) {
        const message = messageFromRow(row);
        if (message) messages.set(message.id, message);
        else skipped++;
      }

      const countSql = bounds
        ? "select count(*) as count from session_message where type not in ('user', 'assistant') and time_created >= ? and time_created < ?"
        : "select count(*) as count from session_message where type not in ('user', 'assistant')";
      const ignored = query(db, countSql, bounds ?? [])[0]?.count;
      store.ignoredEvents = number(ignored) ?? 0;
    }

    if (tables.has("message")) {
      const sql = bounds
        ? "select * from message where time_created >= ? and time_created < ?"
        : "select * from message";
      for (const row of query(db, sql, bounds ?? [])) {
        const message = messageFromRow(row);
        if (!message) {
          skipped++;
          continue;
        }
        if (!USER_FACING_TYPES.has(message.role)) {
          if (!tables.has("session_message")) store.ignoredEvents++;
          continue;
        }
        if (!messages.has(message.id)) messages.set(message.id, message);
      }
    }

    store.messages = [...messages.values()];
    if (skipped > 0) {
      store.notes.push(`Skipped ${skipped} malformed message record(s) in database`);
    }

    if (tables.has("project")) {
      const projects = new Map<string, ProjectData>();
      for (const row of query(db, "select * from project", [])) {
        const project = projectFromRow(row);
        if (project) projects.set(project.id, project);
      }
      store.projects = [...projects.values()];
    }
  } catch (error) {
    store.notes.push(`Could not read ${dbPath}: ${errorMessage(error)}`);
  } finally {
    db.close();
  }

  return store;
}
