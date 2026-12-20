// Staging-only private mapping. Each request gets exactly one allowed root.
const pilotRoots = new Map([
 ['01a29290-ac79-7b5c-8515-b03336b59b57', '43b8156e-326f-8170-81e8-dc25b5541223'],
 ['01a29290-aa48-7f99-8880-5fec047644df', '43b8156e-326f-8186-bf44-fbfef3f75f11'],
]);
const pilotCenter = '01a2724a-8c36-7c8f-ad95-d9e3521fff6d';

export function editorTarget(config:{center:string;mission:string;root:string}, path:string) {
 const match = /^\/learning\/missions\/([a-f0-9-]{36})\/lesson-source$/.exec(path);
 if (!match || path !== match[0]) return null;
 const mission = match[1];
 const root = pilotRoots.get(mission);
 if (root) return config.center === pilotCenter ? {mission, root} : null;
 return mission === config.mission ? {mission, root:config.root} : null;
}
