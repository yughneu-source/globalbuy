/** 输出与后台"批量导入"一致的 CSV（UTF-8 带 BOM，Excel 直接打开不乱码） */

/** [字段, 中文表头]，顺序与 api/src/domain/import.ts 的 IMPORT_COLUMNS 一致（未用到的列省略） */
export const COLUMNS = [
  ['brand', '品牌'], ['name', '款式名称'], ['modelNo', '型号'], ['series', '系列'], ['category', '分类'],
  ['material', '材质'], ['color', '颜色'], ['size', '尺寸'], ['skuCode', '规格编码'], ['listPrice', '官网含税价'],
  ['images', '图片链接'], ['sourceUrl', '官网链接'], ['description', '商品说明'],
];

const cell = (v) => {
  if (v == null) return '';
  const s = Array.isArray(v) ? v.join(' | ') : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function toCsv(rows) {
  const lines = [COLUMNS.map(([, h]) => h).join(',')];
  for (const r of rows) lines.push(COLUMNS.map(([k]) => cell(r[k])).join(','));
  return '﻿' + lines.join('\r\n') + '\r\n';
}
