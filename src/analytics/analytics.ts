import type {
  CollectedData,
  MessageData,
  OpenCodeStats,
  SessionData,
  ToolCallData,
  TokenCounts,
} from "../types";
import { isForkCopy } from "../stats";
import { getModelDisplayName, getProviderDisplayName } from "../models";
import type {
  ActivityAnalysis,
  DeepReport,
  DnaTrait,
  ModelAnalysis,
  NamedCount,
  ProjectAnalysis,
  ScheduleAnalysis,
  SessionAnalysis,
  TokenAnalysis,
  ToolAnalysis,
} from "./types";
import { buildInsights } from "./insights";

export interface DeepAnalysisOptions {
  /** Called once per analyzer with a real completed count. */
  onStage?: (index: number, total: number, label: string) => void;
}

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const WINDOWS = [
  { name: "Night", from: 22, to: 5 },
  { name: "Early morning", from: 5, to: 9 },
  { name: "Morning", from: 9, to: 12 },
  { name: "Afternoon", from: 12, to: 18 },
  { name: "Evening", from: 18, to: 22 },
];

interface ModelUsage {
  name: string;
  providerID: string;
  steps: number;
  tokens: number;
  cost: number;
}

export function analyzeDeep(
  year: number,
  stats: OpenCodeStats,
  collected: CollectedData,
  options: DeepAnalysisOptions = {}
): DeepReport {
  const from = new Date(year, 0, 1).getTime();
  const to = new Date(year + 1, 0, 1).getTime();
  const sessionsByID = new Map(collected.sessions.map((session) => [session.id, session]));

  const messages: MessageData[] = [];
  for (const message of collected.messages) {
    if (message.time.created < from || message.time.created >= to) continue;
    const session = sessionsByID.get(message.sessionID);
    if (isForkCopy(session, message)) continue;
    messages.push(message);
  }
  messages.sort((a, b) => a.time.created - b.time.created);
  const steps = messages.filter((message) => message.role === "assistant");
  const tools = (collected.toolCalls ?? []).filter(
    (tool) => tool.time >= from && tool.time < to
  );

  const total = 7;
  let done = 0;
  const stage = (label: string) => {
    done++;
    options.onStage?.(done, total, label);
  };

  const activity = analyzeActivity(year, stats);
  stage("Activity");
  const schedule = analyzeSchedule(steps);
  stage("Schedule");
  const models = analyzeModels(steps);
  stage("Models");
  const toolAnalysis = tools.length > 0 ? analyzeTools(tools) : null;
  stage("Tools");
  const tokens = analyzeTokens(stats, collected, sessionsByID, from, to);
  stage("Tokens");
  const projects = analyzeProjects(collected, sessionsByID, from, to);
  stage("Projects");
  const sessions = analyzeSessions(stats, messages, sessionsByID);
  stage("Sessions");

  const dna = analyzeDna({ steps, schedule, models, toolAnalysis, sessions, projects });

  const report: DeepReport = {
    year,
    dna,
    activity,
    schedule,
    models,
    tools: toolAnalysis,
    tokens,
    projects,
    sessions,
    numbers: buildNumbers(stats, models, toolAnalysis),
    insights: [],
  };
  report.insights = buildInsights(report, stats);
  return report;
}

