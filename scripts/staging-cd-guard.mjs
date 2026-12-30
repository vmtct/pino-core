#!/usr/bin/env node
// PAP-1045: fail-closed automatic staging migration admission.
// CLI: node scripts/staging-cd-guard.mjs before|after ledger.json migrations/ receipt.json
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";

function fail(message) { throw new Error("STAGING_CD_HOLD: " + message); }

// PAP-1061: explicit, immutable admission after a real staging-data clone rehearsal.
// Never broaden the generic additive-only allowlist. Any SQL content drift is denied.
const STRUCTURAL_MIGRATION_ADMISSIONS = Object.freeze({
  // PAP-3166: additive Companion V2 Care & Progression state, immutable event receipts and guards; predecessor and SQL pinned.
  "0257_companion_v2_care.sql": Object.freeze({
    sha256: "f3a9b2bf196ba5d297e5139590587595517a4d2353ebda8f4432c8d78a3b7370",
    previousHead: "0256_bo_news_briefings.sql",
  }),
  // PAP-3165: additive BO 'Bản tin' (News) briefings and append-only responses tables; predecessor and SQL pinned.
  "0256_bo_news_briefings.sql": Object.freeze({
    sha256: "c3e948dbac60bcf172392c1dfa3e78234f5e70258310c9906f108892ae115ed6",
    previousHead: "0255_pinoria_garden_station_no_window.sql",
  }),
  // PAP-2947: Trạm TOS PA windowless garden trigger update; predecessor and SQL pinned.
  "0255_pinoria_garden_station_no_window.sql": Object.freeze({
    sha256: "c6435a3e359476f1f30e016630e19dac3d6492e656cc939ceda36cc2f26c76d1",
    previousHead: "0254_companion_catalog_v2.sql",
  }),
  // PAP-3142 / PAP-3143: additive Companion V2 authoring revisions, scoped grants, hatches, views and guards; predecessor and SQL pinned.
  "0254_companion_catalog_v2.sql": Object.freeze({
    sha256: "7947538c7b765356859d799fd24c82c84d7b6b4ce4075517cfe6299bfc2dda29",
    previousHead: "0253_tos_action_intent_events.sql",
  }),
  // PAP-3152: additive TOS action intent observation table and terminal-link trigger; predecessor and SQL pinned.
  "0253_tos_action_intent_events.sql": Object.freeze({
    sha256: "b24dcb013d2e5ac901f97953703ccc1c782f3efb4068ed39f47d5ab0f24588b4",
    previousHead: "0252_shift_leader_handoffs.sql",
  }),
  // PAP-1351 Subscription consumption. Staging clone rehearsal: 29 subscriptions, 2 Diaries, zero FK violations.
  "0243_classroom_inactive_manual_inclusion.sql": Object.freeze({
    sha256: "b2cfab6c723d90f5388ea06e8da97f9fc95057a7c26422d2d06bc0dfe58f82c3",
    previousHead: "0242_running_class_flexible_window.sql",
  }),
  "0242_running_class_flexible_window.sql": Object.freeze({
    sha256: "951a768b2a63cca53452691dfc91ca44088416bc3458a766f0965b93fe2dfb88",
    previousHead: "0241_pinoria_garden_showcase.sql",
  }),
  "0231_subscription_diary_consumption.sql": Object.freeze({
    sha256: "325bf9a4372ca382c42f131ee826ced46ad924fb08f09c899f99671c342e63be",
    previousHead: "0230_parent_contact_channels.sql",
  }),
  // PAP-2920: exact custom hours trigger upgrade; predecessor and SQL pinned.
  "0229_workforce_custom_effective_hours.sql": Object.freeze({
    sha256: "b9c46743022fce2e4c57d072c66c96168d3657c1f8888ce11c4abcd85cf15ff4",
    previousHead: "0228_learning_mission_lesson_sources.sql",
  }),
  // PAP-2911: exact multi-Teacher trigger upgrade; predecessor and SQL pinned.
  "0227_workforce_multi_teacher_responsibility.sql": Object.freeze({
    sha256: "83bd9f322d06f3411152200d640b2b4ce80b36c3da4a4e91fd0b8f2ddf5a93bc",
    previousHead: "0226_global_tag_association_cutover.sql",
  }),
  // PAP-2877: exact Staging writer cutover after the applied 0225.
  "0226_global_tag_association_cutover.sql": Object.freeze({
    sha256: "d4c7e71b964f16ae0bdce41d60188c530d3c539f66bd1e4870b53c0c8d89f5b9",
    previousHead: "0225_global_tag_associations.sql",
  }),
  // PAP-2864: exact additive association migration; no generic admission.
  "0225_global_tag_associations.sql": Object.freeze({
    sha256: "81f420bcbbb611b2c0bee018f72a5dd14c144be00f992c33f059900389db94f0",
    previousHead: "0224_global_tag_registry.sql",
  }),
  // PAP-2850 / PAP-2844: exact Founder-approved additive Global Tag registry admission.
  "0224_global_tag_registry.sql": Object.freeze({
    sha256: "8ba1beadc9d1b03188745cc5bd974a6a01a9413069e66f477eadda21f38dc26d",
    previousHead: "0223_subscription_contractual_compatibility.sql",
  }),
  // PAP-2796: Founder-approved exact Stage 1 compatibility migration; no unit write fence.
  "0223_subscription_contractual_compatibility.sql": Object.freeze({
    sha256: "b7116ae1c953710323c8561ac2fd578b9087217fc89e76533755174d47621eaa",
    previousHead: "0222_pinoria_student_house_gift.sql",
  }),
  // PAP-2768: exact populated local D1-rehearsed Gift job schema; no generic exception.
  "0222_pinoria_student_house_gift.sql": Object.freeze({
    sha256: "e53b707db34c664beb5b7a87de02deffaaca7e386eb84c554192608035f1119e",
    previousHead: "0221_workforce_staff_current_bank_profile.sql",
  }),
  // PAP-2538: exact local D1 replay and populated synthetic CAS rehearsal; no generic exception.
  "0221_workforce_staff_current_bank_profile.sql": Object.freeze({
    sha256: "965a80a340e1c1cb68d3fe4e3bff83479dcad1a251dcfdc7784903b827131f6b",
    previousHead: "0220_staff_custom_role_identity.sql",
  }),
  // PAP-2512: exact rehearsed successor, no generic migration exception.
  "0220_staff_custom_role_identity.sql": Object.freeze({
    sha256: "a5905a0db0366c549410f5f4ae63c95444ed05952d2a9587a18acabff7612e1e",
    previousHead: "0219_workforce_checkout_photo_evidence.sql",
  }),
  // PAP-2495: exact additive checkout evidence and lifecycle schema after 0218.
  "0219_workforce_checkout_photo_evidence.sql": Object.freeze({
    sha256: "80e9f83467493bb61b94ced1a310cfc74701468d073203e45c5a0176d31f5b14",
    previousHead: "0218_pinoria_guest_house_visit.sql",
  }),
  // PAP-2474: exact populated D1-rehearsed Person-bound Guest Visit schema after 0217.
  "0218_pinoria_guest_house_visit.sql": Object.freeze({
    sha256: "f54798183c61da986c0a03f89b47e4919524dedf93e0dc24f8c351a0ad0b760e",
    previousHead: "0217_delivery_opening_checklist.sql",
  }),
  // PAP-2485: exact mounted and populated D1-rehearsed Checklist schema after 0216.
  "0217_delivery_opening_checklist.sql": Object.freeze({
    sha256: "e8a3fcccabb3748002da512d45445727fc2260ebb0e0aa0e4fbeccc416b045b9",
    previousHead: "0216_person_view_origin_bindings.sql",
  }),
  // PAP-2455: exact synthetic D1-rehearsed origin binding after 0215.
  "0216_person_view_origin_bindings.sql": Object.freeze({
    sha256: "f9eed50531101da2e29e8276a249ee814d20204c91808ec9b545c0c52a038ddc",
    previousHead: "0215_workforce_checkin_photo_evidence.sql",
  }),
  // PAP-1435: exact populated synthetic D1-rehearsed photo schema after 0214.
  "0215_workforce_checkin_photo_evidence.sql": Object.freeze({
    sha256: "dd7398d318e2878da49504fbe719447c292251c1ae56429e8b7a2b56999c748c",
    previousHead: "0214_person_view_support_sessions.sql",
  }),
  // PAP-2456 / PAP-2452: exact reviewed Person VIEW persistence; no generic DDL exception.
  "0214_person_view_support_sessions.sql": Object.freeze({
    sha256: "5ebd7daa41549b9bc8d741f64ab8f9537387d9934c61ed782e7698a68d9bc673",
    previousHead: "0213_acquisition_website_interest.sql",
  }),
  // PAP-2427: exact Founder-approved website metadata, only after 0212.
  "0213_acquisition_website_interest.sql": Object.freeze({
    sha256: "ebc9ecf27237e2b70b74143f7b94c13569c50884180ad28e3a835f64120bfe50",
    previousHead: "0212_learning_mission_category_metadata.sql",
  }),
  // PAP-2403: exact Founder-approved Mission metadata, only after 0211.
  "0212_learning_mission_category_metadata.sql": Object.freeze({
    sha256: "4f2a0b86a1212f3887f5caec228daf0bdae49c66d90bfd2ba2f7a17ce0ec6164",
    previousHead: "0211_piner_post_editorial_lifecycle.sql",
  }),
  // PAP-2400: exact Founder-approved Editorial lifecycle, only after 0210.
  "0211_piner_post_editorial_lifecycle.sql": Object.freeze({
    sha256: "f2845699fac53eade048ed56118799bea0a6a17e3c94da561163882ddd7f0125",
    previousHead: "0210_inactive_manual_staff_affiliation.sql",
  }),
  // PAP-2392: exact record-only inactive Staff affiliation after 0209.
  "0210_inactive_manual_staff_affiliation.sql": Object.freeze({
    sha256: "cb698c286fb315ced064949323ac8f4df98d329d989547db25d9a9b305aa9458",
    previousHead: "0209_product_plan_catalog.sql",
  }),
  // PAP-2396 / PAP-2364: exact Product Plan catalog schema after 0208.
  "0209_product_plan_catalog.sql": Object.freeze({
    sha256: "b244c37c4c681053a3c1ac6010cb43cb20ccfcb723b2cb6ef158e0f062e703e1",
    previousHead: "0208_running_class_revisions.sql",
  }),
  // PAP-2225: exact additive Running Class revision history after 0207.
  "0208_running_class_revisions.sql": Object.freeze({
    sha256: "790f83f00bf27b4735357e7a7e8f0270e5cd1b98f462ad12abb1b33fc4f345b2",
    previousHead: "0207_staff_foundation_role.sql",
  }),
  // PAP-2385: exact protected Staff foundation schema after 0206.
  "0207_staff_foundation_role.sql": Object.freeze({
    sha256: "a6cff412da9b261246a68d97622d8002a6724a19f72a83a97048fc9bb0d801e4",
    previousHead: "0206_piner_post_workflow.sql",
  }),
  // PAP-2384: exact combined Post workflow schema after 0205.
  "0206_piner_post_workflow.sql": Object.freeze({
    sha256: "fd05a91d6c07237290f913850e4c57feaa17d655b2e583928cb55e002b6ca56c",
    previousHead: "0205_lead_household_acquisition.sql",
  }),
  // PAP-2376 / PLT-LEAD: exact household schema after 0204.
  "0205_lead_household_acquisition.sql": Object.freeze({
    sha256: "d6d65e0e0915e77adcd63acd97df9387acf6bd0c9d9b2242952f6a02237a9d27",
    previousHead: "0204_workforce_manual_staff_creation_receipts.sql",
  }),
  // PAP-2375 / WFM-STAFF: exact receipt SQL only, after canonical membership.
  "0204_workforce_manual_staff_creation_receipts.sql": Object.freeze({
    sha256: "7f8b607c1a8cbc54e2d19056c77a101edfb8e6818eae21a6774ce4e4dd12cb93",
    previousHead: "0203_workforce_staff_center_memberships.sql",
  }),
  // PAP-1537 · Staff–Center membership (PAP-220 Staff is keeping).
  // Full local D1 replay and populated synthetic upgrade passed; exact bytes only.
  "0203_workforce_staff_center_memberships.sql": Object.freeze({
    sha256: "4e3e6271f01857b5fe4c8494766cd54ce95e30b323ea1e38a3231f47cf61c1a3",
    previousHead: "0202_person_canonical_demographics.sql",
  }),
  // PAP-1787: exact Staging admission for the guarded birth correction migration.
  "0198_student_birth_profile_corrections.sql": Object.freeze({
    sha256: "12f980ff617d4690e41e9e013accc660705fd9778a320daa6bbcf86fb7baabfa",
    previousHead: "0197_person_parent_user_link.sql",
  }),
  // PAP-2234: admit the approved Person subject migration after 0199 is applied.
  "0200_piner_post_person_subject.sql": Object.freeze({
    sha256: "1bfdd970cedadd30ff1d71dcf42f6710d4a1eb1c9e3a3854e22f04d9ccb82d08",
    previousHead: "0199_person_mobile.sql",
  }),
  // PAP-2240 · [M2 CORE][EVENT][PAP-2237 keeps] Event Participation and Usage:
  // exact-byte admission for MIG-0201 only after the actual 0200 ledger head.
  "0201_mytime_workshop_participation_usage.sql": Object.freeze({
    sha256: "804748bc1ccbf399c7eb8c63953ed30e7baf4ac4d23e2e7682173a018ae3386f",
    previousHead: "0200_piner_post_person_subject.sql",
  }),
  // PAP-2273 · Core migration verification and M3 handoff packet
  // (PAP-2211 · Person-linked Piner User keeps this shared guard edit).
  // Admit only the exact approved 0202 bytes after the actual 0201 ledger head.
  "0202_person_canonical_demographics.sql": Object.freeze({
    sha256: "c2c3a82cd6cf1f7f302f3558e5d50b3dd566b2c364745dec041355eb872b1eab",
    previousHead: "0201_mytime_workshop_participation_usage.sql",
  }),
  // PAP-2227: exact-byte Staging admission for canonical Person.mobile and Guest mobile guards.
  "0199_person_mobile.sql": Object.freeze({
    sha256: "a7173340471d4c05a76374ba22e380a04e5e79313a42e5c5ebc03b354be6101c",
    previousHead: "0198_student_birth_profile_corrections.sql",
  }),
  "0143_optional_staff_registration_pii.sql": Object.freeze({
    sha256: "f147d7a8aeb68cf9a601ccfd2fd0cfc290853e987988a218b906e3e7d8fcb11e",
    previousHead: "0142_student_center_affiliations.sql",
  }),
  // PAP-1111: explicit, exact-byte admission for a narrow ACTIVE note update.
  // Keep DROP TRIGGER outside the general additive-only admission list.
  "0146_workforce_shift_note_only_edit.sql": Object.freeze({
    sha256: "addbbc5c1a12fe6ae36b4f5958254bee29677a5728c264faaac9a10a98ca4c99",
    previousHead: "0145_optional_workforce_shift_assignment_note.sql",
  }),
  // PAP-1162: exact clone-rehearsed Open Studio one-use Pass migration.
  // Staging clone from D1 bookmark 0000043a-00000000-00005113-4972cacfdb669006fc8936de58149648.
  // Ledger head 0146; foreign keys clean and protected counts unchanged after rehearsal.
  "0147_open_studio_walkin_passes.sql": Object.freeze({
    sha256: "4d4149f1befc97addf208eb63458276d072fdc3f1925bde7d0a39d87c841302d",
    previousHead: "0146_workforce_shift_note_only_edit.sql",
  }),
  // PAP-1330 / PAP-1313: 0163 private e-pass receipt migration only after the
  // separately admitted 0162 Pinoria Self migration is actually in the ledger.
  // Exact-byte allowlist is a code-owned guard, not authorization to run Staging CD.
  "0163_open_studio_walkin_e_pass_evidence.sql": Object.freeze({
    sha256: "1e181d7f46793677f61b45e2c4df76e0baed0f35ba3d0f81db7d2edacb413586",
    previousHead: "0162_pinoria_self_item_ownership.sql",
  }),
  // PAP-1354 / PAP-1097: canonical SelfId+ItemId Loadout 0164 after
  // private actual Staging D1 clone at ledger 0163: 276 historic tables,
  // 1,392 schema objects, 3,977 rows preserved, FK 0 -> 0; 10 new triggers.
  // Only this exact SQL hash / actual 0163 predecessor is admitted.
  "0164_pinoria_self_item_loadout.sql": Object.freeze({
    sha256: "48ad1c2600748982024240ad133e9ff7e1bc53c4353754688ef8e071cc0f0310",
    previousHead: "0163_open_studio_walkin_e_pass_evidence.sql",
  }),
  // PAP-1235 / PAP-1396 / PAP-1064: explicit structural table/trigger admission
  // after read-only real Staging D1 export at 0164, in-memory 0165 rehearsal.
  // 280 tables, 1408 pre-existing schema objects, 3980 rows and 13 old
  // templates preserved; FK 0 -> 0; GLOBAL/CENTER collision guard PASS.
  // Exact SQL hash and predecessor only; never broaden generic SQL allowlist.
  "0165_workforce_global_shift_templates.sql": Object.freeze({
    sha256: "c117830af6c8eda403cd4c274529df8c7e9fd4fc6c845b565c6b761d3a65a85c",
    previousHead: "0164_pinoria_self_item_loadout.sql",
  }),
  // PAP-1477 / PAP-1362 / PLT-BILL-HO: populated Staging clone rehearsal at
  // actual ledger 0165; exact 0166 -> 0167 bytes and predecessor only.
  // Preserve generic fail-closed PRAGMA/trigger policy.
  "0166_bill_draft_workspace.sql": Object.freeze({
    sha256: "ae994eb7b77b2750bfcc2fa8b2044e4b9a27511bb6bdc35f9f9c3632b1feaff2",
    previousHead: "0165_workforce_global_shift_templates.sql",
  }),
  "0167_bill_draft_issue_price_authority.sql": Object.freeze({
    sha256: "1ff6eedd6afb76ed0e9e296c46de2140207d649441560a36a4f62a25808fd80c",
    previousHead: "0166_bill_draft_workspace.sql",
  }),
  // PAP-1409 / PAP-220: real current pino-core-staging 0167 D1 export
  // SHA256 57e1a338b0198464ea35811d87191ed5f271142e8123dfdaf2773f8f008ddd07;
  // isolated in-memory 0168 rehearsal PASS: 283 historical tables,
  // 1,432 original schema objects, 4,090 historical rows unchanged,
  // 5 new empty Center Registration tables, FK 0 -> 0, integrity ok -> ok.
  // This admits only the pinned SQL bytes after the actual 0167 ledger.
  "0168_workforce_staff_center_registration.sql": Object.freeze({
    sha256: "0e2f91f6664f94c9a6aee045776affd908bab376582539bd2793483b264478b3",
    previousHead: "0167_bill_draft_issue_price_authority.sql",
  }),
  // PAP-1499 / PAP-1097 PNR-WARD: MIG-0169 is admitted on disposable
  // greenfield Staging only after actual ledger 0168. Official isolated
  // Wrangler chain 0001..0169 PASS, Pinoria S4/S5/S6 tests 72/72 PASS,
  // FK 0, protected Core PR CI + merged-main CI SUCCESS. Allow only
  // these exact SQL bytes; never broaden PRAGMA/CREATE TRIGGER admission.
  "0169_pinoria_self_active_set_overlay.sql": Object.freeze({
    sha256: "434810f549e6993a9adcabd18e2f4f6dca638d930f0f860ee866527e24a6d025",
    previousHead: "0168_workforce_staff_center_registration.sql",
  }),
  // PAP-1521 / PAP-1491 SPEC-UNLOCK: exact unchanged MIG-0170 Catalog SQL,
  // on isolated greenfield Staging after D1 ACTUALLY applied predecessor 0169.
  // Protected PR #2011, exact-head CI #42309132322 and merged-main CI
  // #42311688925 PASS, official Wrangler local migration and SQLite/FK
  // trigger tests PASS. Do not broaden generic PRAGMA/TRIGGER admission.
  "0170_specialty_unlock_v2_catalog.sql": Object.freeze({
    sha256: "f8f7179229d2f4e3831d98ab3f4cfac506dfeccd50c148981a025a4e374bda9e",
    previousHead: "0169_pinoria_self_active_set_overlay.sql",
  }),
  // PAP-1660 / PAP-1662 / PAP-1097 PNR-WARD: MIG-0171 Self-owned nullable nickname.
  // Explicit exact-byte admission for PRAGMA foreign_keys=ON, not a general
  // relaxation. Must follow actual D1 0170 and its independent data/FK check;
  // only the immutable SQL hash below is admitted on Staging.
  "0171_pinoria_self_nickname.sql": Object.freeze({
    sha256: "8b99f55e41b4244ca77f061be633368da52dd2c0f3829d37a2e905d70861d07a",
    previousHead: "0170_specialty_unlock_v2_catalog.sql",
  }),
  // PAP-1719 / PAP-1676 MISSION-ASSIGNMENT: exact-byte MIG-0172 admission.
  // Core PR #2045 merged as 69f338c8; current-main CI c75275a2 SUCCESS.
  // Official isolated Wrangler chain through 0172 and readback PASS (two
  // completion tables, zero FK violations); actual Staging D1 remains 0171.
  // Admit only this immutable SQL after real ledger 0171. Do not permit
  // arbitrary CREATE TRIGGER or infer deployment/Founder acceptance.
  "0172_student_mission_completion_events.sql": Object.freeze({
    sha256: "7b60fec579c6547c0753b4a86295e48aa06deb1eb10cdcddb3870f8a92e53317",
    previousHead: "0171_pinoria_self_nickname.sql",
  }),
  // PAP-1702 / Epic PAP-1665 PLT-ATTR: exact-byte structural 0174 admission.
  // Founder-approved FSG0, JIT ordinal + epoch 116, full Wrangler LOCAL chain
  // 0001..0174 PASS (3 sidecar tables, 11 triggers, replay unique index);
  // official Staging D1 independently read back at applied predecessor 0173.
  // PAP-1053 greenfield-only policy does not require a populated legacy clone.
  // This never relaxes generic CREATE TRIGGER or grants Production release.
  "0174_attribute_engine_v1.sql": Object.freeze({
    sha256: "005be76072d83f89cf0f58c6709978cd626f5b1aa67e5a407a7c4e283bd672b7",
    previousHead: "0173_parent_center_affiliations.sql",
  }),
  // PAP-1744 / Epic PAP-1676 MISSION-ASSIGNMENT: immutable 0175
  // Session-free Teacher responsibility trigger replacement. Follow the
  // PAP-1702 0174 schema exactly; no SQL source rewrite or generic PRAGMA/
  // DROP TRIGGER exception. The pending pair requires a narrow explicit
  // before-mode admission, with 0175-only recovery after a real 0174 ledger.
  "0175_workforce_session_free_teacher_responsibility.sql": Object.freeze({
    sha256: "b3a269291f8bb3a41bab02ff5342dbdbaa31be4f0b5eba25d12e41a3a294d4e1",
    previousHead: "0174_attribute_engine_v1.sql",
  }),
  // PAP-1804 / PAP-1350 (Epic PAP-1100; consumer PAP-1491 SPEC-UNLOCK):
  // Exact, preflight-validated 0176 Subscription Center ownership only after
  // the actual Staging D1 ledger confirms applied 0175. PRAGMA/trigger remain
  // disallowed globally; changed/renamed SQL is never admitted.
  "0176_subscription_center_owner.sql": Object.freeze({
    sha256: "39fbb635c901272d8ae4ce2ba7cdab5c84c7035a1d70bac6560d74feff74883d",
    previousHead: "0175_workforce_session_free_teacher_responsibility.sql",
  }),
  // PAP-1522 / PAP-1518+1519, Epic PAP-1491 SPEC-UNLOCK:
  // Durable Subscription-owned Grant + manual Completion schema, exact SQL
  // hash ONLY after official Staging D1 ledger has actually applied 0176.
  "0177_subscription_specialty_grant_completion.sql": Object.freeze({
    sha256: "b9a0953f4e9e61d1f005c22e4dd349eee95668fa1b31ff24899144e70f04fb6a",
    previousHead: "0176_subscription_center_owner.sql",
  }),
  // PAP-1815 / PAP-1751, Epic PAP-650 PNR-TV: exact durable logical TV
  // metadata schema only after applied MIG-0177; no generic trigger admission.
  "0178_pinoria_tv_logical_visibility.sql": Object.freeze({
    sha256: "7e80fd43da27ada8801a624bbce0fa02cd861245a115d75ba935f4092444a19e",
    previousHead: "0177_subscription_specialty_grant_completion.sql",
  }),
  // PAP-1990 / PAP-1956 / PAP-1063: exact cancellation receipt and trigger replacement.
  // PAP-1994 / PAP-761 / PAP-759: exact clone-rehearsed immutable Opening Evidence schema.
  // PAP-2007 / PAP-2004 / PAP-220: exact selected Center routing after 0183.
  // PAP-2022: exact equivalent Starter claim guard, after actual 0185.
  // PAP-2075 / PAP-1956: exact 0187 Payroll guard after actual 0186.
  // PAP-2102: exact atomic Wish economy and ownership rebuild after applied World.
  // PAP-2141 / PAP-2133: exact populated-rehearsed private Draft schema after applied 0190.
  // PAP-2142 / PAP-2139 / PAP-8: exact populated D1 rehearsed World GIF/Scene receipt migration.
  // PAP-2157 / PAP-2146: exact Guest Person/profile and receipt schema after applied 0192.
  // PAP-2169 / PAP-2163: exact populated-rehearsed Workshop event and receipt schema.
  // PAP-2173 exact private Post attachment schema, no generic trigger admission.
  // PAP-2202 PLT-GUEST: exact populated-rehearsed intake after 0195.
  // PAP-2210: exact immutable Parent↔Person actor relation and Student explicit-link source after Guest 0196.
  "0197_person_parent_user_link.sql": Object.freeze({
    sha256: "4718989e8c328881dcd865833bcaed3fee2ec4fc2e0ca5b5b565e01853764d14",
    previousHead: "0196_mytime_guest_intake.sql",
  }),
  "0196_mytime_guest_intake.sql": Object.freeze({
    sha256: "61b4f3a96fb4467716152d53778a990dc084867a8b0d604280c553698a081ee4",
    previousHead: "0195_piner_post_private_attachments.sql",
  }),
  "0195_piner_post_private_attachments.sql": Object.freeze({
    sha256: "2c9d5a2cf2e602e3de52608a85156bde2326cd741fe6667b950969e5f7ca0731",
    previousHead: "0194_mytime_workshop_events.sql",
  }),
  "0194_mytime_workshop_events.sql": Object.freeze({
    sha256: "c05292d768f2bb3c8566c70da497782b7936868170918765fdbe2e9b009a07d3",
    previousHead: "0193_mytime_guest_profiles.sql",
  }),
  "0193_mytime_guest_profiles.sql": Object.freeze({
    sha256: "463b2191eeac63ee0b4a0544b0631e85da711c4ed9c257a2e5ed48e7cf990647",
    previousHead: "0192_pinoria_world_gif_scene_save.sql",
  }),
  "0192_pinoria_world_gif_scene_save.sql": Object.freeze({
    sha256: "da9987ed9323e5c13ce17e7bde21006a1fa9dafbbe24469f1fee8613ce8f4811",
    previousHead: "0191_piner_private_post_drafts.sql",
  }),
  "0191_piner_private_post_drafts.sql": Object.freeze({
    sha256: "9d7f9f597a6b807fac9f98d2b4cb2c9b67d3d674e9d696bd30476a69eab53c1d",
    previousHead: "0190_pinoria_item_check_in_eligibility.sql",
  }),
  "0189_pinoria_pls_wish_atomic_economy.sql": Object.freeze({
    sha256: "1994364eaf9d63f18e2f46e1df8ba6ea02d48c1e6cfa02cec8542066a076f70a",
    previousHead: "0188_pinoria_world_create_receipts.sql",
  }),
  "0187_payroll_pending_settlement_guard.sql": Object.freeze({
    sha256: "e06644794269d6a32b9668cab8253447d7fbaa9395313738492e0611437969d5",
    previousHead: "0186_pinoria_starter_claim_guard_depth.sql",
  }),
  "0186_pinoria_starter_claim_guard_depth.sql": Object.freeze({
    sha256: "d65a9bc2e980254a4bc472891524e5203220ea45f09c9f06813be6688fb69921",
    previousHead: "0185_founder_manager_operational_policy.sql",
  }),
  "0184_staff_registration_selected_center.sql": Object.freeze({
    sha256: "f7aa8988bcefad8cf360be7273d9cbe6fb288360f6d2c27ad3bfa39c914d614b",
    previousHead: "0183_delivery_opening_evidence.sql",
  }),
  "0183_delivery_opening_evidence.sql": Object.freeze({
    sha256: "e5c348b34309f331a5528fea5ab50c14483b29fe9f4135c7f31df0397525dc09",
    previousHead: "0182_payroll_period_cancellations.sql",
  }),
  "0182_payroll_period_cancellations.sql": Object.freeze({
    sha256: "31cc1144fa5470cc042560c1703fdd4f9a3210df90ba30a322eee11c444836b7",
    previousHead: "0181_pinoria_starter_personal_slots.sql",
  }),
  // PAP-1989 / PAP-1977 / PAP-1974: exact personal-slot forward guard after 0180.
    "0181_pinoria_starter_personal_slots.sql": Object.freeze({
      sha256: "f4ae692cfaeaf303d7af9ceec6d1a32dbb2d9eac7c35274fb2bce3fe946d3235",
      previousHead: "0180_workforce_reception_ready_receipts.sql",
    }),
  // PAP-1982 / PAP-763 / PAP-759: exact opening receipt schema after applied 0179.
  "0180_workforce_reception_ready_receipts.sql": Object.freeze({
    sha256: "513a3989c228dbccb444785fadf4459547f8749acd3a0521488e858797b13a6a",
    previousHead: "0179_student_profile_gender.sql",
  }),
  // PAP-1175: exact 0148 Pinoria Item migration, independently rehearsed on
  // a disposable copy of Staging D1 at ledger head 0147 (no live mutation).
  // Verify trigger rejects stale revisions while retaining protected counts.
  "0148_pinoria_items_v1.sql": Object.freeze({
    sha256: "f3ea147b8948747d1ce59a9b61ac45c5ebbc5494920c265051a5966772d8d130",
    previousHead: "0147_open_studio_walkin_passes.sql",
  }),
  // PAP-1227 / PAP-1208: 0149 admitted only after read-only real Staging D1
  // clone rehearsal (ledger 0148, FK checks 0, protected rows unchanged,
  // Center affiliation + duplicate/CAS/terminal/no-delete negative tests).
  // Exact source bytes only; CREATE TRIGGER remains denied by default.
  "0149_student_mission_assignments.sql": Object.freeze({
    sha256: "c8d4e5257a72343d8e4d69c5f1b3fc2a86e9a0c63b9825d76ded87f49c39e1a0",
    previousHead: "0148_pinoria_items_v1.sql",
  }),
  // PAP-1236 / PAP-1230: 0150 reviewed on read-only export of Staging D1
  // at ledger 0149. In-memory clone: FK 0->0, protected counts unchanged,
  // verified contact/Center proof positive, invalid/revoked/immutable negative.
  // No raw Staging export kept. Never broaden generic CREATE TRIGGER admission.
  "0150_open_studio_parent_center_proofs.sql": Object.freeze({
    sha256: "854e80cd7aab09fd4d089fc9b8f5f95a55fa636a31a08fc9d7829a4d8b624a48",
    previousHead: "0149_student_mission_assignments.sql",
  }),
  // PAP-1237: 0151 financial trigger replacement admitted only after real Staging
  // D1 0150 readback and private clone (FK 0->0, historical rows/balance unchanged,
  // Center/duplicate/immutable/overpayment/refund negative tests PASS).
  // Only this exact migration is admitted; generic DROP TRIGGER stays denied.
  "0151_open_studio_walkin_billing.sql": Object.freeze({
    sha256: "a8eecfcf71312fd93f468e398ca97e5eb4747beeef1eccfdb2aa0692594f420b",
    previousHead: "0150_open_studio_parent_center_proofs.sql",
  }),
  // PAP-1238: both Diary migrations rehearsed on a PRIVATE real Staging D1
  // export at ledger 0150. Exact already-admitted Billing 0151 was applied
  // in memory first: FK 0->0, protected row content hashes unchanged, and
  // Diary/media immutable/wrong-Center/closed negatives passed. No remote writes.
  // Diary pair admission below requires ACTUAL applied ledger head 0151.
  "0152_learning_path_diaries_v18b.sql": Object.freeze({
    sha256: "c22bd0d647ddd8b4886e78d07fa65ddcc9d144cf34f3f4c22ddf14d089bb4788",
    previousHead: "0151_open_studio_walkin_billing.sql",
  }),
  "0153_learning_path_diary_private_evidence.sql": Object.freeze({
    sha256: "6b2767edc39384fe2ac099ccd8e7fbe22d6cbb45aad51830956924f02cc41de8",
    previousHead: "0152_learning_path_diaries_v18b.sql",
  }),
  // PAP-1226: exact Pinoria S2 pair after real Staging 0153 clone rehearsal.
  // Do not admit structural migrations through any generic virtual-ledger policy.
  "0154_pinoria_item_variant_relation.sql": Object.freeze({
    sha256: "2776a34251788071a35dbff081ae40552b8606adfdf873c464a013442fd63299",
    previousHead: "0153_learning_path_diary_private_evidence.sql",
  }),
  "0155_pinoria_set_item_and_members.sql": Object.freeze({
    sha256: "ee3a327921036fca82b9829abde3b266039a443b701aa204e3bd4b8a552c477d",
    previousHead: "0154_pinoria_item_variant_relation.sql",
  }),
  // PAP-1250: exact-byte 0156 admission after actual 0155 ledger.
  "0156_open_studio_pass_optional_shift.sql": Object.freeze({
    sha256: "b90ea6bfcb3a8733ad10e574b07c4d53a108ccea1e5fd2880cf159bc4557aeb2",
    previousHead: "0155_pinoria_set_item_and_members.sql",

  }),
  // PAP-1268 / Epic PAP-1064: exact 0157 after private real Staging D1
  // export rehearsal from ledger 0156 (FK 0 -> 0, 9 protected table
  // counts stable, W3 FORCE_LOCKED retained, GLOBAL-only and immutable
  // identity trigger negative tests PASS). Never admit generic CREATE TRIGGER.
  "0157_workforce_global_week_lock.sql": Object.freeze({
    sha256: "2bdb5abd7a580b8e35c578270e4fefedb309fe11c67cb7b9bf993b74a5dbebe4",
    previousHead: "0156_open_studio_pass_optional_shift.sql",
  }),
  // PAP-1277 / PAP-1235: exact 0158 (DROP/CREATE trigger) after isolated
  // clone of the *real* 0157 Staging ledger: 12 protected groups stable,
  // FK 0->0, W3 unchanged, CANCELLED/availability/VOIDED history guards
  // and positive metadata/unreferenced time edits PASS. Admission requires
  // actual applied 0157 and these immutable SQL bytes, never a generic rule.
  "0158_ho_shift_template_metadata_guard.sql": Object.freeze({
    sha256: "d425f186a93a7a7454d73a69c6494eac6760a2182ef96d78694856f4d4753237",
    previousHead: "0157_workforce_global_week_lock.sql",
  }),
  // PAP-1282 / PAP-1254 / PAP-727: exact 0159 link table after real 0158.
  // Rehearsed 0158 -> 0159 against private export of actual Staging D1
  // at 0157: 12 protected table hashes stable; FK 0->0; no backfill;
  // invalid cross-scope link rejected. Do not broaden generic CREATE TRIGGER.
  "0159_learning_path_diary_mission_links.sql": Object.freeze({
    sha256: "37059550df7fe87bc752e55d40b0ffb04186650ed14e95bef3e22adebdb98efb",
    previousHead: "0158_ho_shift_template_metadata_guard.sql",
  }),
  // PAP-1283 / PAP-1278 / PAP-1188: exact-byte Mission Center Enrollment
  // trigger replacement 0160 only AFTER real D1 applied Diary 0159.
  // SQL source hash pinned; full real-data clone rehearsal & L3 required
  // BEFORE merging this Draft. Never broaden generic DROP/CREATE TRIGGER.
  "0160_mission_assignment_center_enrollment_proof.sql": Object.freeze({
    sha256: "55577223d746fb1d24a6587e6637c8678a6abf583f4e5888ba51e5374ce313db",
    previousHead: "0159_learning_path_diary_mission_links.sql",
  }),
  // PAP-1286 / PAP-1251 / PAP-650: protected 0161 TV observation table
  // replacement after ACTUALLY applied Diary 0159 and Mission 0160.
  // Admission is exact-file/bytes only; no general DROP TABLE exception.
  // Live Staging clone rehearsal and fresh L3 HEAD approval are required
  // before this Draft guard may merge or any remote D1 migration may run.
  "0161_pinoria_tv_fallback_observations.sql": Object.freeze({
    sha256: "86c9ce78f3d540d5a7983e0d2b3ab5be7f402a5c4b23c8651cbc68643cf5f2d9",
    previousHead: "0160_mission_assignment_center_enrollment_proof.sql",
  }),
  // PAP-1326 / PAP-1299: precise 0162 greenfield Self Item schema successor to
  // actually applied 0161 Pinoria TV. PAP-1326 actual full Staging D1 clone:
  // 159 migrations, 10 protected groups / 353 rows preserved, FK 0 -> 0.
  // No general PRAGMA/CREATE TRIGGER exception; never admit changed SQL bytes.
  "0162_pinoria_self_item_ownership.sql": Object.freeze({
    sha256: "e9aaf4533614aeaa2a73fa776fb4c4bda9ccb25601df722164002927435b31d0",
    previousHead: "0161_pinoria_tv_fallback_observations.sql",
  }),
});

