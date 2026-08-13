export interface AtomicWriter {
  commit(statements: D1PreparedStatement[]): Promise<D1Result[]>;
}

export class D1AtomicWriter implements AtomicWriter {
  constructor(private readonly database: D1Database) {}

  async commit(statements: D1PreparedStatement[]): Promise<D1Result[]> {
    if (statements.length === 0) return [];
    return this.database.batch(statements);
  }
}

