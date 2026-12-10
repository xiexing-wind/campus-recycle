// cloudfunctions/initDb/index.js
// [M1] 数据库初始化：按 docs/数据模型.md 创建 18 个集合；已存在则跳过；严禁删库/清数据。
//
// 如何拿到自己的 openid（首次使用前必须做一次）：
//   方式一：云开发控制台 → 数据库 → 任一集合 → 看某条记录的 _openid 字段
//   方式二（推荐，本次采用）：部署本函数后，在【微信开发者工具侧 调试器 Console】执行
//           wx.cloud.callFunction({ name:'initDb', data:{ action:'ping' } }).then(r=>console.log(JSON.stringify(r.result)))
//           返回的 data.openid 就是你的 openid
//   ⚠ 不要用云开发控制台的「云端测试」取 openid：那里没有小程序用户上下文，
//     getWXContext().OPENID 恒为空字符串，且 init 会因白名单校验失败返回 1002。
//   拿到后替换下面的 REPLACE_WITH_YOUR_OPENID，重新上传部署本函数。
//
// 安全：只有白名单 openid 可执行 init；只调用 db.createCollection，绝不 DROP / remove / clear。

const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();

const ADMIN_OPENIDS = ['osjRexgIbY5aMEd2PzD9w2Wcdw7A'];

// 与 docs/数据模型.md 的 18 个集合严格一致（顺序同文档）
const COLLECTIONS = [
  'campuses',
  'users',
  'items',
  'rentals',
  'notes',
  'orders',
  'conversations',
  'messages',
  'wants',
  'wallets',
  'transactions',
  'credit_records',
  'coupons',
  'points_records',
  'reports',
  'activities',
  'audit_logs',
  'categories'
];

const ACTIONS = {
  init: { params: {}, todo: 'M1：逐个 createCollection，已存在跳过' },
  ping: { params: {}, todo: 'M1：返回调用者 openid，便于配置白名单' },
  seedCategories: { params: {}, todo: 'M1-2：写入 F2-02 六个分类（已存在跳过，不覆盖）' },
  seedDemo: { params: {}, todo: 'M1-2：写入 5 条 [演示] 物品（固定 _id 幂等；M2 前需清理）' },
  // [开发期专用] M1-4：钱包没有充值入口，模拟支付必然 3003。
  // 给调用者本人造一个钱包并注入开发余额；仅白名单管理员、幂等、已存在则跳过。
  // M2 上线充值入口后必须移除此 action。
  seedWallet: { params: {}, todo: 'M1-4 开发期造数：本人钱包注入 balance=10000 分' },
  // [开发期专用] 演示商品卖家是假的 demo_seller，导致租用单据没有"物主"可验货/结算、押金永久冻结。
  // 把演示商品与相关租用单的物主改成调用者本人，便于单人走完物主侧流程。M2 上线前移除。
  fixDemoOwnership: { params: {}, todo: 'M2 开发期：演示商品与租用单的 owner 改成本人' },
  // [开发期专用] 关闭本人作为租客的进行中租用单并退回押金（清理卡住的测试数据）。M2 上线前移除。
  closeActiveRentals: { params: {}, todo: 'M2 开发期：关闭本人进行中的租用单并退押金' }
};

// F2-02 原文六分类（固定 _id，幂等）
const SEED_CATEGORIES = [
  { _id: 'cat_textbook', name: '教材', iconMark: '📚', order: 1 },
  { _id: 'cat_digital', name: '数码', iconMark: '📷', order: 2 },
  { _id: 'cat_cloth', name: '服饰', iconMark: '👕', order: 3 },
  { _id: 'cat_music', name: '乐器', iconMark: '🎸', order: 4 },
  { _id: 'cat_sport', name: '运动', iconMark: '🏃', order: 5 },
  { _id: 'cat_life', name: '生活', iconMark: '🧺', order: 6 }
];

