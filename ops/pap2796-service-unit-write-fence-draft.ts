// PAP-2796 MIG-TBD. Local rehearsal only, not an applied migration.
// Admit only after every production-path general Subscription writer is retired
// and the exact compatible Core/Team supplier and CRM writer handoff are verified.
// Preserve the table, rows, indexes, existing immutability guards and inbound FKs.
export const serviceUnitWriteFenceDraft =
  "CREATE TRIGGER service_unit_retired_insert_guard BEFORE INSERT ON service_unit_movements BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_SERVICE_UNIT_WRITES_RETIRED'); END;";
// Local rollback rehearsal only. Real rollback requires coordinated compatible
// suppliers, controlled writer admission and explicit migration approval.
export const serviceUnitWriteFenceRollbackDraft = "DROP TRIGGER service_unit_retired_insert_guard;";
