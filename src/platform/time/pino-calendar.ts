export const PINO_TIME_ZONE = "Asia/Ho_Chi_Minh";

export function pinoLocalDate(instant: string | Date): string {
  const value = instant instanceof Date ? instant : new Date(instant);
  if (Number.isNaN(value.valueOf())) throw new TypeError("A valid instant is required");
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: PINO_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(value);
  const part = (type: Intl.DateTimeFormatPartTypes): string => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function pinoWeekStartsOn(instant: string | Date): string {
  const local = pinoLocalDate(instant);
  const date = new Date(`${local}T00:00:00Z`);
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - daysSinceMonday);
  return date.toISOString().slice(0, 10);
}

export function addLocalDays(localDate: string, days: number): string {
  const date = new Date(`${localDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function pinoWeekUtcBounds(weekStartsOn: string): { startsAt: string; endsAt: string } {
  return {
    startsAt: new Date(`${weekStartsOn}T00:00:00+07:00`).toISOString(),
    endsAt: new Date(`${addLocalDays(weekStartsOn, 7)}T00:00:00+07:00`).toISOString(),
  };
}