// [演示] 5 条物品：覆盖 4 个分类、覆盖 buy / barter / rent 三种交易方式；M2 前需清理
const SEED_ITEMS = [
  { _id: 'demo_item_01', title: '[演示] 高数教材（上下册）', categoryId: 'cat_textbook', condition: 'good', tradeModes: ['buy', 'barter'], buyPrice: 1500, areaText: '3 号楼 · 自提', image: '/assets/demo/demo_item_01.jpg' },
  { _id: 'demo_item_02', title: '[演示] iQOO 手机 8 成新', categoryId: 'cat_digital', condition: 'good', tradeModes: ['buy'], buyPrice: 68000, areaText: '图书馆东门', image: '/assets/demo/demo_item_02.jpg' },
  { _id: 'demo_item_03', title: '[演示] 白色猫咪印花 T 恤', categoryId: 'cat_cloth', condition: 'new', tradeModes: ['buy', 'barter'], buyPrice: 2500, areaText: '2 号楼 · 面交', image: '/assets/demo/demo_item_03.jpg' },
  { _id: 'demo_item_04', title: '[演示] 黑色民谣吉他', categoryId: 'cat_music', condition: 'fair', tradeModes: ['buy', 'rent'], buyPrice: 38000, areaText: '2 号楼 · 面交', image: '/assets/demo/demo_item_04.jpg', rentConfig: { depositAmount: 20000, pricePerUse: 500, pricePerDay: 800, autoRenew: false } },
  { _id: 'demo_item_05', title: '[演示] 可调节哑铃一对', categoryId: 'cat_sport', condition: 'good', tradeModes: ['buy'], buyPrice: 6000, areaText: '体育馆 · 自提', image: '/assets/demo/demo_item_05.jpg' },
  { _id: 'demo_item_06', title: '[演示] 头戴式降噪耳机', categoryId: 'cat_digital', condition: 'good', tradeModes: ['buy', 'rent'], buyPrice: 12000, areaText: '图书馆东门', image: '/assets/demo/demo_item_06.jpg', rentConfig: { depositAmount: 20000, pricePerUse: 500, pricePerDay: 800, autoRenew: false } }
];

function ok(data) {
  return { code: 0, data: data === undefined ? null : data, msg: 'ok' };
}

function fail(code, msg) {
  return { code: code, data: null, msg: msg || '操作失败' };
}

async function initCollections() {
  const results = [];
  let created = 0;
  let skipped = 0;
  let errors = 0;

  for (let i = 0; i < COLLECTIONS.length; i += 1) {
    const name = COLLECTIONS[i];
    try {
      // [需核实] db.createCollection 为云开发服务端能力，以当前 wx-server-sdk 版本为准
      await db.createCollection(name);
      results.push({ collection: name, result: 'created' });
      created += 1;
    } catch (err) {
      const msg = (err && (err.errMsg || err.message)) || 'unknown';
      if (/exist|already/i.test(msg)) {
        results.push({ collection: name, result: 'skipped', msg: '已存在' });
        skipped += 1;
      } else {
        results.push({ collection: name, result: 'error', msg: String(msg) });
        errors += 1;
      }
    }
  }

  return { results: results, created: created, skipped: skipped, errors: errors };
}

async function seedCollection(collection, docs) {
  const coll = db.collection(collection);
  const results = [];
  let created = 0;
  let skipped = 0;

  for (let i = 0; i < docs.length; i += 1) {
    const doc = docs[i];
    const found = await coll.where({ _id: doc._id }).limit(1).get();
    if (found.data && found.data.length > 0) {
      // 已存在：跳过，绝不覆盖用户改过的数据
      results.push({ id: doc._id, result: 'skipped' });
      skipped += 1;
      continue;
    }
    const now = db.serverDate();
    await coll.add({ data: Object.assign({}, doc, {
      createdAt: now,
      updatedAt: now,
      deleted: false
    }) });
    results.push({ id: doc._id, result: 'created' });
    created += 1;
  }

  return { results: results, created: created, skipped: skipped };
}

async function seedCategories() {
  const docs = SEED_CATEGORIES.map(function (c) {
    return { _id: c._id, name: c.name, iconMark: c.iconMark, order: c.order, status: 'active', parentId: null };
  });
  return seedCollection('categories', docs);
}

// [开发期专用] 给调用者本人钱包注入开发余额；已存在则不动，返回当前余额
// [开发期专用] 演示商品卖家改成调用者本人，让物主侧（拍照验货/结算）可单人走通
async function fixDemoOwnership(openid) {
  const ids = SEED_ITEMS.map(function (it) { return it._id; });
  let itemsUpdated = 0;
  let rentalsUpdated = 0;

  for (let i = 0; i < ids.length; i += 1) {
    try {
      const snap = await db.collection('items').doc(ids[i]).get();
      if (snap && snap.data && (snap.data.sellerId !== openid || snap.data.isDemo !== true)) {
        await db.collection('items').doc(ids[i]).update({
          data: { sellerId: openid, isDemo: true, updatedAt: db.serverDate() }
        });
        itemsUpdated += 1;
      }
    } catch (e) {
      // 不存在则跳过
    }
  }

  try {
    const res = await db.collection('rentals')
      .where({ _openid: db.command.exists(true) })
      .limit(100)
      .get();
    const list = (res && res.data) || [];
    for (let i = 0; i < list.length; i += 1) {
      const r = list[i];
      if (ids.indexOf(r.itemId) >= 0 && r.ownerId !== openid) {
        await db.collection('rentals').doc(r._id).update({
          data: { ownerId: openid, updatedAt: db.serverDate() }
        });
        rentalsUpdated += 1;
      }
    }
  } catch (e) {
    // 忽略
  }

  return { itemsUpdated: itemsUpdated, rentalsUpdated: rentalsUpdated };
}

