// PAP-1885 — scoped private BO History cursor, never an authorization token.
import { parseCanonicalId } from "../../platform/ids/canonical-id";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";

type Position = { time: string; id: string };
function invalid(): never {
  throw new DomainError({ code: ErrorCode.InvalidInput, message: "Invalid Afterschool history cursor", category: "validation", httpStatus: 400 });
}
export class AfterschoolHistoryCursor {
  constructor(private readonly secret: string, private readonly binding: string) {}
  private async key() {
    if (this.secret.length < 32) throw new DomainError({ code: ErrorCode.Internal, message: "History unavailable", category: "internal", httpStatus: 500 });
    const material = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("pino.afterschool-history.cursor.v1\0" + this.secret));
    return crypto.subtle.importKey("raw", material, "AES-GCM", false, ["encrypt", "decrypt"]);
  }
  async encode(position: Position) {
    const key = await this.key();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(this.binding) }, key,
      new TextEncoder().encode(JSON.stringify({ position, expires: Date.now() + 900_000 }))));
    const bytes = new Uint8Array(iv.length + ciphertext.length);
    bytes.set(iv); bytes.set(ciphertext, iv.length);
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  async decode(token: string): Promise<Position> {
    const key = await this.key();
    try {
      if (!/^[A-Za-z0-9_-]{1,2048}$/.test(token)) invalid();
      const bytes = Uint8Array.from(atob(token.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
      const decoded = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12), additionalData: new TextEncoder().encode(this.binding) }, key, bytes.slice(12));
      const body = JSON.parse(new TextDecoder().decode(decoded)) as { position: Position; expires: number };
      if (!Number.isFinite(body.expires) || body.expires < Date.now() || !Number.isFinite(Date.parse(body.position.time)) ||
          new Date(body.position.time).toISOString() !== body.position.time) invalid();
      return { time: body.position.time, id: parseCanonicalId(body.position.id) };
    } catch { invalid(); }
  }
}
