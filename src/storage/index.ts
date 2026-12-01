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
  UsageEvent,
} from "../types";
import { detectStorage, type DetectionResult } from "./detect";
import { readDatabase } from "./db";
import { readLegacyFiles } from "./files";

interface MergedStore {
  sessions: SessionData[];
  messages: MessageData[];
  projects: ProjectData[];
  usageEvents: UsageEvent[];
  ignoredEvents: number;
  notes: string[];
}

function mergeStores(stores: RawStore[]): MergedStore {
  const sessions = new Map<string, SessionData>();
  const messages = new Map<string, MessageData>();
  const projects = new Map<string, ProjectData>();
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
  year?: number
): Promise<CollectedData> {
  const stores: RawStore[] = [];

  for (const store of detection.stores) {
    if (store.database) {
      stores.push(await readDatabase(store.database, year));
    } else if (store.storage) {
      stores.push(await readLegacyFiles(store.storage, year));
    }
  }

  const merged = mergeStores(stores);

  return {
    sessions: merged.sessions,
    messages: merged.messages,
    projects: merged.projects,
    usageEvents: merged.usageEvents,
    diagnostics: diagnosticsFor(detection, merged),
  };
}

export async function collectData(year?: number): Promise<CollectedData> {
  const detection = await detectStorage();
  return collectWithDetection(detection, year);
}
