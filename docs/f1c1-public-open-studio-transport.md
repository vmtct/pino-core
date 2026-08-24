# F1C1 Public Open Studio transport

F1C1 exposes only the default Worker's anonymous Open Studio discovery and Public Acquisition boundary.

| Method | Route | Authority | Result |
| --- | --- | --- | --- |
| `GET` | `/v1/open-studio/listings` | Public, read-only | PUBLISHED Listing collection using the minimized public DTO |
| `GET` | `/v1/open-studio/listings/:listingId` | Public, read-only | PUBLISHED Listing detail; all other lifecycle states are non-visible |
| `POST` | `/v1/open-studio/public-acquisitions` | `PUBLIC_ANONYMOUS` plus canonical Policy/domain admission | Confirmed Public Acquisition Registration |

The Listing DTO is explicit and contains Listing identity and experience type, Session identity/date/times, public Center identity, Path display identity, Syllabus display identity, derived Specialty identity, booking-window phase, and bounded `bookable`. It excludes protected content, Staff/access identity, policy versions, capacity evidence, receipts, Pass internals, and contact or household history.

Anonymous acquisition has no persisted principal ID. Audit uses `actor_type = public_anonymous` and `actor_id = NULL`; nullable Registration Staff actor fields remain `NULL`. The route does not create or resolve a Parent User, Student Profile, Guardian relationship, House Membership, Pass, Claim, Visit, Participation, Attendance, or Diary. `Idempotency-Key` and the shared transport fingerprint convention protect exact replay and reject changed material input.

All Parent authentication, member/Piner APIs, consumer Pass claims or cancellation, and protected media delivery remain unavailable. BO, TOS, and Workforce retain their existing private Access authorization.

Domain-level admission controls cover Listing lifecycle/window, Center-to-GLOBAL Public Acquisition Policy resolution, normalized-contact and per-Session caps, and final dated capacity. Deployment-level bot and rate-limit protection (for example Turnstile, WAF/rate-limiting rules, or equivalent controls) remains a required pre-production operational security decision; F1C1 adds no binding or Cloudflare configuration.
