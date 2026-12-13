import {it} from 'vitest';
import {rehearseStaffMissionAdmission} from './pap2425-staff-mission-admission-rehearsal';
it('clean migrated D1: PERSON activation then actual Staff registration, award/reversal and replay',()=>rehearseStaffMissionAdmission(true),30000);
