export interface RosterIdentity {
  student_profile_id: string;
  gender: string | null;
  birth_year: number | null;
  birth_month: number | null;
  birth_day: number | null;
}

export type RosterDetails = { age: number | null; gender: "MALE" | "FEMALE" | null };

export function rosterDetails(row: RosterIdentity, date: string): RosterDetails {
  const [year, month, day] = date.split("-").map(Number);
  const { birth_year: y, birth_month: m, birth_day: d } = row;
  // A partial birthday only determines exact age outside its uncertain interval.
  const age = y && m && (month !== m || d)
    ? year! - y - Number(month! < m || (month === m && day! < (d ?? 1)))
    : null;
  return {
    age: age !== null && age >= 0 ? age : null,
    gender: row.gender === "MALE" || row.gender === "FEMALE" ? row.gender : null,
  };
}
