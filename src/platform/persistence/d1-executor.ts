import type { SqlExecutor } from "./sql-executor";

export class D1Executor implements SqlExecutor {
  constructor(private readonly database: D1Database) {}

  prepare(query: string): D1PreparedStatement {
    return this.database.prepare(query);
  }
}

