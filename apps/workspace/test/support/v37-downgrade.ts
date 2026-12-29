import { DROP_V38_SQL } from "./v38-downgrade.js";

/** Drops the V38 account location columns and the V37 metric indexes so a schema.sql-built fixture reads as V36. */
export const DROP_V37_SQL = `${DROP_V38_SQL}
  DROP INDEX users_kind_created;
  DROP INDEX resources_created;
  DROP INDEX worktree_node_intents_created;
  DROP INDEX operations_kind_state_created;
`;
