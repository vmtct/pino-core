export type StaffPinCredentialStateCompat = "ROTATION_REQUIRED" | "ACTIVE";

export async function staffPinRotationSchemaAvailable(db: D1Database): Promise<boolean> {
  const row = await db.prepare(`
    SELECT sql FROM sqlite_master
    WHERE type='table' AND name='access_staff_pin_credentials'
  `).first<{ sql: string | null }>();
  return typeof row?.sql === "string" && /\bcredential_state\b/i.test(row.sql);
}

export async function readStaffPinCredentialStateCompat(
  db: D1Database,
  userId: string,
): Promise<StaffPinCredentialStateCompat | null> {
  if (await staffPinRotationSchemaAvailable(db)) {
    const row = await db.prepare(`SELECT credential_state credentialState FROM access_staff_pin_credentials WHERE user_id=?`)
      .bind(userId).first<{ credentialState: StaffPinCredentialStateCompat }>();
    return row?.credentialState ?? null;
  }
  const legacy = await db.prepare(`SELECT user_id FROM access_staff_pin_credentials WHERE user_id=?`)
    .bind(userId).first<{ user_id: string }>();
  return legacy ? "ACTIVE" : null;
}
