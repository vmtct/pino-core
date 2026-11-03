import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { CenterService } from "../src/modules/center/application/center-service";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { OperatingCycleService } from "../src/modules/operating-cycle/application/operating-cycle-service";
import type { Term, TermWeek } from "../src/modules/operating-cycle/domain/operating-cycle";
import { D1OperatingCycleRepository } from "../src/modules/operating-cycle/infrastructure/d1/operating-cycle-repository";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { executeWorkforcePlanningAsPrincipal, executeWorkforcePlanningPasswordRequest } from "../src/transport/workforce/workforce-planning-transport";

const db = env.DB;
const repo = new D1OperatingCycleRepository(db);
const centers = new CenterService(new D1CenterRepository(db));
const cycles = new OperatingCycleService(repo, centers);
let founder: AccessPrincipal, manager: AccessPrincipal, globalManager: AccessPrincipal;
let centerId: Term["centerId"];
let sequence = 0;
const base = { code: "PAP1373", displayName: "Global Term", startDate: "2026-11-01", endDate: "2026-11-30" };
function call(method: string, path: string, body?: unknown, key = `pap1373-${++sequence}`, actor = founder) {
  return executeWorkforcePlanningAsPrincipal(env, { method, path, body, idempotencyKey: key }, actor);
}
async function create(code = `PAP1373-${++sequence}`) {
  const response = await call("POST", "global-terms/ho", { ...base, code });
  expect(response.status).toBe(201);
  return (response.body as { data: Term }).data;
}

async function counts(id: string) {
  return {
    audits: (await db.prepare("SELECT COUNT(*) n FROM audit_events WHERE subject_id=?").bind(id).first<{ n: number }>())!.n,
    receipts: (await db.prepare("SELECT COUNT(*) n FROM command_receipts WHERE subject_id=?").bind(id).first<{ n: number }>())!.n,
  };
}

