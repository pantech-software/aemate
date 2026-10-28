import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { connectDatabase } from '../db.js';
import { Employee, EodReport } from '../models.js';

type ChatMessage = { timestamp: Date; sender: string; content: string; sourceMessageId: string };
type EmployeeRow = { employeeId: string; name: string };
type Candidate = ChatMessage & { reportDate: string | null; explicitDate: boolean; reason?: string };

const START = /^\[(\d{1,2})\/(\d{1,2})\/(\d{2,4}),\s+(\d{1,2}):(\d{2}):(\d{2})\]\s+(.*?):\s?(.*)$/;
const SYSTEM_SENDERS = new Set(['EOD REPORT', 'SYSTEM']);
const REPORT_WORDS = /\b(eod\s*report|work\s*report|report\s*for\s*today|applications?\s*(done|today|received)|agents?\s*reached|proposals?\s*sent|payment\s*(done|received|followup)|application\s*(sheet|portal)|followed\s*up|pendency|sop|mock\s*interview|partner\s*(onboard|meet|reached)|updated\s+the\s+(portal|sheet)|date\s*:\s*)\b/i;
const DATE_PATTERNS = [
  /\b(\d{1,2})[\.\/-](\d{1,2})[\.\/-](\d{4})\b/g,
  /\b(\d{1,2})[\.\/-](\d{1,2})[\.\/-](\d{2})\b/g,
  /\b(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})\b/g
];

function normalize(value: string) {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ').replace(/\b(ae|global|group|abroad|eduversity|bd|sir|madam)\b/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

function parseTimestamp(month: string, day: string, year: string, hour: string, minute: string, second: string) {
  const fullYear = year.length === 2 ? 2000 + Number(year) : Number(year);
  // This export is in M/D/YY format (for example [10/26/26] and report text dated 26/10/2026).
  return new Date(fullYear, Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second));
}

function readChat(file: string) {
  if (file.toLowerCase().endsWith('.zip')) return execFileSync('tar', ['-xOf', file, '_chat.txt'], { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
  return fs.readFileSync(file, 'utf8');
}

function parseMessages(text: string): ChatMessage[] {
  const messages: ChatMessage[] = [];
  let current: ChatMessage | undefined;
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const match = line.match(START);
    if (match) {
      if (current) messages.push(current);
      const [, month, day, year, hour, minute, second, sender, firstLine] = match;
      const timestamp = parseTimestamp(month, day, year, hour, minute, second);
      current = { timestamp, sender: sender.trim(), content: firstLine.trim(), sourceMessageId: '' };
    } else if (current && line.trim()) {
      current.content += `\n${line}`;
    }
  }
  if (current) messages.push(current);
  return messages.map(message => ({ ...message, sourceMessageId: crypto.createHash('sha256').update(`${message.timestamp.toISOString()}\n${message.sender}\n${message.content}`).digest('hex') }));
}

function dateOnly(date: Date) { return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; }

function validDate(year: number, month: number, day: number) {
  const value = new Date(year, month - 1, day);
  return value.getFullYear() === year && value.getMonth() === month - 1 && value.getDate() === day ? dateOnly(value) : null;
}

function explicitReportDate(content: string): { date: string | null; explicit: boolean; reason?: string } {
  const context = content.match(/(?:^|\n)\s*(?:date|report\s*date)\s*[:\-]?\s*([^\n]+)/i)?.[1] ?? '';
  const source = context || content;
  for (const pattern of DATE_PATTERNS) {
    pattern.lastIndex = 0;
    const match = pattern.exec(source);
    if (!match) continue;
    const parts = match.slice(1).map(Number);
    const date = parts[0] > 31
      ? validDate(parts[0], parts[1], parts[2])
      : validDate(parts[2] < 100 ? 2000 + parts[2] : parts[2], parts[1], parts[0]);
    return { date, explicit: true, ...(date ? {} : { reason: `Invalid report date: ${match[0]}` }) };
  }
  return { date: null, explicit: false };
}

function isReport(message: ChatMessage) {
  if (SYSTEM_SENDERS.has(normalize(message.sender)) || /created this group|added you|end-to-end encrypted/i.test(message.content)) return false;
  return REPORT_WORDS.test(message.content) && message.content.trim().length >= 20;
}

function candidates(messages: ChatMessage[]): Candidate[] {
  return messages.filter(isReport).map(message => {
    const parsed = explicitReportDate(message.content);
    return { ...message, reportDate: parsed.date ?? dateOnly(message.timestamp), explicitDate: parsed.explicit, reason: parsed.reason };
  });
}

function parseArgs() {
  const args = process.argv.slice(2);
  const get = (name: string) => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; };
  return { chat: get('--chat'), aliases: get('--aliases'), execute: args.includes('--execute'), batch: get('--batch') ?? `whatsapp-${new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}` };
}

