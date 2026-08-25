import type { RequestContext } from "../../app/request-context";
import { createAuditEvent } from "../../platform/audit/audit-factory";
import { createCanonicalId, parseCanonicalId } from "../../platform/ids/canonical-id";
import type { ZaloOaRefreshClient } from "./zalo-oa-refresh-client";
import type { ZaloOaTokenCipher } from "./zalo-oa-token-crypto";
import { ZaloOaTokenError } from "./zalo-oa-token-errors";
import type { TokenPairWrite, ZaloOaTokenState, ZaloOaTokenStore } from "./zalo-oa-token-store";

export const PINO_ZALO_OA_INTEGRATION_KEY = "PINO_PARENT_OTP";
export const ZALO_OA_REFRESH_SKEW_MS = 5 * 60_000;
export const ZALO_OA_REFRESH_LEASE_MS = 15_000;
const LEASE_OBSERVATION_ATTEMPTS = 3;
const LEASE_OBSERVATION_DELAY_MS = 25;

export interface ZaloOaBootstrapInput {
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: string;
}

export class ZaloOaTokenService {
  constructor(
    private readonly store: ZaloOaTokenStore,
    private readonly cipher: ZaloOaTokenCipher,
    private readonly refreshClient: ZaloOaRefreshClient,
    private readonly clock: () => Date = () => new Date(),
    private readonly wait: (milliseconds: number) => Promise<void> = delay,
  ) {}

  async bootstrapInitial(context: RequestContext, input: ZaloOaBootstrapInput): Promise<void> {
    if (await this.store.read()) throw new ZaloOaTokenError("ZALO_OA_BOOTSTRAP_CONFLICT");
    const at = this.clock().toISOString();
    const pair = await this.encryptInput(input, at);
    const id = createCanonicalId<"zalo_oa_token_state">(Date.parse(at));
    const event = createAuditEvent(context,"integration.zalo_oa_bootstrapped","zalo_oa_token_state",id,{integrationKey:this.store.integrationKey,tokenVersion:1},undefined,at);
    try { await this.store.bootstrap(id,pair,at,event); }
    catch { throw new ZaloOaTokenError("ZALO_OA_BOOTSTRAP_CONFLICT"); }
  }

  async reauthorize(context: RequestContext, input: ZaloOaBootstrapInput): Promise<void> {
    const current = await this.requiredState();
    if (current.status !== "REAUTH_REQUIRED") throw new ZaloOaTokenError("ZALO_OA_BOOTSTRAP_CONFLICT");
    const at = this.clock().toISOString();
    const pair = await this.encryptInput(input,at);
    const event = createAuditEvent(context,"integration.zalo_oa_reauthorized","zalo_oa_token_state",parseCanonicalId(current.id),{integrationKey:this.store.integrationKey,tokenVersion:current.tokenVersion+1},undefined,at);
    if (!await this.store.reauthorize(current.tokenVersion,pair,at,event)) throw new ZaloOaTokenError("ZALO_OA_BOOTSTRAP_CONFLICT");
  }

  async getValidZaloOaAccessToken(context: RequestContext, effectiveAt = this.clock().toISOString()): Promise<string> {
    const at = canonicalInstant(effectiveAt);
    const current = await this.requiredState();
    if (current.status === "REAUTH_REQUIRED") throw new ZaloOaTokenError("ZALO_OA_REAUTH_REQUIRED");
    if (Date.parse(current.accessExpiresAt) - Date.parse(at) > ZALO_OA_REFRESH_SKEW_MS) {
      return this.cipher.decrypt(current.accessToken,"access",this.store.integrationKey);
    }
    return this.refreshUnderLease(context,current,at);
  }

  async refreshAfterProviderTokenRejection(context: RequestContext, effectiveAt = this.clock().toISOString()): Promise<string> {
    const at = canonicalInstant(effectiveAt);
    const current = await this.requiredState();
    if (current.status === "REAUTH_REQUIRED") throw new ZaloOaTokenError("ZALO_OA_REAUTH_REQUIRED");
    return this.refreshUnderLease(context,current,at);
  }

