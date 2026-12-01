import type { OpenCodeStats } from "./types";
import { formatCost, formatNumber } from "./utils/format";

/** Build the terminal summary. Every entry is a line; no booleans can leak. */
export function buildSummaryLines(stats: OpenCodeStats): string[] {
  const lines = [
    `Sessions:      ${formatNumber(stats.totalSessions)}`,
    `Subagents:     ${formatNumber(stats.totalSubagents)}`,
    `Prompts:       ${formatNumber(stats.totalPrompts)}`,
    `Steps:         ${formatNumber(stats.totalSteps)}`,
    `Total Tokens:  ${formatNumber(stats.totalTokens)}`,
    `Input:         ${formatNumber(stats.totalInputTokens)}`,
    `Output:        ${formatNumber(stats.totalOutputTokens)}`,
    `Reasoning:     ${formatNumber(stats.totalReasoningTokens)}`,
    `Cache Read:    ${formatNumber(stats.totalCacheReadTokens)}`,
    `Cache Write:   ${formatNumber(stats.totalCacheWriteTokens)}`,
    `Cached Input:  ${formatPercent(stats.cachedInputPercent)}`,
    `Projects:      ${formatNumber(stats.totalProjects)}`,
    `Active Days:   ${formatNumber(stats.totalActiveDays)}`,
    `Streak:        ${stats.maxStreak} days`,
    `Cost:          ${formatCost(stats.totalCost)}`,
  ];

  if (stats.mostActiveDay) {
    lines.push(`Most Active:   ${stats.mostActiveDay.formattedDate}`);
  }

  return lines;
}

function formatPercent(value: number): string {
  return `${value >= 10 ? value.toFixed(1) : value.toFixed(2)}%`;
}
