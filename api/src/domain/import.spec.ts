import { importField, looseKey, normalizeImportRow } from './import';

describe('importField 表头识别', () => {
  it('中文、英文、带说明和星号的表头', () => {
    expect(importField('品牌')).toBe('brand');
    expect(importField('﻿品牌 *')).toBe('brand');
    expect(importField('官网含税价（日元）')).toBe('listPrice');
    expect(importField('modelNo')).toBe('modelNo');
    expect(importField('SKU')).toBe('skuCode');
    expect(importField('备注')).toBeNull();
  });
});

describe('normalizeImportRow', () => {
  it('整理一行：价格去符号、图片拆分、标签转代码', () => {
    const { row, errors } = normalizeImportRow({
      brand: ' Dior ', name: 'Book Tote 中号', listPrice: '¥510,000', images: 'https://a.example/1.jpg | https://a.example/2.jpg',
      tags: '热门、新品', procurement: 'b', listed: '是', color: '', size: null,
    });
    expect(errors).toEqual([]);
    expect(row).toMatchObject({
      brand: 'Dior', listPrice: 510000, images: ['https://a.example/1.jpg', 'https://a.example/2.jpg'],
      tags: ['hot', 'new'], procurement: 'B', listed: true, color: null, size: null, modelNo: null,
    });
  });
  it('一次报告全部问题', () => {
    const { row, errors } = normalizeImportRow({ name: '', listPrice: '12.5', images: 'ftp://x', tags: '打折', procurement: 'X', listed: '也许' });
    expect(row).toBeUndefined();
    expect(errors).toHaveLength(7);
  });
  it('不填的字段为 null（导入时不覆盖原值）', () => {
    const { row } = normalizeImportRow({ brand: 'Gucci', name: 'Jackie 1961' });
    expect(row).toMatchObject({ listPrice: null, images: [], tags: null, listed: null, procurement: null });
  });
});

it('looseKey 忽略空格和大小写', () => {
  expect(looseKey(' 单肩 / 斜挎包 ')).toBe(looseKey('单肩/斜挎包'));
  expect(looseKey('LOUIS Vuitton')).toBe('louisvuitton');
});
