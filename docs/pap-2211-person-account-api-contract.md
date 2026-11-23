# PAP-2211 Person Accounts Core API

Epic **PAP-1832 · PNR-IDENTITY**; feature **PAP-2211 · Person-linked Piner User**.
Core contract tasks: **PAP-2271 · Core Person Accounts read model and eligibility API** and **PAP-2272 · Person account activation + legacy Parent PIN compatibility boundary**.

All endpoints require an authenticated BO principal and an explicit selected Center in the authorized request context. The selected Center is not accepted as a query/body override. The Core service applies BO surface authorization, Center scope and actor-read grants before search/count. Founder Center authority uses the existing Founder authorization path.

## Resource model

- One lifecycle Account row belongs to one canonical Person, independent of how many Student, Parent, Guest or Staff links that Person has.
- Account list/detail return only persisted Account rows. The Person picker includes eligible actor-linked Persons without an Account.
- Student, Parent and Guest links can qualify for account creation when their current relation is in the selected active Center. Staff-only and unlinked Persons cannot create a Piner Account.
- Account status becomes `ACTIVE` immediately after a successful Create Account. This says nothing by itself about verified mobile, credential, session or actor authorization.
- Create Account does not issue a PIN, create a credential/session, or grant actor access. Parent PIN issuance/reset remains on PAP-1832's existing authorized flow and `parent_user_id` compatibility bridge.
- The full mobile value is never returned by these endpoints. Picker search may match Person name or the last four digits only.
- Age is shown only when Person DOB precision is `FULL_DATE`; partial/unknown DOB yields `null` and label dash.
- Audit time comes from the persisted Account row. Actor display names resolve only through an explicit Staff → Person link; where that verified projection is absent, `createdBy` / `updatedBy` is `null` (render as `—`). Actor user IDs remain available as provenance IDs.

## BO Person Accounts list

```http
GET /identity/person-accounts?limit=25&search=8299
```

Optional query keys: `limit` (1–50; default 25), `afterPersonId` (stable Person ID cursor), and `search` (up to 120 chars; canonical name or exact four-digit mobile suffix). Repeated or unknown keys are rejected.

```json
{
  "data": {
    "items": [{
      "personId": "018f0f9a-1234-7abc-8def-123456789001",
      "personVersion": 1,
      "fullName": "Nguyễn An",
      "displayName": "Nguyễn An",
      "age": 8,
      "mobileLastFour": "8299",
      "label": "Nguyễn An - 8t - 8299",
      "roles": ["Student", "Parent"],
      "roleEligibility": "ELIGIBLE_ACTOR_LINK",
      "account": {
        "status": "ACTIVE",
        "createdAt": "2026-11-22T06:00:00.000Z",
        "createdByUserId": "018f0f9a-1234-7abc-8def-123456789010",
        "createdBy": null,
        "updatedAt": "2026-11-22T06:00:00.000Z",
        "updatedByUserId": "018f0f9a-1234-7abc-8def-123456789010",
        "updatedBy": null,
        "version": 1,
        "createdCenterId": "018f0f9a-1234-7abc-8def-123456789020"
      },
      "loginReadiness": {
        "mobileVerified": false,
        "credentialReady": false,
        "ready": false
      }
    }],
    "nextPersonId": null,
    "scopeCenterId": "018f0f9a-1234-7abc-8def-123456789020"
  }
}
```

The lifecycle list omits eligible Persons without an Account. Those Persons remain available through the picker below.

## Person picker / eligibility projection

```http
GET /identity/afterschool-users/person-options?limit=25&search=8299
```

This existing scoped route now reads canonical Person demographics and explicit Student, Parent, Guest and Staff links. Role grants are applied server-side before paging; `STAFF_ONLY` can be displayed as context but is not account-creation eligibility.

```json
{
  "data": {
    "items": [{
      "personId": "018f0f9a-1234-7abc-8def-123456789001",
      "personVersion": 1,
      "fullName": "Nguyễn An",
      "displayName": "Nguyễn An",
      "age": 8,
      "mobileLastFour": "8299",
      "label": "Nguyễn An - 8t - 8299",
      "roles": ["Student"],
      "roleEligibility": "ELIGIBLE_ACTOR_LINK"
    }],
    "nextPersonId": null,
    "scopeCenterId": "018f0f9a-1234-7abc-8def-123456789020"
  }
}
```

Role union is deduplicated by Person. Search does not accept or reveal a full phone number. Current eligibility is rechecked on the Create command and again by the D1 insert guard.

## Account detail

```http
GET /identity/person-accounts/{personId}
```

Returns the same Person/role/account/readiness projection as a list row, scoped to an eligible current Person in the selected Center. Missing, ineligible or cross-Center Persons return opaque `404`.

## Create Account

```http
POST /identity/person-accounts/{personId}
Idempotency-Key: <unique request key>
Content-Type: application/json

{ "expectedPersonVersion": 1 }
```

The only accepted body field is `expectedPersonVersion`. The Person ID is the command subject; Student/Parent/Guest/Staff actor IDs are rejected by route shape. The command checks the current Person version, Center eligibility, per-Person uniqueness and idempotency, then atomically writes the ACTIVE lifecycle row, audit event and command receipt.

```json
{
  "data": {
    "personId": "018f0f9a-1234-7abc-8def-123456789001",
    "status": "ACTIVE",
    "createdAt": "2026-11-22T06:00:00.000Z",
    "createdByUserId": "018f0f9a-1234-7abc-8def-123456789010",
    "createdBy": null,
    "updatedAt": "2026-11-22T06:00:00.000Z",
    "updatedByUserId": "018f0f9a-1234-7abc-8def-123456789010",
    "updatedBy": null,
    "version": 1,
    "createdCenterId": "018f0f9a-1234-7abc-8def-123456789020"
  }
}
```

Same idempotency key and same canonical request returns the saved data payload; the transport requestId is newly generated for each HTTP call. Reusing that key with different input is a conflict. Creating another Account for the same Person with a different key returns the existing Account with a stable command receipt and no second audit event. A stale Person version is a conflict; no activation-pending state is created. Person.mobile uniqueness collisions are 409 on the Person mobile-write contract in PAP-2270, not on this create command.

## Errors

| HTTP | Meaning |
| --- | --- |
| 400 | Invalid body, query, ID, or page size |
| 401 | Missing or unverified BO principal |
| 403 | BO surface, selected Center, or feature permission denied |
| 404 | Person or active selected Center is unavailable in this scope |
| 409 | Stale Person version or idempotency-key mismatch |
| 422 | Person has no current eligible Student, Parent, or Guest link in the selected Center |
| 503 | Core persistence unavailable |

This is an M2 Core request/response contract. It does not represent a deployed endpoint, authenticated Staging acceptance, technical G4, Founder Gate2 approval or Production authorization.
