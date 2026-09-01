export const PRACTICE_PUBLICATION_KEY_ID = "v1" as const;

export interface PracticePublicationMediaSeal {
  mediaAssetId: string;
  bucket: string;
  objectKey: string;
  assetMimeType: string;
  assetByteSize: number | null;
  assetChecksumSha256: string | null;
  objectMimeType: string;
  objectByteSize: number | null;
  objectEtag: string;
  objectVersion: string;
}

export interface PracticePublicationPageSeal {
  pageId: string;
  order: number;
  sheet: PracticePublicationMediaSeal;
  worksheet: PracticePublicationMediaSeal | null;
}

export interface PracticePublicationManifest {
  schemaVersion: 1;
  resourceId: string;
  versionId: string;
  versionNumber: number;
  title: string;
  formatDefinition: string;
  sourceRevision: number;
  sourceMutationToken: string;
  pages: PracticePublicationPageSeal[];
}

export interface PracticePublicationCertificate {
  keyId: typeof PRACTICE_PUBLICATION_KEY_ID;
  manifestSha256: string;
  signatureHex: string;
}

export class PracticePublicationCertificateService {
  constructor(private readonly secret: string | null | undefined) {}

  serialize(manifest: PracticePublicationManifest): string {
    return JSON.stringify(manifest);
  }

  async sign(manifestJson: string): Promise<PracticePublicationCertificate> {
    const key = await this.key(["sign"]);
    const bytes = new TextEncoder().encode(manifestJson);
    const signature = await crypto.subtle.sign("HMAC", key, bytes);
    return {
      keyId: PRACTICE_PUBLICATION_KEY_ID,
      manifestSha256: await sha256Hex(bytes),
      signatureHex: toHex(signature),
    };
  }
  async verify(manifestJson:string,certificate:{keyId:string;manifestSha256:string;signatureHex:string}):Promise<boolean>{
    if(certificate.keyId!==PRACTICE_PUBLICATION_KEY_ID)return false;
    const bytes=new TextEncoder().encode(manifestJson);
    if(await sha256Hex(bytes)!==certificate.manifestSha256)return false;
    let signature:ArrayBuffer;
    try{signature=fromHex(certificate.signatureHex);}catch{return false;}
    return crypto.subtle.verify("HMAC",await this.key(["verify"]),signature,bytes);
  }

  private async key(usages:KeyUsage[]):Promise<CryptoKey>{
    const secret=this.secret?.trim();
    if(!secret||new TextEncoder().encode(secret).byteLength<32)throw new Error("Practice publication signing key is unavailable");
    return crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,usages);
  }
}

async function sha256Hex(value:BufferSource){return toHex(await crypto.subtle.digest("SHA-256",value));}
function toHex(value:ArrayBuffer){return Array.from(new Uint8Array(value),byte=>byte.toString(16).padStart(2,"0")).join("");}
function fromHex(value:string):ArrayBuffer{
  if(!/^[0-9a-f]{64}$/.test(value))throw new Error("Invalid signature");
  const bytes=new Uint8Array(value.length/2);
  for(let index=0;index<bytes.length;index++)bytes[index]=Number.parseInt(value.slice(index*2,index*2+2),16);
  return bytes.buffer;
}
