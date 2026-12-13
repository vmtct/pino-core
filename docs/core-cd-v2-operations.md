# Core CD V2 - integrated host boundary and operating runbook

PAP-2697 / PAP-2704, WP06. Source-only integration, no hosted admission or provider mutation. This document is a design/runbook, not an operational receipt store. PAP-184 and PAP-1054 LEDGER_ONLY_RECEIPTS supersede older wording that put operational receipts in Jira, GPT or source files. Progress Ledger gid=0 is the sole operational receipt authority; native provider artifacts and machine-required immutable authorization/recovery journals are underlying technical evidence. Ledger text alone never grants runtime mutation authority.

## Release lifecycle

STAGING_READY requires exact current source, canonical complete CI, exact Staging CD version and deployment identity, all required existing Staging checks. QUALIFIED requires the exact immutable runtime pack and source/config/target evidence, feature acceptance, security/negative ACL, dependency compatibility, complete migration and writer closure proof. AWAITING_FOUNDER has an exact candidate digest, allowed actions and explicit exclusions; a changing current main, control SHA, serving predecessor, dependency or protected configuration invalidates the candidate. ADMITTED requires live exact native machine-verifiable authorization under PAP1054. Duplicate human review is N/A_BY_SOLO_FOUNDER, not a security waiver. PROMOTING covers only the ordered admitted migration/upload/promotion effects under durable single ownership. VERIFYING requires exact provider readback, integrity, authenticated product/negative ACL/dependency checks and cleanup. RELEASED requires terminal acceptance, actual serving identity and reconciliation/lease release. Runtime shipped alone does not imply product accepted. HOLD, FAILED, RECONCILING and explicitly authorized deferred QA must be distinguished. UNKNOWN retains ownership, including after authority expiry; no blind retry or automatic rollback.

Each operational event is appended once to the canonical Progress Ledger with exact item/lease/attempt/time, actual sanitized observed effect, identity, technical evidence and next blocker. Re-read the appended row before yielding when the ledger is available. Under current PAP-184 LEDGER_NON_BLOCKING_DEFERRED_APPEND, otherwise authorized independent work can continue; preserve actual native evidence and event time, and backfill only the missing unique receipt after verified tail reconciliation. Ledger availability never substitutes for real atomic ownership or security controls. No extra progress files, Jira comments, duplicated receipts or schema changes. Keep mandatory native technical artifacts and recovery journals under retention requirements. Before an expiring artifact is relied on, qualify approved durable source-native retention with independently verified hashes and custody. If durable native retention is absent, HOLD; do not invent a receipt archive. Preserve current provider STOPs, Team OS P0 window and other serving resources.

## Source integration

The build-once capture adapter reads the complete declared module tree from an owned immutable build scratch. It checks regular file identities, paths, bounded size and exact names, rejects aliases/extra files and re-reads bytes; it does not invoke a bundler. The future real producer must perform one pinned build, own the scratch exclusively, independently prove declared module inventory and publish the exact captured pack to native immutable artifact storage. It must stage the same modules without re-bundling, separately qualify actual provider target metadata, independently read the exact serving module bytes and deployment before/after, then publish the separate canonical runtime receipt after assigned pack ID. Preserve existing Staging migration and guard checks. Synthetic file capture is not proof of the actual bundler output.

The native GET adapter is a source-only factory accepting independently supplied read-only credentials. Exact repository/path/query allowlists, bounded body, manual redirects and one restricted HTTPS artifact redirect without bearer propagation. No mutation, retry, credential discovery or production content access. A protected host must independently verify actual credential scope, native origin and download format; the current tests inject synthetic HTTP responses. Do not invoke against real providers or widen redirect/endpoint policy without exact read admission. Unsupported native response format is HOLD. The trusted consumer checks native run/job identity and exact attempt, artifact metadata and bytes, provider exact-version module content and manifest/config evidence. Producer and consumer use the same canonical receipt digest.

The synthetic protected host connects admission/authority-status, prepared intent, local atomic journal, independent normalized readback and terminal guard. It stores the entire canonical synthetic intent/observation and admission objects with revision/digest CAS and event hash chain, validates their linkage and replays them on every independent read. Before arming, it checks fresh ACTIVE (not REVOKED/SUPERSEDED/UNKNOWN) authority shape and provider STOP; this is a fixture shape, not real native authority. Evidence-derived prior effects survive reconnect, and forged requests/stale CAS cannot arm/reconcile. Recovery can reconcile an already armed effect after expiry/revocation, but cannot authorize a new effect. The prototype provides no sendable request or actual mutation transport. It intentionally keeps all real authorization/provider/persistence flags false. It is not a distributed broker, hosted journal, authenticated effect proof, or proof of a product release.

