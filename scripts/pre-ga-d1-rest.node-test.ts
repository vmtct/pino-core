import assert from "node:assert/strict";
import test from "node:test";
import { createD1RestDatabase } from "../ops/d1-rest-database.ts";

const ACCOUNT_ID = "952c3c8a236f8e4cbcf6ee10b86ad70c";
const DATABASE_ID = "a1eb92f1-66b8-4f03-a01b-73dfec1480f4";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("D1 REST adapter sends parameterized single queries to the exact database", async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    calls.push({ url: String(input), init });
    return jsonResponse({
      success: true,
      result: [{ success: true, results: [{ value: "ok" }], meta: {} }],
    });
  };
  const db = createD1RestDatabase({
    accountId: ACCOUNT_ID,
    databaseId: DATABASE_ID,
    token: "d1-write-token",
    fetchImpl,
  });
  const row = await db.prepare("SELECT ? AS value").bind("ok").first<{ value: string }>();
  assert.deepEqual(row, { value: "ok" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.url, `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/d1/database/${DATABASE_ID}/query`);
  assert.equal(new Headers(calls[0]?.init?.headers).get("authorization"), "Bearer d1-write-token");
  assert.deepEqual(JSON.parse(String(calls[0]?.init?.body)), {
    sql: "SELECT ? AS value",
    params: ["ok"],
  });
});

test("D1 REST adapter submits prepared statements as one batch request", async () => {
  let requestBody: unknown = null;
  const fetchImpl: typeof fetch = async (_input, init) => {
    requestBody = JSON.parse(String(init?.body));
    return jsonResponse({
      success: true,
      result: [
        { success: true, results: [], meta: {} },
        { success: true, results: [], meta: {} },
      ],
    });
  };
  const db = createD1RestDatabase({
    accountId: ACCOUNT_ID,
    databaseId: DATABASE_ID,
    token: "d1-write-token",
    fetchImpl,
  });
  const results = await db.batch([
    db.prepare("DELETE FROM child WHERE parent_id = ?").bind("parent-1"),
    db.prepare("INSERT INTO audit(value, version, subject_id) VALUES (?, ?, ?)").bind("value-1", 1, null),
  ]);
  assert.equal(results.length, 2);
  assert.deepEqual(requestBody, {
    batch: [
      { sql: "DELETE FROM child WHERE parent_id = ?", params: ["parent-1"] },
      {
        sql: "INSERT INTO audit(value, version, subject_id) VALUES (?, CAST(? AS INTEGER), NULL)",
        params: ["value-1", "1"],
      },
    ],
  });
});

test("D1 REST adapter fails closed on API and statement failures", async () => {
  const topLevelFailure: typeof fetch = async () => jsonResponse({
    success: false,
    errors: [{ message: "permission denied" }],
    result: [],
  }, 403);
  const db = createD1RestDatabase({
    accountId: ACCOUNT_ID,
    databaseId: DATABASE_ID,
    token: "d1-write-token",
    fetchImpl: topLevelFailure,
  });
  await assert.rejects(
    () => db.prepare("SELECT 1").all(),
    /PRE_GA_D1_REST_QUERY_FAILED:permission denied/,
  );

  const statementFailure: typeof fetch = async () => jsonResponse({
    success: true,
    result: [{ success: false, results: [], meta: {} }],
  });
  const statementDb = createD1RestDatabase({
    accountId: ACCOUNT_ID,
    databaseId: DATABASE_ID,
    token: "d1-write-token",
    fetchImpl: statementFailure,
  });
  await assert.rejects(
    () => statementDb.prepare("DROP TABLE forbidden").run(),
    /PRE_GA_D1_REST_QUERY_FAILED/,
  );
});

