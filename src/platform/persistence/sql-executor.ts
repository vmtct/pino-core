export interface SqlExecutor {
  prepare(query: string): D1PreparedStatement;
}

