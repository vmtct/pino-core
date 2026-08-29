import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { StudentProfileId } from "../../identity/domain/student-profile";

export interface MemberExploreOpportunity {
  passId: CanonicalId<"open_studio_pass">;
  listingId: CanonicalId<"open_studio_listing">;
  sessionId: CanonicalId<"session">;
  pathProgramId: CanonicalId<"path_program">;
  scheduledStartsAt: string;
}

interface MembershipPort {
  getForStudent(studentId: StudentProfileId): Promise<{ id: CanonicalId<"house_membership"> } | null>;
}
interface PassPort {
  forHouseMembership(id: CanonicalId<"house_membership">, effectiveAt: string): Promise<Array<{
    id: CanonicalId<"open_studio_pass">;
    passClass: "MONTHLY_PATH" | "BRING_A_FRIEND";
    pathProgramId: CanonicalId<"path_program"> | null;
    status: "NOT_YET_EFFECTIVE" | "EFFECTIVE" | "EXPIRED" | "REVOKED";
  }>>;
}
interface ListingPort {
  listPublishedOpenStudioListings(effectiveAt: string): Promise<Array<{
    listing: { id: CanonicalId<"open_studio_listing"> };
    session: {
      id: CanonicalId<"session">;
      scheduledStartsAt: string;
      scheduledEndsAt: string;
    };
    pathProgramId: CanonicalId<"path_program">;
    bookable: boolean;
  }>>;
}
interface EligibilityPort {
  resolveOpenStudioClaimEligibility(input: {
    passId: CanonicalId<"open_studio_pass">;
    listingId: CanonicalId<"open_studio_listing">;
    participantMode: "OWNER";
    effectiveAt: string;
    studentProfileId: StudentProfileId;
  }): Promise<{ eligible: boolean }>;
}

export class MemberExploreOpportunityReader {
  constructor(
    private readonly memberships: MembershipPort,
    private readonly passes: PassPort,
    private readonly listings: ListingPort,
    private readonly eligibility: EligibilityPort,
  ) {}

  async forStudent(studentProfileId: StudentProfileId, effectiveAt: string): Promise<MemberExploreOpportunity[]> {
    canonicalInstant(effectiveAt);
    const membership = await this.memberships.getForStudent(studentProfileId);
    if (!membership) return [];
    const [passes, listings] = await Promise.all([
      this.passes.forHouseMembership(membership.id, effectiveAt),
      this.listings.listPublishedOpenStudioListings(effectiveAt),
    ]);
    const effectivePasses = passes.filter(
      (pass) => pass.passClass === "MONTHLY_PATH" && pass.status === "EFFECTIVE" && pass.pathProgramId,
    );
    const candidates: MemberExploreOpportunity[] = [];
    for (const pass of effectivePasses) {
      for (const listing of listings) {
        if (!listing.bookable || listing.session.scheduledEndsAt <= effectiveAt || listing.pathProgramId !== pass.pathProgramId) continue;
        const decision = await this.eligibility.resolveOpenStudioClaimEligibility({
          passId: pass.id,
          listingId: listing.listing.id,
          participantMode: "OWNER",
          effectiveAt,
          studentProfileId,
        });
        if (!decision.eligible) continue;
        candidates.push({
          passId: pass.id,
          listingId: listing.listing.id,
          sessionId: listing.session.id,
          pathProgramId: listing.pathProgramId,
          scheduledStartsAt: listing.session.scheduledStartsAt,
        });
      }
    }
    const byListing = new Map<string, MemberExploreOpportunity>();
    for (const item of candidates) {
      const current = byListing.get(item.listingId);
      if (!current || item.passId.localeCompare(current.passId) < 0) byListing.set(item.listingId, item);
    }
    return [...byListing.values()].sort(compareExplore);
  }
}

function compareExplore(left: MemberExploreOpportunity, right: MemberExploreOpportunity): number {
  return left.scheduledStartsAt.localeCompare(right.scheduledStartsAt)
    || left.listingId.localeCompare(right.listingId)
    || left.passId.localeCompare(right.passId);
}

function canonicalInstant(value: string): void {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== value) throw new TypeError("effectiveAt must be a canonical UTC instant");
}
