import { test } from "node:test";
import assert from "node:assert/strict";
import {
  TAG_COLORS, normalizeTagKey, parseTagDraft, parseTagPatch, parseTagArchive,
  assertActiveTagVersion, assertTagKeyAvailable, TagContractError
} from "../src/modules/global-tags/domain/tag-definition.ts";

const valid = { key: "fixed", label: "Fixed", color: "neutral" };
const errorCode = code => error => error instanceof TagContractError && error.code === code;
test("normalizes ASCII case and outer whitespace", () => assert.equal(normalizeTagKey("  SUMMER-CAMP "), "summer-camp"));
test("rejects invalid slugs and Unicode keys", () => {
  for (const key of ["", "a--b", "-a", "a-", "two words", "A_B", "mỹ-thuật", "a".repeat(65), 2])
    assert.throws(() => normalizeTagKey(key), errorCode("TAG_KEY_INVALID"));
});
test("permits 64-character key", () => assert.equal(normalizeTagKey("x".repeat(64)).length, 64));
test("preserves Unicode display label in NFC", () => {
  const x = parseTagDraft({...valid, label: "  Mỹ thuật  "});
  assert.equal(x.label, "Mỹ thuật");
  assert.equal(x.description, null);
});
test("allows optional description with trimmed NFC", () => assert.equal(parseTagDraft({...valid, description:"  Seasonal  "}).description, "Seasonal"));
test("accepts the bounded DS tokens", () => {
  for (const color of TAG_COLORS) assert.equal(parseTagDraft({...valid, color}).color, color);
});
test("rejects arbitrary colors", () => assert.throws(() => parseTagDraft({...valid,color:"#ffffff"}), errorCode("TAG_COLOR_INVALID")));
test("rejects labels empty, oversized or containing control chars", () => {
  for (const label of ["", " ", "a".repeat(81), "a\nb", 0]) assert.throws(() => parseTagDraft({...valid,label}), errorCode("TAG_LABEL_INVALID"));
});
test("description bounds", () => {
  assert.equal(parseTagDraft({...valid,description:"a".repeat(500)}).description.length, 500);
  assert.throws(() => parseTagDraft({...valid,description:"a".repeat(501)}), errorCode("TAG_DESCRIPTION_INVALID"));
});
test("rejects server-owned create fields", () => {
  for (const key of ["id","status","version","createdAt","updatedByUserId","recordType","permissions"])
    assert.throws(() => parseTagDraft({...valid,[key]:"forbidden"}), errorCode("TAG_FIELD_NOT_ALLOWED"));
});
test("rejects non-object bodies", () => {
  for (const raw of [null, [], "fixed", new Date()]) assert.throws(() => parseTagDraft(raw), errorCode("TAG_BODY_INVALID"));
});
test("allows display-only patch with CAS", () => assert.deepEqual(parseTagPatch({expectedVersion:2,label:"Elective",description:null,color:"accent"}),{expectedVersion:2,label:"Elective",description:null,color:"accent"}));
test("forbids identity and lifecycle patch", () => {
  for (const k of ["id","key","status","createdByUserId"])
    assert.throws(() => parseTagPatch({expectedVersion:1,[k]:"invalid"}),errorCode("TAG_FIELD_NOT_ALLOWED"));
});
test("rejects empty patch", () => assert.throws(() => parseTagPatch({expectedVersion:1}),errorCode("TAG_PATCH_EMPTY")));
test("rejects invalid version", () => {
  for (const v of [0,-1,1.2,"1",Number.MAX_SAFE_INTEGER+1,null]) assert.throws(() => parseTagArchive({expectedVersion:v}),errorCode("TAG_VERSION_INVALID"));
});
test("archive has only expectedVersion", () => {
  assert.deepEqual(parseTagArchive({expectedVersion:3}),{expectedVersion:3});
  assert.throws(() => parseTagArchive({expectedVersion:3,status:"ACTIVE"}),errorCode("TAG_FIELD_NOT_ALLOWED"));
});
test("active exact version admits domain precondition", () => assert.doesNotThrow(() => assertActiveTagVersion({status:"ACTIVE",version:2},2)));
test("stale and archived fail closed", () => {
  assert.throws(() => assertActiveTagVersion({status:"ACTIVE",version:2},1),errorCode("TAG_VERSION_CONFLICT"));
  assert.throws(() => assertActiveTagVersion({status:"ARCHIVED",version:2},2),errorCode("TAG_ARCHIVED"));
});
test("normalized identity collision even for archived definitions", () => {
  assert.throws(() => assertTagKeyAvailable(" FIXED ", ["fixed"]),errorCode("TAG_KEY_CONFLICT"));
  assert.doesNotThrow(() => assertTagKeyAvailable("elective", ["fixed"]));
});