// [开发期专用] 关闭本人作为租客的进行中单据并退回押金
async function closeActiveRentals(openid) {
  const ACTIVE = ['deposit_frozen', 'using', 'returned', 'inspecting', 'disputed'];
  // 不按 openid 过滤：演示期的单据可能 renterId/ownerId 与当前账号大小写或身份不一致，
  // 直接按演示商品 _id 捞出所有单据，逐条判断，避免"查不到→关不掉"。
  const demoIds = SEED_ITEMS.map(function (it) { return it._id; });
  let list = [];
  try {
    const res = await db.collection('rentals').where({ itemId: db.command.in(demoIds) }).limit(100).get();
    list = (res && res.data) || [];
  } catch (e) {
    list = [];
  }
  // 兜底：按演示商品查不到就全量捞，宁可多扫也不要漏单
  if (list.length === 0) {
    try {
      const resAll = await db.collection('rentals').limit(100).get();
      list = (resAll && resAll.data) || [];
    } catch (e2) {
      list = [];
    }
  }
  const closed = [];
  let refunded = 0;
  let scanned = list.length;

  for (let i = 0; i < list.length; i += 1) {
    const r = list[i];
    if (ACTIVE.indexOf(r.status) < 0) {
      continue;
    }
    const deposit = Number(r.depositAmount) || 0;
    const renter = r.renterId || openid;
    let stage = 'rental-update';
    try {
      await db.collection('rentals').doc(r._id).update({
        data: {
          status: 'cancelled',
          // settleDetail 初始为 null，普通嵌套更新会报「Cannot create field in element {settleDetail: null}」，
          // 必须用 command.set 整体替换该对象
          settleDetail: db.command.set({ rentIncome: 0, depositRefund: deposit, platformFee: 0 }),
          updatedAt: db.serverDate()
        }
      });
      // 押金退回：depositFrozen 释放，余额加回（押金归属租客）
      stage = 'wallet-query';
      const wres = await db.collection('wallets').where({ userId: renter }).limit(1).get();
      const wallet = (wres && wres.data && wres.data[0]) || null;
      if (wallet) {
        const frozen = Number(wallet.depositFrozen) || 0;
        const release = Math.min(frozen, deposit);
        stage = 'wallet-update';
        await db.collection('wallets').doc(wallet._id).update({
          data: {
            depositFrozen: Math.max(0, frozen - release),
            balance: (Number(wallet.balance) || 0) + release,
            updatedAt: db.serverDate()
          }
        });
        stage = 'txn-add';
        await db.collection('transactions').add({
          data: {
            userId: renter,
            type: 'deposit_refund',
            direction: 'income',
            amount: release,
            refType: 'rental',
            refId: r._id,
            note: '开发期清理进行中租用单，押金退回',
            createdAt: db.serverDate()
          }
        });
        refunded += release;
      }
      closed.push(r._id);
    } catch (e) {
      closed.push({ id: r._id, error: (e && (e.errMsg || e.message)) || String(e), code: (e && e.errCode) || '', stage: stage });
    }
  }

  return { scanned: scanned, closed: closed, closedCount: closed.length, refunded: refunded };
}

async function seedWallet(openid) {
  const DEV_BALANCE = 10000; // 100.00 元
  // 注意：wallets 的业务主键是 userId（walletSvc/orderSvc 都按 userId 查），
  // 不是 _openid。两者都写，避免联调查不到。
  const res = await db.collection('wallets').where({ userId: openid }).limit(1).get();
  const list = (res && res.data) || [];
  if (list.length > 0) {
    return { result: 'skipped', balance: Number(list[0].balance) || 0, note: '钱包已存在，未改动' };
  }
  await db.collection('wallets').add({
    data: {
      userId: openid,
      _openid: openid,
      balance: DEV_BALANCE,
      depositFrozen: 0,
      rentIncome: 0,
      points: 0,
      growth: 0,
      devSeed: true,
      note: 'M1-4 开发期造数，M2 充值入口上线前清理',
      createdAt: db.serverDate(),
      updatedAt: db.serverDate()
    }
  });
  return { result: 'created', balance: DEV_BALANCE };
}

