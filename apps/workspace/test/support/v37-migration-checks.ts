import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  CURRENT_SQLITE_PRODUCT_SCHEMA_VERSION,
  type SqliteDatabase,
} from "../../server/src/db/sqlite/connection.js";
import { DROP_V38_SQL, withoutV38Columns } from "./v38-downgrade.js";

export function verifyV37Migration(open: (filename: string) => SqliteDatabase): void {
  const root = mkdtempSync(join(tmpdir(), "workspace-v37-"));
  const schema = readFileSync(
    new URL("../../server/src/db/sqlite/schema.sql", import.meta.url),
    "utf8",
  );
  const fixture = (filename: string, seeded: boolean) => {
    const db = new DatabaseSync(filename);
    db.exec(schema);
    db.exec(DROP_V38_SQL);
    db.exec("PRAGMA user_version = 37");
    if (seeded) {
      db.exec(`
        INSERT INTO users (id, username, display_name, created_at, updated_at) VALUES ('u', 'owner', 'Owner', 1, 2);
        INSERT INTO spaces (id, type, name, slug, owner_user_id, created_at, updated_at) VALUES ('t', 'team', 'Team', 'team', 'u', 1, 2);
      `);
    }
    return db;
  };
  const snapshot = (db: DatabaseSync) =>
    db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all()
      .map(({ name }) => [
        name,
        withoutV38Columns(String(name), db.prepare(`SELECT * FROM ${name} ORDER BY rowid`).all()),
      ]);
  const version = (db: DatabaseSync) => db.prepare("PRAGMA user_version").get()?.user_version;
  const locationColumns = (db: DatabaseSync) =>
    db
      .prepare("PRAGMA table_info(users)")
      .all()
      .map(({ name }) => String(name))
      .slice(-2);
  try {
    for (const seeded of [false, true]) {
      const filename = join(root, `case-${seeded}.sqlite`);
      const old = fixture(filename, seeded);
      const before = snapshot(old);
      old.close();
      const migrated = open(filename);
      const db = migrated.connection;
      assert.equal(version(db), CURRENT_SQLITE_PRODUCT_SCHEMA_VERSION);
      assert.deepEqual(snapshot(db), before);
      assert.deepEqual(locationColumns(db), ["country_code", "region_code"]);
      if (seeded) {
        assert.deepEqual(
          { ...db.prepare("SELECT country_code, region_code FROM users WHERE id = 'u'").get() },
          {
            country_code: null,
            region_code: null,
          },
        );
        db.exec("UPDATE users SET country_code = 'CN', region_code = 'ZJ' WHERE id = 'u'");
        assert.deepEqual(
          { ...db.prepare("SELECT country_code, region_code FROM users WHERE id = 'u'").get() },
          {
            country_code: "CN",
            region_code: "ZJ",
          },
        );
        db.exec("UPDATE users SET country_code = NULL, region_code = NULL WHERE id = 'u'");
        assert.deepEqual(snapshot(db), before);
      }
      assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
      assert.equal(db.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
      migrated.close();
      const backups = () =>
        readdirSync(root).filter((name) => name.startsWith(`case-${seeded}.sqlite.v37-backup-`));
      assert.equal(backups().length, 1);
      const backup = new DatabaseSync(join(root, backups()[0]!), { readOnly: true });
      assert.equal(version(backup), 37);
      assert.deepEqual(snapshot(backup), before);
      backup.close();
      const restarted = open(filename);
      assert.deepEqual(snapshot(restarted.connection), before);
      assert.equal(version(restarted.connection), CURRENT_SQLITE_PRODUCT_SCHEMA_VERSION);
      restarted.close();
      assert.equal(backups().length, 1);
    }
    const filename = join(root, "rollback.sqlite");
    const broken = fixture(filename, true);
    broken.exec(
      "PRAGMA foreign_keys = OFF; INSERT INTO spaces (id, type, name, owner_user_id, created_at, updated_at) VALUES ('orphan', 'team', 'Orphan', 'missing', 1, 2)",
    );
    const before = snapshot(broken);
    broken.close();
    assert.throws(
      () => open(filename),
      new RegExp(
        `V37 to V${CURRENT_SQLITE_PRODUCT_SCHEMA_VERSION} migration failed.*rolled back.*backup`,
      ),
    );
    const backup = readdirSync(root).find((name) =>
      name.startsWith("rollback.sqlite.v37-backup-"),
    )!;
    for (const name of ["rollback.sqlite", backup]) {
      const db = new DatabaseSync(join(root, name), { readOnly: true });
      assert.equal(version(db), 37);
      assert.deepEqual(snapshot(db), before);
      assert.equal(
        db
          .prepare("PRAGMA table_info(users)")
          .all()
          .some(({ name }) => name === "country_code"),
        false,
      );
      assert.equal(
        db
          .prepare("PRAGMA table_info(users)")
          .all()
          .some(({ name }) => name === "region_code"),
        false,
      );
      assert.equal(db.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
      db.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
