import type { SqlExecutor } from "./sql-executor";

export interface Repository {
  readonly executor: SqlExecutor;
}

