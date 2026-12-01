// Storage detection. Decides which OpenCode storage format(s) are usable by
// inspecting the on-disk shape, never by trusting a version string.

import { join } from "node:path";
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
}

export interface DetectionResult {
  stores: DetectedStore[];
  dataDir: string | null;
  database: string | null;
  legacyStorage: string | null;
  formats: StorageFormat[];
  checked: CheckedPath[];
  notes: string[];
  reason?: "not-found" | "unsupported-format" | "unreadable";
}

type ProbeResult = { format: StorageFormat } | { error: string };

function probeDatabase(dbPath: string): ProbeResult {
  let db: Database | undefined;
  try {
    db = new Database(dbPath, { readonly: true });
    const rows = db
      .query("select name from sqlite_master where type = 'table'")
      .all() as Array<{ name: string }>;
    const tables = new Set(rows.map((row) => row.name));

    if (tables.has("session_v2") && tables.has("session_message")) {
      return { format: "sqlite-v2" };
    }
    if (tables.has("session") && tables.has("message")) {
      return { format: "sqlite-v1" };
    }
    return { error: "no OpenCode tables found" };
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
  const stores: DetectedStore[] = [];
  const probedDbs = new Set<string>();
  let readableDataDirs = 0;

  const dataDirs = getDataDirCandidates(input);
  const override = input.env.OPENCODE_DB;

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
        });
        checked.push({ path: dbPath, status: "found", detail: result.format });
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

  if (override) {
    notes.push(
      override === ":memory:"
        ? "OPENCODE_DB=:memory: cannot be read"
        : `OPENCODE_DB override: ${override}`
    );
  }

  const formats = [...new Set(stores.map((store) => store.format))];
  const firstDatabase = stores.find((store) => store.database)?.database ?? null;
  const firstStorage = stores.find((store) => store.storage)?.storage ?? null;
  const firstDataDir = stores[0]?.dataDir ?? null;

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
    checked,
    notes,
    reason,
  };
}