function analyzeActivity(year: number, stats: OpenCodeStats): ActivityAnalysis {
  const counts = stats.weekdayActivity.counts;
  let busy = 0;
  let quiet = 0;
  for (let index = 1; index < 7; index++) {
    if (counts[index] > counts[busy]) busy = index;
    if (counts[index] < counts[quiet]) quiet = index;
  }

  const monthly = new Map<number, number>();
  for (const [date, count] of stats.dailyActivity) {
    const month = Number(date.slice(5, 7)) - 1;
    monthly.set(month, (monthly.get(month) ?? 0) + count);
  }

  let monthTotal = 0;
  for (const count of monthly.values()) monthTotal += count;
  const months = [...monthly.entries()].sort((a, b) => a[0] - b[0]);
  const monthEntry = (entry: [number, number] | undefined): NamedCount | null =>
    entry ? { name: MONTH_NAMES[entry[0]], count: entry[1] } : null;

  const busyMonth = months.reduce<[number, number] | undefined>(
    (best, entry) => (!best || entry[1] > best[1] ? entry : best),
    undefined
  );
  const quietMonth = months.reduce<[number, number] | undefined>(
    (best, entry) => (!best || entry[1] < best[1] ? entry : best),
    undefined
  );

  let growth: ActivityAnalysis["monthlyGrowth"] = null;
  for (let index = months.length - 1; index > 0; index--) {
    const [month, count] = months[index]!;
    const previous = monthly.get(month - 1);
    if (previous && monthTotal > 0) {
      growth = { month: MONTH_NAMES[month], percent: ((count - previous) / previous) * 100 };
      break;
    }
  }

  let entropy = 0;
  for (const count of stats.dailyActivity.values()) {
    if (count <= 0 || monthTotal <= 0) continue;
    const share = count / monthTotal;
    entropy -= share * Math.log(share);
  }
  const activeDays = stats.dailyActivity.size;
  const consistency = activeDays <= 1 ? (activeDays === 1 ? 1 : 0) : entropy / Math.log(activeDays);

  return {
    activeDays: stats.totalActiveDays,
    consistency,
    busyWeekday: { name: WEEKDAY_NAMES[busy]!, count: counts[busy]! },
    quietWeekday: { name: WEEKDAY_NAMES[quiet]!, count: counts[quiet]! },
    weekdayCounts: counts,
    busyMonth: monthEntry(busyMonth),
    quietMonth: monthEntry(quietMonth),
    monthlyGrowth: growth,
  };
}

function analyzeSchedule(steps: MessageData[]): ScheduleAnalysis {
  const hourly = new Array<number>(24).fill(0);
  let weekday = 0;
  let weekend = 0;
  for (const step of steps) {
    const date = new Date(step.time.created);
    hourly[date.getHours()]!++;
    if (date.getDay() === 0 || date.getDay() === 6) weekend++;
    else weekday++;
  }
  const sample = steps.length;

  const windows = WINDOWS.map((window) => {
    let count = 0;
    for (let hour = 0; hour < 24; hour++) {
      const inWindow =
        window.from < window.to
          ? hour >= window.from && hour < window.to
          : hour >= window.from || hour < window.to;
      if (inWindow) count += hourly[hour]!;
    }
    return { name: window.name, count, share: sample === 0 ? 0 : count / sample };
  });

  let peak: ScheduleAnalysis["peakWindow"] = null;
  for (let start = 0; start < 24; start++) {
    const count = hourly[start]! + hourly[(start + 1) % 24]! + hourly[(start + 2) % 24]!;
    if (!peak || count > peak.count) peak = { start, end: (start + 3) % 24, count };
  }

  return {
    hourly,
    windows,
    peakWindow: sample > 0 ? peak : null,
    weekdayShare: weekday >= 10 && weekend >= 10 ? weekday / sample : null,
    weekendShare: weekday >= 10 && weekend >= 10 ? weekend / sample : null,
    sample,
  };
}

function analyzeModels(steps: MessageData[]): ModelAnalysis {
  const usage = new Map<string, ModelUsage>();
  const providers = new Map<string, number>();
  let switches = 0;
  let previous: string | null = null;
  let measured = 0;

  for (const step of steps) {
    if (!step.providerID || !step.modelID) continue;
    const key = `${step.providerID}/${step.modelID}#${step.variant ?? ""}`;
    const entry = usage.get(key) ?? {
      name: getModelDisplayName(step.modelID),
      providerID: step.providerID,
      steps: 0,
      tokens: 0,
      cost: 0,
    };
    entry.steps++;
    entry.tokens += tokenTotal(step.tokens);
    entry.cost += step.cost || 0;
    usage.set(key, entry);
    providers.set(step.providerID, (providers.get(step.providerID) ?? 0) + 1);
    if (previous !== null && previous !== key) switches++;
    previous = key;
    measured++;
  }

  const entries = [...usage.values()];
  const favorite = entries.reduce<ModelUsage | undefined>(
    (best, entry) => (!best || entry.steps > best.steps ? entry : best),
    undefined
  );
  const priciest = entries.reduce<ModelUsage | undefined>(
    (best, entry) => (!best || entry.cost > best.cost ? entry : best),
    undefined
  );
  const heaviest = entries
    .filter((entry) => entry.steps > 0)
    .map((entry) => ({ entry, perStep: entry.tokens / entry.steps }))
    .reduce<{ entry: ModelUsage; perStep: number } | undefined>(
      (best, current) => (!best || current.perStep > best.perStep ? current : best),
      undefined
    );
  const provider = [...providers.entries()].reduce<[string, number] | undefined>(
    (best, entry) => (!best || entry[1] > best[1] ? entry : best),
    undefined
  );

  let concentration = 0;
  if (measured > 0) {
    for (const entry of entries) concentration += (entry.steps / measured) ** 2;
  }

  return {
    favorite: favorite
      ? { name: favorite.name, steps: favorite.steps, share: measured ? favorite.steps / measured : 0 }
      : null,
    priciest: priciest && priciest.cost > 0 ? { name: priciest.name, cost: priciest.cost } : null,
    tokenHeaviest: heaviest
      ? { name: heaviest.entry.name, tokensPerStep: heaviest.perStep }
      : null,
    topProvider: provider
      ? { name: getProviderDisplayName(provider[0]), steps: provider[1] }
      : null,
    distinctModels: usage.size,
    distinctProviders: providers.size,
    switches,
    concentration,
    totalSteps: measured,
  };
}

