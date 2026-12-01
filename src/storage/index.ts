// Single entry point for storage access: detect once, read every valid store,
// merge into one deduplicated dataset, and report what was found.

import type {
  CollectedData,
  MessageData,
  ProjectData,
  RawStore,
  SessionData,
  StorageCounts,
  StorageDiagnostics,
  ToolCallData,
  UsageEvent,
} from "../types";
import { detectStorage, type DetectionResult } from "./detect";
import { readDatabase, type DatabaseReadOptions } from "./db";
import { readLegacyFiles } from "./files";
import { formatCount, type ProgressReporter } from "../progress";

interface MergedStore {
  sessions: SessionData[];
  messages: MessageData[];
  projects: ProjectData[];
  usageEvents: UsageEvent[];
  ignoredEvents: number;
  notes: string[];
  toolCalls: ToolCallData[];
}

function mergeStores(stores: RawStore[]): MergedStore {
  const sessions = new Map<string, SessionData>();
  const messages = new Map<string, MessageData>();
  const projects = new Map<string, ProjectData>();
  const toolCalls = new Map<string, ToolCallData>();
  const usageEvents: UsageEvent[] = [];
  const notes: string[] = [];
  let ignoredEvents = 0;

  for (const store of stores) {
    for (const session of store.sessions) {
      if (!sessions.has(session.id)) sessions.set(session.id, session);
    }
    for (const message of store.messages) {
      if (!messages.has(message.id)) messages.set(message.id, message);
    }
    for (const project of store.projects) {
      if (!projects.has(project.id)) projects.set(project.id, project);
    }
    for (const tool of store.toolCalls ?? []) {
      const key = `${tool.sessionID}|${tool.id ?? `${tool.name}|${tool.time}`}`;
      if (!toolCalls.has(key)) toolCalls.set(key, tool);
    }
    usageEvents.push(...store.usageEvents);
    ignoredEvents += store.ignoredEvents;
    notes.push(...store.notes);
  }

  return {
    sessions: [...sessions.values()],
    messages: [...messages.values()],
    projects: [...projects.values()],
    usageEvents,
    ignoredEvents,
    notes: [...new Set(notes)],
    toolCalls: [...toolCalls.values()],
  };
}

/** Highest version any session was written by; OpenCode persists no install marker. */
function latestVersion(sessions: SessionData[]): string | null {
  let best: string | null = null;
  for (const session of sessions) {
    if (!session.version) continue;
    if (!best || session.version.localeCompare(best, undefined, { numeric: true }) > 0) {
      best = session.version;
    }
  }
  return best;
}

function diagnosticsFor(
  detection: DetectionResult,
  merged: MergedStore
): StorageDiagnostics {
  const counts: StorageCounts = {
    sessions: merged.sessions.length,
    messages: merged.messages.length,
    userMessages: merged.messages.filter((message) => message.role === "user").length,
    assistantMessages: merged.messages.filter((message) => message.role === "assistant").length,
    projects: merged.projects.length,
    ignoredEvents: merged.ignoredEvents,
    toolCalls: merged.toolCalls.length,
  };

  const notes = [...detection.notes, ...merged.notes];
  const reason =
    detection.reason ?? (merged.sessions.length === 0 ? "empty" : undefined);

  return {
    found: detection.stores.length > 0,
    formats: detection.formats,
    dataDir: detection.dataDir,
    database: detection.database,
    legacyStorage: detection.legacyStorage,
    schemaVersion: detection.schemaVersion,
    opencodeVersion: latestVersion(merged.sessions),
    checked: detection.checked,
    counts,
    aggregation: "message",
    notes,
    reason,
  };
}

export async function collectWithDetection(
  detection: DetectionResult,
  year?: number,
  onProgress?: ProgressReporter,
  options: DatabaseReadOptions = {}
): Promise<CollectedData> {
  const stores: RawStore[] = [];
  const total = detection.stores.length;

  if (total > 0) {
    onProgress?.({ stage: "read", label: "Reading databases", detail: `0 / ${total} stores` });
  }

  for (let index = 0; index < detection.stores.length; index++) {
    const store = detection.stores[index];
    const report = (sessions: number, messages: number, tools?: number) => {
      onProgress?.({
        stage: "read",
        label: "Reading databases",
        detail: `store ${index + 1}/${total} · ${formatCount(sessions)} sessions · ${formatCount(messages)} messages${
          tools !== undefined ? ` · ${formatCount(tools)} tools` : ""
        }`,
      });
    };

    if (store.database) {
      stores.push(
        await readDatabase(
          store.database,
          year,
          (progress) => report(progress.sessions, progress.messages, progress.tools),
          options
        )
      );
    } else if (store.storage) {
      stores.push(
        await readLegacyFiles(
          store.storage,
          year,
          undefined,
          (progress) => report(progress.sessions, progress.messages, progress.tools),
          options
        )
      );
    }
  }

  onProgress?.({ stage: "normalize", label: "Normalizing records" });
  const merged = mergeStores(stores);

  return {
    sessions: merged.sessions,
    messages: merged.messages,
    projects: merged.projects,
    usageEvents: merged.usageEvents,
    diagnostics: diagnosticsFor(detection, merged),
    toolCalls: merged.toolCalls,
  };
}

export async function collectData(
  year?: number,
  onProgress?: ProgressReporter,
  options: DatabaseReadOptions = {}
): Promise<CollectedData> {
  onProgress?.({ stage: "discover", label: "Discovering OpenCode data" });
  const detection = await detectStorage();
  if (detection.stores.length > 0) {
    onProgress?.({
      stage: "discover",
      label: "Discovering OpenCode data",
      detail: `${detection.stores.length} store(s) found`,
    });
  }
  return collectWithDetection(detection, year, onProgress, options);
}
