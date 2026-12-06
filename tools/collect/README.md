# 官网商品数据采集

从品牌日本官网读取商品的名称、型号、颜色 / 尺寸、规格编码、日元含税价、分类和官网链接，输出 CSV，可直接在管理后台"商品库 → 批量导入"使用。产物在 [`data/catalog/`](../../data/catalog/)。

```bash
node tools/collect/collect.mjs                  # 全部已支持的品牌（约 1.5 小时）
node tools/collect/collect.mjs tasaki ahkah     # 只跑指定品牌
node tools/collect/collect.mjs tasaki --limit 20 --out /tmp/try   # 试跑
```

选项：`--limit N` 每个品牌最多 N 个商品 · `--out 目录`（默认 `data/catalog`） · `--fresh` 不用缓存 · `--delay 毫秒`（同一站点两次请求的间隔，默认 1500）。

需要 Node 22+，无第三方依赖。网页缓存在 `.cache/collect/`（72 小时内重跑不会重复请求；不提交到仓库）。

## 采集规则

- **只读公开商品页**，遵守各站 `robots.txt`（不允许的路径直接跳过）；同一站点每 1.5 秒最多一次请求。
- 请求头写明是本工具（`GlobalBuyCatalog`），**不伪装浏览器**。官网返回 401 / 403（拒绝程序访问）时立即停止该品牌，不绕过。
- 优先用页面里的标准商品数据（schema.org JSON-LD）或官方商城接口，价格均为**日元含税价**。
- 商品名保留官网日文名（方便买手在日本门店核对）；中文名之后在后台补。
- 图片只记录官网图片链接，不下载。

## 已支持的品牌

| 品牌 | 来源 | 款式 / 规格的划分 |
|---|---|---|
| MIKIMOTO | 站点地图 → 商品页 JSON-LD | 一个型号一款 |
| TASAKI | 站点地图 → 商品页 | 同一设计的不同金属色（如 R-4398-18KYG / -18KWG）合并为一款，金属色作为规格 |
| AHKAH | 官网分类页 → 商品页 JSON-LD | 一个商品编号一款 |
| Longchamp | 站点地图 → 商品页 JSON-LD | 规格编码 = 型号 + 3 位颜色码，按型号合并 |
| Burberry | 站点地图 → 商品页 JSON-LD | 官网每个颜色是独立商品，按款式名称合并；不含香水美妆、童装 |
| BAO BAO ISSEY MIYAKE / ISSEY MIYAKE | 官方商城商品接口 | 一个货号一款，颜色 × 尺寸为规格；ISSEY MIYAKE 只收包袋和配饰 |

## 暂时采集不了的品牌

| 品牌 | 原因 |
|---|---|
| Louis Vuitton、Dior、Celine、Cartier、Bulgari、Moncler、Van Cleef & Arpels | 官网拒绝程序访问（403） |
| Gucci、Longines | 连接被对方断开 |
| Loewe、agete | 按访问者 IP 跳转到海外站，拿不到日本价格（服务器在日本时可再试） |
| Prada | 日本站的站点地图里没有商品页 |
| Tiffany & Co. | 商品列表由脚本动态加载，页面里没有商品数据 |

这些品牌请用后台"批量导入"的模板手工整理（`GET /api/admin/catalog/import-template`，或后台导入页"下载模板"），或在客户询价时逐个录入。

## 导入注意

- 每个文件不超过 2000 行（后台单次导入上限），超过时自动拆成 `xxx-1.csv`、`xxx-2.csv`，同一款式不会被拆开。
- "分类"为空的行可以导入，但不能上架；在后台补分类后再上架。
- 导入不会自动上架：导入后在"商品库"按品牌筛选，批量上架。
- 重新采集后再导入即可更新官网价（价格变化自动记入价格历史）。

## 新增品牌

在 `brands/` 下加一个文件，导出 `{ key, brand, collect({ f, log, limit }) }`，`collect` 返回行数组（字段同导入模板），然后在 `collect.mjs` 的 `ADAPTERS` 里登记。分类规则在 `lib/category.mjs`。