function analyzeTools(tools: ToolCallData[]): ToolAnalysis {
  const counts = new Map<string, number>();
  const parts = new Map<string, { success: number; error: number; unknown: number }>();
  const sessions = new Map<string, Set<string>>();

  let success = 0;
  let error = 0;
  let unknown = 0;

  for (const tool of tools) {
    counts.set(tool.name, (counts.get(tool.name) ?? 0) + 1);
    const part = parts.get(tool.name) ?? { success: 0, error: 0, unknown: 0 };
    part[tool.status]++;
    parts.set(tool.name, part);
    if (tool.status === "success") success++;
    else if (tool.status === "error") error++;
    else unknown++;

    const set = sessions.get(tool.sessionID) ?? new Set<string>();
    set.add(tool.name);
    sessions.set(tool.sessionID, set);
  }

  const known = success + error;
  const rated = [...parts.entries()]
    .map(([name, part]) => {
      const calls = part.success + part.error;
      return { name, calls, rate: calls ? part.success / calls : 0 };
    })
    .filter((entry) => entry.calls >= 10);

  const pairs = new Map<string, number>();
  for (const set of sessions.values()) {
    const names = [...set].sort();
    for (let a = 0; a < names.length; a++) {
      for (let b = a + 1; b < names.length; b++) {
        const key = `${names[a]} + ${names[b]}`;
        pairs.set(key, (pairs.get(key) ?? 0) + 1);
      }
    }
  }

  const top = [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);

  const combinations = [...pairs.entries()]
    .map(([pair, count]) => ({ pair, sessions: count }))
    .sort((a, b) => b.sessions - a.sessions)
    .slice(0, 3);

  const best = rated.reduce<(typeof rated)[number] | null>(
    (a, b) => (!a || b.rate > a.rate ? b : a),
    null
  );
  const worst = rated.reduce<(typeof rated)[number] | null>(
    (a, b) => (!a || b.rate < a.rate ? b : a),
    null
  );

  return {
    totalCalls: tools.length,
    distinctTools: counts.size,
    successCount: success,
    errorCount: error,
    unknownCount: unknown,
    successRate: known > 0 ? success / known : null,
    top,
    reliable: rated.length >= 1 && best ? best : null,
    unreliable: rated.length >= 2 && worst ? worst : null,
    combinations,
  };
}

