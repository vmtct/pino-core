import { selectHouseAd, type AdCampaign, type AdReceipt, type AdTarget } from "../domain/house-ads";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";

// Single-image Staging pilot. No implicit targets, public URLs or client-provided R2 keys.
type Revision = { number: number; actor: string; time: number; action: string; campaign: AdCampaign | null };
type State = { revisions: Revision[]; receipts: AdReceipt[] };
type Input = Record<string, unknown>;
const prefix = "private/pap1438/staging/";
const MAX_VIDEO_BYTES = 20000000;
const MAX_MEDIA_CHUNK_BYTES = 1048576;
const MAX_UPLOAD_CHUNKS = 25;
const MAX_PLAYLIST_ITEMS = 20;
const UPLOAD_ID_RE = /^[a-zA-Z0-9_-]{16,64}$/;
const SHA256_RE = /^[a-f0-9]{64}$/;
function invalid(): never {
  throw new DomainError({ code: ErrorCode.InvalidInput, message: "Invalid TV ad request", category: "validation", httpStatus: 400 });
}
function conflict(): never {
  throw new DomainError({ code: ErrorCode.Conflict, message: "Reload TV ad state", category: "conflict", httpStatus: 409 });
}
export function bodyOf(v: unknown): Input {
  if (!v || typeof v !== "object" || Array.isArray(v)) invalid();
  return v as Input;
}
function fields(body: Input, names: string[]) {
  const allowed = ["centerId", "policyRef", ...names];
  if (Object.keys(body).length !== allowed.length || !allowed.every(key => Object.hasOwn(body,key))) invalid();
}
function integer(n: unknown, min: number, max: number) {
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < min || n > max) invalid();
  return n;
}
function imageBytes(data: unknown) {
  if (typeof data !== "string" || data.length > 2666668) invalid();
  let raw: string;
  try { raw = atob(data); } catch { return invalid(); }
  if (raw.length < 57 || raw.length > 2000000 || btoa(raw) !== data) invalid();
  const bytes = Uint8Array.from(raw, x => x.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  if (view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a ||
      view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452 ||
      view.getUint32(bytes.length - 8) !== 0x49454e44) invalid();
  const width = view.getUint32(16), height = view.getUint32(20);
  if (!width || width > 3840 || width * 9 !== height * 16) invalid();
  return bytes;
}
async function digest(bytes: Uint8Array<ArrayBuffer>) {
  const hash = await crypto.subtle.digest("SHA-256",bytes);
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2,"0")).join("");
}
export class HouseAdStore {
  private readonly bucket: R2Bucket;
  private readonly target: AdTarget;
  private readonly root: string;
  constructor(bucket: R2Bucket, target: AdTarget) {
    this.bucket = bucket;
    this.target = target;
    this.root = prefix + target.selectedCenterId + "/";
  }
  private async read() {
    const object = await this.bucket.get(this.root + "head.json");
    const state: State = object ? await object.json<State>() : { revisions: [], receipts: [] };
    return { state, etag: object?.etag, head: state.revisions.at(-1) };
  }
  private async write(state: State, etag: string | undefined) {
    const result = await this.bucket.put(this.root + "head.json",JSON.stringify(state),{
      onlyIf: etag ? { etagMatches: etag } : { etagDoesNotMatch: "*" }
    });
    if (!result) conflict();
  }
  async manage(action: string, body: Input, actor: string) {
    const {state,etag,head} = await this.read();
    const revision = head?.number ?? 0;
    if (action === "head") {
      fields(body,[]);
      return { revision, campaign: head?.campaign ?? null, versions: state.revisions.map(r =>
        ({revision:r.number, action:r.action, time:r.time})), receipts: state.receipts };
    }
    if (action === "upload-chunk") {
      fields(body,["uploadId","mime","chunkIndex","totalChunks","dataBase64"]);
      const uploadId = body.uploadId;
      const mime = body.mime;
      if (typeof uploadId !== "string" || !UPLOAD_ID_RE.test(uploadId)) invalid();
      if (mime !== "image/png" && mime !== "video/mp4") invalid();
      const totalChunks = integer(body.totalChunks,1,MAX_UPLOAD_CHUNKS);
      const chunkIndex = integer(body.chunkIndex,0,totalChunks - 1);
      if (typeof body.dataBase64 !== "string" || body.dataBase64.length > 1400000) invalid();
      let raw: string;
      try { raw = atob(body.dataBase64); } catch { return invalid(); }
      if (!raw.length || raw.length > MAX_MEDIA_CHUNK_BYTES) invalid();
      const bytes = Uint8Array.from(raw, c => c.charCodeAt(0));
      await this.bucket.put(`${this.root}uploads/${uploadId}/${chunkIndex}`, bytes, { httpMetadata: { contentType: "application/octet-stream" } });
      return { uploadId, chunkIndex, received: true };
    }
    const number = revision + 1, time = Date.now();
    if (body.expectedRevision !== revision) conflict();
    let campaign: AdCampaign | null = null;
    if (action === "publish-playlist") {
      fields(body,["expectedRevision","approved","startMs","endMs","gapMinutes","hourlyLimit","dailyLimit","items"]);
      if (body.approved !== true) invalid();
      const startMs = integer(body.startMs,1,Number.MAX_SAFE_INTEGER);
      const endMs = integer(body.endMs,Math.max(startMs,time)+15000,Number.MAX_SAFE_INTEGER);
      const gapMinutes = integer(body.gapMinutes,1,1440);
      const hourlyLimit = integer(body.hourlyLimit,1,60);
      const dailyLimit = integer(body.dailyLimit,1,1440);
      if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > MAX_PLAYLIST_ITEMS) invalid();
      const media = [];
      for (const rawItem of body.items) {
        const item = bodyOf(rawItem);
        const mime = item.mime;
        if (mime !== "image/png" && mime !== "video/mp4") invalid();
        const seconds = integer(item.seconds,1,60);
        const ext = mime === "video/mp4" ? ".mp4" : ".png";
        const maxBytes = mime === "video/mp4" ? MAX_VIDEO_BYTES : 2000000;
        let id: string;
        let size: number;
        if (typeof item.uploadId === "string") {
          if (!UPLOAD_ID_RE.test(item.uploadId)) invalid();
          const totalChunks = integer(item.totalChunks,1,MAX_UPLOAD_CHUNKS);
          const parts: Uint8Array[] = [];
          let total = 0;
          for (let i = 0; i < totalChunks; i++) {
            const obj = await this.bucket.get(`${this.root}uploads/${item.uploadId}/${i}`);
            if (!obj) invalid();
            const part = new Uint8Array(await obj.arrayBuffer());
            total += part.byteLength;
            if (total > maxBytes) invalid();
            parts.push(part);
          }
          if (total < 16) invalid();
          const merged = new Uint8Array(total);
          let off = 0;
          for (const p of parts) { merged.set(p, off); off += p.byteLength; }
          id = await digest(merged);
          size = merged.byteLength;
          await this.bucket.put(this.root + id + ext, merged, { httpMetadata: { contentType: mime } });
        } else if (typeof item.creativeId === "string" && SHA256_RE.test(item.creativeId)) {
          const existing = await this.bucket.get(this.root + item.creativeId + ext);
          if (!existing || existing.size < 16 || existing.size > maxBytes) invalid();
          id = item.creativeId;
          size = existing.size;
        } else {
          invalid();
        }
        media.push({ id, mime, bytes: size, seconds, approved: true });
      }
      campaign = {
        id: "pilot-playlist", revision: number, centerId: this.target.selectedCenterId, policyRef: this.target.policyRef,
        active: true, startMs, endMs, priority: 5, gapMinutes, hourlyLimit, dailyLimit,
        weekdays: [0,1,2,3,4,5,6], windows: [], exclusions: [], media,
      };
    } else if (action === "publish") {
      fields(body,["expectedRevision","pngBase64","approved","startMs","endMs"]);
      if (body.approved !== true) invalid();
      const startMs = integer(body.startMs,1,Number.MAX_SAFE_INTEGER);
      const endMs = integer(body.endMs,Math.max(startMs,time)+15000,Number.MAX_SAFE_INTEGER);
      const bytes = imageBytes(body.pngBase64), id = await digest(bytes);
      campaign = { id:"pilot", revision:number, centerId:this.target.selectedCenterId,policyRef:this.target.policyRef,
        active:true,startMs,endMs,priority:5,gapMinutes:5,hourlyLimit:12,dailyLimit:20,
        weekdays:[0,1,2,3,4,5,6],windows:[],exclusions:[],
        media:[{id,mime:"image/png",bytes:bytes.length,seconds:15,approved:true}] };
      await this.bucket.put(this.root + id + ".png", bytes,{httpMetadata:{contentType:"image/png"}});
    } else if (action === "rollback") {
      fields(body,["expectedRevision","restoreRevision"]);
      const old = state.revisions.find(r => r.number === body.restoreRevision)?.campaign;
      if (!old || old.endMs <= time) invalid();
      campaign = {...old,revision:number};
    } else if (action === "withdraw") fields(body,["expectedRevision"]);
    else invalid();
    state.revisions.push({number,actor,time,action,campaign});
    await this.write(state,etag);
    return { revision:number, enabled:campaign !== null };
  }
  async playback(action: string, body: Input) {
    fields(body,action === "next" ? [] : action === "start" ? ["playId","revision"] : ["playId","outcome"]);
    const {state,etag,head} = await this.read();
    const now = Date.now(), campaign = head?.campaign;
    const {selectedCenterId:centerId,policyRef} = this.target;
    if (action !== "next") {
      const playId = body.playId;
      if (typeof playId !== "string" || !/^[a-zA-Z0-9_-]{16,64}$/.test(playId)) invalid();
      const existing = state.receipts.find(r => r.playId === playId);
      if (action === "finish") {
        const outcome = body.outcome;
        if (!existing || (outcome !== "completed" && outcome !== "interrupted" && outcome !== "skipped")) invalid();
        if (existing.outcome === outcome) return {outcome};
        const minMs = (campaign?.media.find(m => m.id === existing.creativeId)?.seconds ?? 15) * 1000;
        if (existing.outcome !== "started" || (outcome === "completed" && now-existing.startedMs<minMs)) conflict();
        state.receipts[state.receipts.indexOf(existing)] = {...existing,outcome};
        await this.write(state,etag);
        return {outcome};
      }
      if (action !== "start") invalid();
      if (existing) return {outcome:existing.outcome,duplicate:true};
    }
    const selected = campaign && selectHouseAd(this.target,now,[campaign],state.receipts);
    if (!selected) return {ad:null};
    if (action === "start") {
      if (selected.revision !== body.revision) conflict();
      state.receipts = state.receipts.filter(r=>now-r.startedMs<7*86400000);
      state.receipts.push({playId:body.playId as string,centerId,policyRef,campaignId:selected.campaignId,
        creativeId:selected.creativeId,startedMs:now,outcome:"started"});
      await this.write(state,etag);
      return {outcome:"started",duplicate:false};
    }
    if (selected.mime === "video/mp4") {
      const obj = await this.bucket.get(this.root + selected.creativeId + ".mp4");
      if (!obj || obj.size > MAX_VIDEO_BYTES || obj.size < 16) return {ad:null};
      const mediaUrl = "/api/tos-learning/pinoria/tv-ads/house/media?centerId=" +
        encodeURIComponent(centerId) + "&policyRef=" + encodeURIComponent(policyRef) +
        "&creativeId=" + encodeURIComponent(selected.creativeId);
      return {ad:{...selected,bytes:obj.size,mediaUrl}};
    }
    const obj = await this.bucket.get(this.root + selected.creativeId + ".png");
    if (!obj || obj.size > 2000000) return {ad:null};
    const bytes = new Uint8Array(await obj.arrayBuffer());
    if (await digest(bytes) !== selected.creativeId) return {ad:null};
    let binary = "";
    for(let i=0;i<bytes.length;i+=8192) binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
    return {ad:{...selected,pngBase64:btoa(binary)}};
  }
  async mediaChunk(body: Input) {
    fields(body,["creativeId","offset","length"]);
    const creativeId = body.creativeId;
    if (typeof creativeId !== "string" || !/^[a-f0-9]{64}$/.test(creativeId)) invalid();
    const {head} = await this.read();
    const campaign = head?.campaign;
    const creative = campaign?.active === true
      ? campaign.media.find(m => m.id === creativeId && m.approved === true && m.mime === "video/mp4")
      : undefined;
    if (!creative || creative.bytes > MAX_VIDEO_BYTES) {
      throw new DomainError({ code: ErrorCode.NotFound, message: "TV ad media unavailable", category: "not_found", httpStatus: 404 });
    }
    const offset = integer(body.offset,0,creative.bytes - 1);
    const requested = integer(body.length,1,MAX_MEDIA_CHUNK_BYTES);
    const length = Math.min(requested,creative.bytes - offset);
    const obj = await this.bucket.get(this.root + creativeId + ".mp4",{range:{offset,length}});
    if (!obj) {
      throw new DomainError({ code: ErrorCode.NotFound, message: "TV ad media unavailable", category: "not_found", httpStatus: 404 });
    }
    const full = new Uint8Array(await obj.arrayBuffer());
    const slice = full.byteLength === length ? full : full.subarray(offset,offset + length);
    let binary = "";
    for(let i=0;i<slice.length;i+=8192) binary+=String.fromCharCode(...slice.subarray(i,i+8192));
    return {creativeId,mime:"video/mp4",totalBytes:creative.bytes,offset,length:slice.length,chunkBase64:btoa(binary)};
  }
}
