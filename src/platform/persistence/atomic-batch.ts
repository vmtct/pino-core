export class AtomicBatch {
  readonly #statements: D1PreparedStatement[] = [];

  constructor(private readonly database: D1Database) {}

  add(statement: D1PreparedStatement): this {
    this.#statements.push(statement);
    return this;
  }

  get size(): number {
    return this.#statements.length;
  }

  async commit(): Promise<D1Result[]> {
    if (this.#statements.length === 0) return [];
    return this.database.batch(this.#statements);
  }
}

