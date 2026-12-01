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
| `session_v2` | `id`, `time_created`, `time_updated`, `tokens_input`, `tokens_output`, `tokens_reasoning`, `tokens_cache_read`, `tokens_cache_write`, `cost`, `model`, `project_id`, `version` |
| `session_message` | `id`, `session_id`, `type`, `time_created`, `data` |
| `project` | `id`, `worktree`, `vcs_dir`, `vcs`, `time_created` |

`session_message.type` is the message kind. Only `user` and `assistant` are
counted; `system`, `synthetic`, `idle`, `shell`, `compaction`,
`agent-switched`, and `model-switched` are events, not messages. Message usage
lives in the JSON `data` column (`tokens`, `cost`, `model`, `time`).

Schema version: the newest row of the `migration` table (`id`,
`time_completed`). Databases upgraded from the older Drizzle journal are read
from `__drizzle_migrations` instead.

### v1 SQLite (`sqlite-v1`)

Same database file, older tables. On an upgraded install they sit next to the
v2 tables.

| Table | Columns |
|---|---|
| `session` | `id`, `time_created`, `time_updated`, `tokens_*`, `cost`, `model` |
| `message` | `id`, `session_id`, `time_created`, `data` |

`message.data` is JSON with `role`, `tokens`, `cost`, `modelID`, `providerID`.
When the same message exists in both generations, the v2 row wins.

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

- Sessions are filtered by creation year.
- Messages are filtered by creation year; only `user` and `assistant` count.
- Tokens: `input`, `output`, `reasoning`, and cache read/write, from messages.
- Cost: `opencode` provider cost is reported as Zen cost; other providers are
  estimated from the bundled models.dev pricing.
- Session totals are used only for a session that has no token-bearing
  messages, applied once for the whole session. Session and message totals are
  never summed together, so upgraded stores cannot double count.

## Read-only guarantees

The database is opened with SQLite `readonly` and only `SELECT` queries run.
No migration, vacuum, journal change, or write is issued to the user's data.
A locked, unreadable, or corrupt database is reported in diagnostics and in
`--debug`, not repaired.

## Limitations

- Detected OpenCode version comes from the `version` recorded on sessions; it
  is the version that wrote them, not necessarily the currently installed one.
- A session-level fallback is all-time for that session, because OpenCode
  stores session aggregates as cumulative totals.
- Schema validation covers the columns the reader depends on, not every column
  a future OpenCode release may add.
