import { openWorkspaceDatabase } from "../dist/server/db/sqlite/initialize.js";
import { verifyV37Migration } from "./support/v37-migration-checks.js";

verifyV37Migration(openWorkspaceDatabase);
console.log("Production V37 migration checks passed.");
