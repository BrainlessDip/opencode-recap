// Storage detection. Decides which OpenCode storage format(s) are usable by
// inspecting the on-disk shape, never by trusting a version string.
//
// Shapes verified against the OpenCode tags:
//   v2.x: session_v2 + session_message (+ project), migrations in `migration`
//   v1.x: session + message (snake_case token columns + JSON message data)
//   older: JSON tree under <data>/storage

import { dirname, isAbsolute, join, normalize } from "node:path";
import { Database } from "bun:sqlite";
import type { CheckedPath, StorageFormat } from "../types";
import {
  defaultStorageIo,
  errorCode,
  errorMessage,
  type StorageIo,
} from "./io";
import {
  getDataDirCandidates,
  getDbCandidates,
  resolvePathEnv,
  type PathEnv,
} from "./paths";

export interface DetectedStore {
  format: StorageFormat;
  dataDir: string;
  path: string;
  database?: string;
  storage?: string;
  schemaVersion?: string | null;
}

export interface DetectionResult {
  stores: DetectedStore[];
  dataDir: string | null;
  database: string | null;
  legacyStorage: string | null;
  formats: StorageFormat[];
  schemaVersion: string | null;
  checked: CheckedPath[];
  notes: string[];
  reason?:
    | "not-found"
    | "unsupported-format"
    | "unreadable"
    | "override-invalid";
}

type ProbeResult =
  | { format: StorageFormat; schemaVersion: string | null }
  | { error: string };

// Columns the readers actually depend on. A database missing these is not a
// usable OpenCode store, even if the table names are present.
const REQUIRED_COLUMNS: Record<
  Exclude<StorageFormat, "files-v1">,
  Record<string, string[]>
> = {
  "sqlite-v2": {
    session_v2: ["id", "time_created", "tokens_input", "tokens_output"],
    session_message: ["id", "session_id", "type", "time_created", "data"],
  },
  "sqlite-v1": {
    session: ["id", "time_created"],
    message: ["id", "session_id", "time_created", "data"],
  },
};

function tableColumns(db: Database, table: string): Set<string> {
  const rows = db
    .query(`pragma table_info("${table}")`)
    .all() as Array<{ name: string }>;
  return new Set(rows.map((row) => String(row.name)));
}

function readSchemaVersion(db: Database, tables: Set<string>): string | null {
  try {
    if (tables.has("migration")) {
      const row = db
        .query("select id from migration order by time_completed desc limit 1")
        .get() as { id?: string } | null;
      if (row?.id) return String(row.id);
    }
    // Databases upgraded from the Drizzle journal keep only timestamps.
    if (tables.has("__drizzle_migrations")) {
      const row = db
        .query(
          "select created_at from __drizzle_migrations order by created_at desc limit 1"
        )
        .get() as { created_at?: number } | null;
      if (row?.created_at) {
        return `drizzle:${new Date(Number(row.created_at)).toISOString()}`;
      }
    }
  } catch {
    // A journal we cannot read is not fatal: the schema version is diagnostic.
  }
  return null;
}

function probeDatabase(dbPath: string): ProbeResult {
  let db: Database | undefined;
  try {
    db = new Database(dbPath, { readonly: true });
    const rows = db
      .query("select name from sqlite_master where type = 'table'")
      .all() as Array<{ name: string }>;
    const tables = new Set(rows.map((row) => row.name));

    let format: StorageFormat | null = null;
    if (tables.has("session_v2") && tables.has("session_message")) {
      format = "sqlite-v2";
    } else if (tables.has("session") && tables.has("message")) {
      format = "sqlite-v1";
    }
    if (!format) return { error: "no OpenCode tables found" };

    const missing: string[] = [];
    for (const [table, columns] of Object.entries(REQUIRED_COLUMNS[format])) {
      if (!tables.has(table)) {
        missing.push(`${table} (table)`);
        continue;
      }
      const present = tableColumns(db, table);
      for (const column of columns) {
        if (!present.has(column)) missing.push(`${table}.${column}`);
      }
    }
    if (missing.length > 0) {
      return { error: `missing columns: ${missing.join(", ")}` };
    }

    return { format, schemaVersion: readSchemaVersion(db, tables) };
  } catch (error) {
    return { error: errorMessage(error) };
  } finally {
    db?.close();
  }
}

