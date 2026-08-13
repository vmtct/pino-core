# ADR 0003: D1 transaction boundary

Status: accepted

D1 `batch()` is the atomic write boundary. Application use cases prepare a finite ordered statement set and commit it once, including the corresponding audit event. The foundation does not pretend that D1 offers a generic interactive transaction callback.

Conditional SQL, constraints, and optimistic concurrency should handle future read-modify-write cases. Requirements that need interactive serialization must trigger an architecture review rather than leaking D1 details into domain modules.

