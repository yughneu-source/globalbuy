# 官网商品数据

由 [`tools/collect`](../../tools/collect/README.md) 从品牌日本官网采集（2026-12-06），可直接在后台"商品库 → 批量导入"使用，或用 `tools/collect/import.mjs` 导入。价格为日元含税价；商品名为官网日文名。

| 文件 | 品牌 | 款式 | 规格 | 说明 |
|---|---|---|---|---|
| mikimoto.csv | MIKIMOTO | 838 | 838 | 19 个官网未公开价格；40 个生活杂货（相框、托盘等）未分类 |
| tasaki.csv | TASAKI | 531 | 589 | 128 个高级珠宝官网标"お問い合わせ"，无公开价格，只能询价 |
| ahkah.csv | AHKAH | 614 | 614 | |
| longchamp.csv | Longchamp | 543 | 1250 | 18 个（手套、袜子等）未分类 |
| burberry-1.csv / burberry-2.csv | Burberry | 1501 | 3061 | 不含香水美妆、童装；94 个（泳装、伞、毯子、宠物用品等）未分类 |
| isseymiyake.csv | BAO BAO ISSEY MIYAKE / ISSEY MIYAKE | 246 | 680 | ISSEY MIYAKE 只收包袋和配饰 |
| **合计** | 7 个品牌 | **4273** | **7032** | |

缺分类或缺价格的款式可以导入，但不能上架。`summary.json` 是本次采集的统计。
