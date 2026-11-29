# PAP-2437 Person VIEW eligibility (PLT-ACCESS)

PAP-1523 Founder Person Impersonation V1, Gate1B #58264 and Founder decision B #60051/#60052. This is an unmounted M2.1 candidate under the registered tos-access-control feature, not a new authentication service or a runtime release. Existing legacy Staff VIEW/ACT is untouched.

- F1: explicit Person and actor IDs; existing identity, Access, Center and Workforce owners remain canonical. PINER uses an exact program and Student context, not arbitrary Person or Center IDs inferred from phone/name.
- F2: verified active Founder plus support permission, separate non-Founder target. Every provider call must use fresh server-owned authority. Account ACTIVE/actor link by itself is insufficient. A missing provider denies; Piner adapter is limited to existing private published Portfolio subject ownership, current active account, exact active Student/Parent or canonical Guest linkage, and current Guardian/same-Person Student scope. No new normal member authentication. Login readiness, credentials and ordinary subject sessions are not eligibility requirements.
- F3: re-evaluate canonical account, link, active actor, grant and domain entitlement at current time; next M2.2 implements step-up, absolute expiry and revocation.
- F4: no mutation, token or route in this slice. Team adapter checks one concrete read capability for each surface (TOS self profile and BO Center Staff directory), not arbitrary feature reads. Exact readScope is part of the eligible result and must be bound to the session. Explicit Center grant, active Center and current Staff linkage; future read handlers must independently enforce exact feature scope and deny export, writes and sensitive operations, including nominal GET.
- F5: no audit event is emitted for this unmounted preflight; session control-plane start/end, access provenance and bounded read audit belong to M2.2/M2.3. No credentials or data projection returned.
- F6: login readiness separation and canonical eligibility are invariants, not editable role policy. Existing grants remain operational decisions.
- F7: missing/ambiguous/mismatched proof fails closed. Piner candidate returns an exact PORTFOLIO read scope only. The future protected read transport must revalidate the support session and use the existing published Post/media reader; no subject bearer or generic Piner principal. Unsupported contexts must remain unavailable.

This slice is not G3/G4, runtime session admission or Founder Gate2.