  private async refreshUnderLease(context: RequestContext, current: ZaloOaTokenState, at: string): Promise<string> {
    const leaseId = createCanonicalId<"zalo_oa_refresh_lease">(Date.parse(at));
    const leaseExpiresAt = new Date(Date.parse(at)+ZALO_OA_REFRESH_LEASE_MS).toISOString();
    if (!await this.store.acquireRefreshLease(current.tokenVersion,leaseId,at,leaseExpiresAt)) {
      return this.observeLeaseWinner(current.tokenVersion);
    }

    let refreshToken: string;
    try { refreshToken = await this.cipher.decrypt(current.refreshToken,"refresh",this.store.integrationKey); }
    catch {
      await this.store.releaseRefreshLease(current.tokenVersion,leaseId,this.clock().toISOString());
      throw new ZaloOaTokenError("ZALO_OA_PRE_DISPATCH_FAILURE");
    }

    const outcome = await this.refreshClient.refresh(refreshToken);
    if (outcome.kind !== "SUCCESS") {
      if (outcome.kind === "PRE_DISPATCH_FAILURE") {
        await this.store.releaseRefreshLease(current.tokenVersion,leaseId,this.clock().toISOString());
        throw new ZaloOaTokenError("ZALO_OA_PRE_DISPATCH_FAILURE");
      }
      return this.failClosed(context,current,leaseId,outcome.reasonCode);
    }

    const completedAt = this.clock().toISOString();
    let pair: TokenPairWrite;
    try {
      const accessExpiresAt = new Date(Date.parse(completedAt)+outcome.expiresInSeconds*1000).toISOString();
      pair = {
        accessToken:await this.cipher.encrypt(outcome.accessToken,"access",this.store.integrationKey),
        refreshToken:await this.cipher.encrypt(outcome.refreshToken,"refresh",this.store.integrationKey),
        accessExpiresAt,
      };
    } catch {
      return this.failClosed(context,current,leaseId,"LOCAL_REPLACEMENT_ENCRYPTION_FAILED");
    }
    const event = createAuditEvent(context,"integration.zalo_oa_token_refreshed","zalo_oa_token_state",parseCanonicalId(current.id),{integrationKey:this.store.integrationKey,previousTokenVersion:current.tokenVersion,tokenVersion:current.tokenVersion+1},undefined,completedAt);
    try {
      if (!await this.store.replaceAfterRefresh(current.tokenVersion,leaseId,pair,completedAt,event)) {
        return this.failClosed(context,current,leaseId,"REPLACEMENT_GUARD_FAILED");
      }
    } catch {
      try { await this.failClosed(context,current,leaseId,"REPLACEMENT_PERSISTENCE_FAILED"); }
      catch { throw new ZaloOaTokenError("ZALO_OA_PERSISTENCE_UNCERTAIN"); }
    }
    return outcome.accessToken;
  }

  private async observeLeaseWinner(priorVersion: number): Promise<string> {
    for (let attempt=0;attempt<LEASE_OBSERVATION_ATTEMPTS;attempt+=1) {
      await this.wait(LEASE_OBSERVATION_DELAY_MS);
      const state = await this.requiredState();
      if (state.status === "REAUTH_REQUIRED") throw new ZaloOaTokenError("ZALO_OA_REAUTH_REQUIRED");
      if (state.tokenVersion > priorVersion) return this.cipher.decrypt(state.accessToken,"access",this.store.integrationKey);
      if (!state.refreshLeaseId || (state.refreshLeaseExpiresAt && state.refreshLeaseExpiresAt<=this.clock().toISOString())) break;
    }
    throw new ZaloOaTokenError("ZALO_OA_REFRESH_BUSY");
  }

  private async failClosed(context:RequestContext,current:ZaloOaTokenState,leaseId:string,diagnosticReason:string):Promise<never> {
    const at=this.clock().toISOString();
    const event=createAuditEvent(context,"integration.zalo_oa_reauth_required","zalo_oa_token_state",parseCanonicalId(current.id),{integrationKey:this.store.integrationKey,tokenVersion:current.tokenVersion,reasonCode:"REFRESH_OUTCOME_UNCERTAIN",diagnosticReason:boundedDiagnostic(diagnosticReason)},undefined,at);
    if (!await this.store.markReauthRequired(current.tokenVersion,leaseId,at,event)) throw new ZaloOaTokenError("ZALO_OA_PERSISTENCE_UNCERTAIN");
    throw new ZaloOaTokenError("ZALO_OA_REFRESH_OUTCOME_UNCERTAIN");
  }

  private async encryptInput(input:ZaloOaBootstrapInput,at:string):Promise<TokenPairWrite> {
    const accessExpiresAt=canonicalInstant(input.accessExpiresAt);
    if (accessExpiresAt<=at) throw new ZaloOaTokenError("ZALO_OA_PRE_DISPATCH_FAILURE");
    return {
      accessToken:await this.cipher.encrypt(input.accessToken,"access",this.store.integrationKey),
      refreshToken:await this.cipher.encrypt(input.refreshToken,"refresh",this.store.integrationKey),
      accessExpiresAt,
    };
  }

  private async requiredState():Promise<ZaloOaTokenState> {
    const state=await this.store.read();
    if (!state) throw new ZaloOaTokenError("ZALO_OA_NOT_BOOTSTRAPPED");
    return state;
  }
}

function canonicalInstant(value:string):string {
  const milliseconds=Date.parse(value);
  if (!Number.isFinite(milliseconds)||new Date(milliseconds).toISOString()!==value) throw new ZaloOaTokenError("ZALO_OA_PRE_DISPATCH_FAILURE");
  return value;
}

function boundedDiagnostic(value:string):string { return /^[A-Z0-9_]{1,80}$/.test(value)?value:"UNCLASSIFIED"; }
function delay(milliseconds:number):Promise<void> { return new Promise(resolve=>setTimeout(resolve,milliseconds)); }
