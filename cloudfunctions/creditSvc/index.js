// cloudfunctions/creditSvc/index.js
// [M4-1] 信用分：get（本人查分 + 分档 + 明细分页 + 权益）/ adjust（按 reason 查规则表）
// 硬规则（A2）：adjust **绝不接受** amount / score / delta 任何分值字段，分值只由 CREDIT_RULES 决定。
// 分档与规则表均为 [假设·A 裁定]，已写入 docs/云函数契约.md 与步骤13-交付说明.md。
// 禁止：不输出 error 级日志、不接支付、不建新集合。

const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const _ = db.command;

// action → { 参数规则 }；参数规则：'type' 可选，'type!' 必填
const ACTIONS = {
  get: {
    params: { page: 'number', pageSize: 'number' },
    todo: 'M4-1 已实装：本人信用分 + 分档 + 明细分页 + 权益说明'
  },
  adjust: {
    // A2：只有 reason + refId（+ 内部定位用的 userId / refType），没有 delta / score / amount
    params: { userId: 'string', reason: 'string!', refType: 'string', refId: 'string' },
    todo: 'M4-1 已实装：按 reason 查 CREDIT_RULES，服务端算分值，幂等 userId+reason+refId'
  }
};

// [假设·A 裁定] 信用分规则表：分值只在这里，前端与调用方都传不进来
const CREDIT_RULES = {
  deal_completed: { delta: 2, label: '完成一笔交易' },
  rental_returned_ontime: { delta: 1, label: '按时归还' },
  order_cancelled_paid: { delta: -1, label: '付款后取消' },
  dispute_lost: { delta: -5, label: '纠纷判负' },
  rental_overdue: { delta: -3, label: '租用逾期' }
};

const CREDIT_MIN = 0;
const CREDIT_MAX = 150;
const PAGE_SIZE = 20;

// [假设] 分档：0-59 受限 / 60-89 正常 / 90-150 优质
const LEVELS = [
  { key: 'good', text: '优质', min: 90, max: CREDIT_MAX, desc: '押金可减免，纠纷优先处理' },
  { key: 'normal', text: '正常', min: 60, max: 89, desc: '可正常发布、下单与租用' },
  { key: 'limited', text: '受限', min: 0, max: 59, desc: '租用需人工审核，发布受限' }
];

// 权益说明：[假设·A 裁定]——v2.0 F5-06 原文不在仓库，先按方案口径拟 3 条，待 A 用原文替换
const BENEFITS = [
  { minScore: 90, text: '租用押金可减免（优质档）' },
  { minScore: 80, text: '可发起租用与发布物品' },
  { minScore: 60, text: '正常参与交易与笔记接力' }
];

const RECORD_FIELDS = ['_id', 'delta', 'reason', 'refType', 'refId', 'scoreAfter', 'createdAt'];

function ok(data) {
  return { code: 0, data: data === undefined ? null : data, msg: 'ok' };
}

function fail(code, msg) {
  return { code: code, data: null, msg: msg || '操作失败' };
}

function validate(params, rules) {
  const keys = Object.keys(rules);
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    const rule = rules[key];
    const required = rule.charAt(rule.length - 1) === '!';
    const type = required ? rule.slice(0, -1) : rule;
    const val = params[key];
    const empty = val === undefined || val === null || val === '';
    if (empty) {
      if (required) return fail(2001, '缺少参数：' + key);
      continue;
    }
    if (type === 'array' && !Array.isArray(val)) return fail(2001, '参数类型错误：' + key);
    if (type === 'object' && (typeof val !== 'object' || Array.isArray(val))) return fail(2001, '参数类型错误：' + key);
    if (type === 'string' && typeof val !== 'string') return fail(2001, '参数类型错误：' + key);
    if (type === 'number' && typeof val !== 'number') return fail(2001, '参数类型错误：' + key);
    if (type === 'integer' && (!Number.isInteger(val) || val < 0)) return fail(2001, '参数类型错误：' + key);
    if (type === 'boolean' && typeof val !== 'boolean') return fail(2001, '参数类型错误：' + key);
  }
  return null;
}

function toIso(value) {
  if (!value) {
    return null;
  }
  return value instanceof Date ? value.toISOString() : value;
}

function clampScore(value) {
  const n = Math.round(Number(value) || 0);
  if (n < CREDIT_MIN) {
    return CREDIT_MIN;
  }
  if (n > CREDIT_MAX) {
    return CREDIT_MAX;
  }
  return n;
}

function levelOf(score) {
  for (let i = 0; i < LEVELS.length; i += 1) {
    if (score >= LEVELS[i].min && score <= LEVELS[i].max) {
      return LEVELS[i];
    }
  }
  return LEVELS[LEVELS.length - 1];
}

function reasonText(reason) {
  return CREDIT_RULES[reason] ? CREDIT_RULES[reason].label : String(reason || '');
}

async function getUserByOpenid(openid) {
  if (!openid) {
    return null;
  }
  const res = await db.collection('users').where({ _openid: String(openid) }).limit(1).get();
  return res.data && res.data[0] ? res.data[0] : null;
}

