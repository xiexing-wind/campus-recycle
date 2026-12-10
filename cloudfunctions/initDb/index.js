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
  seedWallet: { params: {}, todo: 'M1-4 开发期造数：本人钱包注入 balance=10000 分' }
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