## Coordinated transition and gates

1. Local M2/M3 source candidate and QA: seal source, preserve actual control-plane state. Independent full dependency-backed CI and source review still required. Register source only on an explicitly admitted branch after exact provider trigger/execution analysis; do not activate a hosted workflow, shared main, or create new credentials by default.
2. Close actual writer inventory: all 171 pinned main workflows and 194 registered workflow IDs in the prior observed census require fresh re-enumeration; reconcile 22 historical active paths, all reachable branch/event/reusable/script paths, and current environments. Initial priority is the three historical Production/old-D1 reference paths; determine actual privileges and effective effects, not just text tags. For every external domain (Cloudflare Builds/deploy hooks, external operators, manual API, other repositories, scheduled effects), independently bind actual target/credential custody, eligible trigger and exclusion proof. Do not disable old workflows, delete refs, rotate/revoke tokens, or change active provider settings until exact separate change-window approval. Read-only and Staging-only paths require positive isolation proof. Preserve mandatory recovery and credential bootstrap as separately protected lanes. One shared string in GitHub is not cross-system exclusion.
3. Host architecture decision: prefer a single protected effect broker that owns the least-privilege mutation authority and a durable CAS journal, or independently enforced equivalent. Choose actual persistence/ownership and recovery design through a separate review. Enforce all competing mutations through that broker or verified mutually exclusive authorization. Independently prove direct credential paths cannot bypass it. Bind exact native authority, secure clock, revocation/supersession, source/config, effect-specific raw readback, rollback disposition and cleanup. Do not provision any real broker/credential/lock before separate exact authorization. Local SQLite state is only the test prototype; a durable actual provider effect journal must survive operator loss, cancellation and lost response and remain queryable through independent readback.
4. Qualify actual build-once source and module upload metadata, migration portability against disposable D1 and old/new runtime compatibility, protected raw evidence and actual exclusive mutation window. First ordinary release should be bounded R1 with verified no migration delta; R2 only specifically qualified additive changes, backfill extension separately reviewed. Unsupported R3 stays in structural train. Preserve old resource/recovery history.
5. M4 exact rehearsal proposal: after source review, full CI and actual closure prerequisites, bind exact candidate/control SHA, manifest/pack digests, target identity, current predecessor, trusted provider/runner, allowed effects, time/attempt/budget, mandatory cleanup, independent readback/rollback boundaries and native evidence retention. Separately admit only the exact safe hosted no-traffic rehearsal with synthetic fixtures. No serving promotion, credentials or public ingress implied. Stop for Founder gate before M5. If a genuine provider/tool refusal or uncertain state occurs, preserve STOP and use admitted independent reconciliation, never substitute a bypass.
6. Only after successful M4 and separately authorized idle production change window: coordinated fence transition, prove closure, switch canonical target configuration and activate the one authoritative ordinary CD lane. Separate exact candidate release approval remains mandatory. Validate technical runtime ship and operational product acceptance; defer only explicitly authorized noncritical cases without waiving mandatory security/data integrity. No activation or retirement of greenfield structural/recovery control in this batch.

## Remaining limitations

The source code provides a local executable synthetic control prototype, not deployed CD. Actual authenticated read adapter, artifact source retention, build-once hosted producer and no-rebuild metadata upload, complete effective writer/credential/trigger closure, real distributed ownership, durable hosted recovery/watchdog, live migration/runtime qualification and full CI remain outstanding. No existing source workflow, root configuration, migration history, dependency or environment is changed by this batch. Separate exact admission is required before registering any workflow or protected hosted execution.


## Two-phase staging and exact non-serving submission

The pre-Staging build intent binds trusted source and CI, an in-progress first-attempt CD identity, guarded migration admission, exact config/lock/toolchain, and the Staging serving predecessor. It does not require a completed CD run, a new version or a final receipt. Capture the runtime pack once, seal the upload intent with its pack/module-index and effective metadata digests, then rederive the exact version request. The final Production candidate remains independently validated and must link the actual completed Staging CD, artifact ID, version/deployment and canonical receipt to that earlier intent. Never fabricate completed evidence. The old final-manifest-dependent Staging module-part preparation is rejected.

