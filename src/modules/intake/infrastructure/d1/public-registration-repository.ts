import { parseCanonicalId } from "../../../../platform/ids/canonical-id";
import type { SqlExecutor } from "../../../../platform/persistence/sql-executor";
import type { PublicRegistration } from "../../domain/public-registration";

interface RegistrationRow {
  id: string;
  contact_name: string;
  contact_phone: string | null;
  contact_phone_normalized: string | null;
  contact_email: string | null;
  contact_email_normalized: string | null;
  child_name: string;
  child_date_of_birth: string | null;
  status: "submitted" | "promoted";
  submitted_at: string;
  promoted_at: string | null;
}

export class PublicRegistrationRepository {
  constructor(readonly executor: SqlExecutor) {}

  prepareInsert(registration: PublicRegistration): D1PreparedStatement {
    return this.executor.prepare(`
      INSERT INTO lead_public_registrations (
        id, contact_name, contact_phone, contact_phone_normalized,
        contact_email, contact_email_normalized, child_name,
        child_date_of_birth, submitted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      registration.id,
      registration.contactName,
      registration.contactPhone,
      registration.contactPhoneNormalized,
      registration.contactEmail,
      registration.contactEmailNormalized,
      registration.childName,
      registration.childDateOfBirth,
      registration.submittedAt,
    );
  }

  async get(id: string): Promise<PublicRegistration | null> {
    const row = await this.executor.prepare(`
      SELECT id, contact_name, contact_phone, contact_phone_normalized,
             contact_email, contact_email_normalized, child_name,
             child_date_of_birth, status, submitted_at, promoted_at
      FROM lead_public_registrations WHERE id = ?
    `).bind(id).first<RegistrationRow>();
    return row === null ? null : {
      id: parseCanonicalId<"public_registration">(row.id),
      contactName: row.contact_name,
      contactPhone: row.contact_phone,
      contactPhoneNormalized: row.contact_phone_normalized,
      contactEmail: row.contact_email,
      contactEmailNormalized: row.contact_email_normalized,
      childName: row.child_name,
      childDateOfBirth: row.child_date_of_birth,
      status: row.status,
      submittedAt: row.submitted_at,
      promotedAt: row.promoted_at,
    };
  }
}

