/** PAP-672: local registry handler contract; never execute user-supplied scripts. */
export const DUTY_DEFINITION_HANDLERS = ["CLASSROOM_DIARY_CLOSED"] as const;
export type DutyDefinitionHandler = (typeof DUTY_DEFINITION_HANDLERS)[number];
export type DutyGenerationMode = "MANUAL" | "AUTOMATIC";

export interface DutyDefinitionInput {
  definitionKey: string;
  displayName: string;
  instructions: string;
  handlerKey: string;
  handlerConfig: unknown;
  generationMode: DutyGenerationMode;
  softContext?: unknown;
}

export function validateDutyDefinition(input: DutyDefinitionInput): {
  handlerKey: DutyDefinitionHandler;
  handlerConfigJson: string;
  softContextJson: string;
} {
  if (!DUTY_DEFINITION_HANDLERS.some(handler => handler === input.handlerKey)) {
    throw new Error("DUTY_DEFINITION_HANDLER_UNKNOWN");
  }
  if (!input.definitionKey.trim() || input.definitionKey.length > 160 || !input.displayName.trim() || input.displayName.length > 200) {
    throw new Error("DUTY_DEFINITION_FIELDS_INVALID");
  }
  if (input.generationMode !== "MANUAL" && input.generationMode !== "AUTOMATIC") {
    throw new Error("DUTY_DEFINITION_GENERATION_INVALID");
  }
  const config = record(input.handlerConfig);
  if (Object.keys(config).length !== 0) {
    throw new Error("DUTY_DEFINITION_HANDLER_CONFIG_INVALID");
  }
  const context = record(input.softContext ?? {});
  return {
    handlerKey: "CLASSROOM_DIARY_CLOSED",
    handlerConfigJson: JSON.stringify(config),
    softContextJson: JSON.stringify(context),
  };
}

function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("DUTY_DEFINITION_JSON_OBJECT_REQUIRED");
  }
  return value as Record<string, unknown>;
}
