// cloudfunctions/dailyTask/index.js
// [M4-1] tick：定时任务（仅由定时触发器调用）——过期单、到期待结算、当日统计
//        claim：每日任务领取（[假设·A 裁定]：v2.0 的 dailyTask 是「定时：过期单、结算、统计」，
//               签到与任务奖励文档未定义，本步按 A3 暂定规则实现，待用户确认）
// 事务约束：db.runTransaction 内只做 doc 级 get/update/set，不写 where。
// 禁止：不输出 error 级日志、不接支付、不建新集合。

const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const _ = db.command;

const ACTIONS = {
  // 仅由定时触发器调用（本步注释即约定：手动调用视为运维操作）
  tick: {
    params: {},
    todo: 'M4-1 已实装：待付款超 24h 取消、待面交超 7 天完成、当日统计留痕（同一日期只跑一次）'
  },
  claim: {
    params: { taskType: 'string!' },
    todo: 'M4-1 新增：每日任务领取（每类每天 1 次，回查业务事实，积分与 points_records 同事务）'
  }
};

const DAY_MS = 24 * 60 * 60 * 1000;
// 按 Asia/Shanghai（UTC+8，无夏令时）切天
const TZ_OFFSET_MS = 8 * 60 * 60 * 1000;

const PAY_TIMEOUT_MS = 24 * 60 * 60 * 1000;
const MEET_TIMEOUT_MS = 7 * 24 * 60 * 60 * 1000;

// [假设·A 裁定] 每日任务规则：每类每天 1 次，分值是唯一来源，前端只传 taskType
const TASK_RULES = {
  sign_in: { delta: 5, label: '每日签到', fact: 'none' },
  publish_item: { delta: 10, label: '发布物品', fact: 'item' },
  deal_completed: { delta: 20, label: '完成交易', fact: 'order' },
  write_note: { delta: 10, label: '写笔记', fact: 'note' },
  rental_completed: { delta: 15, label: '完成租用', fact: 'rental' }
};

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

/** 当天 00:00（UTC+8）的毫秒时间戳 */
function dayStartMs(nowMs) {
  const shifted = nowMs + TZ_OFFSET_MS;
  return Math.floor(shifted / DAY_MS) * DAY_MS - TZ_OFFSET_MS;
}

/** 日期键 yyyyMMdd（UTC+8），任务与定时幂等都用它 */
function dateKeyOf(nowMs) {
  const d = new Date(nowMs + TZ_OFFSET_MS);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  return '' + y + (m < 10 ? '0' + m : m) + (day < 10 ? '0' + day : day);
}

async function countWhere(collName, where) {
  const res = await db.collection(collName).where(where).count();
  return res.total || 0;
}

/** 定时任务：过期单 + 到期待结算 + 当日统计；同一日期只跑一次 */
async function runTick() {
  const nowMs = Date.now();
  const dateKey = dateKeyOf(nowMs);
  const dayStart = new Date(dayStartMs(nowMs));

  // 幂等：同一日期已跑过直接跳过（audit_logs 为 T4，只有云函数能写）
  const dup = await db.collection('audit_logs').where({
    action: 'daily_tick',
    targetId: dateKey
  }).limit(1).get();
  if (dup.data && dup.data.length > 0) {
    return ok({ dateKey: dateKey, skipped: true, cancelled: 0, completed: 0 });
  }

  const now = db.serverDate();
  let cancelled = 0;
  let completed = 0;

  // 1. 待付款超过 24 小时 → cancelled
  const stalePay = await db.collection('orders').where({
    status: 'pending_pay',
    createdAt: _.lt(new Date(nowMs - PAY_TIMEOUT_MS))
  }).limit(100).get();
  for (let i = 0; i < (stalePay.data || []).length; i += 1) {
    const o = stalePay.data[i];
    await db.collection('orders').doc(o._id).update({
      data: {
        status: 'cancelled',
        cancelReason: '超时未支付，系统自动取消',
        updatedAt: now
      }
    });
    cancelled += 1;
  }

  // 2. 待面交超过 7 天 → completed（[假设·A 裁定] 超时自动完成）
  const staleMeet = await db.collection('orders').where({
    status: 'pending_meet',
    createdAt: _.lt(new Date(nowMs - MEET_TIMEOUT_MS))
  }).limit(100).get();
  for (let i = 0; i < (staleMeet.data || []).length; i += 1) {
    const o = staleMeet.data[i];
    await db.collection('orders').doc(o._id).update({
      data: {
        status: 'completed',
        completedAt: new Date(nowMs),
        updatedAt: now
      }
    });
    completed += 1;
  }

  // 3. 当日统计
  const today = { orders: 0, rentals: 0, notes: 0 };
  today.orders = await countWhere('orders', { createdAt: _.gte(dayStart) });
  today.rentals = await countWhere('rentals', { createdAt: _.gte(dayStart) });
  today.notes = await countWhere('notes', { status: 'published', createdAt: _.gte(dayStart) });

  // 4. 幂等标记 + 留痕（写在最后，失败会被下次重跑覆盖）
  try {
    await db.collection('audit_logs').add({
      data: {
        actorId: 'system',
        action: 'daily_tick',
        targetType: 'system',
        targetId: dateKey,
        before: null,
        after: {
          cancelled: cancelled,
          completed: completed,
          today: today
        },
        result: 'success',
        createdAt: now,
        updatedAt: now,
        deleted: false
      }
    });
  } catch (err) {
    console.warn('[dailyTask.tick] 留痕写入失败：', (err && err.errMsg) || err);
  }

  return ok({
    dateKey: dateKey,
    skipped: false,
    cancelled: cancelled,
    completed: completed,
    today: today
  });
}

