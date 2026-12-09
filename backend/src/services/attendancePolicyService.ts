import { AttendanceStatus } from '@prisma/client';

export interface PolicyScheduleInput {
  workStartTime: string; // HH:mm
  workEndTime: string; // HH:mm
  gracePeriodMinutes: number;
  lateThresholdMinutes: number;
  earlyDepartureMinutes: number;
  halfDayThresholdMinutes: number;
  timezone: string;
}

/**
 * Formats a Date into YYYY-MM-DD in the given IANA timezone.
 */
export function formatDateInTimezone(date: Date, timezone = 'UTC'): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);

    const year = parts.find((p) => p.type === 'year')?.value;
    const month = parts.find((p) => p.type === 'month')?.value;
    const day = parts.find((p) => p.type === 'day')?.value;
    if (year && month && day) {
      return `${year}-${month}-${day}`;
    }
  } catch {
    // Fallback to UTC if an invalid timezone string was stored
  }
  return date.toISOString().slice(0, 10);
}

export function getMinutesSinceMidnightInTimezone(date: Date, timezone = 'UTC'): number {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(date);

    const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
    const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
    return (hour === 24 ? 0 : hour) * 60 + minute;
  } catch {
    return date.getUTCHours() * 60 + date.getUTCMinutes();
  }
}

export function parseTimeToMinutes(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr ?? 9);
  const m = Number(mStr ?? 0);
  return h * 60 + m;
}

export function evaluateCheckInStatus(
  checkInTime: Date,
  policy: PolicyScheduleInput,
): { status: AttendanceStatus; lateMinutes: number } {
  const checkInMinutes = getMinutesSinceMidnightInTimezone(checkInTime, policy.timezone);
  const startMinutes = parseTimeToMinutes(policy.workStartTime);
  const diff = checkInMinutes - startMinutes;

  if (diff <= policy.gracePeriodMinutes) {
    return { status: AttendanceStatus.PRESENT, lateMinutes: 0 };
  }

  return {
    status: diff >= policy.lateThresholdMinutes ? AttendanceStatus.LATE : AttendanceStatus.PRESENT,
    lateMinutes: diff,
  };
}

export function evaluateCheckOutMetrics(
  checkInTime: Date,
  checkOutTime: Date,
  currentStatus: AttendanceStatus,
  policy: PolicyScheduleInput,
): {
  workDurationMinutes: number;
  earlyDepartureMinutes: number;
  status: AttendanceStatus;
} {
  const workDurationMinutes = Math.max(
    0,
    Math.round((checkOutTime.getTime() - checkInTime.getTime()) / 60_000),
  );
  const checkOutMinutes = getMinutesSinceMidnightInTimezone(checkOutTime, policy.timezone);
  const endMinutes = parseTimeToMinutes(policy.workEndTime);
  const earlyDiff = endMinutes - checkOutMinutes;
  const earlyDepartureMinutes = earlyDiff > policy.earlyDepartureMinutes ? earlyDiff : 0;

  let status = currentStatus;
  if (
    workDurationMinutes < policy.halfDayThresholdMinutes &&
    currentStatus !== AttendanceStatus.EXCUSED &&
    currentStatus !== AttendanceStatus.ON_LEAVE
  ) {
    status = AttendanceStatus.HALF_DAY;
  }

  return {
    workDurationMinutes,
    earlyDepartureMinutes,
    status,
  };
}
