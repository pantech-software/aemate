// Salary slip PDF renderer.
//
// Produces a single-page A4 PDF with no runtime dependencies. Text is set in
// the PDF standard fonts (Helvetica / Helvetica-Bold, WinAnsiEncoding), and all
// alignment uses the real Adobe font metrics below, so centred and
// right-aligned text lines up exactly and long values are shrunk or truncated
// to fit their cell instead of overflowing it.
//
// Layout is written top-down (y grows downwards from the top edge of the page)
// and converted to PDF coordinates in one place (`Canvas`).

import { readFileSync } from 'node:fs';
import { BUSINESS_TIMEZONE } from '../time.js';
import { splitGross } from './payroll.js';

/* ------------------------------------------------------------------ fonts */

type FontName = 'regular' | 'bold';

// Advance widths (1/1000 em) for character codes 32..126, from the Adobe AFM
// files for Helvetica and Helvetica-Bold under WinAnsiEncoding.
const WIDTHS: Record<FontName, number[]> = {
  regular: [
    278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
    556, 556, 556, 556, 556, 556, 556, 556, 556, 556,
    278, 278, 584, 584, 584, 556, 1015,
    667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611,
    278, 278, 278, 469, 556, 333,
    556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500,
    334, 260, 334, 584
  ],
  bold: [
    278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
    556, 556, 556, 556, 556, 556, 556, 556, 556, 556,
    333, 333, 584, 584, 584, 611, 975,
    722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611,
    333, 278, 333, 584, 556, 333,
    556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500,
    389, 280, 389, 584
  ]
};

const REPLACEMENTS: Record<string, string> = { '‘': "'", '’': "'", '“': '"', '”': '"', '–': '-', '—': '-', '…': '...', '₹': 'Rs.', ' ': ' ' };

/** Reduce arbitrary text to characters the WinAnsi standard fonts can draw. */
export function toPdfText(value: unknown): string {
  let out = '';
  for (const ch of String(value ?? '').replace(/[\r\n\t]+/g, ' ')) {
    const code = ch.codePointAt(0)!;
    if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa1 && code <= 0xff)) out += ch;
    else if (REPLACEMENTS[ch]) out += REPLACEMENTS[ch];
    else {
      const base = ch.normalize('NFD')[0];
      out += base && base.charCodeAt(0) >= 0x20 && base.charCodeAt(0) <= 0x7e ? base : '?';
    }
  }
  return out;
}

function charWidth(ch: string, font: FontName): number {
  const code = ch.charCodeAt(0);
  if (code >= 32 && code <= 126) return WIDTHS[font][code - 32];
  // Latin-1 letters: use the width of the unaccented base letter.
  const base = ch.normalize('NFD').charCodeAt(0);
  return base >= 32 && base <= 126 ? WIDTHS[font][base - 32] : 556;
}

export function textWidth(value: string, size: number, font: FontName = 'regular'): number {
  let units = 0;
  for (const ch of toPdfText(value)) units += charWidth(ch, font);
  return (units * size) / 1000;
}

const escapePdfString = (value: string) => {
  let out = '';
  for (const ch of value) {
    const code = ch.charCodeAt(0);
    if (ch === '\\' || ch === '(' || ch === ')') out += `\\${ch}`;
    else if (code > 0x7e) out += `\\${code.toString(8).padStart(3, '0')}`;
    else out += ch;
  }
  return out;
};

/** Shrink the font (down to `minSize`), then truncate with an ellipsis, until the text fits `maxWidth`. */
export function fitText(value: string, maxWidth: number, size: number, font: FontName, minSize = Math.min(size, 6.5)): { text: string; size: number } {
  const text = toPdfText(value);
  for (let s = size; s >= minSize - 1e-9; s -= 0.25) if (textWidth(text, s, font) <= maxWidth) return { text, size: s };
  let cut = text;
  while (cut.length > 1 && textWidth(`${cut}...`, minSize, font) > maxWidth) cut = cut.slice(0, -1);
  return { text: `${cut.trimEnd()}...`, size: minSize };
}

