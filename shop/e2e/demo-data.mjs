/**
 * 演示商品（导入表格的格式）。款式名和价格是为了演示写的近似值，不是官网实时数据；图片是本地示意图。
 * 列：品牌, 款式名称, 型号, 系列, 分类, 材质, [颜色…], 官网含税价, 示意图品类, 色相, 标签, 采购方式
 */
const P = [
  ['Dior', 'Book Tote 中号', 'M1296ZRIW', 'Book Tote', '托特包', '刺绣帆布', ['蓝色 Oblique', '米色 Oblique', '黑色'], 510000, 'tote', 215, '热门', ''],
  ['Dior', 'Lady Dior 小号', 'M0531ONGE', 'Lady Dior', '手提包', '藤格纹羊皮', ['黑色', '裸粉色'], 890000, 'bag', 345, '热门', ''],
  ['Dior', 'Saddle 马鞍包', 'M0455CBAA', 'Saddle', '单肩 / 斜挎包', '粒面牛皮', ['黑色'], 680000, 'bag', 20, '', ''],
  ['Dior', '30 Montaigne 卡包', 'S2098OBAE', '30 Montaigne', '钱包 / 卡包', '牛皮', ['黑色', '灰色'], 62000, 'wallet', 30, '新品', ''],
  ['Gucci', 'Jackie 1961 小号', '636709HUHHG', 'Jackie', '单肩 / 斜挎包', 'GG Supreme 帆布', ['米色 / 乌木色'], 418000, 'bag', 35, '热门', ''],
  ['Gucci', 'GG Marmont 迷你', '446744DTDIT', 'GG Marmont', '单肩 / 斜挎包', '绗缝皮革', ['黑色', '玫瑰米色'], 291500, 'bag', 350, '', ''],
  ['Gucci', 'Ophidia 托特包', '631685K9GSG', 'Ophidia', '托特包', 'GG Supreme 帆布', ['米色'], 264000, 'tote', 28, '', ''],
  ['Gucci', 'Horsebit 1955 卡包', '621887K9GSG', 'Horsebit 1955', '钱包 / 卡包', '皮革', ['米色'], 56100, 'wallet', 40, '', ''],
  ['Prada', 'Re-Edition 2005', '1BH204R064', 'Re-Edition', '单肩 / 斜挎包', '再生尼龙', ['黑色', '沙漠色'], 297000, 'bag', 0, '热门', ''],
  ['Prada', 'Galleria 中号', '1BA863NZV', 'Galleria', '手提包', 'Saffiano 皮革', ['黑色', '焦糖色'], 693000, 'bag', 25, '', ''],
  ['Prada', 'Re-Nylon 双肩包', '1BZ811RV44', 'Re-Nylon', '双肩包', '再生尼龙', ['黑色'], 352000, 'bag', 240, '', ''],
  ['Celine', 'Triomphe 凯旋门', '188423BF4', 'Triomphe', '单肩 / 斜挎包', '光滑牛皮', ['黑色', '棕褐色'], 572000, 'bag', 30, '热门', ''],
  ['Celine', 'Ava 腋下包', '193952BZ4', 'Triomphe Canvas', '单肩 / 斜挎包', 'Triomphe 帆布', ['棕褐色'], 269500, 'bag', 32, '新品', ''],
  ['Celine', 'Cabas 托特包 小号', '189813DH5', 'Cabas', '托特包', '帆布 / 牛皮', ['自然色 / 棕褐色'], 264000, 'tote', 45, '', ''],
  ['Loewe', 'Puzzle 小号', 'A510S21X', 'Puzzle', '手提包', '经典小牛皮', ['棕褐色', '黑色', '沙色'], 517000, 'bag', 28, '热门', ''],
  ['Loewe', 'Basket 草编包 小号', 'A223S92X', 'Basket', '托特包', '棕榈叶 / 小牛皮', ['自然色 / 棕褐色'], 121000, 'tote', 42, '', ''],
  ['Loewe', 'Flamenco 手拿包', 'A411FC2X', 'Flamenco', '手提包', '纳帕小牛皮', ['黑色'], 418000, 'bag', 300, '新品', ''],
  ['Burberry', 'Kensington 风衣 中长款', '8079385', 'Heritage', '外套 / 羽绒', '棉质华达呢', ['蜂蜜色', '黑色'], 363000, 'coat', 38, '', ''],
  ['Burberry', '格纹羊绒围巾', '8015541', 'Check', '围巾 / 丝巾', '羊绒', ['典藏米色', '炭灰色'], 81400, 'scarf', 36, '热门', ''],
  ['Moncler', 'Maya 短款羽绒服', 'H20911A53600', 'Main', '外套 / 羽绒', '尼龙 / 鹅绒', ['黑色', '海军蓝'], 275000, 'coat', 220, '', ''],
  ['Moncler', 'Hermifur 女款长羽绒', 'H20931C50902', 'Main', '外套 / 羽绒', '尼龙 / 鹅绒', ['黑色'], 319000, 'coat', 0, '新品', ''],
  ['Longchamp', 'Le Pliage 饺子包 中号', 'L1623089', 'Le Pliage', '托特包', '再生尼龙', ['海军蓝', '黑色', '纸色'], 19800, 'tote', 225, '热门', ''],
  ['Longchamp', 'Le Pliage 双肩包', 'L1699089', 'Le Pliage', '双肩包', '再生尼龙', ['黑色'], 20900, 'bag', 150, '', ''],
  ['BAO BAO ISSEY MIYAKE', 'LUCENT 托特包 6x6', 'BB48AG053', 'LUCENT', '托特包', 'PVC / 聚酯', ['银色', '黑色', '白色'], 49500, 'tote', 200, '热门', 'B'],
  ['BAO BAO ISSEY MIYAKE', 'PRISM 斜挎包', 'BB48AG513', 'PRISM', '单肩 / 斜挎包', 'PVC / 聚酯', ['黑色'], 44000, 'bag', 260, '', 'B'],
  ['Louis Vuitton', 'Neverfull MM', 'M40995', 'Monogram', '托特包', 'Monogram 帆布', ['老花'], 319000, 'tote', 28, '热门', ''],
  ['Louis Vuitton', 'Speedy Bandoulière 25', 'M41113', 'Monogram', '手提包', 'Monogram 帆布', ['老花'], 297000, 'bag', 26, '', ''],
  ['Louis Vuitton', 'Zippy 长款钱包', 'M42616', 'Monogram', '钱包 / 卡包', 'Monogram 帆布', ['老花'], 106700, 'wallet', 24, '', ''],
  ['Cartier', 'LOVE 手镯', 'B6067517', 'LOVE', '手链 / 手镯', '18K 黄金', ['16', '17', '18'], 1161600, 'bracelet', 44, '热门', ''],
  ['Cartier', 'Trinity 戒指 经典款', 'B4052700', 'Trinity', '戒指', '18K 三色金', ['50', '52', '54'], 261800, 'ring', 20, '', ''],
  ['Cartier', 'Tank Must 腕表 小号', 'WSTA0042', 'Tank', '女表', '精钢', ['银色表盘'], 544500, 'watch', 210, '新品', ''],
  ['Tiffany & Co.', 'T Smile 微笑项链', '62617691', 'Tiffany T', '项链', '18K 玫瑰金', ['小号'], 187000, 'necklace', 15, '热门', ''],
  ['Tiffany & Co.', 'Lock 手镯', '70158267', 'Tiffany Lock', '手链 / 手镯', '18K 黄金 / 白金', ['中号'], 1045000, 'bracelet', 48, '', ''],
  ['Bulgari', 'B.zero1 戒指 单环', '336181', 'B.zero1', '戒指', '18K 玫瑰金', ['52', '54'], 228800, 'ring', 12, '', ''],
  ['Bulgari', 'Serpenti Viper 手镯', '357822', 'Serpenti', '手链 / 手镯', '18K 玫瑰金', ['M'], 1023000, 'bracelet', 10, '限量', ''],
  ['Van Cleef & Arpels', 'Vintage Alhambra 项链 五花', 'VCARA42100', 'Alhambra', '项链', '18K 黄金 / 白贝母', ['白贝母'], 1293600, 'necklace', 46, '配货', 'C'],
  ['Van Cleef & Arpels', 'Sweet Alhambra 耳钉', 'VCARA44800', 'Alhambra', '耳饰', '18K 黄金 / 红玉髓', ['红玉髓'], 396000, 'earring', 5, '配货', 'C'],
  ['MIKIMOTO', 'Akoya 珍珠项链 7mm', 'U70118W', 'Classic', '珍珠', 'Akoya 珍珠 / 18K 白金', ['40cm', '45cm'], 594000, 'pearl', 210, '热门', ''],
  ['MIKIMOTO', 'Akoya 珍珠耳钉 8mm', 'PES802NW', 'Classic', '耳饰', 'Akoya 珍珠 / 18K 白金', ['白色'], 132000, 'earring', 200, '', ''],
  ['TASAKI', 'balance 戒指 neo', 'R4281018B', 'balance', '戒指', 'Akoya 珍珠 / 18K 樱花金', ['11 号', '13 号'], 407000, 'ring', 350, '热门', ''],
  ['TASAKI', 'danger 耳环 fang', 'E4469018B', 'danger', '耳饰', 'Akoya 珍珠 / 18K 黄金', ['单只'], 198000, 'earring', 45, '新品', ''],
  ['AHKAH', 'Heart Pavé 小红心项链', 'AC1196013800', 'Heart', '项链', '18K 黄金 / 红宝石', ['40cm'], 84700, 'necklace', 355, '热门', ''],
  ['agete', 'K10 月光石戒指', '10122101011', 'Classic', '戒指', 'K10 黄金 / 月光石', ['9 号', '11 号'], 39600, 'ring', 190, '', ''],
  ['agete', 'K10 淡水珍珠耳钉', '10121121043', 'Classic', '耳饰', 'K10 黄金 / 淡水珍珠', ['单只'], 14300, 'earring', 60, '新品', ''],
  ['Longines', 'DolceVita 多情系列 女表', 'L5.255.4.71.6', 'DolceVita', '女表', '精钢', ['银色表盘'], 225500, 'watch', 205, '', ''],
  ['Longines', 'Master 名匠系列 40mm', 'L2.793.4.78.6', 'Master Collection', '男表', '精钢', ['银色表盘', '蓝色表盘'], 399300, 'watch', 225, '热门', ''],
];

export function demoRows(imageBase) {
  const rows = [];
  for (const [brand, name, modelNo, series, category, material, variants, price, kind, hue, tags, procurement] of P) {
    const isSize = /^(\d+( 号)?|\d+cm|[SML]|小号|中号)$/.test(variants[0]);
    variants.forEach((v, i) => rows.push({
      品牌: brand, 款式名称: name, 型号: modelNo, 系列: series, 分类: category, 材质: material,
      [isSize ? '尺寸' : '颜色']: v, 官网含税价: price + (isSize ? i * Math.round(price * 0.01 / 100) * 100 : 0),
      图片链接: i === 0 ? [0, 14, -12].map((d) => `${imageBase}/${kind}/${(hue + d + 360) % 360}.svg`).join('|') : '',
      官网链接: '', 标签: i === 0 ? tags : '', 采购方式: procurement,
      商品说明: i === 0 ? `${series} 系列，${material}。\n演示数据：款式和价格为近似值，以官网实时信息为准。` : '', 上架: '是',
    }));
  }
  return rows;
}
