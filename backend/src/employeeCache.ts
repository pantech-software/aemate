/**
 * Short-lived memory of each employee's own record, for the read-only employee pages (home, history, leave,
 * holidays, announcements). Saves a database trip on nearly every request an employee makes.
 *
 * Any change to an employee through the app clears it at once (see the hooks in models.ts); a change made
 * outside the app is picked up within TTL_MS. Changes (punches, leave requests) always read the database.
 */
const TTL_MS = process.env.NODE_ENV === 'test' ? 0 : 30_000;
const MAX_ENTRIES = 2_000;

const entries = new Map<string, { record: any; until: number }>();
let generation = 0;

export async function rememberedEmployee<T>(employeeId: string, load: () => Promise<T>): Promise<T> {
  const entry = entries.get(employeeId);
  if (entry && entry.until > Date.now()) return entry.record as T;
  const lookedUpAt = generation;
  const record = await load();
  // Not remembered if any employee changed while it was being read.
  if (TTL_MS > 0 && lookedUpAt === generation) {
    if (entries.size >= MAX_ENTRIES) entries.delete(entries.keys().next().value as string);
    entries.set(employeeId, { record, until: Date.now() + TTL_MS });
  }
  return record;
}

/** Forget every remembered employee (called whenever any employee record changes). */
export function clearEmployeeCache() { generation++; entries.clear(); }
