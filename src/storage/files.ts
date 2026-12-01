// Reader for the legacy v1 JSON storage tree:
//   <dataDir>/storage/session/<projectID>/<sessionID>.json
//   <dataDir>/storage/message/<sessionID>/<messageID>.json
//   <dataDir>/storage/project/<projectID>.json
// Nested and flat session layouts are both accepted; unreadable or truncated
// files are skipped without failing the rest of the collection.

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type {
  MessageData,
  ProjectData,
  RawStore,
  SessionData,
  TokenCounts,
} from "../types";
import { defaultStorageIo, errorCode, errorMessage, type StorageIo } from "./io";

type RecordValue = Record<string, unknown>;

function asRecord(value: unknown): RecordValue | null {
  return value && typeof value === "object" ? (value as RecordValue) : null;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function number(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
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

function sessionFromFile(value: unknown, fallbackId: string): SessionData | null {
  const raw = asRecord(value);
  if (!raw) return null;
  const id = text(raw.id) ?? fallbackId;
  const time = asRecord(raw.time);
  const created = number(time?.created);
  if (!id || created === undefined) return null;

  const summary = asRecord(raw.summary);
  const model = asRecord(raw.model);
  const modelID = text(model?.id) ?? text(raw.modelID);
  const providerID = text(model?.providerID) ?? text(raw.providerID);

  return {
    id,
    version: text(raw.version) ?? "",
    projectID: text(raw.projectID) ?? text(raw.project_id) ?? "",
    directory: text(raw.directory) ?? "",
    title: text(raw.title) ?? "",
    parentID: text(raw.parentID) ?? text(raw.parent_id),
    forkSessionID: text(raw.forkSessionID) ?? text(raw.fork_session_id),
    model: modelID && providerID ? { id: modelID, providerID, variant: text(model?.variant) } : undefined,
    time: { created, updated: number(time?.updated) ?? created },
    summary: summary
      ? {
          additions: number(summary.additions) ?? 0,
          deletions: number(summary.deletions) ?? 0,
          files: number(summary.files) ?? 0,
        }
      : undefined,
    cost: number(raw.cost),
    tokens: readTokens(raw.tokens),
  };
}

function messageFromFile(
  value: unknown,
  fallbackId: string,
  fallbackSessionID: string
): MessageData | null {
  const raw = asRecord(value);
  if (!raw) return null;
  const id = text(raw.id) ?? fallbackId;
  const sessionID = text(raw.sessionID) ?? fallbackSessionID;
  const role = text(raw.role);
  const time = asRecord(raw.time);
  const created = number(time?.created);
  if (!id || !sessionID || !role || created === undefined) return null;

  const model = asRecord(raw.model);
  const modelID = text(model?.id) ?? text(raw.modelID);
  const providerID = text(model?.providerID) ?? text(raw.providerID);

  return {
    id,
    sessionID,
    role: role as MessageData["role"],
    time: { created, completed: number(time?.completed) },
    parentID: text(raw.parentID),
    modelID,
    providerID,
    variant: text(model?.variant),
    mode: text(raw.mode),
    agent: text(raw.agent),
    cost: number(raw.cost),
    tokens: readTokens(raw.tokens),
    finish: text(raw.finish),
  };
}

function projectFromFile(value: unknown, fallbackId: string): ProjectData | null {
  const raw = asRecord(value);
  if (!raw) return null;
  const id = text(raw.id) ?? fallbackId;
  if (!id) return null;
  const time = asRecord(raw.time);
  const created = number(time?.created) ?? 0;
  return {
    id,
    worktree: text(raw.worktree) ?? "",
    vcsDir: text(raw.vcsDir) ?? text(raw.vcs_dir) ?? "",
    vcs: text(raw.vcs) ?? "",
    time: {
      created,
      updated: number(time?.updated) ?? created,
      initialized: number(time?.initialized),
    },
  };
}

async function readJson(path: string): Promise<unknown | null> {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return null;
  }
}

export async function readLegacyFiles(
  storagePath: string,
  year?: number,
  io: StorageIo = defaultStorageIo,
  onProgress?: (progress: { sessions: number; messages: number }) => void
): Promise<RawStore> {
  const store: RawStore = {
    sessions: [],
    messages: [],
    projects: [],
    usageEvents: [],
    ignoredEvents: 0,
    notes: [],
  };

  const sessions = new Map<string, SessionData>();
  const messages = new Map<string, MessageData>();
  const projects = new Map<string, ProjectData>();
  let malformed = 0;

  const describe = (error: unknown) => errorCode(error) ?? errorMessage(error);

  // Sessions: <session>/<project>/<file>.json or <session>/<file>.json
  const sessionRoot = join(storagePath, "session");
  try {
    for (const entry of await io.readdir(sessionRoot)) {
      const entryPath = join(sessionRoot, entry);
      const files: string[] = [];
      try {
        const info = await io.stat(entryPath);
        if (info.isDirectory()) {
          for (const nested of await io.readdir(entryPath)) {
            if (nested.toLowerCase().endsWith(".json")) files.push(join(entryPath, nested));
          }
        } else if (entry.toLowerCase().endsWith(".json")) {
          files.push(entryPath);
        }
      } catch (error) {
        store.notes.push(`Skipped ${entryPath}: ${describe(error)}`);
        continue;
      }

      for (const file of files) {
        const parsed = sessionFromFile(await readJson(file), file.replace(/.*[\\/]/, "").replace(/\.json$/i, ""));
        if (parsed) sessions.set(parsed.id, parsed);
        else malformed++;
      }
    }
  } catch (error) {
    store.notes.push(`Cannot read session storage at ${sessionRoot}: ${describe(error)}`);
  }
  onProgress?.({ sessions: sessions.size, messages: 0 });

  // Projects: flat JSON files.
  const projectRoot = join(storagePath, "project");
  try {
    for (const entry of await io.readdir(projectRoot)) {
      if (!entry.toLowerCase().endsWith(".json")) continue;
      const file = join(projectRoot, entry);
      const parsed = projectFromFile(await readJson(file), entry.replace(/\.json$/i, ""));
      if (parsed) projects.set(parsed.id, parsed);
      else malformed++;
    }
  } catch (error) {
    const code = errorCode(error);
    if (code !== "ENOENT" && code !== "ENOTDIR") {
      store.notes.push(`Cannot read project storage at ${projectRoot}: ${describe(error)}`);
    }
  }

  // Messages: <message>/<sessionID>/<file>.json, sessionID from the directory.
  const messageRoot = join(storagePath, "message");
  let processed = 0;
  try {
    for (const entry of await io.readdir(messageRoot)) {
      const entryPath = join(messageRoot, entry);
      let files: Array<{ file: string; sessionID: string }> = [];
      try {
        const info = await io.stat(entryPath);
        if (info.isDirectory()) {
          files = (await io.readdir(entryPath))
            .filter((name) => name.toLowerCase().endsWith(".json"))
            .map((name) => ({ file: join(entryPath, name), sessionID: entry }));
        } else if (entry.toLowerCase().endsWith(".json")) {
          files = [{ file: entryPath, sessionID: "" }];
        }
      } catch (error) {
        store.notes.push(`Skipped ${entryPath}: ${describe(error)}`);
        continue;
      }

      for (const { file, sessionID } of files) {
        processed++;
        const parsed = messageFromFile(
          await readJson(file),
          file.replace(/.*[\\/]/, "").replace(/\.json$/i, ""),
          sessionID
        );
        if (processed % 50 === 0) {
          onProgress?.({ sessions: sessions.size, messages: processed });
        }
        if (!parsed) {
          malformed++;
          continue;
        }
        if (parsed.role !== "user" && parsed.role !== "assistant") {
          store.ignoredEvents++;
          continue;
        }
        if (!messages.has(parsed.id)) messages.set(parsed.id, parsed);
      }
    }
  } catch (error) {
    store.notes.push(`Cannot read message storage at ${messageRoot}: ${describe(error)}`);
  }

  if (year !== undefined) {
    const start = new Date(year, 0, 1).getTime();
    const end = new Date(year + 1, 0, 1).getTime();
    for (const [id, message] of messages) {
      if (message.time.created < start || message.time.created >= end) {
        messages.delete(id);
      }
    }
  }

  if (malformed > 0) {
    store.notes.push(`Skipped ${malformed} malformed JSON file(s) in legacy storage`);
  }

  store.sessions = [...sessions.values()];
  store.messages = [...messages.values()];
  store.projects = [...projects.values()];
  onProgress?.({ sessions: sessions.size, messages: processed });
  return store;
}
