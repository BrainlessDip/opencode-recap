import type {
  CollectedData,
  MessageData,
  OpenCodeStats,
  ModelStats,
  ProviderStats,
  SessionData,
  TokenCounts,
  UsageEvent,
  WeekdayActivity,
} from "./types";
import { collectData } from "./storage";
import { fetchModelsData, getModelDisplayName, getProviderDisplayName } from "./models";
import type { ProgressReporter } from "./progress";

interface ModelUsage {
  providerID: string;
  modelID: string;
  variant?: string;
  steps: number;
  tokens: number;
  cost: number;
}

interface ProviderUsage {
  steps: number;
  tokens: number;
  cost: number;
}

const TOP_LIMIT = 3;

export async function calculateStats(
  year: number,
  data?: CollectedData,
  onProgress?: ProgressReporter,
  options: { includeTools?: boolean } = {}
): Promise<OpenCodeStats> {
  const { stats } = await calculateStatsWithData(year, data, onProgress, options);
  return stats;
}

/** Same pipeline as `calculateStats`, but keeps the collected records for deep analysis. */
export async function calculateStatsWithData(
  year: number,
  data?: CollectedData,
  onProgress?: ProgressReporter,
  options: { includeTools?: boolean } = {}
): Promise<{ stats: OpenCodeStats; collected: CollectedData }> {
  const [, collected] = await Promise.all([
    fetchModelsData(),
    data ? Promise.resolve(data) : collectData(year, onProgress, options),
  ]);
  onProgress?.({
    stage: "stats",
    label: "Calculating statistics",
    current: 0,
    total: collected.messages.length,
  });
  const stats = computeStats(year, collected, (current, total) =>
    onProgress?.({ stage: "stats", label: "Calculating statistics", current, total })
  );
  return { stats, collected };
}

/**
 * Aggregates normalized records exactly like `packages/core/src/session/stats.ts`
 * in OpenCode v2.4.3: tokens from assistant messages (five fields), cost from
 * recorded message cost plus compaction usage events, counts from message rows.
 */
