// PAP-2424 / PLT-LEAD. Server-owned synthetic configuration, no default grants.
// No entrypoint or provider binding is installed by this module.
import type { SyntheticWebsiteServiceConfig } from "./synthetic-website-service";

export interface SyntheticWebsiteRuntimeEnv {
  APP_ENV: string;
  WEBSITE_SYNTHETIC_ENABLED?: string;
  WEBSITE_SYNTHETIC_CAPABILITY?: string;
  WEBSITE_SYNTHETIC_POLICY_JSON?: string;
  WEBSITE_SYNTHETIC_RATE_LIMIT?: { limit(input: { key: string }): Promise<{ success: boolean }> };
}
function validText(value: unknown, maximum: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= maximum && value === value.trim()
    && !Array.from(value).some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);
}
function record(value: unknown, fields: string[]): value is Record<string,unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).length === fields.length && fields.every(k => Object.hasOwn(value,k));
}
function textSet(value: unknown, maximum: number): Set<string> | null {
  if (!Array.isArray(value) || value.length > 200 || !value.every(v => validText(v,maximum))) return null;
  const result = new Set<string>(value);
  return result.size === value.length ? result : null;
}
function parseSyntheticWebsitePolicy(json: unknown) {
  if (typeof json !== "string" || new TextEncoder().encode(json).byteLength > 32768) return null;
  try {
    const raw: unknown = JSON.parse(json);
    if (!record(raw,["consentVersion","rateKey","contacts","favoriteRefs"]) ||
      !validText(raw.consentVersion,80) || !validText(raw.rateKey,80) || !/^[a-z0-9-]+$/.test(raw.rateKey) ||
      !Array.isArray(raw.contacts) || raw.contacts.length < 1 || raw.contacts.length > 20 ||
      !record(raw.favoriteRefs,["acrylic","piano"])) return null;
    const acrylic = textSet(raw.favoriteRefs.acrylic,160), piano = textSet(raw.favoriteRefs.piano,160);
    if (!acrylic || !piano) return null;
    const contacts = new Map<string,ReadonlySet<string>>();
    for (const item of raw.contacts) {
      if (!record(item,["phone","names"]) || typeof item.phone !== "string" ||
          !/^0[35789]\d{8}$/.test(item.phone) || contacts.has(item.phone)) return null;
      const names = textSet(item.names,100);
      if (!names || names.size < 1 || names.size > 10 || [...names].some(n => !n.startsWith("Synthetic "))) return null;
      contacts.set(item.phone,names);
    }
    return {
      grant: { rateKey: raw.rateKey, contacts },
      policy: { consentVersion: raw.consentVersion, favoriteRefs: { acrylic, piano } },
    };
  } catch {
    return null;
  }
}

// Project only fields consumed by the Web mapper, after validating the complete Core policy.
export function projectSyntheticWebsiteWebPolicy(corePolicyJson: unknown): string | null {
  const parsed = parseSyntheticWebsitePolicy(corePolicyJson);
  if (!parsed) return null;
  const { consentVersion, favoriteRefs } = parsed.policy;
  const acrylic = [...favoriteRefs.acrylic];
  const piano = [...favoriteRefs.piano];
  if (acrylic.length > 20 || piano.length > 20) return null;

  const projected = JSON.stringify({ consentVersion, favoriteRefs: { acrylic, piano } });
  return projected.length <= 8192 ? projected : null;
}

export function readSyntheticWebsiteRuntime(env: SyntheticWebsiteRuntimeEnv): SyntheticWebsiteServiceConfig | null {
  if (env.APP_ENV !== "staging" || env.WEBSITE_SYNTHETIC_ENABLED !== "true" ||
      !validText(env.WEBSITE_SYNTHETIC_CAPABILITY, 256) || env.WEBSITE_SYNTHETIC_CAPABILITY.length < 32 ||
      !env.WEBSITE_SYNTHETIC_RATE_LIMIT || typeof env.WEBSITE_SYNTHETIC_RATE_LIMIT.limit !== "function") return null;

  const parsed = parseSyntheticWebsitePolicy(env.WEBSITE_SYNTHETIC_POLICY_JSON);
  if (!parsed) return null;
  return {
    enabled: true,
    serviceCapability: env.WEBSITE_SYNTHETIC_CAPABILITY,
    ...parsed,
    limiter: env.WEBSITE_SYNTHETIC_RATE_LIMIT,
  };
}
