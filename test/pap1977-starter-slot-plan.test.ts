import { describe, expect, it } from "vitest";
import { planStarterSlots, type StarterMember, type StarterSnapshot } from "../src/modules/pinoria/domain/pinoria-starter-slot-plan";
import type { SelfSlotSelections, LoadoutItem } from "../src/modules/pinoria/domain/pinoria-self-loadout-rules";
const id = (n: number) => "01a194f0-9bd0-7896-89a0-" + String(n).padStart(12, "0");
const blank = (): SelfSlotSelections => ({ HAIR:null, FACE:null, HEADWEAR:null, OUTFIT:null, BACK:null, AURA_BACK:null, AURA_GROUND:null, PATH_MARK:null });
const member = (n: number, slot: StarterMember["slot"], patch: Partial<StarterMember> = {}): StarterMember =>
  ({ id:id(n), slot, type:"WEARABLE", status:"PUBLISHED", assetKey:"pinoria/item/uploads/"+id(n)+".png", variantOfItemId:null, owned:false, historicalPublishedAssetKey:null, ...patch });
const snapshot = (): StarterSnapshot => ({ setItemId:id(99), membershipRevision:3, status:"PUBLISHED", starterEligible:true,
  members:[member(1,"HAIR"),member(2,"FACE"),member(3,"OUTFIT")] });
describe("PAP-1977 Starter personal slot planner", () => {
  it("grants individual Items and fills personal slots, never SET ownership or overlay", () => {
    const s=snapshot(), current=blank(), result=planStarterSlots(s,3,false,current,new Map());
    expect(result.grantItemIds).toEqual([id(1),id(2),id(3)]);
    expect(result.slots).toEqual({...blank(),HAIR:id(1),FACE:id(2),OUTFIT:id(3)});
    expect(result.activeSetItemId).toBeNull();
    expect(result.grantItemIds).not.toContain(s.setItemId);
    expect(current).toEqual(blank());
  });
  it("does not re-grant active ownership and preserves unrelated historical slots", () => {
    const old=member(4,"BACK",{owned:true,status:"UNPUBLISHED",assetKey:null,historicalPublishedAssetKey:"pinoria/item/uploads/old.png"});
    const existing=member(1,"HAIR",{owned:true});
    const current={...blank(),BACK:id(4),HAIR:id(1)};
    const items=new Map<string,LoadoutItem>([[id(1),existing],[id(4),old]]);
    const result=planStarterSlots(snapshot(),3,false,current,items);
    expect(result.grantItemIds).toEqual([id(2),id(3)]);
    expect(result.slots.BACK).toBe(id(4)); expect(items.size).toBe(2);
  });
  it("plans ordinary regrant for revoked member without pretending it is owned", () => {
    const items=new Map<string,LoadoutItem>([[id(1),member(1,"HAIR",{owned:false})]]);
    expect(planStarterSlots(snapshot(),3,false,blank(),items).grantItemIds).toContain(id(1));
  });
  it("rejects already consumed, stale version, nonstarter and unpublished set", () => {
    expect(()=>planStarterSlots(snapshot(),3,true,blank(),new Map())).toThrow();
    expect(()=>planStarterSlots(snapshot(),2,false,blank(),new Map())).toThrow();
    for (const s of [{...snapshot(),starterEligible:false},{...snapshot(),status:"UNPUBLISHED" as const}])
      expect(()=>planStarterSlots(s,3,false,blank(),new Map())).toThrow();
  });
  it("rejects missing required, duplicate slot, nested SET, unpublished or nonreal assets", () => {
    for (const members of [[member(1,"HAIR")],[...snapshot().members,member(5,"HAIR")],
      [member(1,"HAIR",{type:"SET"}),...snapshot().members.slice(1)],
      [member(1,"HAIR",{status:"DRAFT"}),...snapshot().members.slice(1)],
      [member(1,"HAIR",{assetKey:"fake.png"}),...snapshot().members.slice(1)]])
      expect(()=>planStarterSlots({...snapshot(),members},3,false,blank(),new Map())).toThrow();
  });
});
