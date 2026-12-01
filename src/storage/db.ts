// Reader for OpenCode's SQLite databases.
//
// v2 installations store sessions in `session_v2` and messages in
// `session_message`. Databases that were upgraded from v1 also keep the legacy
// `session` / `message` tables, but the official statistics command ignores
// them once `session_message` exists: reading both would count upgraded rows
// twice or include rows the current release no longer sees.
//
// Recorded compaction usage lives in the `event` table. Only
// `session.usage.recorded.1` events with `source = "compaction"` are part of
// the official totals; title and generate events are not.

import { Database } from "bun:sqlite";
import type {
  MessageData,
  ProjectData,
  RawStore,
  SessionData,
  SessionModel,
  ToolCallData,
  TokenCounts,
  UsageEvent,
} from "../types";
import { errorMessage } from "./io";

type Row = Record<string, unknown>;

const USER_FACING_TYPES = new Set(["user", "assistant"]);
const COMPACTION_USAGE_TYPE = "session.usage.recorded.1";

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
  const variant = text(model.variant);
  return id && providerID ? { id, providerID, variant } : undefined;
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
    forkSessionID: text(row.fork_session_id) ?? text(row.forkSessionID),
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
    variant: model?.variant,
    mode: text(data.mode),
    agent: text(data.agent),
    cost: number(data.cost),
    tokens: readTokens(data.tokens),
    finish: text(data.finish),
  };
}

function toolCallFromRow(row: Row): ToolCallData | null {
  const data = asRecord(parseJson(row.data));
  if (!data) return null;
  if (text(data.type) !== "tool") return null;

  const sessionID = text(row.session_id) ?? text(row.sessionID) ?? text(data.sessionID);
  const name = text(data.name) ?? text(data.tool) ?? text(data.toolName);
  const created = number(row.time_created) ?? number(asRecord(data.time)?.created);
  if (!sessionID || !name || created === undefined) return null;

  const state = asRecord(data.state) ?? {};
  const status = text(state.status);
  return {
    id: text(row.id) ?? text(data.id) ?? text(data.callID) ?? text(row.call_id),
    sessionID,
    messageID: text(row.message_id) ?? text(row.messageID) ?? text(data.messageID),
    name,
    // Unknown stays unknown: a missing status is not a success.
    status: status === "completed" ? "success" : status === "error" ? "error" : "unknown",
    time: created,
  };
}