test("D1 REST adapter encodes required scalars into the documented string-only REST contract", async () => {
  let requestBody: unknown = null;
  const db = createD1RestDatabase({
    accountId: ACCOUNT_ID,
    databaseId: DATABASE_ID,
    token: "d1-write-token",
    fetchImpl: async (_input, init) => {
      requestBody = JSON.parse(String(init?.body));
      return jsonResponse({ success: true, result: [{ success: true, results: [], meta: {} }] });
    },
  });
  const sql = `SELECT ? AS text_value, ? AS integer_value, ? AS null_value,
    '?' AS quoted_question, 'it''s ?' AS escaped_question, "?" AS quoted_identifier
    /* ? */ -- ?
`;
  await db.prepare(sql).bind("value", 120000, null).all();
  assert.deepEqual(requestBody, {
    sql: `SELECT ? AS text_value, CAST(? AS INTEGER) AS integer_value, NULL AS null_value,
    '?' AS quoted_question, 'it''s ?' AS escaped_question, "?" AS quoted_identifier
    /* ? */ -- ?
`,
    params: ["value", "120000"],
  });
  assert.ok((requestBody as { params: unknown[] }).params.every((value) => typeof value === "string"));

  assert.throws(
    () => db.prepare("SELECT ?").bind({ invalid: true }),
    /PRE_GA_D1_REST_UNSUPPORTED_PARAM:object/,
  );
  for (const value of [Number.NaN, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(
      () => db.prepare("SELECT ?").bind(value),
      /PRE_GA_D1_REST_UNSUPPORTED_PARAM:number/,
    );
  }
  assert.throws(
    () => db.prepare("SELECT ?, ?").bind("one"),
    /PRE_GA_D1_REST_BIND_COUNT_MISMATCH/,
  );
  assert.throws(
    () => db.prepare("SELECT ?").bind("one", "two"),
    /PRE_GA_D1_REST_BIND_COUNT_MISMATCH/,
  );
  assert.throws(
    () => db.prepare("SELECT ?1").bind("one"),
    /PRE_GA_D1_REST_NUMBERED_PARAM_UNSUPPORTED/,
  );

  assert.throws(
    () => createD1RestDatabase({ accountId: "bad", databaseId: DATABASE_ID, token: "x" }),
    /PRE_GA_D1_REST_ACCOUNT_ID_INVALID/,
  );
  assert.throws(
    () => createD1RestDatabase({ accountId: ACCOUNT_ID, databaseId: "bad", token: "x" }),
    /PRE_GA_D1_REST_DATABASE_ID_INVALID/,
  );
  assert.throws(
    () => createD1RestDatabase({ accountId: ACCOUNT_ID, databaseId: DATABASE_ID, token: "" }),
    /PRE_GA_D1_REST_TOKEN_UNAVAILABLE/,
  );
});

// PAP-2056: exercise the production reader through the canonical REST adapter,
// with synthetic responses only. No network or staging credentials.
test("PAP-2056 Founder reader uses REST-compatible ordered bindings without broadening grants", async () => {
  const { readFounderManagerCenterGrants } = await import("../src/modules/access-control/infrastructure/d1/founder-manager-binding-reader.ts");
  const { createCanonicalId } = await import("../src/platform/ids/canonical-id.ts");
  const userId = createCanonicalId<"access_user">();
  const roleId = createCanonicalId<"access_role">();
  const centerId = createCanonicalId<"center">();
  const at = "2026-11-16T00:00:00.000Z";
  const calls: Array<{sql:string;params:string[]}> = [];
  const db = createD1RestDatabase({
    accountId: ACCOUNT_ID, databaseId: DATABASE_ID, token: "synthetic-only",
    fetchImpl: async (_input, init) => {
      const query = JSON.parse(String(init?.body)) as {sql:string;params:string[]};
      calls.push(query);
      const results = calls.length === 1
        ? [{name:"access_founder_manager_bindings"},{name:"access_founder_manager_binding_permissions"}]
        : ["student.profile.edit","staff.profile.view_self","unknown.permission"].map(permission_key =>
          ({role_id:roleId,role_key:"synthetic-manager",permission_key,center_id:centerId}));
      return jsonResponse({success:true,result:[{success:true,results,meta:{}}]});
    },
  });
  const grants = await readFounderManagerCenterGrants(db,userId,at);
  assert.equal(calls.length,2);
  assert.deepEqual(calls[1]?.params,[userId,at]);
  assert.match(calls[1]!.sql,/b\.founder_user_id=\? AND b\.status='active'/);
  assert.match(calls[1]!.sql,/f\.effective_from<=\? AND f\.effective_until IS NULL/);
  assert.equal(grants.length,1);
  assert.equal(grants[0]?.permissionKey,"student.profile.edit");
  assert.equal(grants[0]?.scopeType,"CENTER");
  assert.equal(grants[0]?.scopeId,centerId);
  assert.equal(grants[0]?.roleId,roleId);
});
