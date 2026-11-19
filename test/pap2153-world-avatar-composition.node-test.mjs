import assert from "node:assert/strict";
import {test} from "node:test";
import {projectWorldComposition,projectWorldManagementLoadout} from "../src/modules/pinoria/application/world-avatar-composition.ts";
test("PAP-2153 World composition keeps Set priority and omits asset secrets/catalog",()=>{
 const m={itemId:"item",slot:"HAIR",displayName:"Hair",positionX:0,positionY:0,scale:1,rotationDegrees:null,assetKey:"PRIVATE",assetSha256:"PRIVATE"};
 const s={selfId:"self",selfVersion:3,version:2,setItemId:"set",membershipRevision:4,members:[m],ready:true,base:{version:1,ready:false,slots:{HAIR:m,FACE:null},renderStack:["CHAR_BASE","HAIR"],assetKey:"PRIVATE"},eligibleSets:[{displayName:"PRIVATE"}],starterSets:[{displayName:"PRIVATE"}]};
 const p=projectWorldComposition(s);
 assert.equal(p.loadout.version,1);assert.equal(p.composition.setVersion,2);assert.equal(p.composition.activeSet.setItemId,"set");assert.equal(p.composition.activeSet.members[0].itemId,"item");assert.equal(p.loadout.slots.FACE,null);assert.equal(JSON.stringify(p).includes("PRIVATE"),false);
 assert.equal(projectWorldComposition({...s,setItemId:null,members:[],membershipRevision:null}).composition.activeSet,null);
});

test("PAP-2153 management response retains only loadout identity/version/readiness",()=>{
 const p=projectWorldManagementLoadout({selfId:"self",base:{version:7,ready:true,slots:{HAIR:{assetKey:"private",itemId:"private"}},renderStack:["HAIR"]},members:[{assetKey:"private"}]});
 assert.deepEqual(p,{loadout:{selfId:"self",version:7,ready:true}});
 assert.equal(JSON.stringify(p).includes("private"),false);
});
