#!/usr/bin/env bun

import { generateImage } from "../src/image/generator";
import type { OpenCodeStats } from "../src/types";
import { join } from "node:path";

// Generate realistic sample data
function generateDemoStats(): OpenCodeStats {
  const year = 2025;

  // Generate daily activity data for the whole year
  const dailyActivity = new Map<string, number>();
  const startDate = new Date(year, 6, 1);
  const endDate = new Date(year, 11, 31);

  // Create realistic activity patterns
  for (let d = new Date(startDate); d <= endDate; d.setDate(d.getDate() + 1)) {
    const dateStr = d.toISOString().split("T")[0];
    const dayOfWeek = d.getDay();

    // Higher activity on weekdays
    const isWeekday = dayOfWeek >= 1 && dayOfWeek <= 5;
    const baseChance = isWeekday ? 0.75 : 0.4;

    if (Math.random() < baseChance) {
      // Generate activity count with realistic distribution
      const count = Math.floor(Math.random() * 25) + 1;
      dailyActivity.set(dateStr, count);
    }
  }

  // Create a streak period (highlight these days)
  const maxStreakDays = new Set<string>();
  const streakStart = new Date(year, 9, 1); // October
  for (let i = 0; i < 21; i++) {
    const d = new Date(streakStart);
    d.setDate(d.getDate() + i);
    const dateStr = d.toISOString().split("T")[0];
    maxStreakDays.add(dateStr);
  }

  // Weekday activity distribution
  const weekdayCounts: [number, number, number, number, number, number, number] = [
    142, // Sunday
    287, // Monday
    312, // Tuesday
    298, // Wednesday
    305, // Thursday
    276, // Friday
    168, // Saturday
  ];

  const maxWeekdayCount = Math.max(...weekdayCounts);
  const mostActiveWeekday = weekdayCounts.indexOf(maxWeekdayCount);
  const weekdayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

  return {
    year,
    diagnostics: {
      found: true,
      formats: ["sqlite-v2"],
      dataDir: null,
      database: null,
      legacyStorage: null,
      schemaVersion: "20260101000000_demo",
      opencodeVersion: "2.4.3",
      checked: [],
      counts: {
        sessions: 1247,
        messages: 78837,
        userMessages: 18234,
        assistantMessages: 60603,
        projects: 23,
        ignoredEvents: 0,
      },
      aggregation: "message",
      notes: [],
    },
    firstSessionDate: startDate,
    daysSinceFirstSession: Math.floor((endDate.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24)),

    totalSessions: 1247,
    totalSubagents: 86,
    totalPrompts: 18234,
    totalSteps: 60603,
    totalMessages: 78837,
    totalProjects: 23,
    totalActiveDays: dailyActivity.size,

    totalInputTokens: 45_200_000,
    totalOutputTokens: 12_800_000,
    totalReasoningTokens: 3_100_000,
    totalCacheReadTokens: 210_000_000,
    totalCacheWriteTokens: 500_000,
    totalTokens: 271_600_000,
    cachedInputPercent: 82.2,

    totalCost: 127.45,

    topModels: [
      { id: "anthropic/claude-sonnet-4#default", name: "Claude Sonnet 4", providerId: "anthropic", steps: 4521, tokens: 120_000_000, cost: 81.2 },
      { id: "openai/gpt-4o#default", name: "GPT-4o", providerId: "openai", steps: 2134, tokens: 71_000_000, cost: 32.4 },
      { id: "anthropic/claude-opus-4#default", name: "Claude Opus 4", providerId: "anthropic", steps: 1289, tokens: 43_000_000, cost: 13.85 },
    ],

    topProviders: [
      { id: "anthropic", name: "Anthropic", steps: 5810, tokens: 163_000_000, cost: 95.05 },
      { id: "openai", name: "OpenAI", steps: 2134, tokens: 71_000_000, cost: 32.4 },
      { id: "google", name: "Google", steps: 990, tokens: 24_000_000, cost: 0 },
    ],

    maxStreak: 21,
    currentStreak: 8,
    maxStreakDays,

    dailyActivity,

    mostActiveDay: {
      date: "2025-10-15",
      count: 47,
      formattedDate: "Oct 15",
    },

    weekdayActivity: {
      counts: weekdayCounts,
      mostActiveDay: mostActiveWeekday,
      mostActiveDayName: weekdayNames[mostActiveWeekday],
      maxCount: maxWeekdayCount,
    },
  };
}

async function main() {
  console.log("Generating demo wrapped image...");

  const stats = generateDemoStats();
  const image = await generateImage(stats);

  const outputPath = join(import.meta.dir, "..", "assets", "images", "demo-wrapped.png");
  await Bun.write(outputPath, image.fullSize);

  console.log(`Demo image saved to: ${outputPath}`);
}

main().catch(console.error);
