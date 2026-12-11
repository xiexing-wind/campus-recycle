// cloudfunctions/creditSvc/index.js
// [M4-1] 信用分：get（本人查分 + 分档 + 明细分页 + 权益）/ adjust（按规则表算分）
// [M4-2] adjust 收紧为只收 reason + refId：按 refId 回查 orders/rentals 推导当事人（买方/卖方、租客/物主）
//        双方各加一次分，幂等键 userId + reason + refId + 角色后缀。
// 硬规则（A1/A2）：adjust **绝不接受** userId / refType / amount / score / delta，分值与当事人全部服务端决定。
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
    // A1（M4-2）：只收 reason + refId，**不接受任何 userId / refType / 分值**
    params: { reason: 'string!', refId: 'string' },
    todo: 'M4-2 已实装：按 refId 回查 orders/rentals 推导当事人，双方加分；状态不符 5001'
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

// [M4-2] 由 refId 回查业务单据推导当事人：当事人与分值全部服务端决定
const REF_TRIGGERS = {
  deal_completed: {
    collection: 'orders',
    needStatus: 'completed',
    parties: [
      { field: 'buyerId', suffix: 'buyer' },
      { field: 'sellerId', suffix: 'seller' }
    ]
  },
  rental_returned_ontime: {
    collection: 'rentals',
    needStatus: 'settled',
    parties: [
      { field: 'renterId', suffix: 'renter' },
      { field: 'ownerId', suffix: 'owner' }
    ]
  }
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

/**
 * adjust（M4-2）：只收 reason + refId；按 refId 回查业务单据推导当事人，双方各加分。
 * 状态不符 / 单据不存在 → 5001，不发分；幂等键 userId + reason + refId + 角色后缀。
 */
async function adjustCredit(event, openid) {
  const reason = String(event.reason || '');
  const rule = CREDIT_RULES[reason];
  if (!rule) {
    return fail(2001, '不支持的信用变更原因');
  }
  const trigger = REF_TRIGGERS[reason];
  if (!trigger) {
    // order_cancelled_paid / dispute_lost / rental_overdue 暂无可推导的单据来源
    return fail(5001, '该原因暂无自动触发来源，待后续步骤定义');
  }
  const refId = String(event.refId || '');
  if (!refId) {
    return fail(2001, '缺少 refId');
  }

  try {
    const docRes = await db.collection(trigger.collection).where({ _id: refId }).limit(1).get();
    const doc = docRes.data && docRes.data[0] ? docRes.data[0] : null;
    if (!doc) {
      return fail(5001, '业务单据不存在，不发信用分');
    }
    if (doc.status !== trigger.needStatus) {
      return fail(5001, '业务单据状态不符，不发信用分');
    }

    const now = db.serverDate();
    const results = [];
    for (let i = 0; i < trigger.parties.length; i += 1) {
      const party = trigger.parties[i];
      const targetId = String(doc[party.field] || '');
      if (!targetId) {
        continue;
      }
      const recordRefId = refId + '_' + party.suffix;

      // 幂等：同一当事人 + reason + refId + 角色只生效一次
      const dup = await db.collection('credit_records').where({
        userId: targetId,
        reason: reason,
        refId: recordRefId
      }).limit(1).get();
      if (dup.data && dup.data.length > 0) {
        results.push({ userId: targetId, role: party.suffix, applied: false, reason: 'duplicate' });
        continue;
      }

      const user = await getUserByOpenid(targetId);
      if (!user) {
        results.push({ userId: targetId, role: party.suffix, applied: false, reason: 'no user' });
        continue;
      }

      const before = Number(user.creditScore);
      const scoreAfter = clampScore((Number.isFinite(before) ? before : 80) + rule.delta);

      await db.collection('users').doc(user._id).update({
        data: { creditScore: scoreAfter, updatedAt: now }
      });
      await db.collection('credit_records').add({
        data: {
          userId: targetId,
          delta: rule.delta,
          reason: reason,
          refType: trigger.collection,
          refId: recordRefId,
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
          refId: recordRefId,
          createdAt: now,
          updatedAt: now,
          deleted: false
        }
      });
      results.push({ userId: targetId, role: party.suffix, applied: true, scoreAfter: scoreAfter });
    }

    return ok({
      reason: reason,
      reasonText: rule.label,
      refId: refId,
      delta: rule.delta,
      applied: results.filter(function (r) { return r.applied; }).length,
      results: results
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