/** Greedy word wrap; lines may also break after a hyphen (e.g. double-barrelled surnames). */
export function wrapText(value: string, maxWidth: number, size: number, font: FontName): string[] {
  const tokens: { text: string; space: boolean }[] = [];
  for (const word of toPdfText(value).split(/\s+/).filter(Boolean)) word.split(/(?<=-)/).forEach((part, i) => tokens.push({ text: part, space: i === 0 }));
  const lines: string[] = [];
  let current = '';
  for (const token of tokens) {
    const candidate = current ? `${current}${token.space ? ' ' : ''}${token.text}` : token.text;
    if (current && textWidth(candidate, size, font) > maxWidth) { lines.push(current); current = token.text; } else current = candidate;
  }
  if (current) lines.push(current);
  return lines;
}

/* ----------------------------------------------------------------- canvas */

type RGB = readonly [number, number, number];
type Align = 'left' | 'center' | 'right';

const hex = (value: string): RGB => [0, 2, 4].map(i => Number.parseInt(value.slice(1 + i, 3 + i), 16) / 255) as unknown as RGB;
const COLOR = {
  ink: hex('#1F2937'),
  muted: hex('#5B6474'),
  rule: hex('#C9D0DE'),
  brand: hex('#5B79D9'),
  navy: hex('#2E3F82'),
  tint: hex('#EEF2FC'),
  white: hex('#FFFFFF'),
  danger: hex('#C0392B')
} as const;

const PAGE = { width: 595.28, height: 841.89 } as const; // A4
const MARGIN = 36;
const CONTENT_WIDTH = PAGE.width - MARGIN * 2;

const n = (value: number) => (Math.round(value * 100) / 100).toString();
const rgb = (color: RGB) => color.map(n).join(' ');

class Canvas {
  readonly ops: string[] = [];

  /** Draw text whose baseline is at `top` (top-down coordinates). */
  text(value: string, x: number, top: number, opts: { size?: number; font?: FontName; color?: RGB; align?: Align } = {}) {
    const { size = 9, font = 'regular', color = COLOR.ink, align = 'left' } = opts;
    const text = toPdfText(value);
    if (!text) return;
    const width = textWidth(text, size, font);
    const left = align === 'center' ? x - width / 2 : align === 'right' ? x - width : x;
    this.ops.push(`BT ${rgb(color)} rg /${font === 'bold' ? 'F2' : 'F1'} ${n(size)} Tf ${n(left)} ${n(PAGE.height - top)} Td (${escapePdfString(text)}) Tj ET`);
  }

  /** Text fitted into a box of `width`, vertically centred in a row starting at `top` with `height`. */
  cell(value: string, x: number, top: number, width: number, height: number, opts: { size?: number; font?: FontName; color?: RGB; align?: Align; pad?: number } = {}) {
    const { size = 8.5, font = 'regular', align = 'left', pad = 7 } = opts;
    const fitted = fitText(value, width - pad * 2, size, font);
    const anchor = align === 'left' ? x + pad : align === 'right' ? x + width - pad : x + width / 2;
    // Cap height of Helvetica is ~0.72 em; centre the caps in the row.
    this.text(fitted.text, anchor, top + height / 2 + fitted.size * 0.36, { ...opts, size: fitted.size, align });
  }

  rect(x: number, top: number, width: number, height: number, opts: { fill?: RGB; stroke?: RGB; lineWidth?: number }) {
    const box = `${n(x)} ${n(PAGE.height - top - height)} ${n(width)} ${n(height)} re`;
    if (opts.fill && opts.stroke) this.ops.push(`${rgb(opts.fill)} rg ${rgb(opts.stroke)} RG ${n(opts.lineWidth ?? 0.6)} w ${box} B`);
    else if (opts.fill) this.ops.push(`${rgb(opts.fill)} rg ${box} f`);
    else if (opts.stroke) this.ops.push(`${rgb(opts.stroke)} RG ${n(opts.lineWidth ?? 0.6)} w ${box} S`);
  }