function isAdmittedStructuralMigration(file, contents, appliedNames, pending) {
  const admission = STRUCTURAL_MIGRATION_ADMISSIONS[file];
  return Boolean(admission &&
    pending[0] === file &&
    appliedNames.at(-1) === admission.previousHead &&
    createHash("sha256").update(contents).digest("hex") === admission.sha256);
}

export function verifyStagingMigrationLedger({ mode, appliedNames, migrationSources }) {
  if (!["before", "after"].includes(mode)) fail("invalid migration mode");
  if (!Array.isArray(appliedNames) || !migrationSources || typeof migrationSources !== "object") fail("invalid ledger/manifest");
  const files=Object.keys(migrationSources).sort();
  if (!files.length || files.some(name=>!/^[0-9]{4}_[a-z0-9_]+\.sql$/.test(name))) fail("invalid migration manifest");
  if (new Set(appliedNames).size !== appliedNames.length) fail("duplicate D1 ledger rows");
  if (appliedNames.length > files.length) fail("database ahead of source migrations");
  appliedNames.forEach((name,i) => {
    if (name !== files[i]) fail("non-prefix ledger divergence at " + (i+1) + ": " + name + " != " + files[i]);
  });
  const pending=files.slice(appliedNames.length);
  // PAP-3087: exact Subscription V2 pair, including retry after the first migration.
  const subscriptionFiles = ["0248_training_academy.sql","0249_subscription_v2_offers.sql","0250_historical_bill_import.sql"];
  const subscriptionHashes = [
    "7b6506dce0678a40a2e2187b7bd14b407e0f6fc883c703d125ce8b072bfe0025",
    "88f382877537505e828927af2b9b64acfcd37ebdf5b9ac32670aabf3911f25d1",
    "07257b133edddc97991fd9930b59bb26fc0b7137f116939204435bc122e8ce68"
  ];
  const wave = subscriptionFiles.slice(1);
  if (pending.some(file => wave.includes(file))) {
    const start = subscriptionFiles.indexOf(appliedNames.at(-1));
    if (![0, 1].includes(start) || pending.length !== 2 - start ||
        pending.some((file, i) => file !== wave[start + i]) ||
        subscriptionFiles.some((file, i) =>
          createHash("sha256").update(String(migrationSources[file])).digest("hex") !== subscriptionHashes[i])) {
      fail("requires exact PAP-3087 subscription migration manifest");
    }
  }
  // PAP-3015: additive closing history and private evidence; only the rehearsed manifest.
  const closingFile="0247_delivery_class_closing.sql";
  if(pending.includes(closingFile)){
    const previous="0246_pinoria_staff_session_gift.sql";
    const digest=file=>createHash("sha256").update(String(migrationSources[file])).digest("hex");
    if(pending.length!==1||appliedNames.at(-1)!==previous||
       digest(previous)!=="12f17bdb05cd53e9e9028c519318864ac1bf59cc40ad1d0cdcbc1c488d9934f9"||
       digest(closingFile)!=="b9b88e5c5131dff4b4f683715a27657184de3452f03cb2777c07b0230fd6a80c")
      fail("requires exact PAP-3015 class closing migration");
  }
  // PAP-3003: isolated replay preserved all 25 Staging gift rows.
  const staffGift="0246_pinoria_staff_session_gift.sql";
  if(pending.includes(staffGift)){
    const previous="0245_pinoria_set_member_display_name.sql";
    const digest=file=>createHash("sha256").update(String(migrationSources[file])).digest("hex");
    if(pending.length!==1||appliedNames.at(-1)!==previous||
      digest(previous)!=="478d08336056e9752763d4ad2cbba4b64c641a38e1138d7b8f589dd1956cd292"||
      digest(staffGift)!=="12f17bdb05cd53e9e9028c519318864ac1bf59cc40ad1d0cdcbc1c488d9934f9")
      fail("requires exact PAP-3003 Gift migration");
  }
  // PAP-2975: exact rehearsed Gift pair. Recovery requires a real 0244 ledger entry.
  const giftBase="0243_classroom_inactive_manual_inclusion.sql";
  const giftOrder="0244_pinoria_gift_visit_order.sql";
  const giftLabel="0245_pinoria_set_member_display_name.sql";
  const giftFiles=[giftOrder,giftLabel];
  if (pending.some(file=>giftFiles.includes(file))) {
    const pair=appliedNames.at(-1)===giftBase && pending.length===2 &&
      pending[0]===giftOrder && pending[1]===giftLabel;
    const recovery=appliedNames.at(-2)===giftBase && appliedNames.at(-1)===giftOrder &&
      pending.length===1 && pending[0]===giftLabel;
    const digest=file=>createHash("sha256").update(String(migrationSources[file])).digest("hex");
    if (!(pair || recovery) ||
        digest(giftBase)!=="b2cfab6c723d90f5388ea06e8da97f9fc95057a7c26422d2d06bc0dfe58f82c3" ||
        digest(giftOrder)!=="c89b7ba77eb9e81f467116a50eef1a6d7dcc3e41105bb785343ae6e9d01f6489" ||
        digest(giftLabel)!=="478d08336056e9752763d4ad2cbba4b64c641a38e1138d7b8f589dd1956cd292")
      fail("requires exact PAP-2975 Gift migration pair");
  }
  // PAP-1238: one explicit two-file Diary bundle, only after the REAL
  // Staging ledger has applied Billing 0151. Never extrapolate a generic
  // virtual-ledger structural admission to unrelated migrations.
  const diaryPairAdmitted=appliedNames.at(-1)==="0151_open_studio_walkin_billing.sql" &&
    pending[0]==="0152_learning_path_diaries_v18b.sql" &&
    pending[1]==="0153_learning_path_diary_private_evidence.sql" &&
    isAdmittedStructuralMigration(pending[0],String(migrationSources[pending[0]]),appliedNames,pending) &&
    isAdmittedStructuralMigration(pending[1],String(migrationSources[pending[1]]),
      [...appliedNames,pending[0]],pending.slice(1));
  // PAP-1226: only exact two-file Pinoria S2 pair after real 0153.
  // Recovery is narrow: real 0154 in ledger, and only exact 0155 pending.
  const pinoriaFirst="0154_pinoria_item_variant_relation.sql";
  const pinoriaSecond="0155_pinoria_set_item_and_members.sql";
  const pinoriaPairAdmitted=appliedNames.at(-1)==="0153_learning_path_diary_private_evidence.sql" &&
    pending[0]===pinoriaFirst && pending[1]===pinoriaSecond &&
    isAdmittedStructuralMigration(pinoriaFirst,String(migrationSources[pinoriaFirst]),appliedNames,pending) &&
    isAdmittedStructuralMigration(pinoriaSecond,String(migrationSources[pinoriaSecond]),
      [...appliedNames,pinoriaFirst],pending.slice(1));
  const pinoriaSecondRecovery=appliedNames.at(-1)===pinoriaFirst &&
    pending[0]===pinoriaSecond &&
    isAdmittedStructuralMigration(pinoriaSecond,String(migrationSources[pinoriaSecond]),appliedNames,pending);
  // PAP-1477: exact Bills pair from the actual 0165 applied ledger; permit
  // 0167-only recovery only when 0166 is ACTUALLY recorded as applied.
  const billFirst="0166_bill_draft_workspace.sql";
  const billSecond="0167_bill_draft_issue_price_authority.sql";
  const billPairAdmitted=appliedNames.at(-1)==="0165_workforce_global_shift_templates.sql" &&
    pending[0]===billFirst && pending[1]===billSecond &&
    isAdmittedStructuralMigration(billFirst,String(migrationSources[billFirst]),appliedNames,pending) &&
    isAdmittedStructuralMigration(billSecond,String(migrationSources[billSecond]),
      [...appliedNames,billFirst],pending.slice(1));
  const billSecondRecovery=appliedNames.at(-1)===billFirst && pending[0]===billSecond &&
    isAdmittedStructuralMigration(billSecond,String(migrationSources[billSecond]),appliedNames,pending);
  // PAP-1744: current Core main has both 0174 and 0175 pending while the
  // official Staging D1 ledger is at 0173. Admit ONLY this exact contiguous
  // pair after verified actual 0173; never treat a virtual predecessor as a
  // general-purpose structural migration admission.
  const workforceFirst="0174_attribute_engine_v1.sql";
  const workforceSecond="0175_workforce_session_free_teacher_responsibility.sql";
  const workforcePairAdmitted=
    appliedNames.at(-1)==="0173_parent_center_affiliations.sql" &&
    pending[0]===workforceFirst && pending[1]===workforceSecond &&
    isAdmittedStructuralMigration(workforceFirst,String(migrationSources[workforceFirst]),appliedNames,pending) &&
    isAdmittedStructuralMigration(workforceSecond,String(migrationSources[workforceSecond]),
      [...appliedNames,workforceFirst],pending.slice(1));
  const workforceSecondRecovery=
    appliedNames.at(-1)===workforceFirst && pending[0]===workforceSecond &&
    isAdmittedStructuralMigration(workforceSecond,String(migrationSources[workforceSecond]),appliedNames,pending);
  const allowed=[
    /^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[a-z_]/i,
    /^CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?[a-z_]/i,
    /^CREATE\s+VIEW\s+(?:IF\s+NOT\s+EXISTS\s+)?[a-z_]/i,
    /^DROP\s+TRIGGER\s+IF\s+EXISTS\s+pinoria_character_loadout_update_learner_guard$/i,
    /^ALTER\s+TABLE\s+[a-z_]\w*\s+ADD\s+COLUMN\s+[a-z_]/i
  ];
  // PAP-2965: one complete Staging wave, pinned to the audited 0231 predecessor.
  const gardenRegistry = {
    "0231_subscription_diary_consumption.sql": "325bf9a4372ca382c42f131ee826ced46ad924fb08f09c899f99671c342e63be",
    "0232_pinoria_garden_manual_foundation.sql": "82cba84bf151797162031125b1fd34e39b84518975bd8c74bab3f3db98aafc7f",
    "0233_pinoria_garden_lifecycle.sql": "8fca1457c9a22048ee3bf6499c7052a9475db0e13ee7eb0943f2ca8dfff0cae9",
    "0234_pinoria_garden_catalog.sql": "3c9c1aa0332dda8ff0b3b191526ac890b6b135346e259dd066f88e0593cec38f",
    "0235_pinoria_garden_roots.sql": "12b88fce862414adfe86337c4f15e1be278760f0f9d387eb4e7e5a61ae88924b",
    "0236_pinoria_garden_activity.sql": "8f6c5794bbe53113a000258676ba8280bc98b4e9cc1c382d846138e9ff8fff9d",
    "0237_pinoria_garden_formation.sql": "61a4fa3872623022c1d8bae16a2eccbb31f75594388b74a80b8756264812908b",
    "0238_pinoria_garden_environment.sql": "f631e3dcaddaf7a824a22cd34f52f4b51c8a49792a1a5d19a3f96c30313370d1",
    "0239_pinoria_garden_creation.sql": "65b49cfb74a9710d2c4c23c64e3be5c42641862de7b240e338132260d2a13c54",
    "0240_pinoria_garden_journal.sql": "3ae559be69990a8510101fcd55a338008b1c014f4032b53bccf2e3bc6893c979",
    "0241_pinoria_garden_showcase.sql": "db577057899382b6200392bb85f3f85f6836865caf3fc9e4f759aa918ca625be"
  };
  const [gardenBase,...gardenWave] = Object.keys(gardenRegistry).sort();
  const gardenPending = pending.some(file => gardenWave.includes(file));
  if (gardenPending && !(mode === "before" && appliedNames.at(-1) === gardenBase &&
      pending.length === gardenWave.length && gardenWave.every((file,i) => file === pending[i]) &&
      Object.entries(gardenRegistry).every(([file,digest]) =>
        createHash("sha256").update(String(migrationSources[file])).digest("hex") === digest))) {
    fail("requires exact PAP-2965 Sky Garden 0232-0241 admission");
  }
  for (const file of pending) {
    if (wave.includes(file)) continue;
    if (giftFiles.includes(file)) continue;
    if (gardenWave.includes(file)) continue;
    const contents=String(migrationSources[file]);
    const withoutComments=contents.replace(/\/\*[\s\S]*?\*\//g,"").replace(/^\s*--[^\n]*$/gm,"").trim();
    const statements=withoutComments.split(";").map(s=>s.trim()).filter(Boolean);
    if (!statements.length) fail("empty migration " + file);
    if (file==="0152_learning_path_diaries_v18b.sql" ||
        file==="0153_learning_path_diary_private_evidence.sql") {
      // Require the exact 0152+0153 pair, or allow only 0153 recovery when
      // the D1 ledger proves 0152 was already applied in a partial CD run.
      const evidenceRecovery=file==="0153_learning_path_diary_private_evidence.sql" &&
        pending[0]===file && appliedNames.at(-1)==="0152_learning_path_diaries_v18b.sql" &&
        isAdmittedStructuralMigration(file,contents,appliedNames,pending);
      if(diaryPairAdmitted || evidenceRecovery) continue;
      fail("requires exact Diary pair/recovery admission: "+file);
    }
    if(file==="0154_pinoria_item_variant_relation.sql" ||
       file==="0155_pinoria_set_item_and_members.sql") {
      if(pinoriaPairAdmitted || (file===pinoriaSecond && pinoriaSecondRecovery)) continue;
      fail("requires exact Pinoria S2 pair/recovery admission: "+file);
    }
    if(file===billFirst || file===billSecond) {
      if(billPairAdmitted || (file===billSecond && billSecondRecovery)) continue;
      fail("requires exact Bills 0166/0167 pair/recovery admission: "+file);
    }
    // PAP-1409: do not let a drifted 0168 fall through the generic
    // additive-DDL allowlist. Require its exact clone-rehearsed byte hash.
    if(file==="0168_workforce_staff_center_registration.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending)) continue;
      fail("requires exact Staff Center 0168 admission: "+file);
    }
    // PAP-1702: 0174 has mandatory immutable hash even if SQL was stripped
    // down to generically allowed CREATE TABLE/INDEX statements.
    if(file==="0174_attribute_engine_v1.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending)) continue;
      fail("requires exact PLT-ATTR 0174 admission: "+file);
    }
    if(file===workforceSecond) {
      if(workforcePairAdmitted || workforceSecondRecovery) continue;
      fail("requires exact Workforce 0174/0175 pair/recovery admission: "+file);
    }
    // PAP-1804: 0176 cannot fall through generic additive-DDL admission even
    // if modified to only contain allowed statements. Exact hash is mandatory.
    if(file==="0176_subscription_center_owner.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending)) continue;
      fail("requires exact PAP-1350 0176 admission: "+file);
    }
    // PAP-1522: never silently admit a downgraded or edited 0177 via
    // the generic additive-DDL allowlist: byte + ordered-ledger pin required.
    if(file==="0177_subscription_specialty_grant_completion.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending)) continue;
      fail("requires exact PAP-1522 0177 admission: "+file);
    }
    if(file==="0178_pinoria_tv_logical_visibility.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending)) continue;
      fail("requires exact PAP-1815 0178 admission: "+file);
    }
    // PAP-2240 · [M2 CORE][EVENT][PAP-2237 keeps]: MIG-0201 has
    // immutable SQL and predecessor pins; never admit it via generic DDL.
    if(file==="0201_mytime_workshop_participation_usage.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0200_piner_post_person_subject.sql"])).digest("hex") ===
          "1bfdd970cedadd30ff1d71dcf42f6710d4a1eb1c9e3a3854e22f04d9ccb82d08") continue;
      fail("requires exact PAP-2240 0201 admission: "+file);
    }
    // PAP-2385: exact Staff foundation schema and predecessor, never generic admission.
    // PAP-2400: exact SQL and predecessor bytes; no generic DDL admission.
    // PAP-2403: exact Mission SQL and predecessor bytes; never generic admission.
    // PAP-2485: admit only the rehearsed 0217 bytes after exact applied 0216.
    // PAP-2474: exact migration and predecessor bytes; never generic DDL admission.
    // PAP-2796: pin exact Stage 1 SQL and predecessor; no generic admission.
    // PAP-2850: preserve the exact applied predecessor and immutable SQL bytes.
    if (file === "0257_companion_v2_care.sql") {
      if (pending.length === 1 && isAdmittedStructuralMigration(file, contents, appliedNames, pending) &&
          createHash("sha256").update(String(migrationSources["0256_bo_news_briefings.sql"])).digest("hex") ===
            "c3e948dbac60bcf172392c1dfa3e78234f5e70258310c9906f108892ae115ed6") continue;
      fail("requires exact PAP-3166 Companion V2 Care admission: " + file);
    }
    if (file === "0256_bo_news_briefings.sql") {
      if (pending.length === 1 && isAdmittedStructuralMigration(file, contents, appliedNames, pending) &&
          createHash("sha256").update(String(migrationSources["0255_pinoria_garden_station_no_window.sql"])).digest("hex") ===
            "c6435a3e359476f1f30e016630e19dac3d6492e656cc939ceda36cc2f26c76d1") continue;
      fail("requires exact PAP-3165 BO news briefings admission: " + file);
    }
    if (file === "0255_pinoria_garden_station_no_window.sql") {
      if (pending.length === 1 && isAdmittedStructuralMigration(file, contents, appliedNames, pending) &&
          createHash("sha256").update(String(migrationSources["0254_companion_catalog_v2.sql"])).digest("hex") ===
            "7947538c7b765356859d799fd24c82c84d7b6b4ce4075517cfe6299bfc2dda29") continue;
      fail("requires exact PAP-2947 Sky Garden Station admission: " + file);
    }
    if (file === "0254_companion_catalog_v2.sql") {
      if (pending.length === 1 && isAdmittedStructuralMigration(file, contents, appliedNames, pending) &&
          createHash("sha256").update(String(migrationSources["0253_tos_action_intent_events.sql"])).digest("hex") ===
            "b24dcb013d2e5ac901f97953703ccc1c782f3efb4068ed39f47d5ab0f24588b4") continue;
      fail("requires exact PAP-3142 Companion V2 admission: " + file);
    }
    if (file === "0253_tos_action_intent_events.sql") {
      if (pending.length === 1 && isAdmittedStructuralMigration(file, contents, appliedNames, pending) &&
          createHash("sha256").update(String(migrationSources["0252_shift_leader_handoffs.sql"])).digest("hex") ===
            "ae249debabd3501466d123000bc6bc062b567ff7226878127d0e94dafe846151") continue;
      fail("requires exact PAP-3152 action intent audit admission: " + file);
    }
    if (file === "0243_classroom_inactive_manual_inclusion.sql") {
      if (pending.length === 1 && isAdmittedStructuralMigration(file, contents, appliedNames, pending) &&
          createHash("sha256").update(String(migrationSources["0242_running_class_flexible_window.sql"])).digest("hex") ===
            "951a768b2a63cca53452691dfc91ca44088416bc3458a766f0965b93fe2dfb88") continue;
      fail("requires exact PAP-2917 classroom inclusion admission: " + file);
    }
    if (file === "0242_running_class_flexible_window.sql") {
      if (pending.length === 1 && isAdmittedStructuralMigration(file, contents, appliedNames, pending) &&
          createHash("sha256").update(String(migrationSources["0241_pinoria_garden_showcase.sql"])).digest("hex") ===
            "db577057899382b6200392bb85f3f85f6836865caf3fc9e4f759aa918ca625be") continue;
      fail("requires exact PAP-1037 flexible window admission: " + file);
    }
    if (file === "0231_subscription_diary_consumption.sql") {
      if (pending.length === 1 && isAdmittedStructuralMigration(file, contents, appliedNames, pending) &&
          createHash("sha256").update(String(migrationSources["0230_parent_contact_channels.sql"])).digest("hex") ===
            "e57ebba786a6b71d4b8845092de1bb06dfddf7c32993b800609dc099d821ed64") continue;
      fail("requires exact PAP-1351 0231 subscription consumption admission: " + file);
    }
    if (file === "0229_workforce_custom_effective_hours.sql") {
      if (isAdmittedStructuralMigration(file, contents, appliedNames, pending) &&
        createHash("sha256").update(String(migrationSources["0228_learning_mission_lesson_sources.sql"])).digest("hex") ===
          "5cfe9577b9eac28d576f1d9a1f8c1757d9d92550167402f5a485f34a6347b39e") continue;
      fail("requires exact PAP-2920 0229 custom hours admission: " + file);
    }
    if (file === "0227_workforce_multi_teacher_responsibility.sql") {
      if (isAdmittedStructuralMigration(file, contents, appliedNames, pending) &&
        createHash("sha256").update(String(migrationSources["0226_global_tag_association_cutover.sql"])).digest("hex") ===
          "d4c7e71b964f16ae0bdce41d60188c530d3c539f66bd1e4870b53c0c8d89f5b9") continue;
      fail("requires exact PAP-2911 0227 multi-Teacher admission: " + file);
    }
    if (file === "0226_global_tag_association_cutover.sql") {
      if (isAdmittedStructuralMigration(file, contents, appliedNames, pending) &&
        createHash("sha256").update(String(migrationSources["0225_global_tag_associations.sql"])).digest("hex") ===
          "81f420bcbbb611b2c0bee018f72a5dd14c144be00f992c33f059900389db94f0") continue;
      fail("requires exact PAP-2877 0226 Global Tag writer cutover admission: " + file);
    }
    if(file==="0225_global_tag_associations.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0224_global_tag_registry.sql"])).digest("hex") === "8ba1beadc9d1b03188745cc5bd974a6a01a9413069e66f477eadda21f38dc26d") continue;
      fail("requires exact PAP-2864 0225 Global Tag associations admission: "+file);
    }
    if(file==="0224_global_tag_registry.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0223_subscription_contractual_compatibility.sql"])).digest("hex") === "b7116ae1c953710323c8561ac2fd578b9087217fc89e76533755174d47621eaa") continue;
      fail("requires exact PAP-2850 0224 Global Tag registry admission: "+file);
    }
    if(file==="0223_subscription_contractual_compatibility.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0222_pinoria_student_house_gift.sql"])).digest("hex") === "e53b707db34c664beb5b7a87de02deffaaca7e386eb84c554192608035f1119e") continue;
      fail("requires exact PAP-2796 0223 contractual compatibility admission: "+file);
    }
    if(file==="0222_pinoria_student_house_gift.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0221_workforce_staff_current_bank_profile.sql"])).digest("hex") === "965a80a340e1c1cb68d3fe4e3bff83479dcad1a251dcfdc7784903b827131f6b") continue;
      fail("requires exact PAP-2768 0222 Student House Gift admission: "+file);
    }
    if(file==="0221_workforce_staff_current_bank_profile.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0220_staff_custom_role_identity.sql"])).digest("hex") === "a5905a0db0366c549410f5f4ae63c95444ed05952d2a9587a18acabff7612e1e") continue;
      fail("requires exact PAP-2538 0221 Staff bank profile admission: "+file);
    }
    if(file==="0220_staff_custom_role_identity.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0219_workforce_checkout_photo_evidence.sql"])).digest("hex") === "80e9f83467493bb61b94ced1a310cfc74701468d073203e45c5a0176d31f5b14") continue;
      fail("requires exact PAP-2512 0220 custom Staff identity admission: "+file);
    }
    if(file==="0219_workforce_checkout_photo_evidence.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0218_pinoria_guest_house_visit.sql"])).digest("hex") === "f54798183c61da986c0a03f89b47e4919524dedf93e0dc24f8c351a0ad0b760e") continue;
      fail("requires exact PAP-2495 0219 dual-phase Camera admission: "+file);
    }
    if(file==="0218_pinoria_guest_house_visit.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0217_delivery_opening_checklist.sql"])).digest("hex") === "e8a3fcccabb3748002da512d45445727fc2260ebb0e0aa0e4fbeccc416b045b9") continue;
      fail("requires exact PAP-2474 0218 Guest House Visit admission: "+file);
    }
    if(file==="0217_delivery_opening_checklist.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0216_person_view_origin_bindings.sql"])).digest("hex") === "f9eed50531101da2e29e8276a249ee814d20204c91808ec9b545c0c52a038ddc") continue;
      fail("requires exact PAP-2485 0217 Checklist admission: "+file);
    }
    if(file==="0216_person_view_origin_bindings.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) && createHash("sha256").update(String(migrationSources["0215_workforce_checkin_photo_evidence.sql"])).digest("hex") === "dd7398d318e2878da49504fbe719447c292251c1ae56429e8b7a2b56999c748c") continue;
      fail("requires exact PAP-2455 0216 Person VIEW origin binding admission: "+file);
    }
    if(file==="0215_workforce_checkin_photo_evidence.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0214_person_view_support_sessions.sql"])).digest("hex") === "5ebd7daa41549b9bc8d741f64ab8f9537387d9934c61ed782e7698a68d9bc673") continue;
      fail("requires exact PAP-1435 0215 Staff photo evidence admission: "+file);
    }
    if(file==="0214_person_view_support_sessions.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0213_acquisition_website_interest.sql"])).digest("hex") === "ebc9ecf27237e2b70b74143f7b94c13569c50884180ad28e3a835f64120bfe50") continue;
      fail("requires exact PAP-2456 0214 Person VIEW persistence admission: "+file);
    }
    if(file==="0213_acquisition_website_interest.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0212_learning_mission_category_metadata.sql"])).digest("hex") === "4f2a0b86a1212f3887f5caec228daf0bdae49c66d90bfd2ba2f7a17ce0ec6164") continue;
      fail("requires exact PAP-2427 0213 Website metadata admission: "+file);
    }
    if(file==="0212_learning_mission_category_metadata.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0211_piner_post_editorial_lifecycle.sql"])).digest("hex") === "f2845699fac53eade048ed56118799bea0a6a17e3c94da561163882ddd7f0125") continue;
      fail("requires exact PAP-2403 0212 Mission metadata admission: "+file);
    }
    if(file==="0211_piner_post_editorial_lifecycle.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0210_inactive_manual_staff_affiliation.sql"])).digest("hex") === "cb698c286fb315ced064949323ac8f4df98d329d989547db25d9a9b305aa9458") continue;
      fail("requires exact PAP-2400 0211 Editorial lifecycle admission: "+file);
    }
    if(file==="0210_inactive_manual_staff_affiliation.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0209_product_plan_catalog.sql"])).digest("hex") === "b244c37c4c681053a3c1ac6010cb43cb20ccfcb723b2cb6ef158e0f062e703e1") continue;
      fail("requires exact PAP-2392 0210 inactive Staff affiliation admission: "+file);
    }
    if(file==="0209_product_plan_catalog.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0208_running_class_revisions.sql"])).digest("hex") === "790f83f00bf27b4735357e7a7e8f0270e5cd1b98f462ad12abb1b33fc4f345b2") continue;
      fail("requires exact PAP-2396 0209 Product Plan catalog admission: "+file);
    }
    if(file==="0208_running_class_revisions.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0207_staff_foundation_role.sql"])).digest("hex") === "a6cff412da9b261246a68d97622d8002a6724a19f72a83a97048fc9bb0d801e4")continue;
      fail("requires exact PAP-2225 0208 Running Class revision admission: "+file);
    }
    if(file==="0207_staff_foundation_role.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0206_piner_post_workflow.sql"])).digest("hex") ===
          "fd05a91d6c07237290f913850e4c57feaa17d655b2e583928cb55e002b6ca56c") continue;
      fail("requires exact PAP-2385 0207 Staff foundation admission: "+file);
    }
    // PAP-2384: exact Post workflow SQL and predecessor, never generic admission.
    if(file==="0206_piner_post_workflow.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0205_lead_household_acquisition.sql"])).digest("hex") ===
          "d6d65e0e0915e77adcd63acd97df9387acf6bd0c9d9b2242952f6a02237a9d27") continue;
      fail("requires exact PAP-2384 0206 Post workflow admission: "+file);
    }
    // PAP-2376: exact household SQL and predecessor; no generic admission.
    if(file==="0205_lead_household_acquisition.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0204_workforce_manual_staff_creation_receipts.sql"])).digest("hex") ===
          "7f8b607c1a8cbc54e2d19056c77a101edfb8e6818eae21a6774ce4e4dd12cb93") continue;
      fail("requires exact PAP-2376 0205 Lead household admission: "+file);
    }
    // PAP-2375: exact receipt bytes and exact 0203 predecessor, no generic admission.
    if(file==="0204_workforce_manual_staff_creation_receipts.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0203_workforce_staff_center_memberships.sql"])).digest("hex") ===
          "4e3e6271f01857b5fe4c8494766cd54ce95e30b323ea1e38a3231f47cf61c1a3") continue;
      fail("requires exact PAP-2375 0204 manual Staff receipt admission: "+file);
    }
    // PAP-1537: preserve exact SQL and predecessor pins, not generic trigger admission.
    if(file==="0203_workforce_staff_center_memberships.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0202_person_canonical_demographics.sql"])).digest("hex") ===
          "c2c3a82cd6cf1f7f302f3558e5d50b3dd566b2c364745dec041355eb872b1eab") continue;
      fail("requires exact PAP-1537 0203 Staff Center membership admission: "+file);
    }
    if(file==="0202_person_canonical_demographics.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0201_mytime_workshop_participation_usage.sql"])).digest("hex") ===
          "804748bc1ccbf399c7eb8c63953ed30e7baf4ac4d23e2e7682173a018ae3386f") continue;
      fail("requires exact PAP-2273 0202 Person demographics admission: "+file);
    }
    if(file==="0197_person_parent_user_link.sql" ) {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0196_mytime_guest_intake.sql"])).digest("hex") === "61b4f3a96fb4467716152d53778a990dc084867a8b0d604280c553698a081ee4") continue;
      fail("requires exact PAP-2210 0197 admission: "+file);
    }
    if(file==="0196_mytime_guest_intake.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0195_piner_post_private_attachments.sql"])).digest("hex") === "2c9d5a2cf2e602e3de52608a85156bde2326cd741fe6667b950969e5f7ca0731") continue;
      fail("requires exact PAP-2202 0196 admission: "+file);
    }
    if(file==="0195_piner_post_private_attachments.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0194_mytime_workshop_events.sql"])).digest("hex") === "c05292d768f2bb3c8566c70da497782b7936868170918765fdbe2e9b009a07d3") continue;
      fail("requires exact PAP-2173 0195 admission: "+file);
    }
    if(file==="0194_mytime_workshop_events.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0193_mytime_guest_profiles.sql"])).digest("hex") === "463b2191eeac63ee0b4a0544b0631e85da711c4ed9c257a2e5ed48e7cf990647") continue;
      fail("requires exact PAP-2169 0194 admission: "+file);
    }
    if(file==="0193_mytime_guest_profiles.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0192_pinoria_world_gif_scene_save.sql"])).digest("hex") === "da9987ed9323e5c13ce17e7bde21006a1fa9dafbbe24469f1fee8613ce8f4811") continue;
      fail("requires exact PAP-2157 0193 admission: "+file);
    }
    if(file==="0192_pinoria_world_gif_scene_save.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0191_piner_private_post_drafts.sql"])).digest("hex") === "9d7f9f597a6b807fac9f98d2b4cb2c9b67d3d674e9d696bd30476a69eab53c1d") continue;
      fail("requires exact PAP-2142 0192 admission: "+file);
    }
    if(file==="0191_piner_private_post_drafts.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0190_pinoria_item_check_in_eligibility.sql"])).digest("hex") === "1c8f4aa5a7414edfd2fce874bfc3550faa79b9cd3a2e5c6e11b6018407948384") continue;
      fail("requires exact PAP-2141 0191 admission: "+file);
    }
    if(file==="0189_pinoria_pls_wish_atomic_economy.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0188_pinoria_world_create_receipts.sql"])).digest("hex") ===
          "19bb5f81153e2983d2bf2dd435adf9d7db44bbacb1b97292d63a33f4df262be4") continue;
      fail("requires exact PAP-2102 0189 admission: "+file);
    }
    if(file==="0187_payroll_pending_settlement_guard.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0186_pinoria_starter_claim_guard_depth.sql"])).digest("hex") ===
          "d65a9bc2e980254a4bc472891524e5203220ea45f09c9f06813be6688fb69921") continue;
      fail("requires exact PAP-2075 0187 admission: "+file);
    }
    if(file==="0186_pinoria_starter_claim_guard_depth.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0185_founder_manager_operational_policy.sql"])).digest("hex") ===
          "e3fb1f9cc5f018d351985936cd916d109fbc13e457cd4a37f22e65a3ade39f74") continue;
      fail("requires exact PAP-2022 0186 admission: "+file);
    }
    if(file==="0184_staff_registration_selected_center.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0183_delivery_opening_evidence.sql"])).digest("hex") ===
          "e5c348b34309f331a5528fea5ab50c14483b29fe9f4135c7f31df0397525dc09") continue;
      fail("requires exact PAP-2007 0184 admission: "+file);
    }
    if(file==="0183_delivery_opening_evidence.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0182_payroll_period_cancellations.sql"])).digest("hex") ===
          "31cc1144fa5470cc042560c1703fdd4f9a3210df90ba30a322eee11c444836b7") continue;
      fail("requires exact PAP-1994 0183 admission: "+file);
    }
    if(file==="0182_payroll_period_cancellations.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0181_pinoria_starter_personal_slots.sql"])).digest("hex") ===
          "f4ae692cfaeaf303d7af9ceec6d1a32dbb2d9eac7c35274fb2bce3fe946d3235") continue;
      fail("requires exact PAP-1990 0182 admission: "+file);
    }
      if(file==="0181_pinoria_starter_personal_slots.sql") {
        if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
          createHash("sha256").update(String(migrationSources["0180_workforce_reception_ready_receipts.sql"])).digest("hex") ===
            "513a3989c228dbccb444785fadf4459547f8749acd3a0521488e858797b13a6a") continue;
        fail("requires exact PAP-1989 0181 admission: "+file);
      }
    if(file==="0180_workforce_reception_ready_receipts.sql") {
      if(isAdmittedStructuralMigration(file,contents,appliedNames,pending) &&
        createHash("sha256").update(String(migrationSources["0179_student_profile_gender.sql"])).digest("hex") ===
          "3de9cf32ed37736d4d751e9f1513465c064dbcdfbff210999939beddcc902e5e") continue;
      fail("requires exact PAP-1982 0180 admission: "+file);
    }
    if (file===closingFile && pending.includes(file)) continue;
    if (file===staffGift && pending.includes(file)) continue;
    if (isAdmittedStructuralMigration(file, contents, appliedNames, pending)) continue;
    for(const statement of statements) {
      if (!allowed.some(regex=>regex.test(statement))) fail("requires explicit migration admission: " + file + ": " + statement.slice(0,90));
    }
  }
  if(mode==="after" && pending.length) fail("not all migrations applied: " + pending.join(","));
  const hash=createHash("sha256");
  for(const file of files) {
    hash.update(file+"\n"+createHash("sha256").update(String(migrationSources[file])).digest("hex")+"\n");
  }
  return {kind:"STAGING_CD_MIGRATION_GUARD",mode,
    ledgerHead:appliedNames.at(-1)??null,ledgerCount:appliedNames.length,
    sourceHead:files.at(-1),sourceCount:files.length,pending,
    manifestSha256:hash.digest("hex"),result:"PASS"};
}

function main() {
  const [mode,receiptPath,dir,outputPath]=process.argv.slice(2);
  if (!mode||!receiptPath||!dir) fail("expected before|after ledger.json migrations-dir [output.json]");
  const receipt=JSON.parse(readFileSync(receiptPath,"utf8"));
  if (!Array.isArray(receipt)||!receipt[0]?.success||!Array.isArray(receipt[0].results)) fail("untrusted D1 ledger response");
  const sources=Object.fromEntries(readdirSync(dir).filter(n=>n.endsWith(".sql")).map(n=>[n,readFileSync(join(dir,n),"utf8")]));
  const result=verifyStagingMigrationLedger({mode,appliedNames:receipt[0].results.map(r=>r.name),migrationSources:sources});
  if (outputPath)writeFileSync(outputPath,JSON.stringify(result,null,2)+"\n");
  console.log(JSON.stringify(result));
}
if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) main();
