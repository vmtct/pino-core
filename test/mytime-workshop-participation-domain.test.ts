import {describe,it,expect} from "vitest";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {
  normalizeParticipationCreate,
  normalizeUsageInput,
  participationFingerprintInput,
  usageFingerprintInput,
} from "../src/modules/learning-mission/domain/mytime-workshop-participation";

describe("PAP-2240 Workshop Participation domain",()=>{
  it("normalizes Person-only invitation and explicit guardian consent",()=>{
    const personId=createCanonicalId<"person">(),parentUserId=createCanonicalId<"parent_user">();
    expect(normalizeParticipationCreate({personId})).toEqual({personId});
    expect(normalizeParticipationCreate({personId,guardianConsent:{guardianParentUserId:parentUserId,policyVersion:"workshop-consent.v1",confirmed:true}}))
      .toEqual({personId,guardianConsent:{guardianParentUserId:parentUserId,policyVersion:"workshop-consent.v1",confirmed:true}});
  });
  it("rejects unknown fields, noncanonical ids and unconfirmed consent",()=>{
    const personId=createCanonicalId<"person">(),parentUserId=createCanonicalId<"parent_user">();
    expect(()=>normalizeParticipationCreate({personId,centerId:createCanonicalId<"center">()})).toThrow();
    expect(()=>normalizeParticipationCreate({personId:"not-an-id"})).toThrow();
    expect(()=>normalizeParticipationCreate({personId,guardianConsent:{guardianParentUserId:parentUserId,policyVersion:"v1",confirmed:false}})).toThrow();
  });
  it("canonicalizes per-instance usage and keeps absent facts null",()=>{
    expect(normalizeUsageInput({})).toEqual({occurredAt:null,group:null,note:null});
    expect(normalizeUsageInput({occurredAt:"2026-11-21T19:00:00+07:00",group:"ART",note:"Vẽ màu nước"}))
      .toEqual({occurredAt:"2026-11-21T12:00:00.000Z",group:"ART",note:"Vẽ màu nước"});
  });
  it("rejects invalid usage group, timestamp and unknown fields",()=>{
    expect(()=>normalizeUsageInput({group:"MUSIC"})).toThrow();
    expect(()=>normalizeUsageInput({occurredAt:"2026-02-30T10:00:00Z"})).toThrow();
    expect(()=>normalizeUsageInput({amount:199000})).toThrow();
  });
  it("binds idempotency fingerprints to Event, Person, Center and usage facts only",()=>{
    const eventId=createCanonicalId<"mytime_workshop">(),centerId=createCanonicalId<"center">(),personId=createCanonicalId<"person">(),participationId=createCanonicalId<"mytime_workshop_participation">();
    const create={personId};
    expect(participationFingerprintInput(eventId,centerId,create)).not.toBe(participationFingerprintInput(eventId,createCanonicalId<"center">(),create));
    expect(usageFingerprintInput(participationId,centerId,normalizeUsageInput({group:"ART"})))
      .not.toBe(usageFingerprintInput(participationId,centerId,normalizeUsageInput({group:"PIANO"})));
  });
});