  line(x1: number, top1: number, x2: number, top2: number, color: RGB = COLOR.rule, lineWidth = 0.6) {
    this.ops.push(`${rgb(color)} RG ${n(lineWidth)} w ${n(x1)} ${n(PAGE.height - top1)} m ${n(x2)} ${n(PAGE.height - top2)} l S`);
  }

  /** Diagonal, translucent text centred on the page (draft watermark). */
  watermark(value: string, size: number, color: RGB) {
    const text = toPdfText(value);
    const width = textWidth(text, size, 'bold');
    const angle = Math.atan2(PAGE.height, PAGE.width) * 0.75;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    // Start point so the text's centre lands on the page centre.
    const x = PAGE.width / 2 - (width / 2) * cos + (size * 0.36) * sin;
    const y = PAGE.height / 2 - (width / 2) * sin - (size * 0.36) * cos;
    this.ops.push(`q /GS1 gs BT ${rgb(color)} rg /F2 ${n(size)} Tf ${n(cos)} ${n(sin)} ${n(-sin)} ${n(cos)} ${n(x)} ${n(y)} Tm (${escapePdfString(text)}) Tj ET Q`);
  }

  image(name: string, x: number, top: number, width: number, height: number) {
    this.ops.push(`q ${n(width)} 0 0 ${n(height)} ${n(x)} ${n(PAGE.height - top - height)} cm /${name} Do Q`);
  }
}

/* ----------------------------------------------------------------- assets */

type JpegImage = { data: Buffer; width: number; height: number; colorSpace: string };

/** Read width, height and colour space from a baseline/progressive JPEG's SOF marker. */
export function readJpeg(data: Buffer): JpegImage {
  let offset = 2;
  while (offset + 9 < data.length) {
    if (data[offset] !== 0xff) { offset++; continue; }
    const marker = data[offset + 1];
    const length = data.readUInt16BE(offset + 2);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      const components = data[offset + 9];
      return { data, height: data.readUInt16BE(offset + 5), width: data.readUInt16BE(offset + 7), colorSpace: components === 1 ? '/DeviceGray' : components === 4 ? '/DeviceCMYK' : '/DeviceRGB' };
    }
    offset += 2 + length;
  }
  throw new Error('Unsupported JPEG: no frame header found');
}

const readAsset = (name: string) => {
  // Works from src/services (tsx) and dist/services (compiled).
  try { return readFileSync(new URL(`../../assets/${name}`, import.meta.url)); } catch { return readFileSync(new URL(`../../../assets/${name}`, import.meta.url)); }
};

let assetCache: { header: JpegImage; signature: JpegImage; trademark: JpegImage } | undefined;
const assets = () => (assetCache ??= { header: readJpeg(readAsset('format-header.jpg')), signature: readJpeg(readAsset('format-22.jpg')), trademark: readJpeg(readAsset('format-24.jpg')) });

/* --------------------------------------------------------------- formatting */

const num = (value: unknown) => { const v = Number(value ?? 0); return Number.isFinite(v) ? v : 0; };
const amountFormat = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const formatAmount = (value: unknown) => amountFormat.format(num(value));
const formatDays = (value: unknown) => (value === undefined || value === null || value === '' ? '-' : String(Math.round(num(value) * 100) / 100));

const dateFormat = new Intl.DateTimeFormat('en-GB', { timeZone: BUSINESS_TIMEZONE, day: '2-digit', month: '2-digit', year: 'numeric' });
export const formatSlipDate = (value: Date) => dateFormat.format(value);

export function monthLabel(period: string) {
  const [year, month] = String(period || '').split('-').map(Number);
  if (!year || !month) return String(period || '-');
  return `${new Date(Date.UTC(year, month - 1, 1)).toLocaleString('en-US', { month: 'long', timeZone: 'UTC' })} ${year}`;
}

