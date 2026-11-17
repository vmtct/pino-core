import { describe, expect, it } from "vitest";
import { parseValueCommand, planValueMutation } from "../src/modules/custom-attributes/domain/attribute-value-command";

const definition = { revision: 4, status: "ACTIVE", valueType: "select", required: true, options: ["A", "B"] } as const;
const body = { expectedDefinitionRevision: 4, expectedValueRevision: 0, value: "A" };

describe("PAP-1668 value command — pure CAS planning, not authorization", () => {
 it("requires explicit absence/version and canonical fields", () => {
  expect(parseValueCommand(body)).toEqual(body);
  for (const v of [null, [], {}, { ...body, expectedValueRevision: -1 },
   { ...body, expectedDefinitionRevision: 0 }, { ...body, expectedValueRevision: 1.2 },
   { ...body, expectedDefinitionRevision: Number.MAX_SAFE_INTEGER + 1 },
   { ...body, value: null }, { ...body, value: undefined }, { ...body, actorId: "forged" },
   { ...body, entityId: "forged" }, { ...body, centerId: "forged" }]) {
   expect(() => parseValueCommand(v)).toThrow();
  }
 });
 it("rejects hidden properties, symbol keys and accessors without executing them", () => {
  const nonEnumerable = { ...body }; Object.defineProperty(nonEnumerable, "actor", { value: "forged" });
  const accessor = { ...body }; Object.defineProperty(accessor, "value", { get() { throw new Error("GETTER_EXECUTED"); } });
  expect(() => parseValueCommand(nonEnumerable)).toThrow("ATTRIBUTE_VALUE_COMMAND_INVALID");
  expect(() => parseValueCommand({ ...body, [Symbol("extra")]: true })).toThrow("ATTRIBUTE_VALUE_COMMAND_INVALID");
  expect(() => parseValueCommand(accessor)).toThrow("ATTRIBUTE_VALUE_COMMAND_INVALID");
 });
 it("creates only from absence with initial version and canonical JSON", () => {
  expect(planValueMutation(definition, null, parseValueCommand(body))).toEqual({ action: "VALUE_CREATED", nextRevision: 1, valueJson: "\"A\"" });
 });
 it("updates only exact stored revision", () => {
  expect(planValueMutation(definition, 7, parseValueCommand({...body, expectedValueRevision: 7, value: "B"})))
   .toEqual({ action: "VALUE_UPDATED", nextRevision: 8, valueJson: "\"B\"" });
  for (const [stored, expected] of [[7, 0], [7, 6], [null, 1], [7, 8]] as const)
   expect(() => planValueMutation(definition, stored, parseValueCommand({...body, expectedValueRevision: expected}))).toThrow("ATTRIBUTE_VALUE_REVISION_CONFLICT");
 });
 it("rejects a stale definition even when the value revision is current", () => {
  expect(() => planValueMutation({...definition,revision:5}, null, parseValueCommand(body))).toThrow("ATTRIBUTE_DEFINITION_REVISION_CONFLICT");
 });
 it("writes only PILOT or ACTIVE, never DRAFT or deprecated/archived", () => {
  for (const status of ["DRAFT", "DEPRECATED", "ARCHIVED", "unknown"])
   expect(() => planValueMutation({...definition,status}, null, parseValueCommand(body))).toThrow("ATTRIBUTE_VALUE_STATE_CONFLICT");
  expect(planValueMutation({...definition,status:"PILOT"},null,parseValueCommand(body)).nextRevision).toBe(1);
 });
 it("uses typed validation and no implicit default or clear", () => {
  for (const v of ["X", "", 0, false, ["A"]])
   expect(() => planValueMutation(definition,null,parseValueCommand({...body,value:v}))).toThrow("ATTRIBUTE_VALUE_INVALID");
  expect(planValueMutation({...definition,valueType:"boolean",options:[]},null,parseValueCommand({...body,value:false})).valueJson).toBe("false");
 });
 it("fails closed on invalid server revisions and overflow", () => {
  for (const v of [0,-1,1.2,Number.MAX_SAFE_INTEGER + 1])
   expect(() => planValueMutation(definition,v,parseValueCommand(body))).toThrow("ATTRIBUTE_VALUE_SNAPSHOT_INVALID");
  expect(() => planValueMutation(definition,Number.MAX_SAFE_INTEGER,parseValueCommand({...body,expectedValueRevision:Number.MAX_SAFE_INTEGER}))).toThrow("ATTRIBUTE_VALUE_SNAPSHOT_INVALID");
 });
});