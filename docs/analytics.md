# Deep analytics (`--more`)

Every number in the deep report comes from the same records the recap already
reads: assistant messages, tool parts, projects, and recorded usage events.
Nothing is inferred from model prices, file names, or wall-clock guesses.

## Scope

- Only messages created inside the selected year are analyzed.
- Messages copied into a fork before the fork was created are excluded, exactly
  as in the verified recap pipeline.
- Tool parts are read only with `--more`, from `session_part` (v2) or `part`
  (v1) in the database, or `storage/part/` for v1 files.
- Tool statuses: `completed` → success, `error` → error, anything else → unknown.
  A missing status is never counted as a success.
- All dates and hours use the local timezone, matching the year bounds and the
  existing daily-activity heatmap.

## Developer DNA

A trait appears only when its minimum sample is met. Traits are independent and
can stack.

| Trait             | Minimum   | Rule                                                      |
| ----------------- | --------- | --------------------------------------------------------- |
| Night Owl         | 20 steps  | ≥ 35% of steps between 22:00 and 04:59                    |
| Early Bird        | 20 steps  | ≥ 30% of steps between 05:00 and 08:59                    |
| Marathon Coder    | 5 sessions with measured duration | ≥ 3 sessions of 120 minutes or more |
| Experimenter      | 20 model steps | ≥ 4 models, ≥ 10 switches, favorite < 60% of steps   |
| Specialist        | 20 model steps | favorite ≥ 70% of steps or HHI ≥ 0.50                |
| Tool Explorer     | 30 calls  | ≥ 8 distinct tools                                        |
| Multi-Project     | —         | ≥ 3 projects with at least 5 messages each                |

When nothing qualifies the report prints a neutral line instead of a guess.

## Activity

- Active days, weekday counts, streaks, and most active day come from the
  verified `OpenCodeStats` values.
- Month totals sum the daily step counts.
- Month-over-month change is printed only when the previous month has activity.
- Consistency is normalized entropy of daily volume:
  `H = -Σ p ln p`, `consistency = H / ln(activeDays)`. It measures how evenly
  work is spread, not how productive it was. One active day scores 1; no
  activity scores 0.

## Schedule

- 24 local-hour buckets, built from assistant steps.
- Windows: Night 22–05, Early morning 05–09, Morning 09–12, Afternoon 12–18,
  Evening 18–22.
- Peak hours are the best contiguous three-hour bucket.
- Weekday/weekend shares are omitted unless both sides have at least 10 steps.

## Models

- Favorite is the model with the most steps.
- Highest cost uses recorded message cost only. Free/paid classification is not
  attempted because the fetched model metadata is not a reliable price source.
- Most tokens per step is `tokens / steps` for models with at least one step.
- Switches count changes in provider/model/variant in chronological order.
- Concentration is the Herfindahl index over step shares: 1 means a single
  model, lower values mean a wider spread.

## Tools

- Totals and status counts come from normalized tool parts.
- Success rate divides successes by successes plus errors; unknown statuses are
  excluded from both sides and from the denominator.
- Reliability is only compared for tools with at least 10 known-status calls.
- Common pairs count sessions in which two tools both appear.
- The section is omitted entirely when no tool parts were collected.

## Tokens and cost

Totals, cached input, and cost are reused from the verified recap pipeline. No
second calculation path exists.

- Cached input: `cacheRead / (input + cacheRead + cacheWrite) × 100`.
- Averages divide the verified totals by root-session count and step count.
- Largest session sums recorded tokens for one session's assistant messages.
- Cost is recorded cost only; it is never estimated from model prices.

## Projects

- A project is meaningful when it has at least 5 messages in the year.
- Multi-month counts meaningful projects active in two or more months.
- Switching counts project changes in chronological session order.
- First seen this year uses the project's recorded creation time.
- Project names and paths never leave the data layer. Reports use counts only.

## Sessions

- Total sessions are root sessions, matching the recap.
- Duration is the observed span between the earliest and latest message in a
  session. It is omitted when fewer than two messages have timestamps, and
  `session.time.updated` is never used as a substitute.
- Categories: under 15 minutes, 15–59 minutes, 1–2 hours, 2 hours or more.
- Per active day/week divides root sessions by days and weeks with activity.

## Insights

Deterministic templates, ranked, capped at four. A fact already stated as a DNA
trait is not repeated. Weak or insufficient evidence is omitted rather than
phrased as a maybe.

## Deliberate omissions

- No free/paid model split.
- No "Persistent Debugger" trait: tool failures do not prove intent.
- No estimated cost, invented timestamps, or fabricated session durations.
- No second database reader and no extra queries in normal mode.
