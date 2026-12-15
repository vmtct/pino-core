/** PAP-2097 / PAP-8: BO World catalog is read-only. Existing instance commands stay intact. */
const id="[0-9a-f-]{36}";
const instancePost=new RegExp("^pinoria/worlds/(?:learners/"+id+"/instances|instances/"+id+"/(?:set-live|revoke|reactivate))$");
const instancePut=new RegExp("^pinoria/worlds/instances/"+id+"/(?:scenes|layers)/"+id+"$");
const instanceDelete=new RegExp("^pinoria/worlds/instances/"+id+"$");
export function blocksLegacyWorldDefinitionWrite(path:string,method:string):boolean{
 if(!/^pinoria\/worlds(?:\/|$)/.test(path)||["GET","HEAD","OPTIONS"].includes(method))return false;
 return !(method==="POST"&&instancePost.test(path)||method==="PUT"&&instancePut.test(path)||method==="DELETE"&&instanceDelete.test(path));
}

/** PAP-2838: legacy GLOBAL learner/instance BO routes are retired for every verb. */
export function blocksLegacyWorldInstanceAccess(path:string):boolean{
 return /^pinoria\/worlds\/(?:instances|learners|students)(?:\/|$)/.test(path);
}
