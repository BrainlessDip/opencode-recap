// Types for OC Recap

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
  variant?: string;
}

export interface SessionData {
  id: string;
  version: string;
  projectID: string;
  directory: string;
  title: string;
  parentID?: string;
  forkSessionID?: string;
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
  // Session-level usage. The official statistics command does not read these;
  // they are kept for diagnostics only.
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
  variant?: string;
  mode?: string;
  agent?: string;
  cost?: number;
  tokens?: TokenCounts;
  finish?: string;
}

export type ToolCallStatus = "success" | "error" | "unknown";

/** A tool invocation recorded in a session part. Only read with `--more`. */
export interface ToolCallData {
  id?: string;
  sessionID: string;
  messageID?: string;
  name: string;
  status: ToolCallStatus;
  time: number;
}

/** Recorded usage that is not attached to a user or assistant message. */
export interface UsageEvent {
  sessionID?: string;
  source: string;
  cost: number;
  tokens: TokenCounts;
  time: number;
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

export type AggregationSource = "message";

export interface StorageCounts {
  sessions: number;
  messages: number;
  userMessages: number;
  assistantMessages: number;
  projects: number;
  ignoredEvents: number;
  toolCalls?: number;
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
  usageEvents: UsageEvent[];
  ignoredEvents: number;
  notes: string[];
  toolCalls?: ToolCallData[];
}

export interface CollectedData {
  sessions: SessionData[];
  messages: MessageData[];
  projects: ProjectData[];
  usageEvents: UsageEvent[];
  diagnostics: StorageDiagnostics;
  toolCalls?: ToolCallData[];
}

export interface ModelStats {
  id: string;
  name: string;
  providerId: string;
  steps: number;
  tokens: number;
  cost: number;
}

export interface ProviderStats {
  id: string;
  name: string;
  steps: number;
  tokens: number;
  cost: number;
}

export interface OpenCodeStats {
  year: number;

  // Storage discovery details (not rendered on the recap card)
  diagnostics: StorageDiagnostics;

  // Time-based
  firstSessionDate: Date;
  daysSinceFirstSession: number;

  // Counts, matching the official statistics semantics
  totalSessions: number;
  totalSubagents: number;
  totalPrompts: number;
  totalSteps: number;
  /** Prompts plus assistant steps. */
  totalMessages: number;
  totalProjects: number;
  totalActiveDays: number;

  // Tokens
  totalInputTokens: number;
  totalOutputTokens: number;
  totalReasoningTokens: number;
  totalCacheReadTokens: number;
  totalCacheWriteTokens: number;
  totalTokens: number;
  cachedInputPercent: number;

  // Recorded cost only, never estimated from model pricing
  totalCost: number;

  // Models and providers (sorted by total tokens)
  topModels: ModelStats[];
  topProviders: ProviderStats[];

  // Streak
  maxStreak: number;
  currentStreak: number;
  maxStreakDays: Set<string>; // Days that form the max streak (for heatmap highlighting)

  // Activity heatmap (assistant steps only, for the year)
  dailyActivity: Map<string, number>; // "2025-01-15" -> steps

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
  more?: boolean;
}