The exact-version request review targets POST /accounts/{account_id}/workers/workers/{worker_id}/versions with deploy=false explicitly in the query. Its canonical JSON body uses the captured modules, compatibility, explicit typed static bindings, and enumerated same-environment inherited bindings pinned to the serving predecessor UUID, never latest. Staging and Production use separate complete binding contracts (33 and 19 names in the initial source contract); secret observations contain only names/types. The script settings/schedule/perimeter remain separate read-only invariants; the body does not update those settings. The serializer and final-link checker are offline contracts, not authenticated native evidence. Native request acceptance, exact inheritance semantics, zero-traffic behavior, complete script-scoped before/after evidence and independent artifact retention require separately admitted synthetic hosted qualification. Do not route around an unsupported or refused provider operation.

The source-only exact-upload arm includes the native request digest (method/path/query/body digest), effective binding digest and script-settings digest in the same writer journal transition. The separate one-use claim rederives the serialized request and rechecks current authority, guard/window/writer and predecessor evidence. A stale CAS, expired/revoked authority, changed bytes or second claim fails closed. Local SQLite stores operation and claim identities under unique constraints in the same transaction as the head/events CAS; independently reopened connections replay and compare those indexes. Even if the fixture claim commits, it confers no send capability. An APPLIED exact upload cannot reconcile without a claim; an uncertain claim/send response retains UNKNOWN and prevents re-arm, retry, promotion or release until independent effect-specific evidence resolves it.

These exact-upload tests use the same disposable journal as the existing writer model, not a second authoritative store. The older semantic-only synthetic host paths remain fixture-only, not an eligible actual transport. Integrate the exact-upload contract with a protected broker that authenticates and independently reconstructs all evidence and owns the sole mutation transport. Other mutating actions need equivalent exact native request claim/admission before hosted use. The local prototype still has finite replay/event limits and disposable storage; the hosted design must use persistent unique operation identities without relying on the bounded in-memory tombstone list. No production-scale durability, real send, provider authority, Staging integration or hosted broker is claimed.


## Strict synthetic R1 upload host

The isolated strict host owns immutable copies of the qualified pack/config fixtures and uses the existing disposable journal. Only typed acquire, exact arm, claim and independent readback/recovery interfaces are exposed, not arbitrary event submission or a send function. It reconstructs and checks admission, exact serialized request and single-use claim from prior journal evidence at replay. It checks raw synthetic native version module bytes against the qualified pack and the exact deployment bracket, plus separately identified version metadata, complete typed binding set and script/perimeter digest. Only then can it persist APPLIED. Bad or incomplete readback retains UNKNOWN, including after expiry; independent recovery after expiry cannot authorize a second claim. The journal retains a compact normalized proof and rechecks its digest, not raw runtime module payloads. The pack/config bytes remain owned by the fixture instance; connection reopen is tested, but process-independent persistent artifact custody and authenticated native read adapters are not implemented. A hosted broker must independently reconstruct native metadata identity/values, request origin and clock, keep raw immutable evidence with durable references, and own sole credential custody. This slice is intentionally R1 upload-only; promotion, migration, full terminal acceptance, NOT_APPLIED native proof, and actual hosted transport remain outside this qualification. No production authority follows from any fixture verdict.


## Raw native metadata adapter (source-only)

The bounded GET-only native transport now has a separate exact Core/Staging metadata aperture for UUID-addressed versions, script settings, subdomain, schedules and page-1 deployments. The collector performs an ordered deployment bracket, independently reads predecessor/candidate metadata, retains raw JSON lexemes and rejects provider failure without retry. The strict decoder rejects duplicate keys, unsafe JSON, unsupported fields, conflicting D1 aliases and env/bindings, stale/incorrect requests and changed actual metadata/perimeter. Runtime-managed Production ZALO_APP_ID is compared across the independently supplied native responses in memory and excluded from returned observations; secret binding rows must contain names and types only. Decimal canonicalization is separate from the unchanged integer-only manifest encoder, exact for bounded finite wire decimal lexemes (not rounded binary floats). The stable script policy digest covers the complete currently qualified settings shape, including full schedule rows, logpush/tags/placement/tail consumers and observability nested fields; version annotations can match the actual predecessor or candidate without being confused with stable policy. New fields or unsupported placement/consumer types require explicit qualification, not silent normalization. The adapter emits a sanitized shape-evidence digest and typed observation accepted by the exact upload serializer. Actual authenticated read custody, immutable raw evidence storage, cross-process broker integration and full candidate module/readback reconciliation remain independently gated. Tests use only synthetic response bytes; no provider write or live release admission follows.


### Strict native evidence host (synthetic qualification only)

