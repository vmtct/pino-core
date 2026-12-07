// PAP-1017 · Production Preflight. Disposable issuer and signed-denial proof on the protected runner.
import { createPublicKey, generateKeyPairSync, randomUUID, sign, verify } from "node:crypto";

const issuerHost = "issuer.pap1017.invalid";
const evaluatorOrigin = "https://evaluator.pap1017.invalid";
const evidenceUrl = "https://evaluator-evidence.invalid/context";
const fixtureEmail = "pap1017-rehearsal-staff@pino.invalid";
const encode = value => Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
const decode = value => JSON.parse(Buffer.from(value, "base64url").toString("utf8"));

function requireProof(value) {
  if (!value) throw Error("CANDIDATE_EVALUATOR_REHEARSAL_HOLD");
}

export function prepareCandidateEvaluatorRehearsal(workerDefaults, evaluator, coreName) {
  const nonce = randomUUID();
  const subject = randomUUID();
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: "jwk" }), kid: randomUUID(), alg: "RS256", use: "sig" };
  const evidence = [];

  return {
    coreBindings: { EVALUATOR_FIXTURE_EMAIL: fixtureEmail, EVALUATOR_FIXTURE_SUBJECT: subject },
    async observe(request) {
      if (request.method !== "POST" || request.url !== evidenceUrl) return new Response(null, { status: 404 });
      evidence.push(await request.json());
      return new Response(null, { status: 204 });
    },
    workers: [
      {
        ...workerDefaults, name: "candidate-evaluator", script: evaluator, compatibilityDate: "2026-08-29",
        bindings: { TEAM_DOMAIN: issuerHost }, kvNamespaces: ["EVALUATOR_KEYS"],
        serviceBindings: {
          PINO_WORKFORCE_CORE: { name: coreName, entrypoint: "ObservedCandidateWorkforceControlPlane" },
        },
        outboundService: "candidate-evaluator-issuer",
      },
      {
        ...workerDefaults, name: "candidate-evaluator-issuer", bindings: { issuerHost, jwk },
        script: [
          "export default { fetch(request, env) {",
          "  const url = new URL(request.url);",
          "  if (request.method === 'GET' && url.origin === 'https://' + env.issuerHost &&",
          "      url.pathname === '/cdn-cgi/access/certs' && !url.search) return Response.json({ keys: [env.jwk] });",
          "  return new Response(null, { status: 502 });",
          "} };",
        ].join("\n"),
      },
    ],
    async verify(evaluatorWorker) {
      requireProof(evidence.length === 0);
      const evaluate = token => evaluatorWorker.fetch(evaluatorOrigin + "/evaluate", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }),
      });
      requireProof((await evaluate("malformed-local-token")).status === 403 && evidence.length === 0);
      const now = Math.floor(Date.now() / 1000);
      const assertion = encode({ alg: "RS256", kid: jwk.kid }) + "." + encode({
        iss: "https://" + issuerHost, nonce, iat: now, exp: now + 60,
        identity: { email: fixtureEmail, user_uuid: subject },
      });
      const token = assertion + "." + sign("RSA-SHA256", Buffer.from(assertion), privateKey).toString("base64url");
      const decision = await evaluate(token);
      requireProof(decision.status === 200 && evidence.length === 1 &&
        evidence[0]?.status === 403 && evidence[0]?.code === "ACCESS_PRINCIPAL_UNKNOWN");
      const body = await decision.json();
      const parts = typeof body?.token === "string" ? body.token.split(".") : [];
      requireProof(parts.length === 3);
      const [header, payload, signature] = parts;
      const { alg, kid } = decode(header);
      requireProof(alg === "RS256" && typeof kid === "string" && kid.length > 0);
      const response = await evaluatorWorker.fetch(evaluatorOrigin + "/keys");
      requireProof(response.status === 200);
      const key = (await response.json()).keys.find(row => row.kid === kid && row.alg === alg && row.use === "sig");
      requireProof(key && verify("RSA-SHA256", Buffer.from(header + "." + payload),
        createPublicKey({ key, format: "jwk" }), Buffer.from(signature, "base64url")));
      const claims = decode(payload);
      requireProof(claims.nonce === nonce && claims.success === false &&
        Number.isSafeInteger(claims.exp) && claims.exp >= now && claims.exp <= now + 120);
      return { status: "CANDIDATE_EVALUATOR_DENIAL_VERIFIED", coreCode: "ACCESS_PRINCIPAL_UNKNOWN" };
    },
  };
}