/** Show only the last four characters of an identifier (bank account, Aadhaar). */
export function maskIdentifier(value: unknown) {
  const clean = String(value ?? '').replace(/\s+/g, '');
  if (!clean || clean === '-') return '-';
  return clean.length <= 4 ? clean : `${'X'.repeat(Math.min(clean.length - 4, 8))}${clean.slice(-4)}`;
}

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const belowHundred = (value: number) => (value < 20 ? ONES[value] : `${TENS[Math.floor(value / 10)]}${value % 10 ? ` ${ONES[value % 10]}` : ''}`);
const belowThousand = (value: number) => [value >= 100 ? `${ONES[Math.floor(value / 100)]} Hundred` : '', belowHundred(value % 100)].filter(Boolean).join(' ');

/** Whole number in words using the Indian numbering system (thousand, lakh, crore). */
export function integerInWords(value: number): string {
  let rest = Math.floor(Math.abs(value));
  if (rest === 0) return 'Zero';
  const parts: string[] = [];
  const crore = Math.floor(rest / 10_000_000); rest %= 10_000_000;
  const lakh = Math.floor(rest / 100_000); rest %= 100_000;
  const thousand = Math.floor(rest / 1000); rest %= 1000;
  if (crore) parts.push(`${integerInWords(crore)} Crore`);
  if (lakh) parts.push(`${belowHundred(lakh)} Lakh`);
  if (thousand) parts.push(`${belowHundred(thousand)} Thousand`);
  if (rest) parts.push(belowThousand(rest));
  return parts.join(' ');
}

export function amountInWords(value: number, currency = 'INR'): string {
  const paise = Math.round(Math.abs(num(value)) * 100);
  const whole = Math.floor(paise / 100);
  const fraction = paise % 100;
  if (currency === 'INR') return `Indian Rupees ${integerInWords(whole)}${fraction ? ` and ${integerInWords(fraction)} Paise` : ''} Only`;
  return `${currency} ${integerInWords(whole)}${fraction ? ` and ${String(fraction).padStart(2, '0')}/100` : ''} Only`;
}

/* ---------------------------------------------------------------- content */

type Line = { label: string; amount: number };
const formatPercent = (value: unknown) => `${Math.round(num(value) * 100) / 100}%`;

/**
 * Earnings lines for the slip.
 *
 * Payroll entered as a monthly gross is broken up by percentage (Basic 80%,
 * HRA 12%, Allowance 8%): the split stored on the record when it was generated,
 * or the current split for records generated before splits were stored.
 *
 * Older payroll generated from a full salary structure lists its components;
 * if they do not add up to the gross, a balancing line keeps the slip reconciled.
 */
export function earningLines(record: any): Line[] {
  const snap = record.salarySnapshot || {};
  const stored = Array.isArray(snap.earningsBreakup) && snap.earningsBreakup.length ? snap.earningsBreakup : undefined;
  const manualGross = snap.monthlyGrossSalary !== undefined && snap.monthlyGrossSalary !== null;
  if (stored || manualGross) {
    // The percentage split covers the monthly salary; an extra allowance is listed on its own line.
    const extra = num(snap.extraAllowance);
    const breakup = stored ?? splitGross(num(snap.monthlyGrossSalary ?? num(record.grossEarnings) - extra));
    const lines: Line[] = breakup.map((line: any) => ({ label: `${line.label} (${formatPercent(line.percent)})`, amount: num(line.amount) }));
    if (extra > 0) lines.push({ label: String(snap.extraAllowanceLabel || 'Extra Allowance'), amount: extra });
    return lines;
  }
  const pick = (field: string) => num(snap[field] ?? record[field]);
  const lines: Line[] = [
    { label: 'Basic Salary', amount: pick('basicSalary') },
    { label: 'HRA', amount: pick('hra') },
    { label: 'Other Allowance', amount: pick('otherAllowances') },
    { label: 'Bonus', amount: pick('bonus') },
    { label: 'Overtime', amount: pick('overtime') },
    { label: 'Other Earnings', amount: pick('otherEarnings') }
  ];
  const gross = num(record.grossEarnings);
  const configured = lines.reduce((sum, line) => sum + line.amount, 0);
  const difference = Math.round((gross - configured) * 100) / 100;
  if (configured === 0) return [{ label: 'Monthly Gross Salary', amount: gross }];
  const shown = lines.filter(line => line.amount !== 0 || ['Basic Salary', 'HRA', 'Other Allowance'].includes(line.label));
  if (difference !== 0) shown.push({ label: difference > 0 ? 'Gross Adjustment' : 'Gross Adjustment (less)', amount: difference });
  return shown;
}

