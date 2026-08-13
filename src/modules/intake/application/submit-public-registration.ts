import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import type { AuditRepository } from "../../../platform/audit/audit-repository";
import { createCanonicalId } from "../../../platform/ids/canonical-id";
import type { AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { normalizeEmail, normalizeVietnamesePhone } from "../../shared/contact-identifiers";
import { requireDate, requireText } from "../../shared/validation";
import type { PublicRegistration } from "../domain/public-registration";
import type { PublicRegistrationRepository } from "../infrastructure/d1/public-registration-repository";

export interface SubmitPublicRegistrationInput {
  contactName: string;
  contactPhone?: string;
  contactEmail?: string;
  childName: string;
  childDateOfBirth?: string;
}

export class SubmitPublicRegistration {
  constructor(
    private readonly registrations: PublicRegistrationRepository,
    private readonly audits: AuditRepository,
    private readonly writer: AtomicWriter,
  ) {}

  async execute(input: SubmitPublicRegistrationInput, context: RequestContext): Promise<PublicRegistration> {
    const submittedAt = new Date().toISOString();
    const registration: PublicRegistration = {
      id: createCanonicalId<"public_registration">(),
      contactName: requireText(input.contactName, "contactName"),
      contactPhone: input.contactPhone?.trim() || null,
      contactPhoneNormalized: input.contactPhone ? normalizeVietnamesePhone(input.contactPhone) : null,
      contactEmail: input.contactEmail?.trim() || null,
      contactEmailNormalized: input.contactEmail ? normalizeEmail(input.contactEmail) : null,
      childName: requireText(input.childName, "childName"),
      childDateOfBirth: input.childDateOfBirth ? requireDate(input.childDateOfBirth, "childDateOfBirth") : null,
      status: "submitted",
      submittedAt,
      promotedAt: null,
    };
    const audit = createAuditEvent(
      context,
      "intake.public_registration_submitted",
      "public_registration",
      registration.id,
      { sourceChannel: "open_studio_public" },
      { type: "public", id: null },
      submittedAt,
    );
    await this.writer.commit([
      this.registrations.prepareInsert(registration),
      this.audits.prepareAppend(audit),
    ]);
    return registration;
  }
}
