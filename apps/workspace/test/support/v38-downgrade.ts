import assert from "node:assert/strict";

/** Drops the V38 account location columns so a schema.sql-built fixture reads as V37. */
export const DROP_V38_SQL = `
  ALTER TABLE users DROP COLUMN region_code;
  ALTER TABLE users DROP COLUMN country_code;
`;

export function withoutV38Columns(
  table: string,
  rows: readonly Record<string, unknown>[],
): Record<string, unknown>[] {
  return rows.map((row) => {
    const rest = { ...row };
    if (table === "users") {
      for (const column of ["region_code", "country_code"]) {
        if (column in rest) {
          assert.equal(rest[column], null);
          delete rest[column];
        }
      }
    }
    return rest;
  });
}
