import { it } from "vitest";
import { openWorkspaceDatabase } from "../../server/src/db/sqlite/initialize.js";
import { verifyV37Migration } from "../support/v37-migration-checks.js";

it("adds account location columns without rewriting rows, rolls back failures and restarts without another backup", () => {
  verifyV37Migration(openWorkspaceDatabase);
});
