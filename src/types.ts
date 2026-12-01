// Types for OpenCode Wrapped

export interface TokenCounts {
  input: number;
  output: number;
  reasoning: number;
  cache: {
    read: number;
    write: number;
  };
}

export interface SessionModel {
  id: string;
  providerID: string;
}

export interface SessionData {
  id: string;
  version: string;
  projectID: string;
  directory: string;
  title: string;
  parentID?: string;
  model?: SessionModel;
  time: {
    created: number;
    updated: number;
  };
  summary?: {
    additions: number;
    deletions: number;
    files: number;
  };
  // Session-level usage. Present in the v2 database; used only as a fallback
  // when a session has no token-bearing messages.
  cost?: number;
  tokens?: TokenCounts;
}

export interface MessageData {
  id: string;
  sessionID: string;
  role: "user" | "assistant";
  time: {
    created: number;
    completed?: number;
  };
  parentID?: string;
  modelID?: string;
  providerID?: string;
  mode?: string;
  agent?: string;
  cost?: number;
  tokens?: TokenCounts;
  finish?: string;
}

export interface ProjectData {
  id: string;
  worktree: string;
  vcsDir: string;
  vcs: string;
  time: {
    created: number;
    updated: number;
    initialized?: number;
  };
}

// --- Storage discovery / diagnostics ---

export type StorageFormat = "sqlite-v2" | "sqlite-v1" | "files-v1";

export type CheckedPathStatus =
  | "found"
  | "missing"
  | "unreadable"
  | "invalid"
  | "skipped";

export interface CheckedPath {
  path: string;
  status: CheckedPathStatus;
  detail?: string;
}

export type AggregationSource = "message" | "mixed" | "session-fallback";

export interface StorageCounts {
  sessions: number;
  messages: number;
  userMessages: number;
  assistantMessages: number;
  projects: number;
  ignoredEvents: number;
}

export interface StorageDiagnostics {
  found: boolean;
  formats: StorageFormat[];
  dataDir: string | null;
  database: string | null;
  legacyStorage: string | null;
  /** Last applied database migration id, when the store records one. */
  schemaVersion: string | null;
  /** Highest OpenCode version recorded on a session, when available. */
  opencodeVersion: string | null;
  /** Sessions in scope that had to use session-level totals. */
  fallbackSessions: number;
  checked: CheckedPath[];
  counts: StorageCounts;
  aggregation: AggregationSource;
  notes: string[];
  reason?:
    | "not-found"
    | "unsupported-format"
    | "unreadable"
    | "empty"
    | "override-invalid";
}

/** Raw, normalized data read from a single storage source. */
export interface RawStore {
  sessions: SessionData[];
  messages: MessageData[];
  projects: ProjectData[];
  ignoredEvents: number;
  notes: string[];
}

export interface CollectedData {
  sessions: SessionData[];
  messages: MessageData[];
  projects: ProjectData[];
  diagnostics: StorageDiagnostics;
}

export interface ModelStats {
  id: string;
  name: string;
  providerId: string;
  count: number;
  percentage: number;
}

export interface ProviderStats {
  id: string;
  name: string;
  count: number;
  percentage: number;
}

export interface OpenCodeStats {
  year: number;

  // Storage discovery details (not rendered in the wrapped image)
  diagnostics: StorageDiagnostics;

  // Time-based
  firstSessionDate: Date;
  daysSinceFirstSession: number;

  // Counts
  totalSessions: number;
  totalMessages: number;
  totalProjects: number;

  // Tokens
  totalInputTokens: number;
  totalOutputTokens: number;
  totalTokens: number;

  // Cost (only from OpenCode Zen provider)
  zenCost: number;
  // Cost from all other providers combined
  estimatedCost: number;

  // Models (sorted by usage)
  topModels: ModelStats[];

  // Providers (sorted by usage)
  topProviders: ProviderStats[];

  // Streak
  maxStreak: number;
  currentStreak: number;
  maxStreakDays: Set<string>; // Days that form the max streak (for heatmap highlighting)

  // Activity heatmap (for the year)
  dailyActivity: Map<string, number>; // "2025-01-15" -> count

  // Most active day
  mostActiveDay: {
    date: string;
    count: number;
    formattedDate: string;
  } | null;

  // Weekday activity distribution (0=Sunday, 6=Saturday)
  weekdayActivity: WeekdayActivity;
}

export interface WeekdayActivity {
  counts: [number, number, number, number, number, number, number];
  mostActiveDay: number;
  mostActiveDayName: string;
  maxCount: number;
}

export interface CliArgs {
  year?: number;
  help?: boolean;
}