export function computeStats(
  year: number,
  collected: CollectedData,
  onProgress?: (current: number, total: number) => void
): OpenCodeStats {
  const sessionsByID = new Map(collected.sessions.map((session) => [session.id, session]));
  const from = new Date(year, 0, 1).getTime();
  const to = new Date(year + 1, 0, 1).getTime();

  const rootSessions = new Set<string>();
  const subagentSessions = new Set<string>();
  const modelUsage = new Map<string, ModelUsage>();
  const providerUsage = new Map<string, ProviderUsage>();
  const dailyActivity = new Map<string, number>();
  const weekdayCounts: [number, number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0, 0];

  let totalPrompts = 0;
  let totalSteps = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalReasoningTokens = 0;
  let totalCacheReadTokens = 0;
  let totalCacheWriteTokens = 0;
  let totalCost = 0;
  const totalMessages = collected.messages.length;
  let processedMessages = 0;

  for (const message of collected.messages) {
    processedMessages++;
    if (processedMessages % 1000 === 0) {
      onProgress?.(processedMessages, totalMessages);
    }
    if (message.time.created < from || message.time.created >= to) continue;

    const session = sessionsByID.get(message.sessionID);
    if (isForkCopy(session, message)) continue;

    const isRoot = !session?.parentID;
    if (isRoot) rootSessions.add(message.sessionID);
    else subagentSessions.add(message.sessionID);

    if (message.role === "user") {
      if (isRoot) totalPrompts++;
      continue;
    }

    totalSteps++;
    const tokens = message.tokens;
    if (tokens) {
      totalInputTokens += tokens.input || 0;
      totalOutputTokens += tokens.output || 0;
      totalReasoningTokens += tokens.reasoning || 0;
      totalCacheReadTokens += tokens.cache.read || 0;
      totalCacheWriteTokens += tokens.cache.write || 0;
    }
    totalCost += message.cost || 0;

    const date = new Date(message.time.created);
    const dateKey = formatDateKey(date);
    dailyActivity.set(dateKey, (dailyActivity.get(dateKey) || 0) + 1);
    weekdayCounts[date.getDay()]++;

    const messageTokens = tokenTotal(tokens);
    if (message.providerID && message.modelID) {
      const key = `${message.providerID}/${message.modelID}#${message.variant ?? ""}`;
      const usage = modelUsage.get(key) ?? {
        providerID: message.providerID,
        modelID: message.modelID,
        variant: message.variant,
        steps: 0,
        tokens: 0,
        cost: 0,
      };
      usage.steps++;
      usage.tokens += messageTokens;
      usage.cost += message.cost || 0;
      modelUsage.set(key, usage);
    }
    if (message.providerID) {
      const usage = providerUsage.get(message.providerID) ?? { steps: 0, tokens: 0, cost: 0 };
      usage.steps++;
      usage.tokens += messageTokens;
      usage.cost += message.cost || 0;
      providerUsage.set(message.providerID, usage);
    }
  }

  for (const event of collected.usageEvents ?? []) {
    if (event.source !== "compaction") continue;
    if (event.time < from || event.time >= to) continue;
    addUsage(event, (tokens) => {
      totalInputTokens += tokens.input || 0;
      totalOutputTokens += tokens.output || 0;
      totalReasoningTokens += tokens.reasoning || 0;
      totalCacheReadTokens += tokens.cache.read || 0;
      totalCacheWriteTokens += tokens.cache.write || 0;
    });
    totalCost += event.cost || 0;
  }
  onProgress?.(totalMessages, totalMessages);

  const totalTokens =
    totalInputTokens +
    totalOutputTokens +
    totalReasoningTokens +
    totalCacheReadTokens +
    totalCacheWriteTokens;
  const cachedInput = totalInputTokens + totalCacheReadTokens + totalCacheWriteTokens;
  const cachedInputPercent =
    cachedInput === 0 ? 0 : (totalCacheReadTokens / cachedInput) * 100;

  const topModels: ModelStats[] = [...modelUsage.values()]
    .sort((a, b) => b.tokens - a.tokens || b.steps - a.steps)
    .slice(0, TOP_LIMIT)
    .map((usage) => ({
      id: `${usage.providerID}/${usage.modelID}#${usage.variant ?? ""}`,
      name: getModelDisplayName(usage.modelID),
      providerId: usage.providerID,
      steps: usage.steps,
      tokens: usage.tokens,
      cost: usage.cost,
    }));

  const topProviders: ProviderStats[] = [...providerUsage.entries()]
    .sort((a, b) => b[1].tokens - a[1].tokens || b[1].steps - a[1].steps)
    .slice(0, TOP_LIMIT)
    .map(([id, usage]) => ({
      id,
      name: getProviderDisplayName(id),
      steps: usage.steps,
      tokens: usage.tokens,
      cost: usage.cost,
    }));

  const { maxStreak, currentStreak, maxStreakDays } = calculateStreaks(dailyActivity, year);

  return {
    year,
    diagnostics: collected.diagnostics,
    ...firstSession(collected),
    totalSessions: rootSessions.size,
    totalSubagents: subagentSessions.size,
    totalPrompts,
    totalSteps,
    totalMessages: totalPrompts + totalSteps,
    totalProjects: collected.projects.length,
    totalActiveDays: dailyActivity.size,
    totalInputTokens,
    totalOutputTokens,
    totalReasoningTokens,
    totalCacheReadTokens,
    totalCacheWriteTokens,
    totalTokens,
    cachedInputPercent,
    totalCost,
    topModels,
    topProviders,
    maxStreak,
    currentStreak,
    maxStreakDays,
    dailyActivity,
    mostActiveDay: findMostActiveDay(dailyActivity),
    weekdayActivity: buildWeekdayActivity(weekdayCounts),
  };
}

export function isForkCopy(session: SessionData | undefined, message: MessageData): boolean {
  return Boolean(
    session?.forkSessionID && message.time.created < session.time.created
  );
}

function addUsage(event: UsageEvent, add: (tokens: TokenCounts) => void): void {
  if (event.tokens) add(event.tokens);
}

function tokenTotal(tokens: TokenCounts | undefined): number {
  if (!tokens) return 0;
  return (
    (tokens.input || 0) +
    (tokens.output || 0) +
    (tokens.reasoning || 0) +
    (tokens.cache.read || 0) +
    (tokens.cache.write || 0)
  );
}