The native-mode strict upload host has the same limited typed acquire/arm/claim/unknown/reconcile/read/close surface, but never accepts a normalized metadata observation at ARM, CLAIM or APPLIED. It copies bounded raw JSON snapshots into a private in-memory vault, retains opaque references and sanitized evidence digests in the disposable SQLite journal, and rederives the raw proof on every replay. Exact predecessor semantic metadata must match across all phases, including the runtime-managed text in memory; a coordinated change across all current native views cannot bypass earlier evidence. Non-serving APPLIED requires the exact candidate metadata and full raw include=modules response within one ordered deployment bracket; both responses must agree on complete candidate metadata and the module bytes must match the immutable manifest. Invalid, stale, unclaimed or incomplete effect proof retains UNKNOWN, with independent readback-only recovery; it never confers a send capability. The legacy synthetic normalized host is retained only as an explicitly separate fixture API. The raw vault is instance-local (128 snapshots / 96 MiB aggregate); it is not process-independent durable custody or an authenticated native collector. The hosted adapter must still own actual raw capture/clock and independently durable evidence/credential custody, qualification of the provider module response, exact writer closure, and effect-specific migration/promotion/postflight proof. No real provider operation is authorized.


### Restartable local evidence custody (synthetic qualification only)

The restartable fixture mode retains the existing strict raw proof contract and uses an explicitly created owned temp SQLite journal. Its identity is pinned to a fixture UUID and exact pack/config SHA-256. A caller-supplied 32-byte synthetic fixture key is domain-separated for HMAC journal-chain integrity and AES-256-GCM raw evidence encryption; no key is stored in the DB, returned in descriptors or discovered from the environment. Each encrypted snapshot is bound to fixture context, opaque ID and size, with unique nonce, bounded aggregate capacity and create-only commit/readback. Replay authenticates the journal and independently decrypts/revalidates every referenced raw snapshot. A lost event CAS can leave a committed orphan snapshot; no identity is reused or silently garbage-collected. Reopen never initializes missing state; attachment cannot delete the creator-owned fixture. Canonical CI tests independently recreated host instances and SQLite attachments for committed claim/replay/late reconciliation, wrong-key/artifact rejection, ciphertext and chain tamper HOLD, and no plaintext raw evidence at rest. The earlier isolated synthetic local candidate f80b63ba passed separate Node process exit/reopen tests, but its self-launching test capability was rejected by the canonical structural authority gate when incorporated in 24864eec. The successor removes that capability rather than broadening the structural manifest. Its automatic regression is host-reattachment qualification, not process-crash qualification; a repeatable externally orchestrated synthetic crash/restart exercise remains separately required before protected admission. This is a **local synthetic** durability proof: no production key custody, external anti-rollback anchor, distributed lock, actual protected reader, authorized hosted storage or provider write. A full consistent rollback of the local SQLite file is not independently detectable without an external monotonic anchor. Production capacity/retention and crash-safe key custody remain separately qualified. No live data or production credential may enter this fixture.


### Collected strict native upload host (synthetic qualification only)

The new collected-host facade binds its read transport and clock once at construction, and takes no caller-normalized or raw-proof observation, caller request path, or per-operation clock override at ARM/CLAIM/APPLIED. The collector generates the exact Core GET sequence, validates each native response before proceeding, stops on malformed or denied transport, reconciles complete candidate/module metadata inside a single deployment bracket, and hands raw bytes only to the internal encrypted custody host. The module-read aperture is GET-only, exact Core UUID and include=modules; the pre-existing Staging reader is unchanged. A provider STOP after ARM is durable UNKNOWN and blocks subsequent collected-host reads even after attachment; before ARM the local stop latch is instance-only and real protected execution still needs independent external STOP custody. Invalid raw effect proof becomes UNKNOWN, not a retry. Tests use synthetic HTTP responses and independent fixture storage; actual authenticated native response qualification, trusted clock/authority, independent writer/credential closure, durable external anti-rollback/STOP anchor and exact upload-result attribution to the admitted provider request are not proven. No transport write, hosted execution, credentials, deployment, or release authority.


### Native upload creation attribution (source-only, not an APPLIED verdict)

