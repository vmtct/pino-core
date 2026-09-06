import type { RequestContext } from "./request-context";
import { DomainError } from "../platform/errors/domain-error";
import { ErrorCode } from "../platform/errors/error-codes";
import type { CanonicalId } from "../platform/ids/canonical-id";
import { PersonIdentityService } from "../modules/identity/application/person-identity-service";
import type { PersonId } from "../modules/identity/domain/person";
import { PinoriaSelfService } from "../modules/pinoria/application/pinoria-self-service";
import { StaffMemberService } from "../modules/workforce/application/staff-member-service";

export class StaffPinoriaIdentityService {
  private readonly people: PersonIdentityService;
  private readonly selfs: PinoriaSelfService;
  private readonly staff: StaffMemberService;

  constructor(private readonly db: D1Database, private readonly clock: () => Date = () => new Date()) {
    this.people = new PersonIdentityService(db, clock);
    this.selfs = new PinoriaSelfService(db, clock);
    this.staff = new StaffMemberService(db);
  }

  async resolveOrCreate(context: RequestContext, staffMemberId: CanonicalId<"staff_member">) {
    await this.requireActiveStaff(staffMemberId);
    const person = await this.people.personForStaff(staffMemberId) ?? await this.people.createAndLinkStaff(context, staffMemberId);
    const pinoriaSelf = await this.selfs.ensureForPerson(context, person.id);
    return { staffMemberId, personId: person.id, pinoriaSelfId: pinoriaSelf.id, characterId: await this.selfs.characterId(pinoriaSelf.id) };
  }

  async linkToExistingPerson(context: RequestContext, staffMemberId: CanonicalId<"staff_member">, personId: PersonId) {
    await this.requireActiveStaff(staffMemberId);
    const person = await this.people.linkStaffToPerson(context, staffMemberId, personId);
    const pinoriaSelf = await this.selfs.ensureForPerson(context, person.id);
    return { staffMemberId, personId: person.id, pinoriaSelfId: pinoriaSelf.id, characterId: await this.selfs.characterId(pinoriaSelf.id) };
  }

  async linkToStudentPerson(context: RequestContext, staffMemberId: CanonicalId<"staff_member">, studentProfileId: CanonicalId<"student_profile">) {
    await this.requireActiveStaff(staffMemberId);
    const studentPerson = await this.people.personForStudent(studentProfileId) ?? await this.people.ensureForStudent(context, studentProfileId);
    return this.linkToExistingPerson(context, staffMemberId, studentPerson.id);
  }

  private async requireActiveStaff(staffMemberId: CanonicalId<"staff_member">): Promise<void> {
    const proof = await this.staff.getAccessProof(staffMemberId);
    if (!proof.active) throw new DomainError({ code: ErrorCode.WorkforceStaffMemberInactive, message: "StaffMember is inactive", category: "forbidden", httpStatus: 403 });
  }
}
