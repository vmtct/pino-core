import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { hashWishRules, parseWishRules } from "../domain/wish-rules-snapshot";
import type { WishRules } from "../domain/wish-types";

interface RuleRow { rules_key:string;status:"DRAFT"|"PUBLISHED"|"RETIRED";definition_json:string;definition_hash:string|null }

export async function loadWishRules(db:D1Database,version:string):Promise<WishRules>{
  const row=await db.prepare(`SELECT rules_key,status,definition_json,definition_hash FROM pinoria_wish_rule_versions WHERE rules_key=?`).bind(version).first<RuleRow>();
  if(!row||row.status==="DRAFT"||!row.definition_hash)unsupported();
  let rules:WishRules;
  try{rules=parseWishRules(row.definition_json,row.rules_key);}catch{stateConflict();}
  if(await hashWishRules(rules)!==row.definition_hash)stateConflict();
  return rules;
}

function unsupported():never{
  throw new DomainError({code:ErrorCode.PinoriaWishRulesUnsupported,message:"Wish rules are not published by this runtime",category:"conflict",httpStatus:409});
}
function stateConflict():never{
  throw new DomainError({code:ErrorCode.PinoriaWishStateConflict,message:"Published Wish rule snapshot is invalid",category:"conflict",httpStatus:409});
}
