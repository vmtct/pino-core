import { describe, expect, it } from "vitest";
import {
  applicablePlatformsForKey,
  projectPermissionCatalog,
  verifiedPlatformCatalogKeys,
} from "../src/modules/access-control/application/permission-platform-applicability";
import { PERMISSION_REGISTRY } from "../src/modules/access-control/domain/permission-registry";
import { FOUNDER_APPROVED_PLATFORMS } from "../src/modules/access-control/application/permission-platform-founder-approved";

describe("PAP-1506 / PLT-ACCESS platform catalog projection", () => {
  it("preserves 86 PAP-1506 decisions plus 2 Founder-approved PAP-1751 TV keys, without source-provenance overlap", () => {
    const wishKeys=["pinoria.wish.config.view","pinoria.wish.config.manage","pinoria.wish_event.view","pinoria.wish_event.invalidate"];
    const approved = Object.entries(FOUNDER_APPROVED_PLATFORMS).filter(([key])=>!wishKeys.includes(key));
    expect(approved).toHaveLength(90); // Includes the PIN issue and Student DOB write decisions.
    // PAP-1506 immutable 86 decisions + PAP-1751 BE-FSG0-A / BE-SEC approved additions.
    const pap1751Keys = ["pinoria.tv.visibility.manage", "pinoria.tv.visibility.list"];
    const priorApproved = approved.filter(([key]) => key !== "identity.afterschool_pin.issue" && key !== "student.birth_profile.edit");
    expect(priorApproved).toHaveLength(88);
    expect(priorApproved.filter(([key]) => !pap1751Keys.includes(key))).toHaveLength(86);
    expect(FOUNDER_APPROVED_PLATFORMS["identity.afterschool_pin.issue"]).toEqual(["BO"]);
    expect(FOUNDER_APPROVED_PLATFORMS["pinoria.tv.visibility.manage"]).toEqual(["HO"]);
    expect(FOUNDER_APPROVED_PLATFORMS["pinoria.tv.visibility.list"]).toEqual(["TOS"]);
    const known = new Set(PERMISSION_REGISTRY.map((definition) => definition.key));
    const source = new Set(Object.values(verifiedPlatformCatalogKeys()).flat());
    for (const [key, platforms] of approved) {
      expect(known.has(key), key).toBe(true);
      expect(source.has(key), "overlapping source provenance: " + key).toBe(false);
      expect(new Set(platforms).size, key).toBe(platforms.length);
      expect(platforms.every((p) => p === "HO" || p === "BO" || p === "TOS")).toBe(true);
    }
    expect(approved.filter(([, p]) => p.join("+") === "HO")).toHaveLength(35);
    expect(approved.filter(([, p]) => p.join("+") === "BO")).toHaveLength(43);
    expect(approved.filter(([, p]) => p.join("+") === "HO+BO")).toHaveLength(5);
    expect(approved.filter(([, p]) => p.join("+") === "TOS")).toHaveLength(5);
    expect(approved.filter(([, p]) => p.join("+") === "BO+TOS")).toHaveLength(1);
    expect(approved.filter(([, p]) => p.length === 0)).toHaveLength(1);
    const catalog = projectPermissionCatalog(PERMISSION_REGISTRY);
    // PAP-1768 Parent adds key #169; PAP-1650 PNR-TV adds published-only key #170, no role grant.
    expect(catalog).toHaveLength(244); // PAP-3177: separate workspace admission from two station shift permissions.
    for (const key of ["staff.registration.view","staff.registration.review","student.custom_attribute.manage","identity.parent_custom_attribute.manage"]) {
      expect(catalog.find(p=>p.key===key)).toMatchObject({surfaceApplicability:"BO",allowedScopes:["CENTER"],applicablePlatforms:null});
    }
    expect(catalog.find((p) => p.key === "identity.afterschool_pin.issue")?.applicablePlatforms).toEqual(["BO"]);
    expect(catalog.find((p) => p.key === "student.birth_profile.edit")).toMatchObject({surfaceApplicability:"BO",allowedScopes:["CENTER"],applicablePlatforms:["BO"]});
    expect(catalog.find((p) => p.key === "pinoria.tv.ads.receipt")?.applicablePlatforms).toBeNull();
    expect(catalog.find((p) => p.key === "pinoria.tv.published.view")?.applicablePlatforms).toBeNull();
    expect(catalog.find((p) => p.key === "pinoria.tv.visibility.manage")?.applicablePlatforms).toEqual(["HO"]);
    expect(catalog.find((p) => p.key === "pinoria.tv.visibility.list")?.applicablePlatforms).toEqual(["TOS"]);
    expect(catalog.find((p) => p.key === "pinoria.self.create")?.applicablePlatforms).toEqual(["BO"]);
    // PAP-1763 / SCH-PARENTS-GUARDIANS: Core name-only writer exists, but
    // BO inline-edit consumer is not shipped yet. Preserve truthful null
    // rather than misclassifying an unverified UI permission as BO.
    // PAP-1846: Nickname Core PATCH exists, but its BO inline Edit is not shipped.
    // Keep UI applicability null until PAP-1847 consumer evidence is verified.
    // PAP-1844: Core intake is implemented, but the BO Team consumer has not shipped;
    // preserve null until verified runtime source/consumer evidence is available.
    expect(catalog.filter((p) => p.applicablePlatforms === null).map((p) => p.key)).toEqual(["global_tag.association.manage", "global_tag.definition.view", "global_tag.definition.manage", "pinoria.self.nickname.manage", "identity.person.ho_view", "identity.mytime_guest.view", "identity.mytime_guest.create", "identity.mytime_guest.edit", "identity.parent.edit", "identity.parent_custom_attribute.manage", "identity.parent.center_membership.edit", "identity.afterschool_pin.reset", "staff.timekeeping.photo.view", "staff.registration.view", "staff.registration.review", "workforce.reception.intake.submit_self", "workforce.reception.intake.lookup_self", "workforce.station_shift.workspace_access", "workforce.station_shift.view_self", "workforce.station_shift.confirm_self", "workforce.reception.ready.view_self", "workforce.reception.ready.confirm_self", "workforce.reception.ready.append_self", "workforce.reception.bypass.enter_self", "workforce.reception.bypass.history_self", "workforce.reception.bypass.seal_self", "delivery.class_opening.view_self", "delivery.class_opening.confirm_self", "delivery.class_opening.append_self", "delivery.class_closing.view_self", "delivery.class_closing.confirm_self", "delivery.class_closing.view", "delivery.class_closing.review", "delivery.opening_evidence.view", "delivery.opening_evidence.review", "delivery.checklist.ho_view", "delivery.checklist.ho_manage", "delivery.class_checklist.view", "delivery.class_checklist.manage", "pinoria.tv.published.view", "pinoria.tv.ads.receipt", "pinoria.student_house.gift.resolve", "pinoria.tv.dressing.view", "pinoria.guest_house_visit.view", "pinoria.guest_house_visit.manage", "pinoria.garden.view", "pinoria.garden.initialize", "pinoria.garden.grant", "pinoria.garden.unlock", "pinoria.garden.window", "pinoria.garden.execute", "student.custom_attribute.manage", "student.intake.create_center", "learning.mytime_workshop.ho_view", "learning.mytime_workshop.ho_manage", "learning.mytime_workshop.bo_view", "learning.mytime_workshop_participation.bo_manage", "learning.mission.lesson_mapping.edit", "learning.mission.lesson.read", "piner.post.view", "piner.post.create", "piner.post.edit", "piner.post.publish", "piner.post.submit", "piner.post.diary.compose", "piner.post.ho_view", "piner.post.ho_manage"]);
    expect(catalog.filter((p) => p.applicablePlatforms?.length === 0)).toHaveLength(1);
  });

  it("preserves exact feature-owned Checklist, Reception bypass and check-in photo capabilities without classifying or granting them",()=>{
    const catalog=projectPermissionCatalog(PERMISSION_REGISTRY);
    expect(new Set(catalog.map(p=>p.key)).size).toBe(244);
    for(const [key,accessKind,scope] of [
      ["delivery.checklist.ho_view","read","GLOBAL"],["delivery.checklist.ho_manage","mutation","GLOBAL"],
      ["delivery.class_checklist.view","read","CENTER"],["delivery.class_checklist.manage","mutation","CENTER"],
      ["staff.timekeeping.photo.view","read","CENTER"],
    ]){
      expect(catalog.filter(p=>p.key===key)).toHaveLength(1);
      expect(catalog.find(p=>p.key===key)).toMatchObject({surfaceApplicability:"BO",allowedScopes:[scope],accessKind,applicablePlatforms:null});
    }
    for(const [key,accessKind] of [["workforce.reception.intake.submit_self","mutation"],["workforce.reception.intake.lookup_self","read"],["workforce.reception.bypass.enter_self","mutation"],["workforce.reception.bypass.history_self","read"],["workforce.reception.bypass.seal_self","mutation"]]){
      expect(catalog.filter(p=>p.key===key)).toHaveLength(1);
      expect(catalog.find(p=>p.key===key)).toMatchObject({surfaceApplicability:"TOS",allowedScopes:["CENTER"],accessKind,applicablePlatforms:null});
    }
  });
  it("PAP-2524 registers two Center-only private lesson capabilities without speculative UI classification", () => {
    const catalog = projectPermissionCatalog(PERMISSION_REGISTRY);
    const keys = ["learning.mission.lesson_mapping.edit", "learning.mission.lesson.read"] as const;
    for (const [key, surface, accessKind] of [[keys[0], "BO", "mutation"], [keys[1], "TOS", "read"]] as const) {
      expect(catalog.filter(p => p.key === key)).toHaveLength(1);
      expect(catalog.find(p => p.key === key)).toMatchObject({domain:"learning", surfaceApplicability:surface, allowedScopes:["CENTER"], accessKind, applicablePlatforms:null});
      expect(Object.values(verifiedPlatformCatalogKeys()).flat()).not.toContain(key);
      expect(Object.hasOwn(FOUNDER_APPROVED_PLATFORMS, key)).toBe(false);
    }
  });

  it("PAP-2840 and PAP-2876 register private GLOBAL-only Tag permissions without UI classification",()=>{
    const catalog=projectPermissionCatalog(PERMISSION_REGISTRY);
    const tags=catalog.filter(p=>p.key.startsWith("global_tag."));
    expect(tags.map(p=>p.key)).toEqual(["global_tag.association.manage","global_tag.definition.view","global_tag.definition.manage"]);
    for(const [key,accessKind] of [["global_tag.association.manage","mutation"],["global_tag.definition.view","read"],["global_tag.definition.manage","mutation"]] as const){
      expect(catalog.filter(p=>p.key===key)).toHaveLength(1);
      expect(catalog.find(p=>p.key===key)).toMatchObject({domain:"global_tag",surfaceApplicability:"BO",allowedScopes:["GLOBAL"],accessKind,applicablePlatforms:null});
      expect(Object.values(verifiedPlatformCatalogKeys()).flat()).not.toContain(key);
      expect(Object.hasOwn(FOUNDER_APPROVED_PLATFORMS,key)).toBe(false);
    }
  });
  it("PAP-2768 registers one Center-only TOS Gift mutation without speculative UI classification",()=>{
    const key="pinoria.student_house.gift.resolve";
    const catalog=projectPermissionCatalog(PERMISSION_REGISTRY);
    expect(catalog.filter(p=>p.key===key)).toHaveLength(1);
    expect(catalog.find(p=>p.key===key)).toMatchObject({domain:"pinoria",surfaceApplicability:"TOS",allowedScopes:["CENTER"],accessKind:"mutation",contextualPolicy:null,applicablePlatforms:null});
    expect(verifiedPlatformCatalogKeys().TOS).not.toContain(key);
    expect(Object.hasOwn(FOUNDER_APPROVED_PLATFORMS,key)).toBe(false);
  });
  it("PAP-1574 registers exactly two Center-only TOS Guest Visit identities, without speculative UI applicability",()=>{
    const catalog=projectPermissionCatalog(PERMISSION_REGISTRY);
    const keys=catalog.filter(p=>p.key.startsWith("pinoria.guest_house_visit."));
    expect(keys.map(p=>p.key)).toEqual(["pinoria.guest_house_visit.view","pinoria.guest_house_visit.manage"]);
    for(const p of keys){
      expect(p).toMatchObject({domain:"pinoria",surfaceApplicability:"TOS",allowedScopes:["CENTER"],applicablePlatforms:null,accessKind:p.key.endsWith(".view")?"read":"mutation"});
      expect(verifiedPlatformCatalogKeys().TOS).not.toContain(p.key);
      expect(Object.hasOwn(FOUNDER_APPROVED_PLATFORMS,p.key)).toBe(false);
    }
  });
  it("PAP-2104/PAP-2092 separate private HO and scoped BO permissions without changing TOS",()=>{
    const catalog=projectPermissionCatalog(PERMISSION_REGISTRY);
    for(const key of ["pinoria.wish.config.view","pinoria.wish.config.manage"])expect(catalog.find(p=>p.key===key)).toMatchObject({surfaceApplicability:"BO",allowedScopes:["GLOBAL"],applicablePlatforms:["HO"]});
    for(const key of ["pinoria.wish_event.view","pinoria.wish_event.invalidate"])expect(catalog.find(p=>p.key===key)).toMatchObject({surfaceApplicability:"BO",allowedScopes:["GLOBAL","CENTER"],applicablePlatforms:["BO"]});
    for(const key of ["pinoria.wish.view","pinoria.wish.draw"])expect(catalog.find(p=>p.key===key)).toMatchObject({surfaceApplicability:"TOS",allowedScopes:["GLOBAL","CENTER"],applicablePlatforms:["TOS"]});
  });
  it("PAP-2133/PAP-2381 register exact BO Post actions without speculative UI classification", () => {
    const catalog=projectPermissionCatalog(PERMISSION_REGISTRY);
    for (const key of ["piner.post.view","piner.post.create","piner.post.edit"]) {
      expect(catalog.find(p=>p.key===key)).toMatchObject({surfaceApplicability:"BO",allowedScopes:["GLOBAL","CENTER"],applicablePlatforms:null});
    }
    expect(catalog.find(p=>p.key==='piner.post.publish')).toMatchObject({domain:'piner',surfaceApplicability:'BO',allowedScopes:['CENTER'],applicablePlatforms:null,accessKind:'mutation'});
    for (const key of ["piner.post.submit","piner.post.diary.compose"]) expect(catalog.find(p=>p.key===key)).toMatchObject({domain:"piner",surfaceApplicability:"BO",allowedScopes:["GLOBAL","CENTER"],applicablePlatforms:null,accessKind:"mutation"});
    expect(catalog.filter(p=>p.key.startsWith("piner.post.") && !p.key.startsWith("piner.post.ho_")).map(p=>p.key)).toEqual(["piner.post.view","piner.post.create","piner.post.edit","piner.post.publish","piner.post.submit","piner.post.diary.compose"]);
  });

  it("PAP-2404 registers only two GLOBAL HO Editorial identities without speculative consumer classification",()=>{
    const catalog=projectPermissionCatalog(PERMISSION_REGISTRY);
    for(const [key,accessKind] of [["piner.post.ho_view","read"],["piner.post.ho_manage","mutation"]]){
      expect(catalog.filter(p=>p.key===key)).toHaveLength(1);
      expect(catalog.find(p=>p.key===key)).toMatchObject({domain:"piner",surfaceApplicability:"BO",allowedScopes:["GLOBAL"],applicablePlatforms:null,accessKind});
    }
  });

  it("PAP-2146 registers exactly three Guest BO authorization keys, not yet classified UI consumers",()=>{
    const catalog=projectPermissionCatalog(PERMISSION_REGISTRY);
    const guests=catalog.filter(p=>p.key.startsWith("identity.mytime_guest."));
    expect(guests.map(p=>p.key)).toEqual(["identity.mytime_guest.view","identity.mytime_guest.create","identity.mytime_guest.edit"]);
    for(const p of guests)expect(p).toMatchObject({domain:"identity",surfaceApplicability:"BO",allowedScopes:["GLOBAL","CENTER"],applicablePlatforms:null,accessKind:p.key.endsWith(".view")?"read":"mutation"});
  });

  it("PAP-2171 adds exactly three Workshop source capabilities, UI classification deferred",()=>{
    const workshop=projectPermissionCatalog(PERMISSION_REGISTRY).filter(p=>p.key.startsWith("learning.mytime_workshop."));
    expect(workshop.map(p=>p.key)).toEqual(["learning.mytime_workshop.ho_view","learning.mytime_workshop.ho_manage","learning.mytime_workshop.bo_view"]);
    for(const p of workshop)expect(p).toMatchObject({domain:"learning",surfaceApplicability:"BO",allowedScopes:p.key.endsWith(".bo_view")?["GLOBAL","CENTER"]:["GLOBAL"],applicablePlatforms:null,accessKind:p.key.endsWith(".ho_manage")?"mutation":"read"});
  });
  it("PAP-2153 classifies exactly four selected-Center Avatar World consumers without changing legacy World rights",()=>{
    const catalog=projectPermissionCatalog(PERMISSION_REGISTRY);
    const avatar=catalog.filter(p=>p.key.startsWith("pinoria.world.avatar."));
    expect(avatar.map(p=>p.key)).toEqual(["pinoria.world.avatar.view","pinoria.world.avatar.grant","pinoria.world.avatar.configure","pinoria.world.avatar.set_live"]);
    for(const p of avatar)expect(p).toMatchObject({domain:"pinoria",surfaceApplicability:"BO",allowedScopes:["CENTER"],applicablePlatforms:["BO"],accessKind:p.key.endsWith(".view")?"read":"mutation"});
    const legacy=catalog.filter(p=>p.key.startsWith("pinoria.world.instance."));
    expect(legacy).toHaveLength(6);
    for(const p of legacy)expect(p).toMatchObject({surfaceApplicability:"BO",allowedScopes:["GLOBAL"],applicablePlatforms:["BO"]});
  });

  it("only classifies verified canonical permission keys with no duplicates", () => {
    const known = new Set(PERMISSION_REGISTRY.map((definition) => definition.key));
    for (const [platform, keys] of Object.entries(verifiedPlatformCatalogKeys())) {
      expect(new Set(keys).size, platform).toBe(keys.length);
      for (const key of keys) expect(known.has(key), platform + ":" + key).toBe(true);
    }
  });

  it("separates HO UI applicability from Core BO/TOS authorization surface", () => {
    expect(applicablePlatformsForKey("pinoria.item.manage")).toEqual(["HO"]);
    expect(applicablePlatformsForKey("access.role.edit")).toEqual(["HO"]);
    expect(applicablePlatformsForKey("access.staff_password.reset")).toEqual(["HO", "BO"]);
    expect(applicablePlatformsForKey("open_studio.walkin_pass.manage")).toEqual(["HO", "BO"]);
    expect(applicablePlatformsForKey("tv.launch")).toEqual(["TOS"]);
    expect(applicablePlatformsForKey("student.arrival.manage")).toEqual(["TOS"]);
    expect(applicablePlatformsForKey("pinoria.presentation.view")).toEqual(["TOS"]);
    expect(applicablePlatformsForKey("staff.profile.view_self")).toEqual(["TOS"]);
    expect(applicablePlatformsForKey("workforce.training.view_self")).toEqual(["TOS"]);
    expect(applicablePlatformsForKey("payroll.income.view_own")).toEqual(["TOS"]);
    expect(applicablePlatformsForKey("student.profile.view")).toEqual(["BO", "TOS"]);
    expect(applicablePlatformsForKey("billing.manage")).toEqual(["BO", "TOS"]);
    expect(applicablePlatformsForKey("identity.parent.create")).toEqual(["BO"]);
    expect(applicablePlatformsForKey("access.role.create")).toEqual(["HO"]);
    expect(applicablePlatformsForKey("access.support.impersonate")).toEqual(["HO"]);
    expect(applicablePlatformsForKey("identity.staging_affiliation_fixture.manage")).toEqual([]);
    expect(applicablePlatformsForKey("unknown.permission")).toBeNull();
  });

  it("adds read-only metadata without rewriting keys, grants, scopes or registry definitions", () => {
    const before = JSON.stringify(PERMISSION_REGISTRY);
    const catalog = projectPermissionCatalog(PERMISSION_REGISTRY);
    expect(catalog).toHaveLength(PERMISSION_REGISTRY.length);
    expect(catalog.map((row) => row.key)).toEqual(PERMISSION_REGISTRY.map((row) => row.key));
    expect(catalog.find((row) => row.key === "pinoria.item.manage")).toMatchObject({
      surfaceApplicability: "BO",
      applicablePlatforms: ["HO"],
    });
    const classifiedNone = catalog.find((row) => row.key === "identity.staging_affiliation_fixture.manage");
    expect(classifiedNone?.applicablePlatforms).toEqual([]);
    expect(catalog.filter((row) => row.applicablePlatforms === null).map((row) => row.key)).toEqual(["global_tag.association.manage", "global_tag.definition.view", "global_tag.definition.manage", "pinoria.self.nickname.manage", "identity.person.ho_view", "identity.mytime_guest.view", "identity.mytime_guest.create", "identity.mytime_guest.edit", "identity.parent.edit", "identity.parent_custom_attribute.manage", "identity.parent.center_membership.edit", "identity.afterschool_pin.reset", "staff.timekeeping.photo.view", "staff.registration.view", "staff.registration.review", "workforce.reception.intake.submit_self", "workforce.reception.intake.lookup_self", "workforce.station_shift.workspace_access", "workforce.station_shift.view_self", "workforce.station_shift.confirm_self", "workforce.reception.ready.view_self", "workforce.reception.ready.confirm_self", "workforce.reception.ready.append_self", "workforce.reception.bypass.enter_self", "workforce.reception.bypass.history_self", "workforce.reception.bypass.seal_self", "delivery.class_opening.view_self", "delivery.class_opening.confirm_self", "delivery.class_opening.append_self", "delivery.class_closing.view_self", "delivery.class_closing.confirm_self", "delivery.class_closing.view", "delivery.class_closing.review", "delivery.opening_evidence.view", "delivery.opening_evidence.review", "delivery.checklist.ho_view", "delivery.checklist.ho_manage", "delivery.class_checklist.view", "delivery.class_checklist.manage", "pinoria.tv.published.view", "pinoria.tv.ads.receipt", "pinoria.student_house.gift.resolve", "pinoria.tv.dressing.view", "pinoria.guest_house_visit.view", "pinoria.guest_house_visit.manage", "pinoria.garden.view", "pinoria.garden.initialize", "pinoria.garden.grant", "pinoria.garden.unlock", "pinoria.garden.window", "pinoria.garden.execute", "student.custom_attribute.manage", "student.intake.create_center", "learning.mytime_workshop.ho_view", "learning.mytime_workshop.ho_manage", "learning.mytime_workshop.bo_view", "learning.mytime_workshop_participation.bo_manage", "learning.mission.lesson_mapping.edit", "learning.mission.lesson.read", "piner.post.view", "piner.post.create", "piner.post.edit", "piner.post.publish", "piner.post.submit", "piner.post.diary.compose", "piner.post.ho_view", "piner.post.ho_manage"]);
    expect(catalog.find((row) => row.key === "access.support.impersonate")).toMatchObject({
      surfaceApplicability: "BO",
      applicablePlatforms: ["HO"],
    });
    expect(JSON.stringify(PERMISSION_REGISTRY)).toEqual(before);
    expect(catalog[0]?.allowedScopes).toEqual(PERMISSION_REGISTRY[0]?.allowedScopes);
    expect(catalog[0]?.allowedScopes).not.toBe(PERMISSION_REGISTRY[0]?.allowedScopes);
  });
});

it("PAP-2946 scopes Sky Garden operations to BO Center without advertising an unmounted UI", () => {
  for (const action of ["view", "initialize", "grant", "unlock", "window"]) {
    const key = "pinoria.garden." + action;
    expect(PERMISSION_REGISTRY.filter(entry => entry.key === key)).toEqual([
      expect.objectContaining({
        allowedScopes: ["CENTER"],
        surfaceApplicability: "BO",
        accessKind: action === "view" ? "read" : "mutation",
      }),
    ]);
    expect(applicablePlatformsForKey(key)).toBeNull();
  }
});

it("PAP-2947 TOS PA Execution keeps Garden execution separate from BO controls and roster reads", () => {
  const key = "pinoria.garden.execute";
  expect(PERMISSION_REGISTRY.filter(entry => entry.key === key)).toEqual([
    expect.objectContaining({
      domain: "pinoria",
      accessKind: "mutation",
      surfaceApplicability: "TOS",
      allowedScopes: ["CENTER"],
    }),
  ]);
  expect(applicablePlatformsForKey(key)).toBeNull();
});
