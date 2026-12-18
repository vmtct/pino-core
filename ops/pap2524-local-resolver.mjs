// Isolated local-only resolver for Node 24 transform-types; native Core imports remain unchanged.
import {registerHooks} from "node:module";
import {existsSync} from "node:fs";
import {fileURLToPath} from "node:url";
registerHooks({resolve(specifier,context,nextResolve){
 try{return nextResolve(specifier,context);}catch(e){
  if(!context.parentURL||!specifier.startsWith(".")||/\.[a-z]+$/i.test(specifier))throw e;
  const u=new URL(specifier+".ts",context.parentURL);
  if(!existsSync(fileURLToPath(u)))throw e;
  return nextResolve(u.href,context);
 }
}});
