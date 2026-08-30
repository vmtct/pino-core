import type { StudentProfileId } from "../../identity/domain/student-profile";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import type { OpenStudioExperienceType } from "../domain/open-studio";
import type { MemberExploreOpportunityReader } from "./member-explore-opportunity-reader";

interface ListingRow {
  listing_id: string;
  experience_type: OpenStudioExperienceType;
  session_id: string;
  local_date: string;
  scheduled_starts_at: string;
  scheduled_ends_at: string;
  path_id: string;
  path_code: string;
  path_display_name: string;
  syllabus_id: string;
  syllabus_title: string;
}

interface ReservationRow extends ListingRow {
  claim_id: string;
  pass_id: string;
  booking_id: string;
  reservation_status: string;
}
export interface MemberOpenStudioExploreItem {
  passId: CanonicalId<"open_studio_pass">;
  listingId: CanonicalId<"open_studio_listing">;
  experienceType: OpenStudioExperienceType;
  session: {
    id: CanonicalId<"session">;
    localDate: string;
    scheduledStartsAt: string;
    scheduledEndsAt: string;
  };
  path: {
    id: CanonicalId<"path_program">;
    code: string;
    displayName: string;
  };
  syllabus: {
    id: CanonicalId<"syllabus">;
    title: string;
  };
}

export interface MemberOpenStudioReservation extends MemberOpenStudioExploreItem {
  claimId: CanonicalId<"open_studio_pass_claim">;
  reservation: { id: CanonicalId<"booking">; type: "BOOKING"; status: string };
  claimStatus: "RESERVED";
}
export class MemberOpenStudioExploreReader {
  constructor(
    private readonly db: D1Database,
    private readonly opportunities: Pick<MemberExploreOpportunityReader, "forStudent">,
  ) {}

  async forStudent(studentProfileId: StudentProfileId, effectiveAt: string): Promise<{
    opportunities: MemberOpenStudioExploreItem[];
    reservations: MemberOpenStudioReservation[];
  }> {
    canonicalInstant(effectiveAt);
    const candidateOpportunities = await this.opportunities.forStudent(studentProfileId, effectiveAt);
    const opportunities = await Promise.all(candidateOpportunities.map(async (candidate) => {
      const row = await this.requiredListing(candidate.listingId);
      return item(row, candidate.passId);
    }));

    const reservations = await this.db.prepare(`
      SELECT c.id AS claim_id,c.open_studio_pass_id AS pass_id,c.open_studio_listing_id AS listing_id,
        c.booking_id,b.status AS reservation_status,l.experience_type,
        s.id AS session_id,s.local_date,s.scheduled_starts_at,s.scheduled_ends_at,
        p.id AS path_id,p.code AS path_code,p.display_name AS path_display_name,
        y.id AS syllabus_id,y.title AS syllabus_title
      FROM open_studio_pass_claims c
      JOIN bookings b ON b.id=c.booking_id
      JOIN open_studio_listings l ON l.id=c.open_studio_listing_id
      JOIN sessions s ON s.id=l.session_id
      JOIN path_programs p ON p.id=s.path_program_id
      JOIN syllabi y ON y.id=l.syllabus_id
      WHERE c.participant_mode='OWNER'
        AND c.student_profile_id=?
        AND c.status='RESERVED'
        AND s.scheduled_ends_at>?
      ORDER BY s.scheduled_starts_at,c.id
    `).bind(studentProfileId, effectiveAt).all<ReservationRow>();

    return {
      opportunities,
      reservations: reservations.results.map((row) => ({
        ...item(row, parseCanonicalId<"open_studio_pass">(row.pass_id)),
        claimId: parseCanonicalId<"open_studio_pass_claim">(row.claim_id),
        reservation: {
          id: parseCanonicalId<"booking">(row.booking_id),
          type: "BOOKING",
          status: row.reservation_status,
        },
        claimStatus: "RESERVED",
      })),
    };
  }

  private async requiredListing(listingId: CanonicalId<"open_studio_listing">): Promise<ListingRow> {
    const row = await this.db.prepare(`
      SELECT l.id AS listing_id,l.experience_type,
        s.id AS session_id,s.local_date,s.scheduled_starts_at,s.scheduled_ends_at,
        p.id AS path_id,p.code AS path_code,p.display_name AS path_display_name,
        y.id AS syllabus_id,y.title AS syllabus_title
      FROM open_studio_listings l
      JOIN sessions s ON s.id=l.session_id
      JOIN path_programs p ON p.id=s.path_program_id
      JOIN syllabi y ON y.id=l.syllabus_id
      WHERE l.id=?
    `).bind(listingId).first<ListingRow>();
    if (!row) throw new DomainError({
      code: ErrorCode.OpenStudioListingInvalid,
      message: "Open Studio opportunity no longer resolves to canonical Listing context",
      category: "conflict",
      httpStatus: 409,
    });
    return row;
  }
}

function item(row: ListingRow, passId: CanonicalId<"open_studio_pass">): MemberOpenStudioExploreItem {
  return {
    passId,
    listingId: parseCanonicalId<"open_studio_listing">(row.listing_id),
    experienceType: row.experience_type,
    session: {
      id: parseCanonicalId<"session">(row.session_id),
      localDate: row.local_date,
      scheduledStartsAt: row.scheduled_starts_at,
      scheduledEndsAt: row.scheduled_ends_at,
    },
    path: {
      id: parseCanonicalId<"path_program">(row.path_id),
      code: row.path_code,
      displayName: row.path_display_name,
    },
    syllabus: {
      id: parseCanonicalId<"syllabus">(row.syllabus_id),
      title: row.syllabus_title,
    },
  };
}

function canonicalInstant(value: string): void {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== value) {
    throw new TypeError("effectiveAt must be a canonical UTC instant");
  }
}