export function deductionLines(record: any): Line[] {
  const lop = num(record.lopDays);
  return [
    { label: 'Provident Fund (PF)', amount: num(record.pf) },
    { label: 'Professional Tax', amount: num(record.professionalTax) },
    { label: 'Income Tax (TDS)', amount: num(record.tds) },
    { label: 'Other Deductions', amount: num(record.otherDeductions) },
    { label: `Loss of Pay${lop ? ` (${formatDays(lop)} day${lop === 1 ? '' : 's'})` : ''}`, amount: num(record.lopDeduction) }
  ];
}

/* ------------------------------------------------------------------ layout */

function detailGrid(canvas: Canvas, top: number, title: string, rows: [string, string, string, string][]) {
  const x = MARGIN, width = CONTENT_WIDTH, headerHeight = 18, rowHeight = 18;
  const half = width / 2, labelWidth = 104, valueWidth = half - labelWidth, pad = 7;
  // A value that would need to shrink below 7.5pt wraps onto a second line instead (names must not be cut short).
  const layoutValue = (value: string) => {
    const single = fitText(value, valueWidth - pad * 2, 8.5, 'bold', 7.5);
    if (!single.text.endsWith('...') || toPdfText(value).endsWith('...')) return [single.text];
    const lines = wrapText(value, valueWidth - pad * 2, 8, 'bold');
    return lines.length <= 2 ? lines : [lines[0], fitText(lines.slice(1).join(' '), valueWidth - pad * 2, 8, 'bold', 8).text];
  };
  const drawValue = (lines: string[], cellX: number, rowTop: number, height: number) => {
    if (lines.length === 1) return canvas.cell(lines[0], cellX, rowTop, valueWidth, height, { font: 'bold', pad });
    lines.forEach((line, i) => canvas.text(line, cellX + pad, rowTop + height / 2 + 8 * 0.36 + (i - 0.5) * 10, { size: 8, font: 'bold' }));
  };
  canvas.rect(x, top, width, headerHeight, { fill: COLOR.tint });
  canvas.cell(title.toUpperCase(), x, top, width, headerHeight, { font: 'bold', size: 8, color: COLOR.navy });
  let rowTop = top + headerHeight;
  rows.forEach(([l1, v1, l2, v2], i) => {
    const left = layoutValue(v1), rightValue = layoutValue(v2);
    const height = Math.max(left.length, rightValue.length) > 1 ? 28 : rowHeight;
    if (i) canvas.line(x, rowTop, x + width, rowTop);
    canvas.cell(l1, x, rowTop, labelWidth, height, { color: COLOR.muted, pad });
    drawValue(left, x + labelWidth, rowTop, height);
    canvas.cell(l2, x + half, rowTop, labelWidth, height, { color: COLOR.muted, pad });
    drawValue(rightValue, x + half + labelWidth, rowTop, height);
    rowTop += height;
  });
  const bottom = rowTop;
  canvas.line(x + half, top + headerHeight, x + half, bottom);
  canvas.rect(x, top, width, bottom - top, { stroke: COLOR.rule });
  return bottom;
}

