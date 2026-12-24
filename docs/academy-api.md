# PAP-3002 · Staff Academy on Staging
The PTS review export is compiled into a versioned Core snapshot with node ops/import-pts.mjs <export> <reviewed SHA256>. Source JSON stays private. Never serve the snapshot to a client. Progress is scoped by Center, authenticated staff member, module and reviewed revision. Old progress stays on its revision. No sign-off or qualification is issued.

Team App Router /api/workforce/[...path] forwards the authenticated TOS principal. Core workforce-transport dispatches training/academy to src/transport/workforce/academy.ts. StaffCenterAssignmentReader checks membership. AccessService verifies workforce.training.view_self and, for POST, workforce.training.progress_self.

GET with centerId returns the catalog. Add code for current slide, saved answers, remaining time or result. POST requires centerId, code, version, rev and Idempotency-Key. Actions include begin, next, practice (choice), start, answer (examId, index, choice), submit (examId), feedback (slideId, text). Revision conflict returns 409. No bulk actions or remote publish. Feedback uses a separate idempotent receipt and never changes progress. There is no Notion dependency.

BO GET workforce/training/academy/feedback uses BO surface and workforce.training.view at centerId. The Team BO training handler forwards academy/feedback to workforce-training-transport. Pagination uses offset with 100 records per page. BO exports pino.academy.feedback.v1 JSON; PTS imports by Center and request id. No staff identifier in the exported schema.
