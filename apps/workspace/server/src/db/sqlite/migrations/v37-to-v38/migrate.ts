import type { DatabaseSync } from "node:sqlite";

/** V37 -> V38: store the account's network country and region; no row is rewritten. */
export function migrateV37ToV38(database: DatabaseSync): void {
  database.exec("BEGIN IMMEDIATE");
  try {
    database.exec(`
ALTER TABLE users ADD COLUMN country_code TEXT;
ALTER TABLE users ADD COLUMN region_code TEXT;

PRAGMA user_version = 38;`);
    if (database.prepare("PRAGMA foreign_key_check").all().length)
      throw new Error("V38 migration failed foreign_key_check.");
    if (database.prepare("PRAGMA integrity_check").get()?.integrity_check !== "ok")
      throw new Error("V38 migration failed integrity_check.");
    database.exec("COMMIT");
  } catch (error) {
    if (database.isTransaction) database.exec("ROLLBACK");
    throw error;
  }
}
