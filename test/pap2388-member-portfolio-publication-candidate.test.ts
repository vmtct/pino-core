import {describe,expect,it} from "vitest";
import {stablePortfolioPublicationCandidate,type PublicationFacts} from "../src/modules/piner-post/application/member-portfolio-publication-candidate";
const id=(n:number)=>"00000000-0000-7000-8000-"+String(n).padStart(12,"0");
const scope={programKey:"AFTERSCHOOL" as const,studentId:id(1),personId:id(2)};
const mytime={programKey:"MYTIME" as const,personId:id(2),centerId:id(3),postId:id(4)};
const media=(position:number,sourcePosition:number)=>({postId:id(4),editorialVersion:8,submittedVersion:7,position,sourcePosition,attachmentId:id(10+position),attachmentVersion:2,assetId:id(20+position),sourceAttachmentId:id(10+position),sourceAttachmentVersion:2,sourceAssetId:id(20+position)});
const p:PublicationFacts={postId:id(4),personId:id(2),studentId:id(1),centerId:id(3),programKey:"AFTERSCHOOL",submittedVersion:7,editorialVersion:8,caption:"Synthetic",occurredAt:"2026-11-26T12:00:00.000Z",media:[media(1,3),media(2,1)]};
const stable=(after:PublicationFacts|null)=>stablePortfolioPublicationCandidate(scope,p,scope,after);
describe("PAP-2388 exact current publication consistency",()=>{
 it("keeps editorial order without exposing asset or storage metadata",()=>{expect(stable(p)).toEqual({postId:id(4),editorialVersion:8,caption:"Synthetic",occurredAt:p.occurredAt,media:[{attachmentId:id(11),position:1},{attachmentId:id(12),position:2}]});});
 it("accepts historical stored Center while rejecting changed publication provenance",()=>{const historical={...p,centerId:id(99)};expect(stablePortfolioPublicationCandidate(scope,historical,scope,historical)).not.toBeNull();expect(stable(historical)).toBeNull();});
 it("denies Hide or no publication",()=>{expect(stable(null)).toBeNull();expect(stablePortfolioPublicationCandidate(scope,null,scope,p)).toBeNull();});
 it("denies scope changes and cross-program",()=>{expect(stable({...p,personId:id(99)})).toBeNull();expect(stablePortfolioPublicationCandidate(scope,p,{...scope,personId:id(99)},p)).toBeNull();expect(stable({...p,programKey:"MYTIME"})).toBeNull();});
 it("denies a new publication even when attachment IDs remain identical",()=>{expect(stable({...p,editorialVersion:9,media:p.media.map(m=>({...m,editorialVersion:9}))})).toBeNull();});
 it("denies unordered, duplicate, foreign or inconsistent media",()=>{for(const bad of [[media(2,1),media(1,3)],[media(1,3),media(2,3)],[{...media(1,3),postId:id(99)}],[{...media(1,3),sourceAssetId:id(99)}],[{...media(1,3),submittedVersion:6}],[]])expect(stable({...p,media:bad})).toBeNull();});
 it("requires same-Person exact MyTime post and null Student",()=>{const m={...p,programKey:"MYTIME",studentId:null};expect(stablePortfolioPublicationCandidate(mytime,m,mytime,m)?.postId).toBe(id(4));expect(stablePortfolioPublicationCandidate({...mytime,postId:id(99)},m,mytime,m)).toBeNull();expect(stablePortfolioPublicationCandidate(mytime,{...m,studentId:id(1)},mytime,m)).toBeNull();});
});