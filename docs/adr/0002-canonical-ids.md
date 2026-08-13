# ADR 0002: Canonical identifiers

Status: accepted

Canonical identifiers are standard lowercase UUIDv7 strings without entity prefixes. They are generated using cryptographically secure randomness and are never derived from external or personal identifiers. TypeScript branded types provide compile-time distinctions without changing the wire representation.