The exact Production ARM/CLAIM serializer now derives a deterministic operation-bound workers/tag from the target, candidate digest, operation UUID and authority digest. It is included in the exact body hash at ARM and rederived at CLAIM; Staging remains unchanged. The native creation-shape reviewer rederives the claimed request from raw claim metadata and immutable pack/config, then checks complete bounded version inventories within the respective claim and effect deployment brackets. It requires the new UUID to be absent before, exactly one newly added highest-numbered version, every prior native row unchanged, unique exact correlation tag and version-upload origin, candidate metadata/modules exact, and creation strictly after the committed claim time and no later than independent observation. The native list was observed read-only as result array with result_info page/per_page/count/total_count; the current single-page proof deliberately HOLDs if the full inventory cannot fit in page 1 (100 versions, bounded 2 MiB raw response). No partial page proves absence. Historical native row schema drift also HOLDs; paginated snapshot semantics and actual upload annotation echo remain separately unqualified. This is correlation/creation-shape evidence only, not authenticated provider-audit attribution, external credential exclusivity or durable host integration. The legacy synthetic APPLIED fixtures are not eligible for real transport or promotion. Before protected admission integrate both inventory snapshots into collector/custody/replay and prove provider audit, sole writer and independent clock/anti-rollback/STOP authority. No live effect.


### Durable collected inventory custody (synthetic V2)

The collected fixture now requires the separate GET-only version-list adapter. ARM keeps the original six-read bracket; CLAIM performs seven reads and effect recovery nine reads, with the complete bounded version inventory immediately before the closing deployment read. A claim requires room for the additional version and a complete predecessor-matching inventory in which the exact operation tag is absent. Encrypted raw custody stores that inventory together with the claim metadata; the replay verifier checks the inventory proof digest on every claim replay. An APPLIED fixture event requires rederivation of exact request, unique new version, correlation tag, native module/metadata, temporal and full inventory-difference evidence from both encrypted snapshots. Replay reconstructs this proof and refuses missing or corrupted evidence. The creation-mode journal uses a distinct authenticated descriptor kind and key context; neither attaching the legacy metadata-only fixture nor relabeling the descriptor can downgrade that mode. Prior metadata-only fixtures remain historical synthetic tests, never a hosted adapter. Partial inventory HOLDs, provider denial stops the sequence, and incomplete effect attribution persists UNKNOWN. Still no provider-audit authentication, sole writer, independent clock, externally anchored anti-rollback or actual send. Read-only native census found 84 complete versions (81 historical rows with optional author_email, three without). The inventory decoder admits only that observed optional bounded email field; full lossless row equality and encrypted raw custody still include it, and no email value is emitted in receipts. Direct predecessor/candidate metadata retains its exact previously qualified schema. The one-page/2 MiB inventory limit and exact historical metadata shape remain explicit admission constraints; pagination/retention behavior and version tag echo need separate hosted qualification.


### Native upload audit attribution (source-only receipt contract)

Audit Logs V2 was observed read-only on the historic Core version 84 upload. The exact URI-filtered query returned no rows, while a bounded POST-only window returned two rows and one exact response-version match. The native event has account/action/actor/raw/resource sections, actor.token.id (nested), raw.cf_ray_id, relative URI and 200 status; resource.response contains version UUID/number, metadata and resources, but no request body. Audit action time precedes provider version creation; response metadata author_id matches the version (not the account actor ID). No raw email, token ID, IP, binding values or audit payload is emitted.

The source-only V2 audit read transport is separate from the metadata reader, accepts only the exact account audit GET and canonical bounded POST time window (less than 120 seconds, 100 rows, 2 MiB); no arbitrary filter/URL, cursor, redirect, retry, write or credential discovery. The verifier rederives the immutable creation proof and exact claimed request, requires a separately supplied synthetic broker identity pin and synthetic response receipt with operation/claim/authority/candidate/request/body digest, sent/received interval, exact response UUID and Ray ID. It rejects missing receipt, partial/duplicate audit window, ambiguous Core events, wrong actor/token/Ray, legacy URI, wrong query, inconsistent response/creation metadata/runtime or stale time. A path-only native audit URI is explicitly marked query not recorded; the exact request query and body are present only in the synthetic receipt's locally rederived claim. It must not be substituted for authenticated transport evidence. The observed historical endpoint was the legacy scripts route; exact new workers-route audit echo is still unqualified. Actual token custody, receipt persistence/authentication, lost-response recovery, audit completeness/latency and external writer/anti-rollback proof remain separately required. Neither this reviewer nor the historical synthetic APPLIED event authorizes sending or promotion. No real audit credential is provisioned.


### Audited receipt custody V3 (synthetic, no sender)

