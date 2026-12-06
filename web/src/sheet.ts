/** 表格文件读写：CSV（自动识别 UTF-8 / GBK / Shift_JIS）和 .xlsx → 以第一行为表头的对象数组 */

/** RFC 4180：支持引号、引号内换行和逗号；分隔符自动识别逗号 / 制表符 / 分号 */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const sep = [',', '\t', ';'].map((s) => [s, firstLine.split(s).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

function decode(buf: ArrayBuffer): string {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { /* 不是 UTF-8：Excel 另存的 CSV 常是本地编码 */ }
  const candidates = ['gbk', 'shift_jis'].map((enc) => { try { return new TextDecoder(enc, { fatal: true }).decode(buf); } catch { return null; } }).filter((t): t is string => t !== null);
  // 选能认出"品牌"表头的那个
  return candidates.find((t) => t.includes('品牌')) ?? candidates[0] ?? new TextDecoder('utf-8').decode(buf);
}

export interface SheetRows { headers: string[]; rows: Record<string, string>[] }

function toObjects(cells: unknown[][]): SheetRows {
  const clean = cells.map((r) => r.map((c) => (c === null || c === undefined ? '' : c instanceof Date ? c.toISOString().slice(0, 10) : String(c).trim())));
  const headerAt = clean.findIndex((r) => r.some((c) => c !== ''));
  if (headerAt < 0) return { headers: [], rows: [] };
  const headers = clean[headerAt];
  const rows = clean.slice(headerAt + 1).filter((r) => r.some((c) => c !== ''))
    .map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i] ?? '']).filter(([h]) => h !== '')));
  return { headers: headers.filter(Boolean), rows };
}

export async function readSheetFile(file: File): Promise<SheetRows> {
  if (/\.xlsx$/i.test(file.name)) {
    const { readSheet } = await import('read-excel-file/browser');
    return toObjects(await readSheet(file) as unknown[][]);
  }
  if (/\.xls$/i.test(file.name)) throw new Error('不支持旧版 .xls，请另存为 .xlsx 或 CSV');
  return toObjects(parseCsv(decode(await file.arrayBuffer())));
}

export const readSheetText = (text: string): SheetRows => toObjects(parseCsv(text));

/** 生成 CSV（带 BOM，Excel 直接打开不乱码）并下载 */
export function downloadCsv(filename: string, rows: (string | number | null | undefined)[][]) {
  const esc = (v: unknown) => { const t = String(v ?? ''); return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const blob = new Blob(['﻿' + rows.map((r) => r.map(esc).join(',')).join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}
