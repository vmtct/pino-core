import {expect,it,vi} from "vitest";
import {CanonicalPublishedItemRarity,readCanonicalSnapshotRarity,resolveItemRarity} from "../src/modules/pinoria/application/pinoria-item-rarity";
it("only concrete published explicit integer rarity is authoritative",()=>{
 for(const rarity of [3,4,5])expect(readCanonicalSnapshotRarity({type:"WEARABLE",status:"PUBLISHED",rarity})).toBe(rarity);
 for(const rarity of [null,undefined,"5",1,6,4.5])expect(readCanonicalSnapshotRarity({type:"ACCESSORY",status:"PUBLISHED",rarity})).toBeNull();
 expect(readCanonicalSnapshotRarity({type:"SET",status:"PUBLISHED",rarity:5})).toBeNull();
 expect(readCanonicalSnapshotRarity({type:"WEARABLE",status:"DRAFT",rarity:5})).toBeNull();
});
it("write contract preserves absent rarity, permits explicit clear, denies coercion",()=>{
 expect(resolveItemRarity(undefined)).toBeNull();expect(resolveItemRarity(undefined,4)).toBe(4);expect(resolveItemRarity(null,4)).toBeNull();expect(resolveItemRarity(5,4)).toBe(5);
 for(const bad of ["5",true,0,6,4.2,{},[]])expect(()=>resolveItemRarity(bad,3)).toThrow("PINORIA_ITEM_INVALID_RARITY");
});
it("requires exact current published revision, concrete item type and immutable snapshot",async()=>{
 const first=vi.fn(()=>Promise.resolve<{snapshot_json:string;item_type:string}|null>(null)),bind=vi.fn(()=>({first})),prepare=vi.fn((sql:string)=>{expect(sql).toContain("r.action='PUBLISHED'");expect(sql).toContain("r.id=?");return {bind};});
 const reader=new CanonicalPublishedItemRarity({prepare} as unknown as D1Database);
 first.mockResolvedValueOnce({snapshot_json:JSON.stringify({type:"ACCESSORY",status:"PUBLISHED",rarity:4}),item_type:"ACCESSORY"});
 expect(await reader.read("item",2,"revision")).toBe(4);
 expect(bind).toHaveBeenCalledWith("item",2,"revision");
 expect(await reader.read("item",3,"pending-draft")).toBeNull();
 first.mockResolvedValueOnce({snapshot_json:JSON.stringify({type:"ACCESSORY",status:"DRAFT",rarity:5}),item_type:"ACCESSORY"});
 expect(await reader.read("item",3,"pending-draft")).toBeNull();
 first.mockResolvedValueOnce({snapshot_json:JSON.stringify({type:"WEARABLE",status:"PUBLISHED",rarity:5}),item_type:"ACCESSORY"});
 expect(await reader.read("item",2,"revision")).toBeNull();
 first.mockResolvedValueOnce({snapshot_json:"not JSON",item_type:"ACCESSORY"});
 expect(await reader.read("item",2,"revision")).toBeNull();
});
