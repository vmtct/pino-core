// Staging-only private mapping. Each request gets exactly one allowed root.
const pilotRoots = new Map([
 ['01a29290-ac79-7b5c-8515-b03336b59b57', '43b8156e-326f-8170-81e8-dc25b5541223'],
 ['01a29290-aa48-7f99-8880-5fec047644df', '43b8156e-326f-8186-bf44-fbfef3f75f11'],
]);
const pilotCenter = '01a2724a-8c36-7c8f-ad95-d9e3521fff6d';

export function editorTarget(config:{center:string;mission:string;root:string}, path:string) {
 const match = /^\/learning\/missions\/([a-f0-9-]{36})\/lesson-source$/.exec(path);
 if (!match || path !== match[0]) return null;
 const mission = match[1]!;
 const root = pilotRoots.get(mission);
 if (root) return config.center === pilotCenter ? {mission, root} : null;
 return mission === config.mission ? {mission, root:config.root} : null;
}

// Select a single root before the native assignment, roster and ACL checks.
// A matching URL never constitutes authority to read the lesson.
export function readerTarget(config:{center:string;mission:string;root:string;assignment:string},url:URL) {
 const match = /^\/learning\/mission-assignments\/([a-f0-9-]{36})\/lesson-plan(?:\/media\/[a-f0-9-]{36})?$/.exec(url.pathname);
 if (!match) return null;
 const assignment = match[1]!;
 if (assignment === config.assignment) return config;
 const mission = url.searchParams.get('missionId') ?? '';
 const root = pilotRoots.get(mission);
 const cls = '01a27766-520e-76e7-8652-a3bba4d3de07';
 const date = '2026-12-15';
 if (!root || config.center !== pilotCenter || config.assignment !== '01a27886-4c5d-7df2-9585-11cdfbc6d930' ||
     !/^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(assignment)) return null;
 const scope = {centerId:pilotCenter,studentId:'01a277a6-91f7-76ff-ba63-c6f6830a6a59',
  runningClassId:cls,localDate:date,teachingContextKey:cls+':'+date,missionId:mission};
 if (url.searchParams.size!==6 || !Object.entries(scope).every(([k,v])=>url.searchParams.getAll(k).length===1 && url.searchParams.get(k)===v)) return null;
 return {mission,root,assignment};
}