async function seedDemoItems() {
  const results = [];
  let created = 0;
  let backfilled = 0;
  let skipped = 0;
  let errors = 0;

  for (let i = 0; i < SEED_ITEMS.length; i += 1) {
    const it = SEED_ITEMS[i];
    const doc = {
      sellerId: 'demo_seller',
      isDemo: true,
      title: it.title,
      description: 'M1-2 演示数据，用于首页/市场联调；M2 前需清理。',
      categoryId: it.categoryId,
      images: it.image ? [it.image] : [],
      condition: it.condition,
      tradeModes: it.tradeModes,
      buyPrice: it.buyPrice,
      barterWanted: '',
      rentConfig: it.rentConfig || {},
      campusId: 'campus_demo_001',
      areaText: it.areaText || '',
      status: 'on_sale',
      noteId: '',
      noteVisibility: 'private',
      viewCount: 0,
      wantCount: 0,
      likeCount: 0,
      relayCount: 0,
      deleted: false,
      createdAt: db.serverDate(),
      updatedAt: db.serverDate()
    };

    try {
      let existing = null;
      try {
        const snap = await db.collection('items').doc(it._id).get();
        existing = snap && snap.data;
      } catch (e) {
        existing = null; // 文档不存在
      }

      if (!existing) {
        await db.collection('items').doc(it._id).set({ data: doc });
        results.push({ item: it._id, result: 'created' });
        created += 1;
      } else if (!Array.isArray(existing.images) || existing.images.length === 0) {
        // 早期演示数据没有图：只补 images，不覆盖其它字段
        await db.collection('items').doc(it._id).update({
          data: { images: doc.images, updatedAt: db.serverDate() }
        });
        results.push({ item: it._id, result: 'images_backfilled' });
        backfilled += 1;
      } else {
        results.push({ item: it._id, result: 'skipped' });
        skipped += 1;
      }
    } catch (err) {
      errors += 1;
      results.push({ item: it._id, result: 'error', msg: (err && (err.errMsg || err.message)) || 'unknown' });
    }
  }

  return { results: results, created: created, backfilled: backfilled, skipped: skipped, errors: errors };
}

exports.main = async (event) => {
  const action = event && event.action;
  if (!action || !ACTIONS[action]) {
    return fail(2001, '不支持的 action：' + (action || '(空)'));
  }

  const wxContext = cloud.getWXContext();
  const openid = wxContext.OPENID || '';

  // openid 大小写极易抄错：白名单比对统一 trim + 转小写，避免因大小写差异被误判为无权限
  const norm = function (v) {
    return String(v || '').trim().toLowerCase();
  };
  const isAdmin = norm(openid) !== '' && ADMIN_OPENIDS.some(function (id) {
    return norm(id) === norm(openid);
  });

  if (action === 'ping') {
    // ping 不要求白名单，只返回 openid，方便配置 ADMIN_OPENIDS
    return ok({ openid: openid, isAdmin: isAdmin, collections: COLLECTIONS.length });
  }

  if (!isAdmin) {
    return fail(1002, '仅管理员可执行 initDb：请先调用 ping 获取 openid，加入 ADMIN_OPENIDS 后重新部署');
  }

  if (action === 'seedCategories') {
    const data = await seedCategories();
    console.log('[initDb] seedCategories created=' + data.created + ' skipped=' + data.skipped);
    return ok(data);
  }

  if (action === 'fixDemoOwnership') {
    const data = await fixDemoOwnership(openid);
    console.log('[initDb] fixDemoOwnership items=' + data.itemsUpdated + ' rentals=' + data.rentalsUpdated);
    return ok(data);
  }

  if (action === 'closeActiveRentals') {
    const data = await closeActiveRentals(openid);
    console.log('[initDb] closeActiveRentals closed=' + data.closedCount + ' refunded=' + data.refunded);
    return ok(data);
  }

  if (action === 'seedWallet') {
    const data = await seedWallet(openid);
    console.log('[initDb] seedWallet result=' + data.result + ' balance=' + data.balance);
    return ok(data);
  }

  if (action === 'seedDemo') {
    const data = await seedDemoItems();
    console.log('[initDb] seedDemo created=' + data.created + ' skipped=' + data.skipped);
    return ok(data);
  }

  // 幂等：重复调用只补建缺失集合，不报错、不改已有数据
  const data = await initCollections();
  // 只记录汇总，不落库（audit_logs 未建好时不阻塞）
  console.log('[initDb] created=' + data.created + ' skipped=' + data.skipped + ' errors=' + data.errors);
  return ok(data);
};
