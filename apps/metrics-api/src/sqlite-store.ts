import { existsSync } from "node:fs";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import type {
  ActivationEvent,
  ActivationUser,
  DailyCount,
  EditEvent,
  MetricKey,
  SignupRecord,
  TimeRange,
} from "./metrics.js";
import { classifySignupMethod } from "./metrics.js";
import type { MetricsStore } from "./store.js";

const SQL: Record<MetricKey, string> = {
  "users.registrations": `
    SELECT CAST(created_at / 86400000 AS INTEGER) AS day, COUNT(*) AS count
    FROM users
    WHERE kind = 'human' AND created_at >= ? AND created_at < ?
    GROUP BY 1
    ORDER BY 1
  `,
  "documents.created": `
    SELECT CAST(created_at / 86400000 AS INTEGER) AS day, COUNT(*) AS count
    FROM resources
    WHERE created_at >= ? AND created_at < ?
    GROUP BY 1
    ORDER BY 1
  `,
};

const NEW_USERS_SQL = `
  SELECT id AS userId, created_at AS registeredAt
  FROM users
  WHERE kind = 'human' AND created_at >= ? AND created_at < ?
  ORDER BY created_at, id
`;

const PRODUCT_ACTIVATION_SQL = `
  SELECT nodes.created_by AS userId, resources.created_at AS at
  FROM resources
  JOIN nodes ON nodes.id = resources.node_id
  WHERE resources.created_at >= ? AND resources.created_at < ?
  UNION ALL
  SELECT created_by AS userId, created_at AS at
  FROM worktree_node_intents
  WHERE created_at >= ? AND created_at < ?
  UNION ALL
  SELECT actor_user_id AS userId, created_at AS at
  FROM operations
  WHERE kind = 'replace_blob_content' AND state = 'completed'
    AND created_at >= ? AND created_at < ?
`;

const COLLABORATION_EDIT_SQL = `
  SELECT user_id AS userId, created_at_ms AS at
  FROM collaboration_history_records
  WHERE start_revision > 1 AND created_at_ms >= ? AND created_at_ms < ?
`;

const WORKTREE_CHANGESET_SQL = `
  SELECT created_at_ms AS at, payload_json AS payload
  FROM collaboration_worktree_changesets
  WHERE created_at_ms >= ? AND created_at_ms < ?
`;

const SIGNUP_RECORDS_SQL = `
  SELECT
    users.id AS userId,
    users.created_at AS registeredAt,
    users.email AS email,
    users.country_code AS countryCode,
    EXISTS (
      SELECT 1
      FROM password_credentials
      WHERE password_credentials.user_id = users.id
        AND password_credentials.created_at = users.created_at
    ) AS passwordAtCreation,
    (
      SELECT external_identities.provider
      FROM external_identities
      WHERE external_identities.user_id = users.id
        AND external_identities.created_at = users.created_at
      ORDER BY external_identities.provider
      LIMIT 1
    ) AS creationProvider
  FROM users
  WHERE users.kind = 'human' AND users.created_at >= ? AND users.created_at < ?
  ORDER BY users.created_at, users.id
`;

const PRODUCT_EDIT_SQL = `
  SELECT operations.actor_user_id AS userId, operations.created_at AS at
  FROM operations
  JOIN users ON users.id = operations.actor_user_id AND users.kind = 'human'
  WHERE operations.kind = 'replace_blob_content' AND operations.state = 'completed'
    AND operations.created_at >= ? AND operations.created_at < ?
`;

const NON_HUMAN_USERS_SQL = `
  SELECT id FROM users WHERE kind <> 'human'
`;

