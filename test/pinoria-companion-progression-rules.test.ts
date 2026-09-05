import {describe,expect,it} from "vitest";
import {
  assertCurrentRuntimeCompatibility,
  parseCompanionCatalogV1,
  resolveCompanionProgressionRule,
  companionProgressionRuleSnapshot,
  isCompanionProgressionRuleSatisfied,
} from "../src/modules/pinoria/application/pinoria-companion-progression-rules";

const catalog={
  schemaVersion:1 as const,
  stages:[
    {level:1,label:"Hatchling",visualAssetKey:"a.png"},
    {level:2,label:"Awakened",visualAssetKey:"b.png"},
    {level:3,label:"Materialized",visualAssetKey:"c.png"},
  ],
  transitions:[
    {fromLevel:1,toLevel:2,requirements:[{kind:"FEED_FRUIT" as const,amount:2}]},
    {fromLevel:2,toLevel:3,requirements:[{kind:"FEED_FRUIT" as const,amount:5},{kind:"CREDENTIAL" as const,credentialKey:"WATER_SIGIL"}]},
  ],
};

describe("Companion progression rules",()=>{
  it("preserves legacy fallback",()=>{
    expect(resolveCompanionProgressionRule({},1)?.ruleKey).toBe("FEED_2");
    expect(resolveCompanionProgressionRule({},2)?.ruleKey).toBe("FEED_5_AND_WATER_SIGIL");
    expect(resolveCompanionProgressionRule({},3)).toBeNull();
  });

  it("resolves catalogV1 and accepts current compatible runtime rules",()=>{
    const metadata={catalogV1:catalog};
    expect(parseCompanionCatalogV1(metadata)?.stages).toHaveLength(3);
    expect(resolveCompanionProgressionRule(metadata,1)).toMatchObject({fruitRequired:2,credentialKeys:[],source:"CATALOG_V1"});
    expect(resolveCompanionProgressionRule(metadata,2)).toMatchObject({fruitRequired:5,credentialKeys:["WATER_SIGIL"],source:"CATALOG_V1"});
    expect(()=>assertCurrentRuntimeCompatibility(metadata)).not.toThrow();
  });

  it("rejects catalog rules that DB runtime cannot enforce yet",()=>{
    const incompatible={catalogV1:{...catalog,transitions:[
      {fromLevel:1,toLevel:2,requirements:[{kind:"FEED_FRUIT" as const,amount:3}]},
      catalog.transitions[1],
    ]}};
    expect(()=>assertCurrentRuntimeCompatibility(incompatible)).toThrow(/not supported by the current readiness runtime/);
  });

  it("evaluates feed and credentials independently of arrival order",()=>{
    const rule=resolveCompanionProgressionRule({catalogV1:catalog},2)!;
    expect(isCompanionProgressionRuleSatisfied(rule,5,[])).toBe(false);
    expect(isCompanionProgressionRuleSatisfied(rule,4,["WATER_SIGIL"])).toBe(false);
    expect(isCompanionProgressionRuleSatisfied(rule,5,["WATER_SIGIL"])).toBe(true);
    expect(companionProgressionRuleSnapshot(rule)).toEqual({schemaVersion:1,fromLevel:2,toLevel:3,requirements:[{kind:"FEED_FRUIT",amount:5},{kind:"CREDENTIAL",credentialKey:"WATER_SIGIL"}]});
  });

  it("fails closed on non-adjacent or incomplete transitions",()=>{
    const malformed={catalogV1:{...catalog,transitions:[{fromLevel:1,toLevel:3,requirements:[]}]}};
    expect(()=>parseCompanionCatalogV1(malformed)).toThrow();
  });
});
