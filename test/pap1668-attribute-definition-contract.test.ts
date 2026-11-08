import { test } from "vitest";
import assert from "node:assert/strict";
import {
 parseAttributeDefinitionDraft,assertDefinitionKeyAvailable,
 AttributeContractError,type DefinitionDraft,
} from "../src/modules/custom-attributes/domain/attribute-definition-contract";

const centerA="019d1000-0001-7000-8000-000000000001";
const centerB="019d1000-0002-7000-8000-000000000002";
const valid={
 displayName:"Nguồn giới thiệu",attributeKey:"referral_source",entityType:"Student",valueType:"select",
 scope:"CENTER",centerId:centerA,required:false,visibility:["BO"],options:["Facebook","Bạn bè"],
} as const;
function denied(value:unknown,code:string,status=422){
 assert.throws(()=>parseAttributeDefinitionDraft(value),e=>e instanceof AttributeContractError&&e.code===code&&e.status===status);
}
test("PAP-1668 approved i5 definition form maps to canonical Draft input",()=>{
 const v=parseAttributeDefinitionDraft({...valid,displayName:" Nguồn giới thiệu "});
 assert.deepEqual(v,{...valid,displayName:"Nguồn giới thiệu"});
 assert.deepEqual(parseAttributeDefinitionDraft({...valid,scope:"GLOBAL",centerId:null}),{
  ...valid,scope:"GLOBAL",centerId:null,
 });
});
test("PAP-1668 create is closed-world: no client-owned audit/revision/lifecycle, exotic objects",()=>{
 for(const k of ["id","revision","lifecycleState","createdAt","createdByUser","permissions","updatedAt"])
  denied({...valid,[k]:"spoof"},"ATTRIBUTE_FIELD_NOT_ALLOWED",400);
 for(const v of [null,undefined,[],new Date(),42,"str"])
  denied(v,"ATTRIBUTE_BODY_INVALID",400);
});
test("PAP-1668 immutable key, module and type reject malformed and invented values",()=>{
 for(const key of ["A","X_bad","id","role","created_at","àbad","a","a".repeat(65),"a-b"])
  denied({...valid,attributeKey:key},"ATTRIBUTE_KEY_INVALID");
 for(const entityType of ["Account","Teacher","student","",null])
  denied({...valid,entityType},"ATTRIBUTE_ENTITY_TYPE_INVALID");
 for(const valueType of ["code","file","reference","",null])
  denied({...valid,valueType},"ATTRIBUTE_VALUE_TYPE_INVALID");
});
test("PAP-1668 strict Center scope and display name",()=>{
 denied({...valid,scope:"CENTER",centerId:null},"ATTRIBUTE_CENTER_REQUIRED");
 denied({...valid,scope:"CENTER",centerId:"Demo"},"ATTRIBUTE_CENTER_REQUIRED");
 denied({...valid,scope:"GLOBAL"},"ATTRIBUTE_GLOBAL_CENTER_FORBIDDEN");
 denied({...valid,scope:"GLOBAL",centerId:centerA},"ATTRIBUTE_GLOBAL_CENTER_FORBIDDEN");
 denied({...valid,scope:"LOCAL"},"ATTRIBUTE_SCOPE_INVALID");
 denied({...valid,displayName:"   "},"ATTRIBUTE_NAME_INVALID");
 denied({...valid,displayName:"n".repeat(121)},"ATTRIBUTE_NAME_INVALID");
});
test("PAP-1668 types/options/visibility cannot be widened or smuggled",()=>{
 denied({...valid,required:"true"},"ATTRIBUTE_REQUIRED_INVALID");
 denied({...valid,visibility:[]},"ATTRIBUTE_VISIBILITY_INVALID");
 denied({...valid,visibility:["BO","BO"]},"ATTRIBUTE_VISIBILITY_INVALID");
 denied({...valid,visibility:["HO","ADMIN"]},"ATTRIBUTE_VISIBILITY_INVALID");
 denied({...valid,options:[]},"ATTRIBUTE_OPTIONS_INVALID");
 denied({...valid,options:["Facebook","Ｆａｃｅｂｏｏｋ"]},"ATTRIBUTE_OPTIONS_INVALID");
 denied({...valid,options:["one","One"]},"ATTRIBUTE_OPTIONS_INVALID");
 denied({...valid,options:["  One  "]},"ATTRIBUTE_OPTIONS_INVALID");
 denied({...valid,valueType:"text"},"ATTRIBUTE_OPTIONS_NOT_APPLICABLE");
 assert.deepEqual(parseAttributeDefinitionDraft({...valid,valueType:"text",options:[]}).options,[]);
 assert.deepEqual(parseAttributeDefinitionDraft({...valid,valueType:"multiselect"}).options,valid.options);
 denied({...valid,options:Array(51).fill("x")},"ATTRIBUTE_OPTIONS_INVALID");
});
test("PAP-1668 GLOBAL conflicts with any same-entity key and CENTER isolates by Center",()=>{
 const first=parseAttributeDefinitionDraft(valid);
 const second={...first,centerId:centerB};
 const global={...first,scope:"GLOBAL" as const,centerId:null};
 assert.doesNotThrow(()=>assertDefinitionKeyAvailable(second,[first]));
 assert.throws(()=>assertDefinitionKeyAvailable(first,[first]),e=>e instanceof AttributeContractError&&e.status===409);
 assert.throws(()=>assertDefinitionKeyAvailable(global,[first]),e=>e instanceof AttributeContractError&&e.status===409);
 assert.throws(()=>assertDefinitionKeyAvailable(first,[global]),e=>e instanceof AttributeContractError&&e.status===409);
 assert.doesNotThrow(()=>assertDefinitionKeyAvailable({...first,entityType:"Parent"},[first]));
});
