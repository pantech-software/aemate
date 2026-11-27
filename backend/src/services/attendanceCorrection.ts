export type AttendanceStatus = 'PRESENT' | 'ABSENT' | 'LATE' | 'EARLY_LEAVE' | 'HALF_DAY' | 'ON_LEAVE' | 'INCOMPLETE';

export type AttendanceCorrectionInput = {
  date?: string;
  punchInAt?: string | null;
  punchOutAt?: string | null;
  status?: AttendanceStatus;
};

type AttendanceLike = {
  date: string;
  punchIn?: Record<string, unknown> | null;
  punchOut?: Record<string, unknown> | null;
  status?: AttendanceStatus;
};

function correctedPunch(current: Record<string, unknown> | null | undefined, value: string | null | undefined, actor: string, adjustedAt: Date) {
  if (value === undefined) return current ?? undefined;
  if (value === null) return undefined;
  return {
    ...(current ?? {}),
    timestamp: new Date(value),
    manuallyAdjusted: true,
    verificationMode: 'MANUAL_SUPER_ADMIN',
    adjustedBy: actor,
    adjustedAt
  };
}

export function buildAttendanceCorrection(current: AttendanceLike | null, input: AttendanceCorrectionInput, actor: string, adjustedAt = new Date()) {
  const punchIn = correctedPunch(current?.punchIn, input.punchInAt, actor, adjustedAt);
  const punchOut = correctedPunch(current?.punchOut, input.punchOutAt, actor, adjustedAt);
  const punchInTime = punchIn?.timestamp ? new Date(punchIn.timestamp as string | Date).getTime() : undefined;
  const punchOutTime = punchOut?.timestamp ? new Date(punchOut.timestamp as string | Date).getTime() : undefined;

  if (punchOutTime !== undefined && punchInTime === undefined) throw Object.assign(new Error('Punch-out requires a punch-in time'), { status: 400 });
  if (punchInTime !== undefined && punchOutTime !== undefined && punchOutTime <= punchInTime) throw Object.assign(new Error('Punch-out must be after punch-in'), { status: 400 });
  if (punchInTime !== undefined && punchOutTime !== undefined && punchOutTime - punchInTime > 24 * 60 * 60 * 1000) throw Object.assign(new Error('A corrected shift cannot exceed 24 hours'), { status: 400 });

  const totalWorkingMinutes = punchInTime !== undefined && punchOutTime !== undefined
    ? Math.round((punchOutTime - punchInTime) / 60000)
    : undefined;
  const status = input.status ?? (punchIn ? (punchOut ? 'PRESENT' : 'INCOMPLETE') : 'ABSENT');

  return {
    date: input.date ?? current?.date,
    punchIn,
    punchOut,
    totalWorkingMinutes,
    status,
    statusOverridden: input.status !== undefined,
    manuallyAdjusted: true,
    lastAdjustedBy: actor,
    lastAdjustedAt: adjustedAt
  };
}