function analyzeTokens(
  stats: OpenCodeStats,
  collected: CollectedData,
  sessionsByID: Map<string, SessionData>,
  from: number,
  to: number
): TokenAnalysis {
  const perSession = new Map<string, number>();
  const models = new Map<string, { name: string; cost: number }>();

  for (const message of collected.messages) {
    if (message.role !== "assistant") continue;
    if (message.time.created < from || message.time.created >= to) continue;
    if (isForkCopy(sessionsByID.get(message.sessionID), message)) continue;
    perSession.set(
      message.sessionID,
      (perSession.get(message.sessionID) ?? 0) + tokenTotal(message.tokens)
    );
    if (message.modelID && message.providerID && (message.cost || 0) > 0) {
      const key = `${message.providerID}/${message.modelID}`;
      const entry = models.get(key) ?? { name: getModelDisplayName(message.modelID), cost: 0 };
      entry.cost += message.cost || 0;
      models.set(key, entry);
    }
  }

  const largest = [...perSession.values()].reduce<number | null>(
    (best, tokens) => (best === null || tokens > best ? tokens : best),
    null
  );
  const priciest = [...models.values()].reduce<{ name: string; cost: number } | null>(
    (best, entry) => (!best || entry.cost > best.cost ? entry : best),
    null
  );

  return {
    totalTokens: stats.totalTokens,
    input: stats.totalInputTokens,
    output: stats.totalOutputTokens,
    reasoning: stats.totalReasoningTokens,
    cacheRead: stats.totalCacheReadTokens,
    cacheWrite: stats.totalCacheWriteTokens,
    cachedInputPercent: stats.cachedInputPercent,
    averagePerSession: stats.totalSessions ? stats.totalTokens / stats.totalSessions : 0,
    averagePerStep: stats.totalSteps ? stats.totalTokens / stats.totalSteps : 0,
    priciestModel: priciest,
    largestSession: largest === null ? null : { tokens: largest },
  };
}

function analyzeProjects(
  collected: CollectedData,
  sessionsByID: Map<string, SessionData>,
  from: number,
  to: number
): ProjectAnalysis {
  const perProject = new Map<string, number>();
  const monthsByProject = new Map<string, Set<string>>();
  const firstMessage = new Map<string, number>();

  for (const message of collected.messages) {
    if (message.time.created < from || message.time.created >= to) continue;
    const session = sessionsByID.get(message.sessionID);
    if (!session || isForkCopy(session, message)) continue;
    perProject.set(session.projectID, (perProject.get(session.projectID) ?? 0) + 1);
    const month = new Date(message.time.created).getFullYear() + "-" + new Date(message.time.created).getMonth();
    const months = monthsByProject.get(session.projectID) ?? new Set<string>();
    months.add(month);
    monthsByProject.set(session.projectID, months);
    const earliest = firstMessage.get(session.id);
    if (earliest === undefined || message.time.created < earliest) {
      firstMessage.set(session.id, message.time.created);
    }
  }

  const meaningful = collected.projects
    .filter((project) => (perProject.get(project.id) ?? 0) >= 5)
    .sort((a, b) => a.time.created - b.time.created || a.id.localeCompare(b.id));

  const multiMonth = meaningful.filter(
    (project) => (monthsByProject.get(project.id)?.size ?? 0) >= 2
  ).length;

  const firstSeenThisYear = meaningful.filter(
    (project) => project.time.created >= from && project.time.created < to
  ).length;

  const order = collected.sessions
    .map((session) => ({
      id: session.projectID,
      time: firstMessage.get(session.id) ?? session.time.created,
    }))
    .sort((a, b) => a.time - b.time);
  let switches = 0;
  for (let index = 1; index < order.length; index++) {
    if (order[index]!.id !== order[index - 1]!.id) switches++;
  }

  return { meaningful: meaningful.length, multiMonth, switches, firstSeenThisYear };
}

function analyzeSessions(
  stats: OpenCodeStats,
  messages: MessageData[],
  sessionsByID: Map<string, SessionData>
): SessionAnalysis {
  const spans = new Map<string, { first: number; last: number; count: number }>();
  for (const message of messages) {
    const span = spans.get(message.sessionID) ?? {
      first: message.time.created,
      last: message.time.created,
      count: 0,
    };
    span.first = Math.min(span.first, message.time.created);
    span.last = Math.max(span.last, message.time.created);
    span.count++;
    spans.set(message.sessionID, span);
  }

  const durations: number[] = [];
  for (const [sessionID, span] of spans) {
    if (sessionsByID.get(sessionID)?.parentID) continue;
    if (span.count < 2) continue;
    const minutes = (span.last - span.first) / 60000;
    if (minutes >= 0) durations.push(minutes);
  }
  durations.sort((a, b) => a - b);

  const median =
    durations.length === 0
      ? null
      : durations.length % 2 === 1
        ? durations[Math.floor(durations.length / 2)]!
        : (durations[durations.length / 2 - 1]! + durations[durations.length / 2]!) / 2;
  const longest = durations.length ? durations[durations.length - 1]! : null;

  const categories = [
    { label: "under 15m", count: 0 },
    { label: "15–59m", count: 0 },
    { label: "1–2h", count: 0 },
    { label: "2h+", count: 0 },
  ];
  for (const minutes of durations) {
    if (minutes < 15) categories[0]!.count++;
    else if (minutes < 60) categories[1]!.count++;
    else if (minutes < 120) categories[2]!.count++;
    else categories[3]!.count++;
  }

  const weeks = new Set<string>();
  for (const date of stats.dailyActivity.keys()) {
    const parsed = new Date(`${date}T12:00:00`);
    const start = new Date(parsed);
    start.setDate(parsed.getDate() - parsed.getDay());
    weeks.add(
      `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}-${String(
        start.getDate()
      ).padStart(2, "0")}`
    );
  }

  return {
    total: stats.totalSessions,
    measured: durations.length,
    medianMinutes: median,
    longestMinutes: longest,
    categories,
    perActiveDay: stats.totalActiveDays ? stats.totalSessions / stats.totalActiveDays : null,
    perActiveWeek: weeks.size ? stats.totalSessions / weeks.size : null,
  };
}

