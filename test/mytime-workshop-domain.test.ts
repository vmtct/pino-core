import {describe,it,expect} from "vitest";
import {normalizeWorkshopCreate,normalizeWorkshopPatch,applyWorkshopPatch,workshopFingerprintInput} from "../src/modules/learning-mission/domain/mytime-workshop";
const id=(n:number)=>"01a03c6e-cc58-7d81-ac8e-"+String(n).padStart(12,"0");
const valid={name:"  Daydream  ",centerId:id(1),startAt:"2026-11-29T14:00:00+07:00",endAt:"2026-11-29T17:00:00+07:00",missionIds:[id(3),id(2)]};
describe("PAP-2163 / PLT-MYTIME-WORKSHOP event primitive domain",()=>{
 it("normalizes instants, required mission IDs, optional fields and labels",()=>{
  const x=normalizeWorkshopCreate(valid);
  expect(x).toMatchObject({name:"Daydream",startAt:"2026-11-29T07:00:00.000Z",endAt:"2026-11-29T10:00:00.000Z",missionIds:[id(2),id(3)],eventLeadStaffId:null,academicLeadStaffId:null,otherStaffIds:[],facebookUrl:null,specialtyId:null,capacity:null,note:null});
 });
 it("accepts independent global staff IDs and optional HTTP/HTTPS URL",()=>{
  const x=normalizeWorkshopCreate({...valid,eventLeadStaffId:id(4),academicLeadStaffId:id(5),otherStaffIds:[id(7),id(6)],specialtyId:id(8),capacity:12,facebookUrl:"https://www.facebook.com/events/123"});
  expect(x.otherStaffIds).toEqual([id(6),id(7)]);
  expect(x.facebookUrl).toBe("https://www.facebook.com/events/123");
  expect(x.eventLeadStaffId).toBe(id(4));
 });
 it("rejects unknown fields, display-name relations, duplicate/empty Missions and invalid capacity",()=>{
  for(const p of [{status:"CANCELLED"},{centerId:"Center A"},{missionIds:[]},{missionIds:[id(2),id(2)]},{otherStaffIds:[id(4),id(4)]},{capacity:0},{capacity:1.5},{eventLeadStaffId:"Same name"},{name:" "}]){
   expect(()=>normalizeWorkshopCreate({...valid,...p})).toThrow();
  }
 });
 it("rejects ambiguous/invalid local instants and non-HTTP or credentials-bearing URLs",()=>{
  for(const p of [{startAt:"2026-11-29T14:00"},{startAt:"2026-02-30T14:00:00Z"},{startAt:"2026-11-29T24:00:00Z"},{endAt:valid.startAt},{facebookUrl:"javascript:alert(1)"},{facebookUrl:"https://user:pass@example.com"},{facebookUrl:"not a URL"}])expect(()=>normalizeWorkshopCreate({...valid,...p})).toThrow();
 });
 it("checks resulting range on partial patch and explicit nullable clear",()=>{
  const x=normalizeWorkshopCreate({...valid,capacity:5,facebookUrl:"https://example.com"});
  expect(()=>applyWorkshopPatch(x,{startAt:"2026-11-29T18:00:00+07:00"})).toThrow();
  expect(()=>applyWorkshopPatch(x,{})).toThrow();
  expect(applyWorkshopPatch(x,{capacity:null,facebookUrl:null})).toMatchObject({capacity:null,facebookUrl:null});
 });
 it("normalizes set ordering for stable command fingerprint and distinguishes version and action",()=>{
  const p=normalizeWorkshopPatch({missionIds:[id(3),id(2)],name:" x "}),q=normalizeWorkshopPatch({name:"x",missionIds:[id(2),id(3)]});
  expect(workshopFingerprintInput("patch",id(1),1,p)).toBe(workshopFingerprintInput("patch",id(1),1,q));
  expect(workshopFingerprintInput("patch",id(1),1,p)).not.toBe(workshopFingerprintInput("patch",id(1),2,q));
  expect(workshopFingerprintInput("create",null,null,p)).not.toBe(workshopFingerprintInput("patch",id(1),1,p));
 });
});