function firstSession(collected: CollectedData): { firstSessionDate: Date; daysSinceFirstSession: number } {
  let first: number | null = null;
  for (const session of collected.sessions) {
    if (first === null || session.time.created < first) first = session.time.created;
  }
  if (first === null) {
    for (const message of collected.messages) {
      if (first === null || message.time.created < first) first = message.time.created;
    }
  }
  if (first === null) {
    return { firstSessionDate: new Date(), daysSinceFirstSession: 0 };
  }
  return {
    firstSessionDate: new Date(first),
    daysSinceFirstSession: Math.max(0, Math.floor((Date.now() - first) / (1000 * 60 * 60 * 24))),
  };
}

function formatDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function calculateStreaks(
  dailyActivity: Map<string, number>,
  year: number
): { maxStreak: number; currentStreak: number; maxStreakDays: Set<string> } {
  const activeDates = Array.from(dailyActivity.keys())
    .filter((date) => date.startsWith(String(year)))
    .sort();

  if (activeDates.length === 0) {
    return { maxStreak: 0, currentStreak: 0, maxStreakDays: new Set() };
  }

  let maxStreak = 1;
  let tempStreak = 1;
  let tempStreakStart = 0;
  let maxStreakStart = 0;
  let maxStreakEnd = 0;

  for (let i = 1; i < activeDates.length; i++) {
    const prevDate = new Date(activeDates[i - 1]);
    const currDate = new Date(activeDates[i]);
    const diffDays = Math.round((currDate.getTime() - prevDate.getTime()) / (1000 * 60 * 60 * 24));

    if (diffDays === 1) {
      tempStreak++;
      if (tempStreak > maxStreak) {
        maxStreak = tempStreak;
        maxStreakStart = tempStreakStart;
        maxStreakEnd = i;
      }
    } else {
      tempStreak = 1;
      tempStreakStart = i;
    }
  }

  const maxStreakDays = new Set<string>();
  for (let i = maxStreakStart; i <= maxStreakEnd; i++) {
    maxStreakDays.add(activeDates[i]);
  }

  const today = formatDateKey(new Date());
  const yesterday = formatDateKey(new Date(Date.now() - 24 * 60 * 60 * 1000));
  const currentStreak = dailyActivity.has(today)
    ? countStreakBackwards(dailyActivity, new Date())
    : dailyActivity.has(yesterday)
    ? countStreakBackwards(dailyActivity, new Date(Date.now() - 24 * 60 * 60 * 1000))
    : 0;

  return { maxStreak, currentStreak, maxStreakDays };
}

function countStreakBackwards(dailyActivity: Map<string, number>, startDate: Date): number {
  let streak = 1;
  let checkDate = new Date(startDate);

  while (true) {
    checkDate = new Date(checkDate.getTime() - 24 * 60 * 60 * 1000);
    if (dailyActivity.has(formatDateKey(checkDate))) {
      streak++;
    } else {
      break;
    }
  }

  return streak;
}

function findMostActiveDay(
  dailyActivity: Map<string, number>
): { date: string; count: number; formattedDate: string } | null {
  if (dailyActivity.size === 0) return null;

  let maxDate = "";
  let maxCount = 0;

  for (const [date, count] of dailyActivity.entries()) {
    if (count > maxCount) {
      maxCount = count;
      maxDate = date;
    }
  }

  if (!maxDate) return null;

  const [, month, day] = maxDate.split("-").map(Number);
  const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  return {
    date: maxDate,
    count: maxCount,
    formattedDate: `${monthNames[month - 1]} ${day}`,
  };
}

function buildWeekdayActivity(
  counts: [number, number, number, number, number, number, number]
): WeekdayActivity {
  const WEEKDAY_NAMES_FULL = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

  let mostActiveDay = 0;
  let maxCount = 0;
  for (let i = 0; i < 7; i++) {
    if (counts[i] > maxCount) {
      maxCount = counts[i];
      mostActiveDay = i;
    }
  }

  return {
    counts,
    mostActiveDay,
    mostActiveDayName: WEEKDAY_NAMES_FULL[mostActiveDay],
    maxCount,
  };
}
