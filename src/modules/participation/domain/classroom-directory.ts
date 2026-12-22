/** PAP-2917. Internal inputs from class-authorized readers only, never a client payload. */
type Identity =
  | { kind: "STUDENT"; studentProfileId: string; personId: string }
  | { kind: "MYTIME"; guestProfileId: string; personId: string }
  | { kind: "LEAD"; memberId: string };

export type ClassroomCandidate = Identity & {
  name: string;
  gender: "MALE" | "FEMALE" | null;
  age: number | null;
};

function normalizedName(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/đ/g, "d").trim().replace(/\s+/gu, " ");
}

function identityKey(row: Identity): string {
  // A lead member need not have a Person. Never infer linkage by name.
  const id = row.kind === "LEAD" ? row.memberId : row.personId;
  if (!id.trim()) throw new Error("Missing classroom identity");
  return (row.kind === "LEAD" ? "member:" : "person:") + id;
}

function sourceId(row: Identity): string {
  switch (row.kind) {
    case "STUDENT": return row.studentProfileId;
    case "MYTIME": return row.guestProfileId;
    case "LEAD": return row.memberId;
  }
}

/** Resolve identities before pagination. Existing roster members stay visible but disabled. */
export function classroomDirectory(
  candidates: readonly ClassroomCandidate[],
  roster: readonly Identity[],
  query: string,
) {
  const term = normalizedName(query);
  if (!term) return [];
  const present = new Set(roster.map(identityKey));
  const matches = new Set<string>();
  const byIdentity = new Map<string, ClassroomCandidate>();
  for (const row of candidates) {
    const key = identityKey(row);
    if (normalizedName(row.name).includes(term)) matches.add(key);
    const current = byIdentity.get(key);
    // Prefer an eligible Student profile over a MyTime alias, independent of read order.
    if (!current || (row.kind === "STUDENT" && current.kind === "MYTIME")
      || (row.kind === current.kind && sourceId(row) < sourceId(current))) {
      byIdentity.set(key, row);
    }
  }
  return Array.from(matches, key => {
    const row = byIdentity.get(key)!;
    return {
      kind: row.kind, id: sourceId(row), name: row.name,
      gender: row.gender, age: row.age, canAdd: !present.has(key),
    };
  }).sort((a, b) => a.name.localeCompare(b.name, "vi")
    || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
}