export function openSqliteMetricsStore(
  filename: string,
  collaborationFilename: string,
): MetricsStore {
  if (!existsSync(filename)) {
    throw new Error(`Workspace SQLite database does not exist: ${filename}`);
  }
  if (!existsSync(collaborationFilename)) {
    throw new Error(
      `Workspace collaboration SQLite database does not exist: ${collaborationFilename}`,
    );
  }
  const database = new DatabaseSync(filename, { readOnly: true });
  try {
    const collaborationDatabase = new DatabaseSync(collaborationFilename, { readOnly: true });
    try {
      database.exec("PRAGMA busy_timeout = 5000");
      collaborationDatabase.exec("PRAGMA busy_timeout = 5000");
      const statements = createStatements(database, collaborationDatabase);
      return {
        async dailyCounts(metric: MetricKey, range: TimeRange): Promise<readonly DailyCount[]> {
          const rows = statements.daily[metric].all(range.from, range.to) as unknown as readonly {
            readonly day: number | bigint;
            readonly count: number | bigint;
          }[];
          return rows.map((row) => ({
            day: Number(row.day),
            count: Number(row.count),
          }));
        },
        async newUsers(range: TimeRange): Promise<readonly ActivationUser[]> {
          const rows = statements.newUsers.all(range.from, range.to) as unknown as readonly {
            readonly userId: string;
            readonly registeredAt: number | bigint;
          }[];
          return rows.map((row) => ({
            userId: row.userId,
            registeredAt: Number(row.registeredAt),
          }));
        },
        async activationEvents(range: TimeRange): Promise<readonly ActivationEvent[]> {
          const events: ActivationEvent[] = [];
          const productRows = statements.productActivation.all(
            range.from,
            range.to,
            range.from,
            range.to,
            range.from,
            range.to,
          ) as unknown as readonly {
            readonly userId: string;
            readonly at: number | bigint;
          }[];
          for (const row of productRows) {
            events.push({ userId: row.userId, at: Number(row.at) });
          }
          const collaborationRows = statements.collaborationEdit.all(
            range.from,
            range.to,
          ) as unknown as readonly {
            readonly userId: string;
            readonly at: number | bigint;
          }[];
          for (const row of collaborationRows) {
            events.push({ userId: row.userId, at: Number(row.at) });
          }
          const worktreeRows = statements.worktreeChangeset.all(
            range.from,
            range.to,
          ) as unknown as readonly {
            readonly at: number | bigint;
            readonly payload: string;
          }[];
          for (const row of worktreeRows) {
            const userId = worktreeChangesetAuthor(row.payload);
            if (userId !== undefined) {
              events.push({ userId, at: Number(row.at) });
            }
          }
          return events;
        },
        async signupRecords(range: TimeRange): Promise<readonly SignupRecord[]> {
          const rows = statements.signupRecords.all(range.from, range.to) as unknown as readonly {
            readonly userId: string;
            readonly registeredAt: number | bigint;
            readonly email: string | null;
            readonly countryCode: string | null;
            readonly passwordAtCreation: number | bigint;
            readonly creationProvider: string | null;
          }[];
          return rows.map((row) => ({
            userId: row.userId,
            registeredAt: Number(row.registeredAt),
            method: classifySignupMethod({
              passwordAtCreation: Number(row.passwordAtCreation) === 1,
              creationProvider: row.creationProvider,
              email: row.email,
            }),
            countryCode: row.countryCode,
          }));
        },
        async editEvents(range: TimeRange): Promise<readonly EditEvent[]> {
          const events: EditEvent[] = [];
          const productRows = statements.productEdit.all(
            range.from,
            range.to,
          ) as unknown as readonly {
            readonly userId: string;
            readonly at: number | bigint;
          }[];
          for (const row of productRows) {
            events.push({ userId: row.userId, at: Number(row.at) });
          }
          const nonHumanRows = statements.nonHumanUsers.all() as unknown as readonly {
            readonly id: string;
          }[];
          const nonHumanIds = new Set(nonHumanRows.map((row) => row.id));
          const collaborationRows = statements.collaborationEdit.all(
            range.from,
            range.to,
          ) as unknown as readonly {
            readonly userId: string;
            readonly at: number | bigint;
          }[];
          for (const row of collaborationRows) {
            if (!nonHumanIds.has(row.userId)) {
              events.push({ userId: row.userId, at: Number(row.at) });
            }
          }
          const worktreeRows = statements.worktreeChangeset.all(
            range.from,
            range.to,
          ) as unknown as readonly {
            readonly at: number | bigint;
            readonly payload: string;
          }[];
          for (const row of worktreeRows) {
            const userId = worktreeChangesetAuthor(row.payload);
            if (userId !== undefined && !nonHumanIds.has(userId)) {
              events.push({ userId, at: Number(row.at) });
            }
          }
          return events;
        },
        async check(): Promise<void> {
          database.prepare("SELECT 1").get();
          collaborationDatabase.prepare("SELECT 1").get();
        },
        async close(): Promise<void> {
          collaborationDatabase.close();
          database.close();
        },
      };
    } catch (error) {
      collaborationDatabase.close();
      throw error;
    }
  } catch (error) {
    database.close();
    throw error;
  }
}

function createStatements(
  database: DatabaseSync,
  collaborationDatabase: DatabaseSync,
): {
  readonly daily: Record<MetricKey, StatementSync>;
  readonly newUsers: StatementSync;
  readonly productActivation: StatementSync;
  readonly collaborationEdit: StatementSync;
  readonly worktreeChangeset: StatementSync;
  readonly signupRecords: StatementSync;
  readonly productEdit: StatementSync;
  readonly nonHumanUsers: StatementSync;
} {
  return {
    daily: {
      "users.registrations": database.prepare(SQL["users.registrations"]),
      "documents.created": database.prepare(SQL["documents.created"]),
    },
    newUsers: database.prepare(NEW_USERS_SQL),
    productActivation: database.prepare(PRODUCT_ACTIVATION_SQL),
    collaborationEdit: collaborationDatabase.prepare(COLLABORATION_EDIT_SQL),
    worktreeChangeset: collaborationDatabase.prepare(WORKTREE_CHANGESET_SQL),
    signupRecords: database.prepare(SIGNUP_RECORDS_SQL),
    productEdit: database.prepare(PRODUCT_EDIT_SQL),
    nonHumanUsers: database.prepare(NON_HUMAN_USERS_SQL),
  };
}

function worktreeChangesetAuthor(payload: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(payload);
    if (parsed !== null && typeof parsed === "object" && "userID" in parsed) {
      const userId = (parsed as { readonly userID?: unknown }).userID;
      if (typeof userId === "string" && userId !== "") return userId;
    }
  } catch {
    return undefined;
  }
  return undefined;
}
