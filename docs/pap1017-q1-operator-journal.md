# PAP-1017 / PLT-RELEASE — Q1 operator journal review

This offline review is a successor candidate on top of PR2303. It checks a proposed immutable ordered journal, not a durable ledger implementation, signature verifier, provider fence, or executable operator. A/B1/Q1/T1 approvals do not grant any live release authority.

PREPARED → FROZEN → ARMED → PROMOTION_ATTEMPTED → PROMOTED_FROZEN → REOPEN_AUTHORIZED → REOPEN_ATTEMPTED → REOPENED → POST_REOPEN_VERIFIED.

A hard kill after either attempt leaves HOLD until independently reconciled, never retry based on a missing success receipt. A completed promotion is not downstream PASS. Reopen review requires a distinct authorized receipt, explicit forward-only acknowledgement and exact candidate deployment. A terminal review needs actual authenticated smoke, negative ACL and integrity evidence after verified reopen; even then the helper cannot emit downstream PASS or operational authority. Do not treat caller-supplied hash strings as authenticated evidence. Actual trusted append-only journal, provider readback, protected workflow/legacy disjoint dispatch, safe recovery and final predecessor receipt integration remain pending. The separately reviewed Q1 evidence contract remains mandatory; this is only phase consistency, not a replacement. No actual provider operation is included.

Receipt integrity: domain-separated SHA256 of sorted flat known scalar fields excluding receiptHash; every receipt binds window limits. Distinct reopen authorization is mandatory. A correct hash does not authenticate the producer or the latest head: independent trusted readback is still mandatory. No executable authority.

Frozen transition composition: ARMED or PROMOTED_FROZEN alone is insufficient. The same exact window, source, runtime manifest, DB/version/deployment, readback timestamp and journal ordering must also pass full Q1 writer/effect evidence, with a domain-separated content digest matched to independent current readback. No authentication of that readback or actual transition authority is provided. Reopen authorization/attempt and terminal reviews are not handled by this frozen-transition function.