function payTable(canvas: Canvas, top: number, currency: string, earnings: Line[], deductions: Line[], gross: number, totalDeductions: number) {
  const x = MARGIN, width = CONTENT_WIDTH, half = width / 2, amountWidth = 96, headerHeight = 20, rowHeight = 18, totalHeight = 20;
  const rows = Math.max(earnings.length, deductions.length);
  const bodyBottom = top + headerHeight + rows * rowHeight;
  const bottom = bodyBottom + totalHeight;

  canvas.rect(x, top, width, headerHeight, { fill: COLOR.navy });
  const header = { font: 'bold' as const, size: 8.5, color: COLOR.white };
  canvas.cell('Earnings', x, top, half - amountWidth, headerHeight, header);
  canvas.cell(`Amount (${currency})`, x + half - amountWidth, top, amountWidth, headerHeight, { ...header, align: 'right' });
  canvas.cell('Deductions', x + half, top, half - amountWidth, headerHeight, header);
  canvas.cell(`Amount (${currency})`, x + width - amountWidth, top, amountWidth, headerHeight, { ...header, align: 'right' });

  for (let i = 0; i < rows; i++) {
    const rowTop = top + headerHeight + i * rowHeight;
    if (i) canvas.line(x, rowTop, x + width, rowTop);
    const e = earnings[i], d = deductions[i];
    if (e) { canvas.cell(e.label, x, rowTop, half - amountWidth, rowHeight); canvas.cell(formatAmount(e.amount), x + half - amountWidth, rowTop, amountWidth, rowHeight, { align: 'right' }); }
    if (d) { canvas.cell(d.label, x + half, rowTop, half - amountWidth, rowHeight); canvas.cell(formatAmount(d.amount), x + width - amountWidth, rowTop, amountWidth, rowHeight, { align: 'right' }); }
  }

  canvas.rect(x, bodyBottom, width, totalHeight, { fill: COLOR.tint });
  canvas.line(x, bodyBottom, x + width, bodyBottom, COLOR.navy, 0.8);
  const total = { font: 'bold' as const, size: 8.5, color: COLOR.navy };
  canvas.cell('Gross Earnings', x, bodyBottom, half - amountWidth, totalHeight, total);
  canvas.cell(formatAmount(gross), x + half - amountWidth, bodyBottom, amountWidth, totalHeight, { ...total, align: 'right' });
  canvas.cell('Total Deductions', x + half, bodyBottom, half - amountWidth, totalHeight, total);
  canvas.cell(formatAmount(totalDeductions), x + width - amountWidth, bodyBottom, amountWidth, totalHeight, { ...total, align: 'right' });

  for (const column of [x + half - amountWidth, x + width - amountWidth]) canvas.line(column, top + headerHeight, column, bottom);
  canvas.line(x + half, top, x + half, bottom, COLOR.navy, 0.8);
  canvas.rect(x, top, width, bottom - top, { stroke: COLOR.navy, lineWidth: 0.8 });
  return bottom;
}

/* ------------------------------------------------------------ PDF writing */

function pdfDate(at: Date) {
  const pad = (v: number) => String(v).padStart(2, '0');
  return `D:${at.getUTCFullYear()}${pad(at.getUTCMonth() + 1)}${pad(at.getUTCDate())}${pad(at.getUTCHours())}${pad(at.getUTCMinutes())}${pad(at.getUTCSeconds())}Z`;
}

function writePdf(stream: string, images: Record<string, JpegImage>, info: { title: string; createdAt: Date }): Buffer {
  const imageNames = Object.keys(images);
  const firstImage = 7;
  const xobjects = imageNames.map((name, i) => `/${name} ${firstImage + i} 0 R`).join(' ');
  const infoId = firstImage + imageNames.length;
  const objects: Buffer[] = [
    Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),
    Buffer.from('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'),
    Buffer.from(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.width} ${PAGE.height}] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> /XObject << ${xobjects} >> /ExtGState << /GS1 << /Type /ExtGState /ca 0.13 /CA 0.13 >> >> >> /Contents 6 0 R >>`),
    Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'),
    Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'),
    Buffer.concat([Buffer.from(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n`), Buffer.from(stream, 'latin1'), Buffer.from('\nendstream')]),
    ...imageNames.map(name => {
      const image = images[name];
      return Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace ${image.colorSpace} /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.data.length} >>\nstream\n`), image.data, Buffer.from('\nendstream')]);
    }),
    Buffer.from(`<< /Title (${escapePdfString(toPdfText(info.title))}) /Producer (AE Global Attendance) /CreationDate (${pdfDate(info.createdAt)}) >>`, 'latin1')
  ];

  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1')];
  let length = parts[0].length;
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(length);
    const part = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), body, Buffer.from('\nendobj\n')]);
    parts.push(part);
    length += part.length;
  });
  let trailer = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) trailer += `${String(offset).padStart(10, '0')} 00000 n \n`;
  trailer += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${infoId} 0 R >>\nstartxref\n${length}\n%%EOF\n`;
  parts.push(Buffer.from(trailer));
  return Buffer.concat(parts);
}

