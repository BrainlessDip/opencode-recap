# OpenCode storage compatibility

This is the reference the storage readers are written against. It was verified
against the published OpenCode source (`v1.19.x` and `v2.x`) and against real
local databases, not inferred from a version number. The tool never guesses:
detection goes by the on-disk shape.

## Data directories

OpenCode uses an XDG data directory on every platform
(`(XDG_DATA_HOME ?? ~/.local/share)/opencode`). Data directory candidates, in
probe order:

1. `$XDG_DATA_HOME/opencode`
2. `~/.local/share/opencode`
3. Windows: `%APPDATA%\opencode`, then `%LOCALAPPDATA%\opencode`
4. macOS: `~/Library/Application Support/opencode`

`OPENCODE_DB`, when set, overrides database discovery entirely: it is resolved
as absolute or relative to the first data directory and must be a readable
OpenCode database, otherwise the command fails with the path and reason.

A candidate is used only if it contains a recognized store. Because an upgrade
can leave several generations in one directory, all valid stores are read and
merged; sessions and messages are deduplicated by ID.

## Formats

### v2 SQLite (`sqlite-v2`)

Database: `<dataDir>/opencode.db` (also `opencode-next.db`,
`opencode-<channel>.db`).

Required tables and the columns the reader uses:

| Table | Columns |
|---|---|
| `session_v2` | `id`, `time_created`, `time_updated`, `fork_session_id`, `tokens_*`, `cost`, `model`, `project_id`, `parent_id`, `version` |
| `session_message` | `id`, `session_id`, `type`, `time_created`, `data` |
| `event` | `aggregate_id`, `type`, `data`, `created` |
| `project` | `id`, `worktree`, `vcs_dir`, `vcs`, `time_created` |

`session_message.type` is the message kind. Only `user` and `assistant` are
counted; `system`, `synthetic`, `idle`, `shell`, `compaction`,
`agent-switched`, and `model-switched` are events, not messages. Message usage
lives in the JSON `data` column (`tokens`, `cost`, `model`, `time`).

Compaction usage is recorded separately as `session.usage.recorded.1` rows in
the `event` table. Only events with `data.source = "compaction"` are included,
matching the official statistics command.

Schema version: the newest row of the `migration` table (`id`,
`time_completed`). Databases upgraded from the older Drizzle journal are read
from `__drizzle_migrations` instead.

### v1 SQLite (`sqlite-v1`)

Same database file, older tables. On an upgraded install they sit next to the
v2 tables, but only the v2 tables are read.

| Table | Columns |
|---|---|
| `session` | `id`, `time_created`, `time_updated`, `tokens_*`, `cost`, `model` |
| `message` | `id`, `session_id`, `time_created`, `data` |

`message.data` is JSON with `role`, `tokens`, `cost`, `modelID`, `providerID`.
These tables are read only when `session_message` is absent. An upgraded
database keeps them for migration, but the current release no longer reads
them, so including both would count old rows twice or show rows the official
statistics command ignores.

### Legacy JSON (`files-v1`)

Older builds stored one JSON file per record:

```
<dataDir>/storage/session/<projectID>/<sessionID>.json
<dataDir>/storage/message/<sessionID>/<messageID>.json
<dataDir>/storage/part/<messageID>/<partID>.json
<dataDir>/storage/project/<projectID>.json
```

Flat session files (`storage/session/<sessionID>.json`) are also accepted.
Malformed or truncated files are skipped and counted, never fatal.

## What is counted

The totals follow `packages/core/src/session/stats.ts` in OpenCode v2.4.3.

- Sessions and subagents are the sessions that have a `user` or `assistant`
  message in the requested year. A session with `parent_id` is a subagent.
- Prompts are `user` messages in root sessions; steps are `assistant` messages
  in every session, including subagents.
- Tokens are the five recorded fields: `input`, `output`, `reasoning`,
  `cache.read`, and `cache.write`, summed over assistant messages. Total tokens
  is their sum; cached input is `cache.read` over input plus cache read/write.
- Cost is the recorded `cost` on assistant messages plus compaction usage
  events. Nothing is estimated from model pricing.
- Messages created before a fork session's own creation time are ignored.
- Model and provider rankings aggregate assistant steps by total tokens.
- Activity and streaks count assistant steps per day.

## Read-only guarantees

The database is opened with SQLite `readonly` and only `SELECT` queries run.
No migration, vacuum, journal change, or write is issued to the user's data.
A locked, unreadable, or corrupt database is reported in diagnostics and in
`--debug`, not repaired.

## Limitations

- Detected OpenCode version comes from the `version` recorded on sessions; it
  is the version that wrote them, not necessarily the currently installed one.
- Session-level `tokens` and `cost` columns are not part of the totals; the
  official statistics command aggregates messages instead.
- Tool usage is not reported here.
- Schema validation covers the columns the reader depends on, not every column
  a future OpenCode release may add.
