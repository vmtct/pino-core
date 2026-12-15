import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { encryptStaffBankProfile, decryptStaffBankProfile, normalizeStaffBankProfile, patchStaffBankProfile, type StaffBankBinding } from "../src/app/staff-current-bank-profile";
const id = (n: number) => "019d1000-0001-7000-8000-" + String(n).padStart(12, "0");
const secret = "synthetic-local-bank-test-key-not-a-real-secret";
const binding: StaffBankBinding = { staffMemberId:id(1),sourceRegistrationId:id(2),sourceCenterId:id(3),sourceRegistrationVersion:2,version:1 };
const sample = {bankName:"Synthetic bank",bankAccountNumber:"0000000008",bankAccountHolder:"SYNTHETIC HOLDER",bankBranch:null};
void test("PAP-2537 strict bank fields, no implicit clear, no-op and normalized field-only change",()=>{
  assert.deepEqual(normalizeStaffBankProfile(sample),sample);
  assert.deepEqual(patchStaffBankProfile(sample,"bankAccountHolder"," SYNTHETIC HOLDER "),{profile:sample,changed:false});
  assert.deepEqual(patchStaffBankProfile(sample,"bankBranch"," Branch "),{profile:{...sample,bankBranch:"Branch"},changed:true});
  assert.deepEqual(patchStaffBankProfile(sample,"bankAccountNumber",null),{profile:{...sample,bankAccountNumber:null},changed:true});
  for(const value of [{...sample,password:"ignored"},{...sample,bankName:undefined},{...sample,bankAccountNumber:"x"},{...sample,bankAccountHolder:"x\nx"}])assert.throws(()=>normalizeStaffBankProfile(value));
  assert.throws(()=>patchStaffBankProfile(sample,"bankAccountNumber","bad@value"));
});
void test("PAP-2537 AES-GCM current bank envelope is bound to exact Staff, original source and version",async()=>{
  const a=await encryptStaffBankProfile(sample,secret,binding), b=await encryptStaffBankProfile(sample,secret,binding);
  assert.notEqual(a,b);assert.match(a,/^v1\./);
  assert.ok(!a.includes(sample.bankAccountNumber)&&!a.includes(sample.bankAccountHolder));
  assert.deepEqual(await decryptStaffBankProfile(a,secret,binding),sample);
  for(const changed of [{...binding,staffMemberId:id(9)},{...binding,sourceRegistrationId:id(9)},{...binding,sourceCenterId:id(9)},{...binding,sourceRegistrationVersion:3},{...binding,version:2}])
    await assert.rejects(decryptStaffBankProfile(a,secret,changed));
  await assert.rejects(decryptStaffBankProfile(a,secret+"different",binding));
  // Change an actual ciphertext byte, never just a possibly identical suffix.
  const [envelopeVersion, nonce, encodedCipher] = a.split(".");
  const tamperedCipher = Buffer.from(encodedCipher!, "base64url");
  tamperedCipher[0] = tamperedCipher[0]! ^ 1;
  const tamperedEnvelope = `${envelopeVersion}.${nonce}.${tamperedCipher.toString("base64url")}`;
  assert.notEqual(tamperedEnvelope, a);
  await assert.rejects(decryptStaffBankProfile(tamperedEnvelope,secret,binding));
  await assert.rejects(encryptStaffBankProfile(sample,"short",binding));
});
void test("PAP-2537 local schema rehearsal: append-only exact source, consecutive versions and immutable history",async()=>{
  const db=new DatabaseSync(":memory:");
  try{
    db.exec("PRAGMA foreign_keys=ON; CREATE TABLE workforce_staff_members(id TEXT PRIMARY KEY); CREATE TABLE centers(id TEXT PRIMARY KEY); CREATE TABLE access_users(id TEXT PRIMARY KEY); CREATE TABLE workforce_staff_registration_requests(id TEXT PRIMARY KEY,approved_staff_member_id TEXT,selected_center_id TEXT,status TEXT,version INTEGER);");
    for(const s of [binding.staffMemberId,id(9)])db.prepare("INSERT INTO workforce_staff_members VALUES(?)").run(s);
    db.prepare("INSERT INTO centers VALUES(?)").run(binding.sourceCenterId);
    db.prepare("INSERT INTO access_users VALUES(?)").run(id(4));
    db.prepare("INSERT INTO workforce_staff_registration_requests VALUES(?,?,?,'APPROVED',?)").run(binding.sourceRegistrationId,binding.staffMemberId,binding.sourceCenterId,2);
    db.exec(readFileSync(new URL("../migrations/0221_workforce_staff_current_bank_profile.sql",import.meta.url),"utf8"));
    const insert=db.prepare("INSERT INTO workforce_staff_bank_profile_versions VALUES(?,?,?,?,?,?,1,?,?)");
    const put=async(version:number,staff=binding.staffMemberId,registration=binding.sourceRegistrationId)=>{
      const cipher=await encryptStaffBankProfile(sample,secret,{...binding,staffMemberId:staff,sourceRegistrationId:registration,version});
      return insert.run(staff,version,registration,binding.sourceCenterId,2,cipher,"2026-12-03T01:00:00Z",id(4));
    };
    await assert.rejects(put(2),/STAFF_BANK_VERSION_CONFLICT/);
    await assert.rejects(put(1,id(9)),/STAFF_BANK_SOURCE_CONFLICT/);
    await put(1);await put(2);
    await assert.rejects(put(2),/STAFF_BANK_VERSION_CONFLICT/);
    await assert.rejects(put(4),/STAFF_BANK_VERSION_CONFLICT/);
    assert.throws(()=>db.prepare("UPDATE workforce_staff_bank_profile_versions SET version=3").run(),/STAFF_BANK_VERSION_IMMUTABLE/);
    assert.throws(()=>db.prepare("DELETE FROM workforce_staff_bank_profile_versions").run(),/STAFF_BANK_VERSION_IMMUTABLE/);
    assert.deepEqual(db.prepare("SELECT version FROM workforce_staff_bank_profile_versions ORDER BY version").all().map(x=>x.version),[1,2]);
    assert.equal(db.prepare("SELECT version FROM workforce_staff_registration_requests WHERE id=?").get(binding.sourceRegistrationId)?.version,2);
    assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0);
  }finally{db.close();}
});