function loadAliases(file?: string) {
  if (!file) return new Map<string, string>();
  const raw = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8')) as Record<string, string>;
  return new Map(Object.entries(raw).map(([key, value]) => [normalize(key), value]));
}

function matchEmployee(message: Candidate, employees: EmployeeRow[], aliases: Map<string, string>) {
  const byId = new Map(employees.map(employee => [employee.employeeId.toUpperCase(), employee]));
  const sender = normalize(message.sender);
  const heading = normalize(message.content.split(/\r?\n/).slice(0, 2).join(' '));
  const aliasId = aliases.get(sender) ?? aliases.get(heading);
  if (aliasId) return byId.get(aliasId.toUpperCase()) ?? null;
  const matches = employees.filter(employee => {
    const name = normalize(employee.name);
    return name === sender || name === heading || heading.includes(name) || sender.includes(name);
  });
  return matches.length === 1 ? matches[0] : null;
}

async function main() {
  const options = parseArgs();
  if (!options.chat) throw new Error('Usage: npm run migrate:eod -- --chat <WhatsApp zip or _chat.txt> [--aliases aliases.json] [--execute]');
  const messages = parseMessages(readChat(path.resolve(options.chat)));
  const reports = candidates(messages);
  await connectDatabase();
  const employees = await Employee.find({ status: 'ACTIVE' }).select('employeeId name').lean() as EmployeeRow[];
  const aliases = loadAliases(options.aliases);
  const existing = await EodReport.find({}).select('sourceMessageId employeeId reportDate').lean();
  const existingIds = new Set(existing.map(row => row.sourceMessageId).filter(Boolean));
  const existingKeys = new Set(existing.map(row => `${row.employeeId}:${row.reportDate}`));
  const summary = { batch: options.batch, mode: options.execute ? 'execute' : 'dry-run', messages: messages.length, reportCandidates: reports.length, matched: 0, imported: 0, alreadyImported: 0, unmatched: 0, invalidDates: 0, duplicateDates: 0, byEmployee: {} as Record<string, number>, review: [] as unknown[] };
  const seen = new Set<string>();
  for (const report of reports) {
    const employee = matchEmployee(report, employees, aliases);
    if (!employee) { summary.unmatched++; summary.review.push({ sourceMessageId: report.sourceMessageId, sender: report.sender, reportDate: report.reportDate, reason: 'No unique active employee match' }); continue; }
    summary.matched++;
    const key = `${employee.employeeId}:${report.reportDate}`;
    if (seen.has(key)) { summary.duplicateDates++; summary.review.push({ sourceMessageId: report.sourceMessageId, employeeId: employee.employeeId, reportDate: report.reportDate, reason: 'Multiple reports for the same employee/date' }); continue; }
    seen.add(key);
    if (report.reason) { summary.invalidDates++; summary.review.push({ sourceMessageId: report.sourceMessageId, sender: report.sender, reportDate: report.reportDate, reason: report.reason }); continue; }
    if (existingIds.has(report.sourceMessageId)) { summary.alreadyImported++; continue; }
    if (existingKeys.has(key)) { summary.alreadyImported++; summary.review.push({ sourceMessageId: report.sourceMessageId, employeeId: employee.employeeId, reportDate: report.reportDate, reason: 'An EOD report already exists for this employee/date' }); continue; }
    summary.byEmployee[employee.employeeId] = (summary.byEmployee[employee.employeeId] ?? 0) + 1;
    if (options.execute) {
      await EodReport.updateOne({ employeeId: employee.employeeId, reportDate: report.reportDate }, { $setOnInsert: { employeeId: employee.employeeId, employeeName: employee.name, reportDate: report.reportDate, title: 'WhatsApp EOD Report', reportContent: report.content, status: 'SUBMITTED', submittedAt: report.timestamp, source: 'whatsapp_migration', sourceMessageTimestamp: report.timestamp, sourceSenderName: report.sender, sourceMessageId: report.sourceMessageId, migrationBatchId: options.batch } }, { upsert: true });
      summary.imported++;
    }
  }
  const output = path.resolve(`whatsapp-eod-${options.batch}.json`);
  fs.writeFileSync(output, JSON.stringify(summary, null, 2));
  console.log(JSON.stringify({ ...summary, output }, null, 2));
}

main().catch(error => { console.error(error); process.exitCode = 1; });
