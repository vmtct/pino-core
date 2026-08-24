import type { AuditEvent } from "../../platform/audit/audit-event";
import { AuditRepository } from "../../platform/audit/audit-repository";
import { D1AtomicWriter } from "../../platform/persistence/atomic-writer";
import type { EncryptedZaloOaToken } from "./zalo-oa-token-crypto";

export type ZaloOaTokenStatus = "ACTIVE" | "REAUTH_REQUIRED";

export interface ZaloOaTokenState {
  id: string;
  integrationKey: string;
  status: ZaloOaTokenStatus;
  accessToken: EncryptedZaloOaToken;
  refreshToken: EncryptedZaloOaToken;
  accessExpiresAt: string;
  tokenVersion: number;
  refreshedAt: string;
  refreshLeaseId: string | null;
  refreshLeaseExpiresAt: string | null;
  reauthRequiredAt: string | null;
  reauthReasonCode: "REFRESH_OUTCOME_UNCERTAIN" | null;
  createdAt: string;
  updatedAt: string;
}

interface TokenRow {
  id: string; integration_key: string; status: ZaloOaTokenStatus;
  access_token_ciphertext: string; access_token_iv: string;
  refresh_token_ciphertext: string; refresh_token_iv: string;
  access_expires_at: string; token_version: number; refreshed_at: string;
  refresh_lease_id: string | null; refresh_lease_expires_at: string | null;
  reauth_required_at: string | null; reauth_reason_code: "REFRESH_OUTCOME_UNCERTAIN" | null;
  created_at: string; updated_at: string;
}

export interface TokenPairWrite {
  accessToken: EncryptedZaloOaToken;
  refreshToken: EncryptedZaloOaToken;
  accessExpiresAt: string;
}

export class ZaloOaTokenStore {
  constructor(private readonly db: D1Database, readonly integrationKey: string) {}

  async read(): Promise<ZaloOaTokenState | null> {
    const row = await this.db.prepare(`SELECT * FROM zalo_oa_token_states WHERE integration_key=?`).bind(this.integrationKey).first<TokenRow>();
    return row ? mapRow(row) : null;
  }

  async bootstrap(id: string, pair: TokenPairWrite, at: string, event: AuditEvent): Promise<void> {
    await new D1AtomicWriter(this.db).commit([
      this.db.prepare(`INSERT INTO zalo_oa_token_states(id,integration_key,status,access_token_ciphertext,access_token_iv,refresh_token_ciphertext,refresh_token_iv,access_expires_at,token_version,refreshed_at,created_at,updated_at)
        VALUES(?,?,'ACTIVE',?,?,?,?,?,1,?,?,?)`).bind(id,this.integrationKey,pair.accessToken.ciphertext,pair.accessToken.iv,pair.refreshToken.ciphertext,pair.refreshToken.iv,pair.accessExpiresAt,at,at,at),
      new AuditRepository(this.db).prepareAppend(event),
    ]);
  }

  async reauthorize(currentVersion: number, pair: TokenPairWrite, at: string, event: AuditEvent): Promise<boolean> {
    const results = await new D1AtomicWriter(this.db).commit([
      this.db.prepare(`UPDATE zalo_oa_token_states SET status='ACTIVE',access_token_ciphertext=?,access_token_iv=?,refresh_token_ciphertext=?,refresh_token_iv=?,access_expires_at=?,token_version=token_version+1,refreshed_at=?,refresh_lease_id=NULL,refresh_lease_expires_at=NULL,reauth_required_at=NULL,reauth_reason_code=NULL,updated_at=?
        WHERE integration_key=? AND status='REAUTH_REQUIRED' AND token_version=?`).bind(pair.accessToken.ciphertext,pair.accessToken.iv,pair.refreshToken.ciphertext,pair.refreshToken.iv,pair.accessExpiresAt,at,at,this.integrationKey,currentVersion),
      conditionalAudit(this.db,event,`EXISTS(SELECT 1 FROM zalo_oa_token_states WHERE integration_key=? AND status='ACTIVE' AND token_version=?)`,[this.integrationKey,currentVersion+1]),
    ]);
    return Number(results[0]?.meta.changes ?? 0) === 1;
  }

