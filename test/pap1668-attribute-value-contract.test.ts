import { test } from "vitest";
import assert from "node:assert/strict";
import { parseAttributeValue } from "../src/modules/custom-attributes/domain/attribute-value-contract";
import { AttributeContractError, type ValueType } from "../src/modules/custom-attributes/domain/attribute-definition-contract";
const parse=(type:ValueType,raw:unknown,required=false)=>parseAttributeValue({valueType:type,required,options:["One","Two"]},raw);
const deny=(type:ValueType,raw:unknown,required=false)=>assert.throws(()=>parse(type,raw,required),e=>e instanceof AttributeContractError&&e.status===422);
test("PAP-1668 exact types, no coercion, zero and false preserved",()=>{
 assert.equal(parse("text","hello"),"hello");assert.equal(parse("number",-1.25),-1.25);
 assert.equal(parse("number",0,true),0);assert.equal(parse("boolean",false,true),false);
 for(const x of ["0",NaN,Infinity,null,undefined])deny("number",x);
 for(const x of ["false",0,null])deny("boolean",x);
 deny("text",42);deny("text","  ",true);assert.equal(parse("text",""),"");
});
test("PAP-1668 calendar and explicit timezone, no JS rollover",()=>{
 assert.equal(parse("date","2024-02-29"),"2024-02-29");
 for(const x of ["2025-02-29","2026-04-31","2026-1-01","0000-01-01"])deny("date",x);
 for(const x of ["2026-11-14T20:00:00Z","2026-11-14T20:00:00.125+07:00"])assert.equal(parse("datetime",x),x);
 for(const x of ["2026-11-14T20:00:00","2026-02-30T20:00:00Z","2026-11-14T24:00:00Z"])deny("datetime",x);
});
test("PAP-1668 exact options, no duplicates or missing required selections",()=>{
 assert.equal(parse("select","One"),"One");deny("select","one");deny("select","");
 assert.deepEqual(parse("multiselect",["Two","One"]),["Two","One"]);
 for(const x of [["One","One"],["Unknown"],[1],Array(1)])deny("multiselect",x);
 deny("multiselect",[],true);assert.deepEqual(parse("multiselect",[]),[]);
});
test("PAP-1668 bounded JSON object, no exotic or dangerous shape",()=>{
 const v={nest:{accepted:[null,false,1,"x"]}};assert.deepEqual(parse("json",v),v);
 for(const x of [[],null,1,new Date(),{bad:NaN},{bad:undefined},JSON.parse('{"__proto__":{}}')])deny("json",x);
 const cyclic:Record<string,unknown>={};cyclic.self=cyclic;deny("json",cyclic);
 let deep:unknown={};for(let i=0;i<18;i++)deep={deep};deny("json",deep);
 deny("json",{arr:Array(1025).fill(0)});deny("json",{a:"x".repeat(8192)});
});
test("PAP-1668 UTF8 bytes bound and absent values never create stored null",()=>{
 assert.equal(parse("text","a".repeat(8190)),"a".repeat(8190));
 deny("text","a".repeat(8191));deny("text","界".repeat(2731));
 for(const t of ["text","number","boolean","date","datetime","select","multiselect","json"] as const){deny(t,null);deny(t,undefined);}
});

test("PAP-1668 rejects disguised sparse, accessor and symbol array members before reading",()=>{
 const sparse=Array(1);Object.defineProperty(sparse,"unexpected",{value:1,enumerable:true});
 deny("json",{sparse});deny("multiselect",sparse);
 let touched=0;const accessor=["One"];Object.defineProperty(accessor,"0",{get(){touched++;return "One";},enumerable:true});
 deny("json",{accessor});deny("multiselect",accessor);assert.equal(touched,0);
 const symbols=["One"];Object.defineProperty(symbols,Symbol("hidden"),{value:1});
 deny("json",{symbols});deny("multiselect",symbols);
});
