import { describe, expect, it } from 'vitest';
import { assertMissionVersion, MissionDefinitionError, normalizeMissionDefinition } from '../src/modules/learning-mission/domain/mission-definition';

const valid = () => ({ code:'  m-001 ',name:'  Color & Form  ',level:2,status:'ACTIVE' as const,plsValue:25,paperSize:'A4' as const });

describe('PAP-723 Mission Catalog local contract', () => {
  it('normalizes code and content, without auto-granting PLS', () => {
    const result=normalizeMissionDefinition(valid());
    expect(result).toMatchObject({code:'M-001',name:'Color & Form',level:2,plsValue:25,paperSize:'A4',reconciliation:'READY'});
  });
  it('permits unresolved Path and prerequisite with pending diagnostics', () => {
    const result=normalizeMissionDefinition({...valid(),pathProgramId:'missing-path',prerequisiteCodeSnapshot:'M-099'});
    expect(result.reconciliation).toBe('PENDING');
    expect(result.diagnostics).toEqual(['PATH_UNRESOLVED','PREREQUISITE_UNRESOLVED']);
  });
  it('reports self-prerequisite suspicion without blocking locally valid Mission', () => {
    const result=normalizeMissionDefinition({...valid(),prerequisiteCodeSnapshot:'m-001'});
    expect(result.diagnostics).toContain('SELF_PREREQUISITE_SUSPECTED');
  });
  it.each([
    [{...valid(),level:0},'MISSION_LEVEL_INVALID'],
    [{...valid(),level:6},'MISSION_LEVEL_INVALID'],
    [{...valid(),plsValue:-1},'MISSION_PLS_INVALID'],
    [{...valid(),plsValue:1.5},'MISSION_PLS_INVALID'],
    [{...valid(),paperSize:'LETTER' as 'A4'},'MISSION_PAPER_SIZE_INVALID'],
    [{...valid(),name:' '},'MISSION_NAME_INVALID'],
    [{...valid(),code:'x'},'MISSION_CODE_INVALID'],
  ])('rejects invalid local record %#', (input,code) => {
    expect(()=>normalizeMissionDefinition(input)).toThrowError(new MissionDefinitionError(code));
  });
  it('requires optimistic version', () => {
    expect(()=>assertMissionVersion(2,2)).not.toThrow();
    expect(()=>assertMissionVersion(2,3)).toThrowError(new MissionDefinitionError('MISSION_VERSION_CONFLICT'));
  });
});
