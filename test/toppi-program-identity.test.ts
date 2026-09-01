import { describe, expect, it } from "vitest";
import {
  TOPPI_PROGRAM_DEFINITIONS,
  deriveToppiProgramStage,
  findToppiProgramByCode,
  findToppiProgramById,
  parseToppiProgram,
} from "../src/modules/toppi/domain/toppi-enrollment";
import { isCanonicalId, parseCanonicalId } from "../src/platform/ids/canonical-id";

describe("Toppi Program canonical identity", () => {
  it("defines exactly two Programs with canonical UUIDv7 IDs", () => {
    expect(TOPPI_PROGRAM_DEFINITIONS).toHaveLength(2);
    for (const definition of TOPPI_PROGRAM_DEFINITIONS) {
      expect(isCanonicalId(definition.id)).toBe(true);
      expect(parseCanonicalId<"toppi_program">(definition.id)).toBe(definition.id);
    }
  });

  it.each(TOPPI_PROGRAM_DEFINITIONS)("looks up $code by code and ID", (definition) => {
    expect(findToppiProgramByCode(definition.code)?.id).toBe(definition.id);
    expect(findToppiProgramById(definition.id)?.code).toBe(definition.code);
  });

  it("does not find an unknown canonical Program ID", () => {
    const unknownId = parseCanonicalId<"toppi_program">("01991a2b-3c4f-7a5b-8c9d-0123456789ab");
    expect(findToppiProgramById(unknownId)).toBeUndefined();
  });

  it("keeps existing Program business-code behavior unchanged", () => {
    expect(parseToppiProgram("CONFIDENT_COMMUNICATION")).toBe("CONFIDENT_COMMUNICATION");
    expect(parseToppiProgram("LANGUAGE_FOUNDATION")).toBe("LANGUAGE_FOUNDATION");
    expect(deriveToppiProgramStage("CONFIDENT_COMMUNICATION", 4)).toBe("CONNECT");
    expect(deriveToppiProgramStage("LANGUAGE_FOUNDATION", 4)).toBe("EXPAND");
    expect(() => parseToppiProgram("01991a2b-3c4d-7e5f-8a6b-1029384756ab")).toThrow();
  });
});