function analyzeDna(input: {
  steps: MessageData[];
  schedule: ScheduleAnalysis;
  models: ModelAnalysis;
  toolAnalysis: ToolAnalysis | null;
  sessions: SessionAnalysis;
  projects: ProjectAnalysis;
}): DnaTrait[] {
  const traits: DnaTrait[] = [];
  const { steps, schedule, models, toolAnalysis, sessions, projects } = input;
  const night = schedule.windows.find((window) => window.name === "Night");
  const early = schedule.windows.find((window) => window.name === "Early morning");

  if (steps.length >= 20 && night && night.share >= 0.35) {
    traits.push({ name: "Night Owl", reason: `${percent(night.share)} of steps after 22:00` });
  }
  if (steps.length >= 20 && early && early.share >= 0.3) {
    traits.push({ name: "Early Bird", reason: `${percent(early.share)} of steps before 09:00` });
  }
  if (sessions.measured >= 5 && (sessions.categories[3]?.count ?? 0) >= 3) {
    traits.push({ name: "Marathon Coder", reason: `${sessions.categories[3]!.count} sessions over 2 hours` });
  }
  if (
    models.totalSteps >= 20 &&
    models.distinctModels >= 4 &&
    models.switches >= 10 &&
    (models.favorite?.share ?? 0) < 0.6
  ) {
    traits.push({
      name: "Experimenter",
      reason: `${models.switches} model switches across ${models.distinctModels} models`,
    });
  }
  if (
    models.totalSteps >= 20 &&
    ((models.favorite?.share ?? 0) >= 0.7 || models.concentration >= 0.5)
  ) {
    traits.push({
      name: "Specialist",
      reason: `${percent(models.favorite?.share ?? models.concentration)} on ${models.favorite?.name ?? "one model"}`,
    });
  }
  if (toolAnalysis && toolAnalysis.totalCalls >= 30 && toolAnalysis.distinctTools >= 8) {
    traits.push({
      name: "Tool Explorer",
      reason: `${toolAnalysis.distinctTools} distinct tools across ${toolAnalysis.totalCalls} calls`,
    });
  }
  if (projects.meaningful >= 3) {
    traits.push({ name: "Multi-Project", reason: `${projects.meaningful} active projects` });
  }

  return traits;
}

function buildNumbers(
  stats: OpenCodeStats,
  models: ModelAnalysis,
  tools: ToolAnalysis | null
): NamedCount[] {
  const numbers: NamedCount[] = [
    { name: "Sessions", count: stats.totalSessions },
    { name: "Steps", count: stats.totalSteps },
    { name: "Tokens", count: stats.totalTokens },
    { name: "Active days", count: stats.totalActiveDays },
    { name: "Best streak", count: stats.maxStreak },
  ];
  if (models.favorite) {
    numbers.push({ name: `Favorite model (${models.favorite.name})`, count: models.favorite.steps });
  }
  if (tools && tools.top[0]) {
    numbers.push({ name: `Top tool (${tools.top[0].name})`, count: tools.top[0].count });
  }
  return numbers;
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

function percent(value: number): string {
  return `${Math.round(value * 100)}%`;
}