The audited fixture uses a new authenticated journal descriptor kind and broker-identity digest pinned in its key context. A separate, one-use CAS response event follows the exact claim; it references a distinct AES-GCM encrypted response snapshot whose local POST request metadata and body digest are reconstructed from the pinned claim. Receipt values (including Ray ID) are not returned in journal history. Response retrieval is a fixture-only callback bound at construction, not a provider send; failure to find the receipt leaves UNKNOWN. Effect collection is not admitted without the persisted response, exact candidate UUID and matching revision. After the complete metadata/inventory bracket, the bound GET-only audit reader collects the bounded window. APPLIED in V3 requires creation evidence and audit correlation, stored together in encrypted custody. Replay rederives the receipt, the claim/effect/inventory and audit proofs; broker-identity change, missing evidence and descriptor downgrade HOLD. All real authority flags remain false.

Provider denial before ARM now commits STOP_BEFORE_ARM in the audited profile; STOPPED retains the operation owner, disallows ARM/RELEASE and survives reattachment. Audit denial after claim commits UNKNOWN/PROVIDER_STOP. The V3 fixture is also bound to a separate synthetic monotonic checkpoint database and independent key. It verifies the exact head/chain/state digest at admission, advances by one CAS after local event commit, verifies the external readback and refuses any local/anchor mismatch without automatic catch-up. Provider STOP is independently latched before attempting the local STOP event. A valid rollback of the local head with its original HMAC cannot match the newer checkpoint. A lost checkpoint acknowledgement leaves HOLD, not an executable claim. This remains a local synthetic two-store model on one host: simultaneous rollback of both stores, hostile OS/key custody, authenticated external service, real clock and an already in-flight provider request are not solved by this fixture. Prior metadata/creation fixture profiles are historical tests, not hosted send paths. The provider's historical audit did not capture request bytes; receipt authenticity, actual exclusive credential and new-route upload response/audit behavior need independent protected qualification. A lost real transport response without a separately authenticated receipt is not proven APPLIED by this design.


## M4 gate plan: isolated native provider ABI and protected control rehearsal

PAP-2697 M4 is a plan/evidence gate, not a deployment. Preserve the production
train, all currently serving deployments, live ACL, Core OPEN, existing
credentials and every HOLD. No merge or new workflow activation is inferred.

1. Proposed disposable resource names, observed absent in the read-only
   account inventory on 12 Dec 2026: Worker, D1 and R2 named
   `pino-core-cdv2-m4-20261212`. The resource name is not an assigned
   provider identity; recheck create-only absence immediately before separate
   bootstrap admission. Create only these resources, then independently bind
   Worker tag/ID, D1 UUID and R2 name/jurisdiction to a new exact rehearsal
   manifest. No existing D1/R2 binding, production data, copied secrets,
   public route, custom domain, workers.dev or preview URL. Bootstrap must
   prove private perimeter before any executable version. No deletion of a
   resource that preexisted or whose provenance is uncertain.
2. Use a separate protected identity for bootstrap/cleanup, a short-lived
   Writer scoped to the exact assigned disposable Worker only, and a separate
   read-only audit/metadata identity. Do not infer provider enforcement from
   a permission-group label. Prove effective token/resource scope and
   independent cleanup custody; do not disable any existing token or change
   policy in this admission. Use a distinct protected checkpoint store
   outside the executor's rollback domain and verify exact create/CAS/
   readback/STOP behavior. Existing account-level writer inventory means
   global live Core exclusivity is not yet proved. If any required scope or
   independent protection cannot be verified, HOLD.
3. First qualify native ABI with deterministic synthetic modules and bindings:
   establish a synthetic predecessor serving only in the private disposable
   Worker, create a non-serving distractor with a distinct synthetic binding
   value, then one candidate upload to the exact native workers/{worker_id}
   versions endpoint with deploy=false and explicit predecessor UUID
   inheritance. Require fresh exact predecessor, complete inventories,
   request and response digests, receipt/Ray/actor/token, exact candidate
   module bytes, typed binding parity and unchanged 100-percent predecessor
   and private perimeter. Verify actual provider audit timing/shape;
   historical scripts-route audit is not evidence of the new route. Do not
   assume secret-value equality from redacted metadata; if it cannot be
   proved by an independently approved private synthetic check, HOLD. The
   candidate never receives traffic. This narrow ABI qualification does not
   claim actual production-artifact or Staging acceptance.
