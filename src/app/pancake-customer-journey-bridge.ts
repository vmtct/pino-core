import type { RequestContext } from "./request-context";
import { createAuditEvent } from "../platform/audit/audit-factory";
import { DomainError } from "../platform/errors/domain-error";
import { ErrorCode } from "../platform/errors/error-codes";
import type { CanonicalId } from "../platform/ids/canonical-id";
import { D1AtomicWriter } from "../platform/persistence/atomic-writer";

export interface PancakeConversationLink {
  externalIdentityId: CanonicalId<"acquisition_external_identity">;
  channel: string;
  conversationId: string;
  webUrl: string | null;
  lastSeenAt: string;
}

type ConversationRow = { external_identity_id:string;channel:string;provider_conversation_id:string;web_url:string|null;last_seen_at:string };

export class PancakeCustomerJourneyBridge {
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}

  async bindParent(context:RequestContext,externalIdentityId:CanonicalId<"acquisition_external_identity">,parentUserId:CanonicalId<"parent_user">){
    const identity=await this.db.prepare("SELECT id FROM acquisition_external_identities WHERE id=?").bind(externalIdentityId).first<{id:string}>();
    if(!identity)notFound("Pancake external identity");
    const parent=await this.db.prepare("SELECT id,status FROM parent_users WHERE id=?").bind(parentUserId).first<{id:string;status:string}>();
    if(!parent||parent.status!=="ACTIVE")notFound("Active Parent");
    const existing=await this.db.prepare("SELECT parent_user_id FROM acquisition_external_identity_parents WHERE external_identity_id=?").bind(externalIdentityId).first<{parent_user_id:string}>();
    if(existing&&existing.parent_user_id!==parentUserId)conflict("Pancake external identity is already bound to another Parent");
    if(!existing){
      const at=this.clock().toISOString(),event=createAuditEvent(context,"ACQUISITION_EXTERNAL_IDENTITY_PARENT_LINKED","acquisition_external_identity",externalIdentityId,{parentUserId},undefined,at);
      await new D1AtomicWriter(this.db).commit([
        this.db.prepare("INSERT OR IGNORE INTO acquisition_external_identity_parents(external_identity_id,parent_user_id,binding_event_id,bound_at) VALUES(?,?,?,?)").bind(externalIdentityId,parentUserId,event.id,at),
        this.db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version)
          SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM acquisition_external_identity_parents WHERE external_identity_id=? AND parent_user_id=? AND binding_event_id=?)`)
          .bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,externalIdentityId,parentUserId,event.id),
      ]);
      const committed=await this.db.prepare("SELECT parent_user_id FROM acquisition_external_identity_parents WHERE external_identity_id=?").bind(externalIdentityId).first<{parent_user_id:string}>();
      if(!committed||committed.parent_user_id!==parentUserId)conflict("Pancake external identity Parent binding lost a concurrent race");
    }
    return {externalIdentityId,parentUserId};
  }

  async decorateIntent<T extends {leadId:CanonicalId<"acquisition_lead">|string}>(intent:T):Promise<T & {pancakeConversations:PancakeConversationLink[]}>{
    return {...intent,pancakeConversations:await this.forLead(String(intent.leadId))};
  }
  async decorateIntents<T extends {leadId:CanonicalId<"acquisition_lead">|string}>(intents:T[]):Promise<Array<T & {pancakeConversations:PancakeConversationLink[]}>>{
    if(!intents.length)return [];
    const byLead=await this.forLeads([...new Set(intents.map(x=>String(x.leadId)))]);
    return intents.map(intent=>({...intent,pancakeConversations:byLead.get(String(intent.leadId))??[]}));
  }
  async decorateLearnerLifecycle<T extends {guardians:Array<{parent:{id:CanonicalId<"parent_user">|string;status:string}}>}>(lifecycle:T):Promise<T>{
    const ids=[...new Set(lifecycle.guardians.map(g=>String(g.parent.id)))];
    const byParent=ids.length?await this.forParents(ids):new Map<string,PancakeConversationLink[]>();
    return {...lifecycle,guardians:lifecycle.guardians.map(g=>({...g,parent:{...g.parent,pancakeConversations:g.parent.status==="ACTIVE"?(byParent.get(String(g.parent.id))??[]):[]}}))};
  }

  private async forLead(leadId:string){return (await this.forLeads([leadId])).get(leadId)??[];}
  private async forLeads(leadIds:string[]){
    if(!leadIds.length)return new Map<string,PancakeConversationLink[]>();
    const q=`SELECT l.lead_id scope_id,e.id external_identity_id,e.channel,c.provider_conversation_id,c.web_url,c.last_seen_at FROM acquisition_external_identity_leads l JOIN acquisition_external_identities e ON e.id=l.external_identity_id JOIN acquisition_external_identity_conversations c ON c.external_identity_id=e.id WHERE l.lead_id IN (${leadIds.map(()=>'?').join(',')}) ORDER BY c.last_seen_at DESC,c.id`;
    return group((await this.db.prepare(q).bind(...leadIds).all<ConversationRow & {scope_id:string}>()).results);
  }
  private async forParents(parentIds:string[]){
    if(!parentIds.length)return new Map<string,PancakeConversationLink[]>();
    const q=`SELECT p.parent_user_id scope_id,e.id external_identity_id,e.channel,c.provider_conversation_id,c.web_url,c.last_seen_at FROM acquisition_external_identity_parents p JOIN acquisition_external_identities e ON e.id=p.external_identity_id JOIN acquisition_external_identity_conversations c ON c.external_identity_id=e.id WHERE p.parent_user_id IN (${parentIds.map(()=>'?').join(',')}) ORDER BY c.last_seen_at DESC,c.id`;
    return group((await this.db.prepare(q).bind(...parentIds).all<ConversationRow & {scope_id:string}>()).results);
  }
}
function group(rows:Array<ConversationRow & {scope_id:string}>){const map=new Map<string,PancakeConversationLink[]>();for(const r of rows){const item:PancakeConversationLink={externalIdentityId:r.external_identity_id as CanonicalId<"acquisition_external_identity">,channel:r.channel,conversationId:r.provider_conversation_id,webUrl:safeWebUrl(r.web_url),lastSeenAt:r.last_seen_at};map.set(r.scope_id,[...(map.get(r.scope_id)??[]),item]);}return map;}
function safeWebUrl(value:string|null):string|null{if(!value)return null;try{const parsed=new URL(value),host=parsed.hostname.toLowerCase();if(parsed.protocol!=="https:"||parsed.username||parsed.password||!(host==="pancake.vn"||host.endsWith(".pancake.vn")||host==="pages.fm"||host.endsWith(".pages.fm")))return null;for(const key of parsed.searchParams.keys())if(["access_token","page_access_token","token","auth","authorization"].includes(key.toLowerCase()))return null;return parsed.toString();}catch{return null;}}
function notFound(subject:string):never{throw new DomainError({code:ErrorCode.NotFound,message:`${subject} was not found`,category:"not_found",httpStatus:404});}
function conflict(message:string):never{throw new DomainError({code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409});}
