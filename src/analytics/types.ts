// Result shapes for the `--more` deep report. Every field is derived from the
// same verified records the recap uses; nothing here is estimated.

export interface NamedCount {
  name: string;
  count: number;
}

export interface DnaTrait {
  name: string;
  reason: string;
}

export interface ActivityAnalysis {
  activeDays: number;
  /** Normalized entropy of daily volume: 1 = perfectly even, 0 = one day only. */
  consistency: number;
  busyWeekday: NamedCount;
  quietWeekday: NamedCount;
  weekdayCounts: number[];
  busyMonth: NamedCount | null;
  quietMonth: NamedCount | null;
  monthlyGrowth: { month: string; percent: number } | null;
}

export interface ScheduleAnalysis {
  /** Assistant steps per local hour, 24 buckets. */
  hourly: number[];
  windows: Array<{ name: string; count: number; share: number }>;
  peakWindow: { start: number; end: number; count: number } | null;
  weekdayShare: number | null;
  weekendShare: number | null;
  sample: number;
}

export interface ModelAnalysis {
  favorite: { name: string; steps: number; share: number } | null;
  priciest: { name: string; cost: number } | null;
  tokenHeaviest: { name: string; tokensPerStep: number } | null;
  topProvider: { name: string; steps: number } | null;
  distinctModels: number;
  distinctProviders: number;
  switches: number;
  /** Herfindahl index over steps: 1 = one model only. */
  concentration: number;
  totalSteps: number;
}

export interface ToolAnalysis {
  totalCalls: number;
  distinctTools: number;
  successCount: number;
  errorCount: number;
  unknownCount: number;
  successRate: number | null;
  top: NamedCount[];
  reliable: { name: string; rate: number; calls: number } | null;
  unreliable: { name: string; rate: number; calls: number } | null;
  combinations: Array<{ pair: string; sessions: number }>;
}

export interface TokenAnalysis {
  totalTokens: number;
  input: number;
  output: number;
  reasoning: number;
  cacheRead: number;
  cacheWrite: number;
  cachedInputPercent: number;
  averagePerSession: number;
  averagePerStep: number;
  priciestModel: { name: string; cost: number } | null;
  largestSession: { tokens: number } | null;
}

export interface ProjectAnalysis {
  meaningful: number;
  multiMonth: number;
  switches: number;
  firstSeenThisYear: number;
}

export interface SessionAnalysis {
  total: number;
  measured: number;
  medianMinutes: number | null;
  longestMinutes: number | null;
  categories: Array<{ label: string; count: number }>;
  perActiveDay: number | null;
  perActiveWeek: number | null;
}

export interface DeepReport {
  year: number;
  dna: DnaTrait[];
  activity: ActivityAnalysis;
  schedule: ScheduleAnalysis;
  models: ModelAnalysis;
  tools: ToolAnalysis | null;
  tokens: TokenAnalysis;
  projects: ProjectAnalysis;
  sessions: SessionAnalysis;
  numbers: NamedCount[];
  insights: string[];
}