4. Full control rehearsal then requires exact source/CI provenance and a
   separately qualified build-once Staging artifact. Bind immutable pack,
   source/lock/toolchain, config and synthetic fixture manifest; no real
   production config or credentials in the disposable target. Rehearse
   claim/CAS, checkpoint before effect, receipt lost before/after response,
   cancellation, provider STOP and independent recovery using only synthetic
   data. Exercise actual process termination/reattachment by an external
   orchestrator, not a self-launching repository test. R1 no-migration first;
   R2 separate disposable D1 transaction/recovery qualification. Independently
   inspect no-serving candidate and unchanged predecessor; no promotion.
5. Use an exact bounded attempt budget, no blind retry, no fallback from
   a refused native effect. Cleanup only exact resources created under this
   admission with independent cleanup identity and fresh readback, revoke
   only newly created temporary credentials, retain sanitized native evidence
   and verify all existing serving pins. Any UNKNOWN retains custody until
   independently resolved. Prepare exact M4 execution manifest only after
   assigned resource identities, authenticated actor/credential custody,
   protected environment, artifact and cleanup prerequisites are proved.
   Founder verifies source/run, all target UUIDs, no live bindings/ingress,
   exact effects/budget, custody and cleanup before granting hosted admission.
   M5 Production authority is a distinct future gate.

Open preconditions: actual native new-route ABI, protected external checkpoint
and key custody, effective live writer/credential closure, real build-once
producer integration and protected rehearsal admission. Local synthetic
qualification is not a substitute for any of these.


### M4A empty resource bootstrap contract (source-only)
The isolated bootstrap scope now has a pure deterministic review contract:
one create-only empty Worker, D1 and default-jurisdiction R2, all named
pino-core-cdv2-m4-20261212; at most one attempt per resource. The review pins
the exact scope, Founder decision, proof digests, native machine-record shape,
fresh complete absence, serving pins, custody and expiry. It rejects any
pre-existing resource, STOP, runtime writer already provisioned or credential
change. A separate synthetic readback shape requires assigned IDs, no versions,
traffic, routes, previews, schedules, bindings or public storage, empty D1/R2,
operation provenance and unchanged serving pins. No request sender, cleanup
request or credential access exists. All authorization flags remain false.
The machine record and custody digests are synthetic shape inputs, not actual
authenticated evidence; an independently enforced protected bootstrap/cleanup
path is still mandatory. The planned environment is core-cdv2-m4-bootstrap,
not an existing or activated environment. Do not reuse the production-train
environment or substitute caller assertions for actual cleanup custody.

### M4A native bootstrap adapter (offline broker qualification)

The fixed native inventory collector reads the complete first Workers page,
exact-name D1 page and default-jurisdiction R2 page (no cursor). A count,
page, identity, native envelope, or private empty Worker discrepancy HOLDs.
This is intentionally bounded; a full page or missing completeness is not
proof of absence. D1 table emptiness and R2 object/domain emptiness are
separate postflight checks, not inferred from a create response.

The isolated adapter qualifies the exact three POST effects against a bound
injected broker: before each effect collect native inventory; require an
independently persisted claim/readback before the one attempt; retain a
response digest, provider Ray ID and assigned resource identity; require
receipt readback and new inventory identity before proceeding. Failure,
denial, lost response, or identity drift retains the armed resource and
stops; no retry, fallback, cleanup or runtime upload. This is source-only
fixture qualification, not a real broker, credential, journal, or hosted
admission. No executable workflow is registered. The dedicated main-only
GitHub environment is protected but empty. Bootstrap D1/R2/Worker create
permissions are account-scoped; isolate them in a short-lived privileged
bootstrap/cleanup broker, never the runtime writer. Individual Worker
permissions apply only after the assigned Worker identity exists. Prove
the independent custody and effective scope before hosted activation.

### M4A native protected custody preflight (isolated source, no effects)
A manual-only main workflow uses the empty dedicated environment and
SHA-pinned checkout/setup/upload actions, a read-only GitHub token, exact
native run/attempt/actor/workflow/source and all seven CI job identities,
and a short-lived protected preflight authority variable. The two new
account tokens must be independently issued and provisioned into the
environment only after exact source merge/activation admission. The read-only
token reads both actual account token policies; the write token is only
verified with GET /tokens/verify. The preflight requires exact account
resource, permitted groups and bounded expiry; neither token may be an
existing Production credential. Fresh native absence and existing Worker,
D1 and R2 identity pins are bracketed. Only sanitized digest evidence is
uploaded, not raw metadata, secret values or token IDs. This workflow never
sends a mutation, grants cleanup or confers hosted create authority. Actual
GitHub-hosted API permissions/response shapes and independent custody still
require native qualification. A subsequent separately admitted broker must
consume that exact native receipt and durably claim each effect before send.

