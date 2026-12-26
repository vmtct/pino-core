import {expect,it} from 'vitest';
import {academyTags} from '../src/modules/global-tags/application/academy-tags';

it('only resolves assigned active definitions and leaves unclassified modules visible',async()=>{
 const results=[{key:'se',id:'self'}];
 const db={prepare:()=>({all:()=>Promise.resolve({results})})} as unknown as D1Database;
 expect((await academyTags(db))('AC-00')).toBeNull();
 results.push({key:'tr',id:'trainer'});
 const resolve=await academyTags(db);
 expect(resolve('AC-00')).toEqual({key:'tr',id:'trainer'});
 expect(resolve('other')).toBeNull();
});
