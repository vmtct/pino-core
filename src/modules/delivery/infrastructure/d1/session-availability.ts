export const EFFECTIVE_CAPACITY_SQL = "COALESCE(s.capacity_override,rc.default_capacity,s.capacity)";

export function allocatedSeatsSql(nowExpression: string): string {
  return `COALESCE((SELECT SUM(h.quantity) FROM capacity_holds h WHERE h.session_id=s.id AND (h.status='confirmed' OR (h.status='active' AND unixepoch(h.expires_at)>unixepoch(${nowExpression})))),0)`;
}

export interface SessionAvailability {
  capacity: number;
  remainingSeats: number;
  isFull: boolean;
}

export function mapAvailability(capacity: number, allocated: number): SessionAvailability {
  const remainingSeats = Math.max(0, capacity - allocated);
  return { capacity, remainingSeats, isFull: remainingSeats === 0 };
}
