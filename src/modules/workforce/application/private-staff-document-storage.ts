export interface PrivateStaffDocumentObject {
  objectKey: string;
  body: ArrayBuffer | ArrayBufferView | ReadableStream;
  mimeType: string;
  sha256: string;
}

export interface PrivateStaffDocumentStorage {
  put(input: PrivateStaffDocumentObject): Promise<{ byteSize: number; etag: string }>;
  head(objectKey: string): Promise<{ byteSize: number; etag: string; mimeType: string | null } | null>;
  get(objectKey: string): Promise<R2ObjectBody | null>;
}

export function staffDocumentObjectKey(staffMemberId: string, documentId: string, side: "front" | "back" | "unspecified", extension: string): string {
  if (!isCanonicalId(staffMemberId) || !isCanonicalId(documentId)) throw new TypeError("Invalid canonical document identity");
  const safeExtension = extension.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!safeExtension) throw new TypeError("Document extension is required");
  return `staff/${staffMemberId}/government-id/${documentId}-${side}.${safeExtension}`;
}
import { isCanonicalId } from "../../../platform/ids/canonical-id";
