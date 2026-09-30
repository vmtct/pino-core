import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { PolicyDefinition, PolicyManagementPermission, PolicyTarget } from "../domain/policy";

export interface PolicyDefinitionRegistration<T = unknown> {
  readonly definition: PolicyDefinition<T>;
  readonly managementPermission: PolicyManagementPermission;
  readonly centerManagementPermission?: PolicyManagementPermission;
  readonly targetTypes: readonly PolicyTarget["type"][];
}

export class PolicyDefinitionRegistry {
  private readonly registrations = new Map<string, PolicyDefinitionRegistration<unknown>>();

  constructor(entries: readonly PolicyDefinitionRegistration<unknown>[]) {
    for (const entry of entries) {
      const key = registryKey(entry.definition.domain, entry.definition.key);
      if (this.registrations.has(key)) invalid(`Duplicate Policy definition registration: ${entry.definition.domain}/${entry.definition.key}`);
      if (entry.targetTypes.length === 0 || entry.targetTypes.some((type) => type !== "GLOBAL" && type !== "CENTER")) invalid("Policy definition target types are invalid");
      this.registrations.set(key, entry);
    }
  }

  require(domain: string, policyKey: string): PolicyDefinitionRegistration<unknown> {
    const entry = this.registrations.get(registryKey(domain, policyKey));
    if (!entry) invalid("Unknown typed Policy stream");
    return entry;
  }

  requireDefinition<T>(definition: PolicyDefinition<T>): PolicyDefinitionRegistration<T> {
    const entry = this.require(definition.domain, definition.key);
    if (entry.definition !== definition) invalid("Policy definition is not the registered owning-domain contract");
    return entry as PolicyDefinitionRegistration<T>;
  }

  list(): readonly PolicyDefinitionRegistration<unknown>[] {
    return [...this.registrations.values()];
  }
}

function registryKey(domain: string, policyKey: string): string {
  return `${domain}\u0000${policyKey}`;
}

function invalid(message: string): never {
  throw new DomainError({ code: ErrorCode.PolicyInvalidInput, message, category: "validation", httpStatus: 400 });
}