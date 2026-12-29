import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Express } from "express";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { createMetricsApplication } from "../src/app.js";
import { openSqliteMetricsStore } from "../src/sqlite-store.js";

interface Fixture {
  readonly directory: string;
  readonly filename: string;
  readonly collaborationFilename: string;
  dispose(): void;
}

function at(value: string): number {
  return Date.parse(value);
}

function createFixture(): Fixture {
  const directory = mkdtempSync(join(tmpdir(), "metrics-api-growth-"));
  const filename = join(directory, "workspace.sqlite");
  const collaborationFilename = join(directory, "univer-collaboration.sqlite");
  const product = new DatabaseSync(filename);
  try {
    product.exec(`
      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        email TEXT,
        country_code TEXT
      );
      CREATE TABLE password_credentials (
        user_id TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE external_identities (
        provider TEXT NOT NULL,
        provider_subject TEXT NOT NULL,
        user_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (provider, provider_subject)
      );
      CREATE TABLE nodes (
        id TEXT PRIMARY KEY,
        created_by TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE resources (
        id TEXT PRIMARY KEY,
        node_id TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE worktree_node_intents (
        worktree_id TEXT NOT NULL,
        unit_id TEXT NOT NULL,
        created_by TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE operations (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        state TEXT NOT NULL,
        actor_user_id TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
    `);
    const insertUser = product.prepare(
      "INSERT INTO users (id, kind, created_at, email) VALUES (?, ?, ?, ?)",
    );
    insertUser.run("signup-email", "human", at("2026-01-01T10:00:00.000Z"), "email@example.com");
    insertUser.run("signup-github", "human", at("2026-01-01T11:00:00.000Z"), null);
    insertUser.run("signup-google", "human", at("2026-01-01T12:00:00.000Z"), "google@example.com");
    insertUser.run("signup-password", "human", at("2026-01-01T13:00:00.000Z"), null);
    insertUser.run("signup-discord", "human", at("2026-01-01T14:00:00.000Z"), null);
    insertUser.run("signup-unknown", "human", at("2026-01-01T15:00:00.000Z"), null);
    insertUser.run(
      "signup-email-later",
      "human",
      at("2026-01-01T16:00:00.000Z"),
      "later@example.com",
    );
    insertUser.run("signup-agent", "agent", at("2026-01-01T17:00:00.000Z"), null);
    const setCountry = product.prepare("UPDATE users SET country_code = ? WHERE id = ?");
    setCountry.run("CN", "signup-email");
    setCountry.run("US", "signup-github");
    setCountry.run("US", "signup-google");
    setCountry.run("CN", "signup-password");
    setCountry.run("JP", "signup-email-later");
    setCountry.run("US", "signup-agent");
    const cohort: readonly (readonly [string, string])[] = [
      ["edit-a", "2026-01-02T10:00:00.000Z"],
      ["edit-b", "2026-01-02T20:00:00.000Z"],
      ["edit-c", "2026-01-02T05:00:00.000Z"],
      ["edit-d", "2026-01-02T06:00:00.000Z"],
      ["edit-e", "2026-01-02T07:00:00.000Z"],
      ["edit-f", "2026-01-02T08:00:00.000Z"],
      ["edit-g", "2026-01-02T09:00:00.000Z"],
      ["edit-h", "2026-01-02T09:30:00.000Z"],
    ];
    for (const [id, registeredAt] of cohort) {
      insertUser.run(id, "human", at(registeredAt), null);
    }
    insertUser.run("edit-i", "human", at("2026-01-03T10:00:00.000Z"), null);

    product
      .prepare("INSERT INTO password_credentials (user_id, created_at) VALUES (?, ?)")
      .run("signup-password", at("2026-01-01T13:00:00.000Z"));
    product
      .prepare("INSERT INTO password_credentials (user_id, created_at) VALUES (?, ?)")
      .run("signup-email-later", at("2026-01-02T10:00:00.000Z"));
    const insertIdentity = product.prepare(
      "INSERT INTO external_identities (provider, provider_subject, user_id, created_at) VALUES (?, ?, ?, ?)",
    );
    insertIdentity.run("github", "gh-1", "signup-github", at("2026-01-01T11:00:00.000Z"));
    insertIdentity.run("google", "go-1", "signup-google", at("2026-01-01T12:00:00.000Z"));
    insertIdentity.run("discord", "dc-1", "signup-discord", at("2026-01-01T14:00:00.000Z"));

    const insertOperation = product.prepare(
      "INSERT INTO operations (id, kind, state, actor_user_id, created_at) VALUES (?, ?, ?, ?, ?)",
    );
    insertOperation.run(
      "op-edit-e",
      "replace_blob_content",
      "completed",
      "edit-e",
      at("2026-01-02T23:00:00.000Z"),
    );
    insertOperation.run(
      "op-edit-h",
      "replace_blob_content",
      "pending",
      "edit-h",
      at("2026-01-02T12:00:00.000Z"),
    );
    insertOperation.run(
      "op-agent",
      "replace_blob_content",
      "completed",
      "signup-agent",
      at("2026-01-02T12:00:00.000Z"),
    );
  } finally {
    product.close();
  }

  const collaboration = new DatabaseSync(collaborationFilename);
  try {
    collaboration.exec(`
      CREATE TABLE collaboration_history_records (
        unit_id TEXT NOT NULL,
        start_revision INTEGER NOT NULL,
        user_id TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL,
        origin INTEGER NOT NULL,
        PRIMARY KEY (unit_id, start_revision)
      );
      CREATE TABLE collaboration_worktree_changesets (
        worktree_id TEXT NOT NULL,
        unit_id TEXT NOT NULL,
        revision INTEGER NOT NULL,
        created_at_ms INTEGER NOT NULL,
        payload_json TEXT NOT NULL
      );
    `);
    const insertHistory = collaboration.prepare(
      "INSERT INTO collaboration_history_records (unit_id, start_revision, user_id, created_at_ms, origin) VALUES (?, ?, ?, ?, ?)",
    );
    insertHistory.run("unit-a", 2, "edit-a", at("2026-01-02T12:00:00.000Z"), 1);
    insertHistory.run("unit-a", 3, "edit-a", at("2026-01-04T10:00:00.000Z"), 1);
    insertHistory.run("unit-c", 2, "edit-c", at("2026-01-03T06:00:00.000Z"), 1);
    insertHistory.run("unit-c", 3, "edit-c", at("2026-01-04T10:00:00.000Z"), 1);
    insertHistory.run("unit-d", 2, "edit-d", at("2026-01-04T10:00:00.000Z"), 1);
    insertHistory.run("unit-f", 2, "edit-f", at("2026-01-02T09:00:00.000Z"), 1);
    insertHistory.run("unit-f", 3, "edit-f", at("2026-01-09T23:59:59.999Z"), 1);
    insertHistory.run("unit-g", 2, "edit-g", at("2026-01-02T10:00:00.000Z"), 1);
    insertHistory.run("unit-g", 3, "edit-g", at("2026-01-10T00:00:00.000Z"), 1);
    insertHistory.run("unit-h", 1, "edit-h", at("2026-01-02T10:00:00.000Z"), 1);
    insertHistory.run("unit-i", 2, "edit-i", at("2026-01-03T11:00:00.000Z"), 1);
    insertHistory.run("unit-agent", 2, "signup-agent", at("2026-01-02T12:00:00.000Z"), 1);
    collaboration
      .prepare(
        "INSERT INTO collaboration_worktree_changesets (worktree_id, unit_id, revision, created_at_ms, payload_json) VALUES (?, ?, ?, ?, ?)",
      )
      .run(
        "worktree-b",
        "unit-b",
        2,
        at("2026-01-03T01:00:00.000Z"),
        JSON.stringify({ userID: "edit-b" }),
      );
  } finally {
    collaboration.close();
  }
  return {
    directory,
    filename,
    collaborationFilename,
    dispose: () => rmSync(directory, { recursive: true, force: true }),
  };
}

