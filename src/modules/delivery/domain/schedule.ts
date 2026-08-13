import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";

export const PINO_TIMEZONE = "Asia/Ho_Chi_Minh" as const;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export function validateLocalSchedule(startLocalTime: string, endLocalTime: string, capacity: number): void {
  if (!TIME_PATTERN.test(startLocalTime) || !TIME_PATTERN.test(endLocalTime) || endLocalTime <= startLocalTime || !Number.isInteger(capacity) || capacity <= 0) {
    throw scheduleError();
  }
}

export function resolvePinoOccurrence(localDate: string, startLocalTime: string, endLocalTime: string): { startsAt: string; endsAt: string; weekday: number } {
  if (!DATE_PATTERN.test(localDate)) throw scheduleError();
  validateLocalSchedule(startLocalTime, endLocalTime, 1);
  const date = new Date(`${localDate}T00:00:00.000Z`);
  if (Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== localDate) throw scheduleError();
  return {
    startsAt: new Date(`${localDate}T${startLocalTime}:00+07:00`).toISOString(),
    endsAt: new Date(`${localDate}T${endLocalTime}:00+07:00`).toISOString(),
    weekday: date.getUTCDay(),
  };
}

function scheduleError(): DomainError {
  return new DomainError({ code: ErrorCode.RunningClassInvalidSchedule, message: "The local schedule is invalid", category: "validation", httpStatus: 400 });
}
