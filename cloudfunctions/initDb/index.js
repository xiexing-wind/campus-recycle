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
  ping: { params: {}, todo: 'M1：返回调用者 openid，便于配置白名单' }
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

  // 幂等：重复调用只补建缺失集合，不报错、不改已有数据
  const data = await initCollections();
  // 只记录汇总，不落库（audit_logs 未建好时不阻塞）
  console.log('[initDb] created=' + data.created + ' skipped=' + data.skipped + ' errors=' + data.errors);
  return ok(data);
};
