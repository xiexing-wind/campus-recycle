# initDb 开发期动作（已从代码删除，仅供临时恢复）

> **M5-2 上架版已删除以下 6 个动作**，`cloudfunctions/initDb` 现在只剩 `init`（幂等建 18 个集合，不需要白名单，不返回 openid）。
> `tools/` 已被 `project.config.json` 的 `packOptions.ignore` 排除，**本文件不会进小程序包**。

## 一、被删除的 6 个动作

| action | 原来做什么 | 风险 |
| --- | --- | --- |
| `ping` | 返回调用者 openid 与是否管理员，用于配置白名单 | 泄露 openid |
| `seedCategories` | 幂等写入 6 条分类（固定 `_id`） | 正式库可复用于初始化 |
| `seedDemo` | 写入 6 条 `[演示]` 商品并回填图片 | 演示数据，绝不可上线 |
| `seedWallet` | 给本人钱包注入 `balance=10000` 分 | **凭空造钱** |
| `fixDemoOwnership` | 把演示商品与租用单的物主改成本人 | 篡改数据归属 |
| `closeActiveRentals` | 批量关闭进行中租用单并退押金 | 线上不可有批量改状态入口 |

## 二、正式库初始化仍需要的分类数据

`init` 只建集合、不写数据。新环境部署后，6 条分类需要**手动导入一次**（云开发控制台 → 数据库 → `categories` → 导入 JSON），内容与 F2-02 原文一致：

```js
const SEED_CATEGORIES = [
  { _id: 'cat_textbook', name: '教材', iconMark: '📚', order: 1 },
  { _id: 'cat_digital', name: '数码', iconMark: '📷', order: 2 },
  { _id: 'cat_cloth', name: '服饰', iconMark: '👕', order: 3 },
  { _id: 'cat_music', name: '乐器', iconMark: '🎸', order: 4 },
  { _id: 'cat_sport', name: '运动', iconMark: '🏃', order: 5 },
  { _id: 'cat_life', name: '生活', iconMark: '🧺', order: 6 }
];
```

按上面数组建 6 条文档，额外补字段：`status: 'active'`、`parentId: null`、`createdAt/updatedAt`（当前时间）、`deleted: false`。

## 三、临时恢复「灌演示数据」的做法（**仅本地演示环境**）

1. 把下面片段临时贴回 `cloudfunctions/initDb/index.js` 的 `ACTIONS` 与 `exports.main` 里。
2. 本地部署执行一次，**执行完立刻删除并重新部署**。
3. 生产环境严禁恢复。

```js
// 1) ACTIONS 里加回（注意逗号）
seedDemo: { params: {} },

// 2) exports.main 里、initCollections() 之前加回
if (action === 'seedDemo') {
  const SEED_DEMO_ITEMS = [
    { _id: 'demo_item_01', title: '[演示] 高数教材（上下册）', categoryId: 'cat_textbook', condition: 'good', tradeModes: ['buy', 'barter'], buyPrice: 1500, areaText: '3 号楼 · 自提', image: '/assets/demo/demo_item_01.jpg' },
    { _id: 'demo_item_02', title: '[演示] iQOO 手机 8 成新', categoryId: 'cat_digital', condition: 'good', tradeModes: ['buy'], buyPrice: 68000, areaText: '图书馆东门', image: '/assets/demo/demo_item_02.jpg' },
    { _id: 'demo_item_03', title: '[演示] 白色猫咪印花 T 恤', categoryId: 'cat_cloth', condition: 'new', tradeModes: ['buy', 'barter'], buyPrice: 2500, areaText: '2 号楼 · 面交', image: '/assets/demo/demo_item_03.jpg' },
    { _id: 'demo_item_04', title: '[演示] 黑色民谣吉他', categoryId: 'cat_music', condition: 'fair', tradeModes: ['buy', 'rent'], buyPrice: 38000, areaText: '2 号楼 · 面交', image: '/assets/demo/demo_item_04.jpg', rentConfig: { depositAmount: 20000, pricePerUse: 500, pricePerDay: 800, autoRenew: false } },
    { _id: 'demo_item_05', title: '[演示] 可调节哑铃一对', categoryId: 'cat_sport', condition: 'good', tradeModes: ['buy'], buyPrice: 6000, areaText: '体育馆 · 自提', image: '/assets/demo/demo_item_05.jpg' },
    { _id: 'demo_item_06', title: '[演示] 头戴式降噪耳机', categoryId: 'cat_digital', condition: 'good', tradeModes: ['buy', 'rent'], buyPrice: 12000, areaText: '图书馆东门', image: '/assets/demo/demo_item_06.jpg', rentConfig: { depositAmount: 20000, pricePerUse: 500, pricePerDay: 800, autoRenew: false } }
  ];
  const results = [];
  for (let i = 0; i < SEED_DEMO_ITEMS.length; i += 1) {
    const it = SEED_DEMO_ITEMS[i];
    try {
      const snap = await db.collection('items').doc(it._id).get();
      if (snap && snap.data) { results.push({ item: it._id, result: 'skipped' }); continue; }
    } catch (e) { /* 不存在 */ }
    await db.collection('items').doc(it._id).set({
      data: {
        sellerId: 'demo_seller', isDemo: true, title: it.title, description: '演示数据',
        categoryId: it.categoryId, images: it.image ? [it.image] : [], condition: it.condition,
        tradeModes: it.tradeModes, buyPrice: it.buyPrice, barterWanted: '',
        rentConfig: it.rentConfig || {}, campusId: 'campus_demo_001', areaText: it.areaText || '',
        status: 'on_sale', noteId: '', noteVisibility: 'private', viewCount: 0, wantCount: 0,
        likeCount: 0, relayCount: 0, deleted: false, createdAt: db.serverDate(), updatedAt: db.serverDate()
      }
    });
    results.push({ item: it._id, result: 'created' });
  }
  return ok({ results: results });
}
```

> **注意**：`seedWallet`（造钱）与 `fixDemoOwnership`（改物主）不建议恢复；演示余额改用「钱包 → 模拟充值」，自购自租改用标题带 `[演示]` 前缀的演示商品（代码里对 `[演示]` 与 `isDemo` 都放行）。

## 四、恢复前的检查

- 确认当前环境是**开发环境**而不是正式环境（`config/env.js` 的 `CLOUD_ENV`）。
- 执行完立刻删除代码并重新「上传并部署」。
- 恢复后跑一次 `python tools/run_all.py`，其中 `check_m5_2.py` 会报「initDb 只剩 init」失败——这是**预期**的，说明你还没删干净。