function usageEventFromRow(row: Row): UsageEvent | null {
  const data = asRecord(parseJson(row.data));
  if (!data) return null;
  const source = text(data.source);
  const created = number(row.created);
  if (!source || created === undefined) return null;
  const cost = number(data.cost) ?? 0;
  const tokens = readTokens(data.tokens);
  if (cost === 0 && !tokens) return null;
  return {
    sessionID: text(row.aggregate_id) ?? text(row.sessionID),
    source,
    cost,
    tokens: tokens ?? {
      input: 0,
      output: 0,
      reasoning: 0,
      cache: { read: 0, write: 0 },
    },
    time: created,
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

/** Prepared-statement iterator: lets progress follow rows without a COUNT(*). */
function iterate(db: Database, sql: string, params: Array<string | number>): Iterable<Row> {
  return db.query(sql).iterate(...params) as Iterable<Row>;
}

export interface DatabaseProgress {
  sessions: number;
  messages: number;
  tools?: number;
}

export interface DatabaseReadOptions {
  includeTools?: boolean;
}

function yearBounds(year?: number): [number, number] | null {
  if (year === undefined) return null;
  return [new Date(year, 0, 1).getTime(), new Date(year + 1, 0, 1).getTime()];
}

export async function readDatabase(
  dbPath: string,
  year?: number,
  onProgress?: (progress: DatabaseProgress) => void,
  options: DatabaseReadOptions = {}
): Promise<RawStore> {
  const store: RawStore = {
    sessions: [],
    messages: [],
    projects: [],
    usageEvents: [],
    ignoredEvents: 0,
    notes: [],
    toolCalls: [],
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
    onProgress?.({ sessions: store.sessions.length, messages: 0 });

    const bounds = yearBounds(year);
    const messages = new Map<string, MessageData>();
    let skipped = 0;
    let processed = 0;

    if (tables.has("session_message")) {
      const sql = bounds
        ? "select * from session_message where type in ('user', 'assistant') and time_created >= ? and time_created < ?"
        : "select * from session_message where type in ('user', 'assistant')";
      for (const row of iterate(db, sql, bounds ?? [])) {
        const message = messageFromRow(row);
        if (message) messages.set(message.id, message);
        else skipped++;
        processed++;
        if (processed % 500 === 0) {
          onProgress?.({ sessions: store.sessions.length, messages: processed });
        }
      }

      const countSql = bounds
        ? "select count(*) as count from session_message where type not in ('user', 'assistant') and time_created >= ? and time_created < ?"
        : "select count(*) as count from session_message where type not in ('user', 'assistant')";
      const ignored = query(db, countSql, bounds ?? [])[0]?.count;
      store.ignoredEvents = number(ignored) ?? 0;

      if (tables.has("message")) {
        const legacyCount = query(db, "select count(*) as count from message", [])[0]?.count;
        if ((number(legacyCount) ?? 0) > 0) {
          store.notes.push("Ignored legacy message table; session_message is present");
        }
      }
    } else if (tables.has("message")) {
      const sql = bounds
        ? "select * from message where time_created >= ? and time_created < ?"
        : "select * from message";
      for (const row of iterate(db, sql, bounds ?? [])) {
        processed++;
        const message = messageFromRow(row);
        if (!message) {
          skipped++;
        } else if (!USER_FACING_TYPES.has(message.role)) {
          store.ignoredEvents++;
        } else if (!messages.has(message.id)) {
          messages.set(message.id, message);
        }
        if (processed % 500 === 0) {
          onProgress?.({ sessions: store.sessions.length, messages: processed });
        }
      }
    }

    store.messages = [...messages.values()];
    onProgress?.({ sessions: store.sessions.length, messages: processed });
    if (skipped > 0) {
      store.notes.push(`Skipped ${skipped} malformed message record(s) in database`);
    }

    // Tool parts are the only extra read `--more` performs. Normal mode never
    // reaches this branch, so its query set stays exactly as before.
    if (options.includeTools) {
      const tools = new Map<string, ToolCallData>();
      const table = tables.has("session_part")
        ? "session_part"
        : tables.has("part")
          ? "part"
          : null;
      if (table) {
        const filter = table === "part" ? "json_extract(data, '$.type') = 'tool'" : "type = 'tool'";
        const sql = bounds
          ? `select * from ${table} where ${filter} and time_created >= ? and time_created < ?`
          : `select * from ${table} where ${filter}`;
        try {
          for (const row of iterate(db, sql, bounds ?? [])) {
            const tool = toolCallFromRow(row);
            if (!tool) continue;
            const key = `${tool.sessionID}|${tool.id ?? `${tool.name}|${tool.time}`}`;
            if (!tools.has(key)) tools.set(key, tool);
          }
        } catch (error) {
          // A store with an unexpected part schema must not lose the rest of
          // the read; deep analytics simply runs without tool data.
          store.notes.push(`Could not read tool parts from ${table}: ${errorMessage(error)}`);
        }
      }
      store.toolCalls = [...tools.values()];
      onProgress?.({
        sessions: store.sessions.length,
        messages: processed,
        tools: store.toolCalls.length,
      });
    }

    if (tables.has("event")) {
      const sql = bounds
        ? "select aggregate_id, type, data, created from event where type = ? and json_extract(data, '$.source') = 'compaction' and created >= ? and created < ?"
        : "select aggregate_id, type, data, created from event where type = ? and json_extract(data, '$.source') = 'compaction'";
      const params = bounds ? [COMPACTION_USAGE_TYPE, bounds[0], bounds[1]] : [COMPACTION_USAGE_TYPE];
      for (const row of query(db, sql, params)) {
        const event = usageEventFromRow(row);
        if (event) store.usageEvents.push(event);
      }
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