describe("PAP-1373 secure Global Term CRUD (PAP-1317)", () => {
  beforeAll(async () => {
    const context = createRequestContext("development");
    const bootstrap = await ensureFounderBootstrap(db, context, "pap1373-founder@pino.invalid");
    await ensurePermissionRegistry(db, context);
    founder = { userId: bootstrap.founderUserId, staffMemberId: null, externalProvider: "local_password", externalSubject: `local-password:${bootstrap.founderUserId}`, email: bootstrap.normalizedEmail };
    centerId = (await ensureInitialCenter(new D1CenterRepository(db))).id;
    const access = new AccessService(db);
    for (const scope of ["CENTER", "GLOBAL"] as const) {
      const userId = createCanonicalId<"access_user">();
      const at = new Date().toISOString();
      await db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)").bind(userId, at, at).run();
      const roleId = await access.createRole(context, founder, {
        roleKey: `pap1373-${scope.toLowerCase()}`, displayName: "Manager",
        permissionKeys: ["team.bo.access", "operating_cycle.global_week.manage","operating_cycle.global_week.lock"],
      });
      await access.assignRole(context, founder, { userId, roleId, scopeType: scope, scopeId: scope === "CENTER" ? centerId : null });
      const actor: AccessPrincipal = { userId, staffMemberId: null, externalProvider: "local_password", externalSubject: `local-password:${userId}`, email: "pap1373-manager@pino.invalid" };
      if (scope === "CENTER") manager = actor; else globalManager = actor;
    }
  });


  async function week(){const term=await create();const input={termId:term.id,code:'W01',ordinal:1,startDate:'2026-11-01',endDate:'2026-11-07',rhythmKey:'BUILD',reason:'PAP-1373 isolated fixture'};
    const result=await call('POST','global-weeks/ho',input);expect(result.status).toBe(201);return {term,input,week:(result.body as {data:TermWeek}).data};}
  it('Founder CRUD, exact replay snapshots, canonical audit and guarded CAS delete',async()=>{
    const {term,input,week:w}=await week();
    const key='pap1373-create-snapshot';const createInput={...input,code:'W02',ordinal:2,startDate:'2026-11-08',endDate:'2026-11-14'};
    const created=await call('POST','global-weeks/ho',createInput,key);expect(created.status).toBe(201);
    const second=(created.body as {data:TermWeek}).data;
    const detail=await call('GET','global-weeks/ho/'+w.id);expect(detail.status).toBe(200);
    expect(detail.body).toMatchObject({data:{id:w.id,termId:term.id,global_week_registration_locked:false,lockVersion:0,deletionEligible:true,referenceCount:0}});
    const audited=(detail.body as {data:{history:Array<{actorId:string;payload:{reason:string}}>}}).data.history[0];
    expect(audited?.actorId).toBe(founder.userId);expect(audited?.payload.reason).toBe(input.reason);
    const body={code:'W02A',ordinal:2,startDate:second.startDate,endDate:second.endDate,rhythmKey:'SHOWCASE',reason:'Correct rhythm',expectedUpdatedAt:second.updatedAt};
    const updated=await call('POST','global-weeks/ho/'+second.id+'/update',body,'pap1373-update');expect(updated.status).toBe(200);
    expect((await call('POST','global-weeks/ho/'+second.id+'/update',body,'pap1373-update')).body).toEqual(updated.body);
    expect((await call('POST','global-weeks/ho/'+second.id+'/update',body)).status).toBe(409);
    expect((await call('POST','global-weeks/ho',createInput,key)).body).toEqual(created.body);
    const saved=(updated.body as {data:TermWeek}).data;
    const deletion={expectedUpdatedAt:saved.updatedAt,reason:'Remove isolated erroneous week'};
    expect((await call('POST','global-weeks/ho/'+saved.id+'/delete',deletion,'pap1373-delete')).status).toBe(200);
    expect((await call('POST','global-weeks/ho/'+saved.id+'/delete',deletion,'pap1373-delete')).status).toBe(200);
    expect((await call('GET','global-weeks/ho/'+saved.id)).status).toBe(404);
    expect((await call('POST','global-weeks/ho',createInput,key)).body).toEqual(created.body);
    expect(await counts(saved.id)).toEqual({audits:3,receipts:3});
  });
  it('denies non-Founder including GLOBAL permission holders, anonymous and wrong-scope parents',async()=>{
    const {week:w,input}=await week();
    const requests=[['GET','global-weeks/ho',{}],['GET','global-weeks/ho/'+w.id,{}],['POST','global-weeks/ho',input],['POST','global-weeks/ho/'+w.id+'/update',{}],['POST','global-weeks/ho/'+w.id+'/delete',{}],['GET','global-week-registration-lock',{termWeekId:w.id}],['POST','global-week-registration-lock',{termWeekId:w.id,locked:true,expectedVersion:0,reason:'Stop'}]] as const;
    for(const [method,path,body] of requests){for(const actor of [manager,globalManager])expect((await call(method,path,body,undefined,actor)).status).toBe(403);
      expect((await executeWorkforcePlanningPasswordRequest({...env,STAFF_PASSWORD_PEPPER:'pap1373-test-pepper-with-at-least-32-characters'},{method,path,body},'invalid')).status).toBe(401);}
    const local=await cycles.createTerm({...base,code:'LOCAL1373',centerId});
    expect((await call('POST','global-weeks/ho',{...input,termId:local.id})).status).toBe(404);
    expect((await call('GET','global-weeks/ho',{termId:local.id})).status).toBe(404);
  });
  it('rejects duplicate/overlap, invalid domain fields and caller-controlled identity/scope',async()=>{
    const {week:w,input}=await week();
    for(const change of [{code:'W01',ordinal:2,startDate:'2026-11-08',endDate:'2026-11-14'},{code:'other',ordinal:1,startDate:'2026-11-08',endDate:'2026-11-14'},{code:'other',ordinal:2},{startDate:'2026-10-31'}])
      expect((await call('POST','global-weeks/ho',{...input,...change})).status).toBe(409);
    for(const extra of [{scopeType:'CENTER'},{centerId},{id:w.id},{global_week_registration_locked:true},{reason:''},{ordinal:0},{rhythmKey:'invalid'},{startDate:'2026-02-30'}])
      expect((await call('POST','global-weeks/ho',{...input,...extra})).status).toBe(400);
    expect((await call('POST','global-weeks/ho/'+w.id+'/update',{...input,expectedUpdatedAt:w.updatedAt})).status).toBe(400);
    expect((await call('GET','global-weeks/ho/'+createCanonicalId<'term-week'>())).status).toBe(404);
  });
  it('referenced delete returns 409 without cascade, audit or receipt',async()=>{
    const {week:w}=await week();
    await db.prepare('INSERT INTO workforce_week_controls(center_id,term_week_id,version,updated_at,updated_by_user_id,last_mutation_id) VALUES(?,?,1,?,?,?)').bind(centerId,w.id,w.updatedAt,founder.userId,'reference1373').run();
    const before=await counts(w.id);
    expect((await call('GET','global-weeks/ho/'+w.id)).body).toMatchObject({data:{referenceCount:1,deletionEligible:false}});
    expect((await call('POST','global-weeks/ho/'+w.id+'/delete',{expectedUpdatedAt:w.updatedAt,reason:'Must reject reference'})).status).toBe(409);
    expect(await counts(w.id)).toEqual(before);expect(await repo.findTermWeekById(w.id)).not.toBeNull();
    expect((await db.prepare('SELECT COUNT(*) n FROM workforce_week_controls WHERE term_week_id=?').bind(w.id).first<{n:number}>())?.n).toBe(1);
  });
  it('one concurrent metadata update succeeds, stale contender has no audit',async()=>{
    const {week:w}=await week();const body={code:w.code,ordinal:w.ordinal,startDate:w.startDate,endDate:w.endDate,rhythmKey:'SHOWCASE',expectedUpdatedAt:w.updatedAt,reason:'Concurrent edit'};
    const results=await Promise.all([call('POST','global-weeks/ho/'+w.id+'/update',body),call('POST','global-weeks/ho/'+w.id+'/update',body)]);
    expect(results.map(r=>r.status).sort()).toEqual([200,409]);expect(await counts(w.id)).toEqual({audits:2,receipts:2});
  });
  it('lock CAS, concurrent replay and ON/OFF preserve two Centers and prior receipts',async()=>{
    const {week:w}=await week();const payload={termWeekId:w.id,locked:true,expectedVersion:0,reason:'Global restriction'};
    const key='pap1373-lock-replay';const results=await Promise.all([call('POST','global-week-registration-lock',payload,key),call('POST','global-week-registration-lock',payload,key)]);
    expect(results.map(r=>r.status)).toEqual([200,200]);expect(results[0].body).toEqual(results[1].body);
    expect((await call('POST','global-week-registration-lock',{...payload,reason:''})).status).toBe(400);
    expect((await call('POST','global-week-registration-lock',{...payload,locked:false})).status).toBe(409);
    expect((await call('POST','global-week-registration-lock',{...payload,locked:false,expectedVersion:1})).status).toBe(200);
    expect((await call('POST','global-week-registration-lock',payload,key)).body).toEqual(results[0].body);
    expect((await call('GET','global-week-registration-lock',{termWeekId:w.id})).body).toMatchObject({data:{locked:false,version:2}});
    expect(await counts(w.id)).toEqual({audits:3,receipts:3});
  });
  it('audit failure rolls business state and command receipt back atomically',async()=>{
    const {week:w}=await week();const before=await counts(w.id);
    await db.exec("CREATE TRIGGER pap1373_audit_failure BEFORE INSERT ON audit_events WHEN NEW.action='WORKFORCE_GLOBAL_TERM_WEEK_REGISTRATION_LOCK_CHANGED' BEGIN SELECT RAISE(ABORT,'PAP1373_INJECTED_AUDIT_FAILURE'); END;");
    try{const result=await call('POST','global-week-registration-lock',{termWeekId:w.id,locked:true,expectedVersion:0,reason:'Atomic audit test'});expect(result.status).toBe(500);
      expect((await call('GET','global-week-registration-lock',{termWeekId:w.id})).body).toMatchObject({data:{locked:false,version:0}});expect(await counts(w.id)).toEqual(before);
    }finally{await db.exec('DROP TRIGGER pap1373_audit_failure;');}
  });
  it('identity is immutable in the database as well as transport',async()=>{
    const {week:w}=await week();const term=await create();
    await expect(db.prepare('UPDATE term_weeks SET term_id=? WHERE id=?').bind(term.id,w.id).run()).rejects.toThrow(/TERM_WEEK_IDENTITY_IMMUTABLE/);
  });
});