Historical source census remains pinned to the 171 files at the original
main SHA; the 172nd file is an explicitly hash-pinned, credential-separate
preflight control. Source tests require the original census to match
byte-for-byte and reject every unexpected additional workflow or change.
This is a source delta, not a refreshed provider workflow inventory.

Canonical CI must include all six CD V2 test suites exactly once; the gate test also enumerates the source directory and rejects an unregistered new CD V2 suite. This preserves the mandatory CI validate status and final Vitest sentinel.

### MVP operator-assisted M4B / M4C (source-only)

Use the approved existing Cloudflare account and separately created private
empty disposable trio. GitHub remains a credential-free build/verification lane;
no account-scoped bootstrap writer in public CI or Train policy changes.
Manual bootstrap does not pass automated bootstrap, native protected preflight,
independent cleanup, external CAS/STOP or unattended writer qualification.
The inert ABI plan requires exact disposable identity, source and bounded
admission, fresh complete private inventory and single-attempt steps: one
private 404-only predecessor, one non-serving distractor, one non-serving
candidate with explicit predecessor UUID inheritance of a non-secret marker.
Only the synthetic D1/R2 bindings are used. Verify native module bytes,
bindings, serving and perimeter independently after each effect. No sender,
credential, cleanup or Production authority is provided by this module.
Actual secret inheritance, independent cleanup, external recovery, build-once
Staging artifact and M5 authority remain separate gates. Do not retry an
ambiguous effect; retain custody pending native reconciliation.

### M4C Founder-held custody signer (source-only)

Founder approved the sole-Founder cleanup model and isolated signer preparation
on 2026-12-13. The existing user tokens passed authentication in run 48997073962;
that receipt contains no policy IDs or scope proof. The current broad writer is
not admitted for a disposable mutation. Reader route coverage is not proven.

The issuer is constructed with immutable authority, a separately held Ed25519
private key, a fixed independent observer, and a separate durable SQLite
checkpoint store. It checks the exact original plan against a fresh independent
inventory and reserves each phase before signing. The runner's claim store and
one-use submission budget are unchanged. This is not a blind signing endpoint.
The policy reviewer uses actual token detail/verification responses and the
independently observed permission-group catalog, never token names alone.
Exact resource-selector encoding and complete zone inventory must be observed;
unknown provider resource encodings HOLD. Existing tokens are not modified.

The signer implementation is not itself proof of independent custody. Before
real deployment, establish a Founder-controlled separate security principal
and host/store access boundary (i3 is a proposed host, not an attested boundary);
verify cleanup grant/credential, actual writer exclusivity, native permission
readback, durable journal identity, external STOP and authenticated transport.
No private key may be generated or exported into the executor's custody.
No live signer endpoint, protected rehearsal activation, token access or
provider mutation follows from source tests.

### M4C protected-host custody link (source-only)

The protected runner and Founder-held signer use the same immutable admission
but separate credential stores. The link configuration is separately pinned
by SHA-256 and binds the admission digest, control commit, operation UUID,
Ed25519 public-key digest, exact HTTPS endpoint and both leaf certificate
digests. The custodian creates a TLS 1.3 server object; no listener is started
by the transport module. Only the exact POST /v1/m4c/custody route with a
canonical bounded JSON request and the independently admitted client
certificate can reach the signer. The client validates the TLS chain,
hostname, server certificate and returned signature. Both peers enforce the
same target, operation, manifest and claim-store identities. The host's native
admission and independent inventory checks still apply before credentials
or effects. The signer reserves each checkpoint before issuing its signature.

The only ordered requests are preflight, predecessor, distractor and candidate.
There is no redirect, transport fallback, credential discovery, implicit
retry or journal reset. A refusal, invalid response or timeout stops that
client instance; reconcile the independent journal before any further
operation. A historical enrollment or cleanup policy receipt authenticates
evidence from its original source and operation only. It is not a live cleanup
grant, proof of a separate host principal, writer exclusivity or provider
permission for a new operation. Fresh native policy/inventory readback,
independently held cleanup authority, actual writer lease, journal identity,
STOP status, separately admitted TLS material and protected native run
identity remain mandatory.

Offline tests use generated fixture-only TLS material on loopback and
synthetic provider I/O. They cover the real signer and runner through the
four checkpoints, three bounded synthetic effects, wrong peer pins, source
and intent drift, and replay. This source change neither modifies a workflow
nor starts a signer on i3, provisions credentials, opens any live provider
connection, deploys a version or relaxes Production HOLD.
