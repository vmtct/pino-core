# ADR 0004: Environment isolation

Status: accepted

Development, staging, and production each receive a separate physical D1 database and Worker. Local development uses simulated D1 state. No environment shares data or schema state with another.

