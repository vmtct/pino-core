import {defineConfig} from 'vitest/config';
export default defineConfig({test:{environment:'node',pool:'forks',include:['test/learning-mission*.test.ts','test/learning-classroom-diary-transition.test.ts']}});
