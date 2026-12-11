// cloudfunctions/initDb/index.js
// [M1] 数据库初始化：按 docs/数据模型.md 创建 18 个集合；已存在则跳过；严禁删库/清数据。
// [M5-2 上架版] 已删除 6 个开发期动作（ping / seedCategories / seedDemo / seedWallet /
//   fixDemoOwnership / closeActiveRentals），只剩 `init` 一个动作：
//   - 不再需要管理员白名单（幂等建集合，集合已存在则跳过）
//   - 不返回任何 openid
//   - 开发期动作的原始实现与恢复方法见 tools/dev/initDb-dev-actions.md（tools/ 不进小程序包）
//
// 安全：只调用 db.createCollection，绝不 DROP / remove / clear。

const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();

// 上架版留空；如需临时恢复管理员操作，见 tools/dev/initDb-dev-actions.md
const ADMIN_OPENIDS = [];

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
  init: { params: {}, todo: '上架版：逐个 createCollection，已存在跳过；不需要白名单，不返回 openid' }
};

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

exports.main = async (event) => {
  const action = event && event.action;
  if (!action || !ACTIONS[action]) {
    return fail(2001, '不支持的 action：' + (action || '(空)'));
  }

  // ADMIN_OPENIDS 上架版为空；保留变量仅为兼容旧部署注释，不做鉴权分支
  if (ADMIN_OPENIDS.length > 0) {
    console.warn('[initDb] ADMIN_OPENIDS 非空，请确认是否误留开发期配置');
  }

  try {
    // 幂等：重复调用只补建缺失集合，不报错、不改已有数据
    const data = await initCollections();
    // 只记录汇总，不落库（audit_logs 未建好时不阻塞）
    console.log('[initDb] created=' + data.created + ' skipped=' + data.skipped + ' errors=' + data.errors);
    return ok(data);
  } catch (err) {
    console.warn('[initDb.init] 失败：', (err && err.errMsg) || err);
    return fail(4001, '初始化失败，请稍后重试');
  }
};