/* ------------------------------------------------------------------- slip */

/**
 * Render a salary slip. `draft` overlays a "DRAFT" watermark and notice, for
 * admins checking a slip that has not been approved yet.
 */
export function salarySlipPdf(record: any, options: { now?: Date; draft?: boolean } = {}): Buffer {
  const { header, signature, trademark } = assets();
  const canvas = new Canvas();
  const currency = String(record.currency || 'INR');
  const employee = record.employeeSnapshot || {};
  const name = employee.name || record.employeeId || '-';
  const period = monthLabel(record.period);
  const issuedAt = new Date(record.publishedAt || record.approvedAt || options.now || Date.now());
  const issued = formatSlipDate(Number.isNaN(issuedAt.getTime()) ? options.now || new Date() : issuedAt);
  const reference = record.salarySlipReference || `SLIP-${String(record.period || '').replace('-', '')}-${record.employeeId || ''}`;
  const right = MARGIN + CONTENT_WIDTH;

  // Letterhead.
  let y = 26;
  const headerHeight = (CONTENT_WIDTH * header.height) / header.width;
  canvas.image('Img1', MARGIN, y, CONTENT_WIDTH, headerHeight);
  y += headerHeight + 22;

  // Organisation name, with the trademark mark set just after it.
  const company = 'Abroad Eduversity Global Group';
  const companyWidth = textWidth(company, 14, 'bold');
  const markSize = 9;
  const companyLeft = PAGE.width / 2 - (companyWidth + 2 + markSize) / 2;
  canvas.text(company, companyLeft, y, { size: 14, font: 'bold', color: COLOR.navy });
  canvas.image('Img3', companyLeft + companyWidth + 2, y - 14 * 0.72 - 2, markSize, markSize);
  y += 13;
  canvas.text('By Vedvyom Overseas Solutions Private Limited', PAGE.width / 2, y, { size: 8.5, color: COLOR.muted, align: 'center' });
  y += 14;

  // Document title and reference.
  canvas.line(MARGIN, y, right, y, COLOR.rule, 0.6);
  y += 20;
  canvas.text('SALARY SLIP', MARGIN, y, { size: 13, font: 'bold', color: COLOR.ink });
  canvas.text(`Slip No.  ${reference}`, right, y - 2, { size: 8.5, font: 'bold', align: 'right' });
  y += 14;
  canvas.text(`Pay period: ${period}`, MARGIN, y, { size: 9, color: COLOR.muted });
  canvas.text(options.draft ? 'Not yet issued' : `Date of issue: ${issued}`, right, y - 1, { size: 8.5, color: COLOR.muted, align: 'right' });
  y += 12;

  y = detailGrid(canvas, y, 'Employee Details', [
    ['Associate Code', record.employeeId || '-', 'Employee Name', name],
    ['Designation', employee.designation || '-', 'Department', employee.department || '-'],
    ['Bank Account No.', maskIdentifier(record.bankAccountNo), 'Aadhaar No.', maskIdentifier(record.aadhaarNo)]
  ]);
  y += 10;

  const calendarDays = record.totalCalendarDays;
  const lopDays = num(record.lopDays ?? record.lop);
  const payableDays = record.payableDays ?? (calendarDays === undefined || calendarDays === null ? undefined : num(calendarDays) - lopDays);
  y = detailGrid(canvas, y, 'Attendance Summary', [
    ['Calendar Days', formatDays(calendarDays), 'Working Days', formatDays(record.workingDays)],
    ['Weekly Off / Holidays', `${formatDays(record.weeklyOffDays ?? 0)} / ${formatDays(record.holidayDays ?? 0)}`, 'Present Days', formatDays(record.presentDays)],
    ['Paid / Unpaid Leave', `${formatDays(record.paidLeaveDays ?? 0)} / ${formatDays(record.unpaidLeaveDays ?? 0)}`, 'LOP Days', formatDays(lopDays)],
    ['Payable Days', formatDays(payableDays), 'Daily Salary', `${currency} ${formatAmount(record.dailySalary)}`]
  ]);
  y += 12;

  const gross = num(record.grossEarnings);
  const totalDeductions = num(record.totalDeductions) + num(record.lopDeduction);
  y = payTable(canvas, y, currency, earningLines(record), deductionLines(record), gross, totalDeductions);
  y += 12;

  // Net pay.
  const netHeight = 32;
  canvas.rect(MARGIN, y, CONTENT_WIDTH, netHeight, { fill: COLOR.brand });
  canvas.cell('NET SALARY CREDITED', MARGIN, y, CONTENT_WIDTH / 2, netHeight, { font: 'bold', size: 10.5, color: COLOR.white, pad: 12 });
  canvas.cell(`${currency} ${formatAmount(record.netSalary)}`, MARGIN + CONTENT_WIDTH / 2, y, CONTENT_WIDTH / 2, netHeight, { font: 'bold', size: 13, color: COLOR.white, align: 'right', pad: 12 });
  y += netHeight + 16;

  const wordsLabel = 'Amount in words: ';
  const wordsLabelWidth = textWidth(wordsLabel, 8.5, 'bold');
  canvas.text(wordsLabel, MARGIN, y, { size: 8.5, font: 'bold' });
  const wordLines = wrapText(amountInWords(record.netSalary, currency), CONTENT_WIDTH - wordsLabelWidth, 8.5, 'regular');
  wordLines.forEach((line, i) => canvas.text(line, MARGIN + wordsLabelWidth, y + i * 12, { size: 8.5 }));
  y += 12 * wordLines.length + 2;
  canvas.text(`Net Salary = Gross Earnings ${formatAmount(gross)} - Total Deductions ${formatAmount(totalDeductions)}`, MARGIN, y, { size: 7.5, color: COLOR.muted });

  // Signature block, anchored to the bottom of the page.
  const signatureWidth = 92;
  const signatureHeight = (signatureWidth * signature.height) / signature.width;
  const blockCenter = right - 80;
  const signatureLine = PAGE.height - 92;
  if (!options.draft) canvas.image('Img2', blockCenter - signatureWidth / 2, signatureLine - signatureHeight - 3, signatureWidth, signatureHeight);
  canvas.line(blockCenter - 78, signatureLine, blockCenter + 78, signatureLine, COLOR.ink, 0.6);
  canvas.text('Authorised Signatory', blockCenter, signatureLine + 13, { size: 8.5, font: 'bold', align: 'center' });
  canvas.text(options.draft ? 'Date: -' : `Date: ${issued}`, blockCenter, signatureLine + 25, { size: 8, color: COLOR.muted, align: 'center' });

  canvas.text('For Abroad Eduversity Global Group', MARGIN, signatureLine + 13, { size: 8.5, font: 'bold' });
  canvas.text('Vedvyom Overseas Solutions Private Limited', MARGIN, signatureLine + 25, { size: 8, color: COLOR.muted });

  // Footer.
  const footerTop = PAGE.height - 34;
  canvas.line(MARGIN, footerTop, right, footerTop, COLOR.rule, 0.6);
  canvas.text(options.draft ? 'DRAFT PREVIEW - not approved, not for distribution.' : 'This salary slip is not valid without an authorised signature.', PAGE.width / 2, footerTop + 13, { size: 7.5, color: options.draft ? COLOR.danger : COLOR.muted, align: 'center', font: options.draft ? 'bold' : 'regular' });
  if (options.draft) canvas.watermark('DRAFT', 130, COLOR.danger);

  return writePdf(canvas.ops.join('\n'), { Img1: header, Img2: signature, Img3: trademark }, { title: `${options.draft ? 'DRAFT ' : ''}Salary Slip - ${name} - ${period}`, createdAt: options.now || new Date() });
}
