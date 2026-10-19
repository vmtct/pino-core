import { describe, expect, it } from "vitest";
import { validateDutyDefinition } from "../src/modules/workforce/domain/duty-definition";

const valid = {
  definitionKey: "CLASSROOM_CLOSE",
  displayName: "Close classroom diary",
  instructions: "Close all required diaries",
  handlerKey: "CLASSROOM_DIARY_CLOSED",
  handlerConfig: {},
  generationMode: "MANUAL" as const,
};

describe("PAP-672 DutyDefinition handler admission", () => {
  it("accepts a registered handler with local empty config", () => {
    expect(validateDutyDefinition(valid)).toEqual({
      handlerKey: "CLASSROOM_DIARY_CLOSED",
      handlerConfigJson: "{}",
      softContextJson: "{}",
    });
  });
  it("rejects arbitrary handler names", () => {
    expect(() => validateDutyDefinition({ ...valid, handlerKey: "eval" })).toThrow("DUTY_DEFINITION_HANDLER_UNKNOWN");
  });
  it("rejects unknown handler config rather than ignoring it", () => {
    expect(() => validateDutyDefinition({ ...valid, handlerConfig: { script: "unsafe" } })).toThrow("DUTY_DEFINITION_HANDLER_CONFIG_INVALID");
  });
  it("rejects arrays and null in object config", () => {
    expect(() => validateDutyDefinition({ ...valid, handlerConfig: [] })).toThrow("DUTY_DEFINITION_JSON_OBJECT_REQUIRED");
    expect(() => validateDutyDefinition({ ...valid, handlerConfig: null })).toThrow("DUTY_DEFINITION_JSON_OBJECT_REQUIRED");
  });
  it("rejects invalid fields and generation mode", () => {
    expect(() => validateDutyDefinition({ ...valid, definitionKey: " " })).toThrow("DUTY_DEFINITION_FIELDS_INVALID");
    expect(() => validateDutyDefinition({ ...valid, generationMode: "INVALID" as "MANUAL" })).toThrow("DUTY_DEFINITION_GENERATION_INVALID");
  });
  it("preserves soft context without checking remote Session presence", () => {
    expect(validateDutyDefinition({ ...valid, softContext: { sessionId: "not-yet-created" } }).softContextJson)
      .toBe('{"sessionId":"not-yet-created"}');
  });
});