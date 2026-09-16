export type D1RestParam = string | number | null;

interface D1RestQueryResult<T = unknown> {
  success?: boolean;
  results?: T[];
  meta?: Record<string, unknown>;
}

interface D1RestEnvelope<T = unknown> {
  success?: boolean;
  errors?: Array<{ message?: string }>;
  result?: Array<D1RestQueryResult<T>>;
}

export interface D1RestDatabaseOptions {
  accountId: string;
  databaseId: string;
  token: string;
  fetchImpl?: typeof fetch;
}

class RestPreparedStatement {
  constructor(
    private readonly database: RestD1Database,
    readonly sql: string,
    readonly params: D1RestParam[] = [],
  ) {}

  bind(...values: unknown[]): D1PreparedStatement {
    return new RestPreparedStatement(this.database, this.sql, values.map(normalizeParam)) as unknown as D1PreparedStatement;
  }

  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    return this.database.executeSingle<T>(this.sql, this.params) as Promise<D1Result<T>>;
  }

  async first<T = Record<string, unknown>>(columnName?: string): Promise<T | null> {
    const result = await this.database.executeSingle<Record<string, unknown>>(this.sql, this.params);
    const row = result.results?.[0];
    if (!row) return null;
    if (columnName !== undefined) return (row[columnName] ?? null) as T | null;
    return row as T;
  }

  async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    return this.database.executeSingle<T>(this.sql, this.params) as Promise<D1Result<T>>;
  }
}

class RestD1Database {
  private readonly fetchImpl: typeof fetch;
  private readonly endpoint: string;

  constructor(private readonly options: D1RestDatabaseOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(options.accountId)}/d1/database/${encodeURIComponent(options.databaseId)}/query`;
  }

  prepare(sql: string): D1PreparedStatement {
    if (!sql.trim()) throw new Error("PRE_GA_D1_REST_EMPTY_SQL");
    return new RestPreparedStatement(this, sql) as unknown as D1PreparedStatement;
  }

  async batch(statements: D1PreparedStatement[]): Promise<D1Result[]> {
    const queries = statements.map((statement) => {
      if (!(statement instanceof RestPreparedStatement)) throw new Error("PRE_GA_D1_REST_FOREIGN_STATEMENT");
      return { sql: statement.sql, params: statement.params };
    });
    if (queries.length === 0) return [];
    return this.executeBatch(queries) as Promise<D1Result[]>;
  }

  async executeSingle<T>(sql: string, params: D1RestParam[]): Promise<D1RestQueryResult<T>> {
    const results = await this.request<T>({ sql, params });
    if (results.length !== 1) throw new Error(`PRE_GA_D1_REST_RESULT_COUNT:${results.length}`);
    return results[0]!;
  }

  private async executeBatch(batch: Array<{ sql: string; params: D1RestParam[] }>): Promise<Array<D1RestQueryResult>> {
    const results = await this.request({ batch });
    if (results.length !== batch.length) throw new Error(`PRE_GA_D1_REST_BATCH_RESULT_COUNT:${results.length}:${batch.length}`);
    return results;
  }

  private async request<T>(body: object): Promise<Array<D1RestQueryResult<T>>> {
    const response = await this.fetchImpl(this.endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.options.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    let payload: D1RestEnvelope<T>;
    try {
      payload = await response.json();
    } catch (cause) {
      throw new Error(`PRE_GA_D1_REST_INVALID_RESPONSE:${response.status}`, { cause });
    }
    const results = payload.result ?? [];
    const resultFailed = results.some((result) => result.success === false);
    if (!response.ok || payload.success !== true || resultFailed) {
      const detail = (payload.errors ?? []).map((error) => error.message).filter(Boolean).join(";") || `HTTP_${response.status}`;
      throw new Error(`PRE_GA_D1_REST_QUERY_FAILED:${detail}`);
    }
    return results;
  }
}

function normalizeParam(value: unknown): D1RestParam {
  if (value === null || typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  throw new Error(`PRE_GA_D1_REST_UNSUPPORTED_PARAM:${typeof value}`);
}

export function createD1RestDatabase(options: D1RestDatabaseOptions): D1Database {
  const accountId = options.accountId.trim();
  const databaseId = options.databaseId.trim().toLowerCase();
  const token = options.token.trim();
  if (!/^[0-9a-f]{32}$/.test(accountId)) throw new Error("PRE_GA_D1_REST_ACCOUNT_ID_INVALID");
  if (!/^[0-9a-f-]{36}$/.test(databaseId)) throw new Error("PRE_GA_D1_REST_DATABASE_ID_INVALID");
  if (!token) throw new Error("PRE_GA_D1_REST_TOKEN_UNAVAILABLE");
  return new RestD1Database({ ...options, accountId, databaseId, token }) as unknown as D1Database;
}