async function withApplication<T>(app: Express, run: (origin: string) => Promise<T>): Promise<T> {
  const server = createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Test server did not bind a TCP port");
  }
  try {
    return await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }
}

describe("growth metrics", () => {
  it("reports signup methods from the credential or provider created with the account", async () => {
    const fixture = createFixture();
    const store = openSqliteMetricsStore(fixture.filename, fixture.collaborationFilename);
    try {
      const app = createMetricsApplication({
        store,
        logger: pino({ level: "silent" }),
        now: () => at("2026-01-20T00:00:00.000Z"),
      });
      await withApplication(app, async (origin) => {
        const response = await fetch(
          `${origin}/metrics-api/users/signup-methods?from=2026-01-01&to=2026-01-01`,
        );
        expect(response.status).toBe(200);
        const methods = {
          email: { count: 2, share: 2 / 7 },
          github: { count: 1, share: 1 / 7 },
          google: { count: 1, share: 1 / 7 },
          password: { count: 1, share: 1 / 7 },
          discord: { count: 1, share: 1 / 7 },
          unknown: { count: 1, share: 1 / 7 },
        };
        expect(await response.json()).toEqual({
          metric: "users.signup-methods",
          from: "2026-01-01T00:00:00.000Z",
          to: "2026-01-02T00:00:00.000Z",
          timezone: "UTC",
          total: 7,
          methods,
          buckets: [{ date: "2026-01-01", total: 7, methods }],
        });
      });
    } finally {
      await store.close();
      fixture.dispose();
    }
  });

  it("reports registrations by account country with unknown in the denominator", async () => {
    const fixture = createFixture();
    const store = openSqliteMetricsStore(fixture.filename, fixture.collaborationFilename);
    try {
      const app = createMetricsApplication({
        store,
        logger: pino({ level: "silent" }),
        now: () => at("2026-01-20T00:00:00.000Z"),
      });
      await withApplication(app, async (origin) => {
        const response = await fetch(
          `${origin}/metrics-api/users/registrations-by-country?from=2026-01-01&to=2026-01-01`,
        );
        expect(response.status).toBe(200);
        const countries = {
          CN: { count: 2, share: 2 / 7 },
          JP: { count: 1, share: 1 / 7 },
          US: { count: 2, share: 2 / 7 },
          unknown: { count: 2, share: 2 / 7 },
        };
        expect(await response.json()).toEqual({
          metric: "users.registrations-by-country",
          from: "2026-01-01T00:00:00.000Z",
          to: "2026-01-02T00:00:00.000Z",
          timezone: "UTC",
          summary: { total: 7, countries },
          buckets: [{ date: "2026-01-01", total: 7, countries }],
        });
      });
    } finally {
      await store.close();
      fixture.dispose();
    }
  });

  it("reports the 24h first-edit rate and the day-1-to-7 repeat-edit rate per registration day", async () => {
    const fixture = createFixture();
    const store = openSqliteMetricsStore(fixture.filename, fixture.collaborationFilename);
    try {
      const app = createMetricsApplication({
        store,
        logger: pino({ level: "silent" }),
        now: () => at("2026-01-20T00:00:00.000Z"),
      });
      await withApplication(app, async (origin) => {
        const first = await fetch(
          `${origin}/metrics-api/edits/first-24h?from=2026-01-02&to=2026-01-02`,
        );
        expect(first.status).toBe(200);
        expect(await first.json()).toEqual({
          metric: "edits.first-24h",
          from: "2026-01-02T00:00:00.000Z",
          to: "2026-01-03T00:00:00.000Z",
          timezone: "UTC",
          summary: {
            registeredUsers: 8,
            editedWithin24h: 5,
            rate: 5 / 8,
            observing: false,
          },
          buckets: [
            {
              date: "2026-01-02",
              registeredUsers: 8,
              editedWithin24h: 5,
              rate: 5 / 8,
              observing: false,
            },
          ],
        });

        const repeat = await fetch(
          `${origin}/metrics-api/edits/repeat-7d?from=2026-01-02&to=2026-01-02`,
        );
        expect(repeat.status).toBe(200);
        expect(await repeat.json()).toEqual({
          metric: "edits.repeat-7d",
          from: "2026-01-02T00:00:00.000Z",
          to: "2026-01-03T00:00:00.000Z",
          timezone: "UTC",
          summary: {
            first24hEditors: 5,
            reEditedOnDays1To7: 2,
            rate: 2 / 5,
            observing: false,
          },
          buckets: [
            {
              date: "2026-01-02",
              first24hEditors: 5,
              reEditedOnDays1To7: 2,
              rate: 2 / 5,
              observing: false,
            },
          ],
        });
      });
    } finally {
      await store.close();
      fixture.dispose();
    }
  });

  it("counts distinct human editors across the 7 complete UTC days ending on each bucket date", async () => {
    const fixture = createFixture();
    const store = openSqliteMetricsStore(fixture.filename, fixture.collaborationFilename);
    try {
      const app = createMetricsApplication({
        store,
        logger: pino({ level: "silent" }),
        now: () => at("2026-01-20T00:00:00.000Z"),
      });
      await withApplication(app, async (origin) => {
        const response = await fetch(
          `${origin}/metrics-api/edits/users-7d?from=2026-01-09&to=2026-01-09`,
        );
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({
          metric: "edits.users-7d",
          from: "2026-01-09T00:00:00.000Z",
          to: "2026-01-10T00:00:00.000Z",
          timezone: "UTC",
          windowDays: 7,
          summary: {
            users: 6,
            windowStart: "2026-01-03",
            windowEnd: "2026-01-09",
            observing: false,
          },
          buckets: [{ date: "2026-01-09", users: 6, observing: false }],
        });
      });
    } finally {
      await store.close();
      fixture.dispose();
    }
  });
});