export async function detectStorage(
  input: PathEnv = resolvePathEnv(),
  io: StorageIo = defaultStorageIo
): Promise<DetectionResult> {
  const checked: CheckedPath[] = [];
  const notes: string[] = [];
  const dataDirs = getDataDirCandidates(input);
  const override = input.env.OPENCODE_DB;

  // An explicit OPENCODE_DB is authoritative: it is probed on its own and an
  // invalid value is an error, never a silent fallback to discovered stores.
  if (override) {
    const path =
      override === ":memory:"
        ? ":memory:"
        : isAbsolute(override)
        ? normalize(override)
        : dataDirs[0]
        ? join(dataDirs[0], override)
        : null;

    notes.push(
      override === ":memory:"
        ? "OPENCODE_DB=:memory: cannot be read"
        : `OPENCODE_DB override: ${override}`
    );

    const result =
      path && override !== ":memory:" ? probeDatabase(path) : undefined;

    if (!path || !result || !("format" in result)) {
      const detail =
        override === ":memory:"
          ? "in-memory database cannot be read"
          : !path
          ? "relative path with no discoverable data directory"
          : result && "error" in result
          ? result.error
          : "not a readable OpenCode database";
      checked.push({ path: path ?? override, status: "invalid", detail });
      for (const dataDir of dataDirs) {
        checked.push({
          path: dataDir,
          status: "skipped",
          detail: "OPENCODE_DB is set",
        });
      }
      return {
        stores: [],
        dataDir: path ? dirname(path) : null,
        database: null,
        legacyStorage: null,
        formats: [],
        schemaVersion: null,
        checked,
        notes,
        reason: "override-invalid",
      };
    }

    checked.push({ path, status: "found", detail: result.format });
    for (const dataDir of dataDirs) {
      checked.push({
        path: dataDir,
        status: "skipped",
        detail: "OPENCODE_DB is set",
      });
    }
    return {
      stores: [
        {
          format: result.format,
          dataDir: dirname(path),
          path,
          database: path,
          schemaVersion: result.schemaVersion,
        },
      ],
      dataDir: dirname(path),
      database: path,
      legacyStorage: null,
      formats: [result.format],
      schemaVersion: result.schemaVersion,
      checked,
      notes,
    };
  }

  const stores: DetectedStore[] = [];
  const probedDbs = new Set<string>();
  let readableDataDirs = 0;

  for (const dataDir of dataDirs) {
    let entries: string[];
    try {
      entries = await io.readdir(dataDir);
      readableDataDirs++;
      checked.push({ path: dataDir, status: "found" });
    } catch (error) {
      const code = errorCode(error);
      checked.push({
        path: dataDir,
        status: code === "ENOENT" || code === "ENOTDIR" ? "missing" : "unreadable",
        detail: code ?? errorMessage(error),
      });
      continue;
    }

    for (const dbPath of getDbCandidates(dataDir, entries, input)) {
      if (probedDbs.has(dbPath)) continue;
      probedDbs.add(dbPath);
      const result = probeDatabase(dbPath);
      if ("format" in result) {
        stores.push({
          format: result.format,
          dataDir,
          path: dbPath,
          database: dbPath,
          schemaVersion: result.schemaVersion,
        });
        checked.push({
          path: dbPath,
          status: "found",
          detail: result.schemaVersion
            ? `${result.format}, schema ${result.schemaVersion}`
            : result.format,
        });
      } else {
        checked.push({ path: dbPath, status: "invalid", detail: result.error });
      }
    }

    const storagePath = join(dataDir, "storage");
    let storageEntries: string[] | null = null;
    try {
      storageEntries = await io.readdir(storagePath);
    } catch (error) {
      const code = errorCode(error);
      if (code !== "ENOENT" && code !== "ENOTDIR") {
        checked.push({ path: storagePath, status: "unreadable", detail: code ?? errorMessage(error) });
      }
    }

    if (storageEntries) {
      const sessionPath = join(storagePath, "session");
      try {
        const info = await io.stat(sessionPath);
        if (info.isDirectory()) {
          stores.push({
            format: "files-v1",
            dataDir,
            path: storagePath,
            storage: storagePath,
          });
          checked.push({ path: sessionPath, status: "found", detail: "files-v1" });
        } else {
          checked.push({ path: sessionPath, status: "invalid", detail: "not a directory" });
        }
      } catch (error) {
        const code = errorCode(error);
        checked.push({
          path: sessionPath,
          status: code === "ENOENT" || code === "ENOTDIR" ? "missing" : "unreadable",
          detail: code ?? errorMessage(error),
        });
      }
    }
  }

  const formats = [...new Set(stores.map((store) => store.format))];
  const firstDatabase = stores.find((store) => store.database)?.database ?? null;
  const firstStorage = stores.find((store) => store.storage)?.storage ?? null;
  const firstDataDir = stores[0]?.dataDir ?? null;
  const schemaVersion =
    stores.find((store) => store.schemaVersion)?.schemaVersion ?? null;

  let reason: DetectionResult["reason"];
  if (stores.length === 0) {
    if (checked.some((entry) => entry.status === "unreadable")) {
      reason = "unreadable";
    } else if (readableDataDirs === 0) {
      reason = "not-found";
    } else {
      reason = "unsupported-format";
    }
  }

  return {
    stores,
    dataDir: firstDataDir,
    database: firstDatabase,
    legacyStorage: firstStorage,
    formats,
    schemaVersion,
    checked,
    notes,
    reason,
  };
}