/** 业务事实回查：不能只信前端传的 taskType 就发分 */
async function factExists(fact, openid, dayStart) {
  if (fact === 'item') {
    const n = await countWhere('items', {
      sellerId: openid,
      createdAt: _.gte(dayStart),
      deleted: _.neq(true)
    });
    return n > 0;
  }
  if (fact === 'order') {
    const asBuyer = await countWhere('orders', {
      buyerId: openid,
      status: 'completed',
      updatedAt: _.gte(dayStart)
    });
    if (asBuyer > 0) {
      return true;
    }
    const asSeller = await countWhere('orders', {
      sellerId: openid,
      status: 'completed',
      updatedAt: _.gte(dayStart)
    });
    return asSeller > 0;
  }
  if (fact === 'note') {
    const n = await countWhere('notes', {
      ownerId: openid,
      status: 'published',
      createdAt: _.gte(dayStart)
    });
    return n > 0;
  }
  if (fact === 'rental') {
    const asRenter = await countWhere('rentals', {
      renterId: openid,
      status: 'settled',
      updatedAt: _.gte(dayStart)
    });
    if (asRenter > 0) {
      return true;
    }
    const asOwner = await countWhere('rentals', {
      ownerId: openid,
      status: 'settled',
      updatedAt: _.gte(dayStart)
    });
    return asOwner > 0;
  }
  return true;
}

/** 每日任务领取：每类每天 1 次，幂等键 userId+taskType+dateKey */
async function claimTask(event, openid) {
  if (!openid) {
    return fail(1001, '请先登录');
  }
  const taskType = String(event.taskType || '');
  const rule = TASK_RULES[taskType];
  if (!rule) {
    return fail(2001, '不支持的任务类型');
  }

  const nowMs = Date.now();
  const dateKey = dateKeyOf(nowMs);
  const dayStart = new Date(dayStartMs(nowMs));

  // 幂等（日期键）：同一用户 + 同一任务 + 同一天只发一次
  const dup = await db.collection('points_records').where({
    userId: openid,
    refId: dateKey + '_' + taskType
  }).limit(1).get();
  if (dup.data && dup.data.length > 0) {
    return fail(2004, '今日已领取该任务');
  }

  // 业务事实回查
  let hasFact = false;
  try {
    hasFact = await factExists(rule.fact, openid, dayStart);
  } catch (err) {
    console.warn('[dailyTask.claim] 事实回查失败：', (err && err.errMsg) || err);
    return fail(4001, '任务状态校验失败，请稍后重试');
  }
  if (!hasFact) {
    return fail(2003, '任务条件未达成：' + rule.label);
  }

  const walletRes = await db.collection('wallets').where({ userId: openid }).limit(1).get();
  const wallet = walletRes.data && walletRes.data[0] ? walletRes.data[0] : null;
  if (!wallet) {
    return fail(3003, '钱包不存在，请先打开「钱包」页');
  }

  const now = db.serverDate();
  const recordId = 'pr_' + openid + '_' + dateKey + '_' + taskType;
  let pointsAfter = 0;

  try {
    await db.runTransaction(async function (transaction) {
      const wRes = await transaction.collection('wallets').doc(wallet._id).get();
      const w = wRes && wRes.data;
      if (!w) {
        throw { code: 4001, msg: '钱包不存在' };
      }
      const before = Number(w.points) || 0;
      pointsAfter = before + rule.delta;
      await transaction.collection('wallets').doc(wallet._id).update({
        data: { points: pointsAfter, updatedAt: now }
      });
      // 幂等文档 ID：同一用户同一天同一任务只可能存在一条
      await transaction.collection('points_records').doc(recordId).set({
        data: {
          userId: openid,
          delta: rule.delta,
          type: 'earn',
          reason: taskType,
          refId: dateKey + '_' + taskType,
          createdAt: now,
          updatedAt: now,
          deleted: false
        }
      });
    });
  } catch (err) {
    if (err && err.code) {
      return fail(err.code, err.msg);
    }
    console.warn('[dailyTask.claim] 事务失败：', (err && err.errMsg) || err);
    return fail(4001, '领取失败，请稍后重试');
  }

  return ok({
    taskType: taskType,
    label: rule.label,
    delta: rule.delta,
    points: pointsAfter,
    dateKey: dateKey,
    claimed: true
  });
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
    if (action === 'tick') {
      return await runTick();
    }
    if (action === 'claim') {
      return await claimTask(event, openid);
    }
  } catch (err) {
    console.warn('[dailyTask.' + action + '] 失败：', (err && err.errMsg) || err);
    return fail(4001, '操作失败，请稍后重试');
  }

  return fail(2001, '不支持的 action：' + action);
};