function recordOf(row) {
  const out = {};
  for (let i = 0; i < RECORD_FIELDS.length; i += 1) {
    out[RECORD_FIELDS[i]] = row[RECORD_FIELDS[i]];
  }
  out.createdAt = toIso(row.createdAt);
  out.reasonText = reasonText(row.reason);
  return out;
}

/** get：本人信用分 + 分档 + 明细分页 + 权益 */
async function getCredit(event, openid) {
  if (!openid) {
    return fail(1001, '请先登录');
  }
  const user = await getUserByOpenid(openid);
  if (!user) {
    return fail(2002, '用户不存在，请先在「我的」页完成登录');
  }
  const score = clampScore(user.creditScore === undefined ? 80 : user.creditScore);
  const level = levelOf(score);

  const page = Math.max(1, parseInt(event.page, 10) || 1);
  const pageSize = Math.min(20, Math.max(1, parseInt(event.pageSize, 10) || PAGE_SIZE));
  const where = { userId: openid, deleted: _.neq(true) };
  const coll = db.collection('credit_records');
  const results = await Promise.all([
    coll.where(where).count(),
    coll.where(where).orderBy('createdAt', 'desc').skip((page - 1) * pageSize).limit(pageSize).get()
  ]);
  const total = results[0].total;
  const records = (results[1].data || []).map(recordOf);

  return ok({
    creditScore: score,
    min: CREDIT_MIN,
    max: CREDIT_MAX,
    level: level.key,
    levelText: level.text,
    levelDesc: level.desc,
    benefits: BENEFITS,
    records: records,
    total: total,
    hasMore: page * pageSize < total,
    page: page,
    pageSize: pageSize
  });
}

/** adjust：按 reason 查表算分；禁收任何分值；幂等键 userId+reason+refId */
async function adjustCredit(event, openid) {
  const reason = String(event.reason || '');
  const rule = CREDIT_RULES[reason];
  if (!rule) {
    return fail(2001, '不支持的信用变更原因');
  }

  // 有用户上下文时只能调自己；无上下文（云函数内部调用）才允许指定 userId
  const requested = String(event.userId || '');
  if (openid && requested && requested !== openid) {
    return fail(5001, '只能调整本人的信用分');
  }
  const targetId = requested || openid;
  if (!targetId) {
    return fail(1001, '缺少用户标识');
  }

  const refId = String(event.refId || '');
  const refType = String(event.refType || '');

  const user = await getUserByOpenid(targetId);
  if (!user) {
    return fail(2002, '目标用户不存在');
  }

  try {
    // 幂等：同一 userId + reason + refId 只生效一次
    if (refId) {
      const dup = await db.collection('credit_records').where({
        userId: targetId,
        reason: reason,
        refId: refId
      }).limit(1).get();
      if (dup.data && dup.data.length > 0) {
        return fail(2004, '该信用变更已处理');
      }
    }

    const before = Number(user.creditScore);
    const scoreAfter = clampScore((Number.isFinite(before) ? before : 80) + rule.delta);
    const now = db.serverDate();

    await db.collection('users').doc(user._id).update({
      data: { creditScore: scoreAfter, updatedAt: now }
    });
    await db.collection('credit_records').add({
      data: {
        userId: targetId,
        delta: rule.delta,
        reason: reason,
        refType: refType,
        refId: refId,
        scoreAfter: scoreAfter,
        createdAt: now,
        updatedAt: now,
        deleted: false
      }
    });
    // 关键操作留痕（audit_logs 为 T4，仅云函数可写）
    await db.collection('audit_logs').add({
      data: {
        actorId: openid || 'system',
        action: 'credit_adjust',
        targetType: 'user',
        targetId: targetId,
        before: { creditScore: Number.isFinite(before) ? before : null },
        after: { creditScore: scoreAfter },
        result: 'success',
        reason: reason,
        refId: refId,
        createdAt: now,
        updatedAt: now,
        deleted: false
      }
    });

    return ok({
      scoreAfter: scoreAfter,
      delta: rule.delta,
      reason: reason,
      reasonText: rule.label
    });
  } catch (err) {
    console.warn('[creditSvc.adjust] 失败：', (err && err.errMsg) || err);
    return fail(4001, '信用分更新失败，请稍后重试');
  }
}

exports.main = async (event) => {
  const action = event && event.action;
  if (!action || !ACTIONS[action]) {
    return fail(2001, '不支持的 action：' + (action || '(空)'));
  }

  const invalid = validate(event, ACTIONS[action].params);
  if (invalid) return invalid;

  const wxContext = cloud.getWXContext();
  const openid = wxContext.OPENID || '';

  try {
    if (action === 'get') {
      return await getCredit(event, openid);
    }
    if (action === 'adjust') {
      return await adjustCredit(event, openid);
    }
  } catch (err) {
    console.warn('[creditSvc.' + action + '] 失败：', (err && err.errMsg) || err);
    return fail(4001, '操作失败，请稍后重试');
  }

  return fail(2001, '不支持的 action：' + action);
};