  async acquireRefreshLease(tokenVersion: number, leaseId: string, at: string, expiresAt: string): Promise<boolean> {
    const result = await this.db.prepare(`UPDATE zalo_oa_token_states SET refresh_lease_id=?,refresh_lease_expires_at=?,updated_at=?
      WHERE integration_key=? AND status='ACTIVE' AND token_version=? AND (refresh_lease_id IS NULL OR refresh_lease_expires_at<=?)`)
      .bind(leaseId,expiresAt,at,this.integrationKey,tokenVersion,at).run();
    return Number(result.meta.changes ?? 0) === 1;
  }

  async releaseRefreshLease(tokenVersion: number, leaseId: string, at: string): Promise<boolean> {
    const result = await this.db.prepare(`UPDATE zalo_oa_token_states SET refresh_lease_id=NULL,refresh_lease_expires_at=NULL,updated_at=?
      WHERE integration_key=? AND status='ACTIVE' AND token_version=? AND refresh_lease_id=?`)
      .bind(at,this.integrationKey,tokenVersion,leaseId).run();
    return Number(result.meta.changes ?? 0) === 1;
  }

  async replaceAfterRefresh(tokenVersion: number, leaseId: string, pair: TokenPairWrite, at: string, event: AuditEvent): Promise<boolean> {
    const results = await new D1AtomicWriter(this.db).commit([
      this.db.prepare(`UPDATE zalo_oa_token_states SET access_token_ciphertext=?,access_token_iv=?,refresh_token_ciphertext=?,refresh_token_iv=?,access_expires_at=?,token_version=token_version+1,refreshed_at=?,refresh_lease_id=NULL,refresh_lease_expires_at=NULL,updated_at=?
        WHERE integration_key=? AND status='ACTIVE' AND token_version=? AND refresh_lease_id=?`).bind(pair.accessToken.ciphertext,pair.accessToken.iv,pair.refreshToken.ciphertext,pair.refreshToken.iv,pair.accessExpiresAt,at,at,this.integrationKey,tokenVersion,leaseId),
      conditionalAudit(this.db,event,`EXISTS(SELECT 1 FROM zalo_oa_token_states WHERE integration_key=? AND status='ACTIVE' AND token_version=? AND refresh_lease_id IS NULL)`,[this.integrationKey,tokenVersion+1]),
    ]);
    return Number(results[0]?.meta.changes ?? 0) === 1;
  }

  async markReauthRequired(tokenVersion: number, leaseId: string, at: string, event: AuditEvent): Promise<boolean> {
    const results = await new D1AtomicWriter(this.db).commit([
      this.db.prepare(`UPDATE zalo_oa_token_states SET status='REAUTH_REQUIRED',refresh_lease_id=NULL,refresh_lease_expires_at=NULL,reauth_required_at=?,reauth_reason_code='REFRESH_OUTCOME_UNCERTAIN',updated_at=?
        WHERE integration_key=? AND status='ACTIVE' AND token_version=? AND refresh_lease_id=?`).bind(at,at,this.integrationKey,tokenVersion,leaseId),
      conditionalAudit(this.db,event,`EXISTS(SELECT 1 FROM zalo_oa_token_states WHERE integration_key=? AND status='REAUTH_REQUIRED' AND token_version=? AND reauth_required_at=?)`,[this.integrationKey,tokenVersion,at]),
    ]);
    return Number(results[0]?.meta.changes ?? 0) === 1;
  }
}

function mapRow(row: TokenRow): ZaloOaTokenState {
  return {
    id:row.id,integrationKey:row.integration_key,status:row.status,
    accessToken:{ciphertext:row.access_token_ciphertext,iv:row.access_token_iv},
    refreshToken:{ciphertext:row.refresh_token_ciphertext,iv:row.refresh_token_iv},
    accessExpiresAt:row.access_expires_at,tokenVersion:Number(row.token_version),refreshedAt:row.refreshed_at,
    refreshLeaseId:row.refresh_lease_id,refreshLeaseExpiresAt:row.refresh_lease_expires_at,
    reauthRequiredAt:row.reauth_required_at,reauthReasonCode:row.reauth_reason_code,
    createdAt:row.created_at,updatedAt:row.updated_at,
  };
}

function conditionalAudit(db:D1Database,event:AuditEvent,predicate:string,args:unknown[]):D1PreparedStatement {
  return db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version)
    SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE ${predicate}`).bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,...args);
}
