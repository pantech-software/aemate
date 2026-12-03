/** Status labels and colours for a day of attendance, shared by the dashboard and the history page. */
export const STATUS_LABEL: Record<string, string> = { PRESENT: 'Present', LATE: 'Late', HALF_DAY: 'Half day', EARLY_LEAVE: 'Early leave', ABSENT: 'Absent', INCOMPLETE: 'No punch-out', ON_LEAVE: 'On leave', HOLIDAY: 'Holiday', WEEKLY_OFF: 'Weekly off' };
export const STATUS_TONE: Record<string, string> = { PRESENT: 'tag-good', LATE: 'tag-warn', HALF_DAY: 'tag-warn', EARLY_LEAVE: 'tag-warn', ABSENT: 'tag-bad', INCOMPLETE: 'tag-bad', ON_LEAVE: '', HOLIDAY: 'tag-muted', WEEKLY_OFF: 'tag-muted' };

/** Tag for a row from /employee/attendance/month (status already worked out by the server's attendance rules). */
export function StatusTag({ row, today }: { row: any; today: string }) {
  const working = row.date === today && row.punchIn && !row.punchOut;
  const label = working ? 'Working' : row.status === 'ON_LEAVE' && row.leavePaid === false ? 'Leave (LOP)' : STATUS_LABEL[row.status] ?? row.status;
  return <span className={`tag ${working ? 'tag-warn' : STATUS_TONE[row.status] ?? ''}`}>{label}</span>;
}
