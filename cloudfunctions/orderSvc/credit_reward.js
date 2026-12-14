// cloudfunctions/orderSvc/credit_reward.js 与 cloudfunctions/rentalSvc/credit_reward.js（两份逐字一致）
// [M5-4] 成交/结算后的本地加分（信用分 + 积分），**不再嵌套调用 creditSvc / dailyTask**。
// 原因：云函数默认超时 3s，嵌套两次 cloud.callFunction + 3s 必超时；体验版套餐又改不了超时。
// 两份副本逐字一致（云函数目录独立部署，不能跨目录 require）；由 tools/check_m5_4.py 校验内容一致，改动时务必两边同步。
//
// 规则（与 M4-1/M4-2 一致，写死在常量里，不从参数取分值）：
//   deal   ：买卖双方信用分各 +2（deal_completed）、积分各 +20（deal_completed）
//   rental ：租客与物主信用分各 +1（rental_returned_ontime）、积分各 +15（rental_completed）
// 幂等：credit_records 用确定性 _id（cr_+md5 截 16），points_records 用确定性 _id（pt_+md5 截 16），
//       写前 doc(id).get() 查存在即跳过；积分流水 refId 用 <refId>_<taskType>、含 reason/taskType 字段，
//       与 dailyTask.status（按 userId+createdAt+reason 判定今日已领）和 dailyTask.claim 的去重兼容。
// 错误隔离：每个写操作独立 try/catch，失败只 console.warn，绝不抛出、绝不阻断主流程；
//           整体用 Promise.allSettled 并行；同一用户的多次写入顺序执行，避免同一文档并发覆盖。

const crypto = require('crypto');
const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const _ = db.command;

const RULES = {
  deal: {
    refType: 'order',
    creditDelta: 2,
    creditReason: 'deal_completed',
    pointDelta: 20,
    pointTask: 'deal_completed'
  },
  rental: {
    refType: 'rental',
    creditDelta: 1,
    creditReason: 'rental_returned_ontime',
    pointDelta: 15,
    pointTask: 'rental_completed'
  }
};

const CREDIT_MIN = 0;
const CREDIT_MAX = 150;

/** 确定性短 _id：前缀 + md5 截 16 位，总长 19（云开发自定义 _id 有长度限制，必须 ≤22） */
function shortId(prefix, seed) {
  const hash = crypto.createHash('md5').update(String(seed)).digest('hex').slice(0, 16);
  return prefix + hash;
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

/** 文档是否已存在（不存在时 doc().get() 会抛错，这里吞掉当作不存在） */
async function docExists(collection, id) {
  try {
    const res = await db.collection(collection).doc(id).get();
    return !!(res && res.data);
  } catch (err) {
    return false;
  }
}

/**
 * 单条信用分：幂等查重 → 读用户 → 写 credit_records → 更新 users.creditScore → 写 audit_logs。
 * 任何一步失败由调用方 catch；本函数不吞错。
 */
async function awardCredit(userId, role, rule, refId) {
  const recordId = shortId('cr_', refId + '|' + role + '|' + rule.creditReason);
  if (await docExists('credit_records', recordId)) {
    return false;
  }
  const userRes = await db.collection('users').where({ _openid: userId }).limit(1).get();
  const user = userRes.data && userRes.data[0] ? userRes.data[0] : null;
  if (!user) {
    return false;
  }
  const before = Number(user.creditScore);
  const scoreAfter = clampScore((Number.isFinite(before) ? before : 80) + rule.creditDelta);
  const now = db.serverDate();
  const auditRefId = refId + '_' + role;

  await db.collection('credit_records').doc(recordId).set({
    data: {
      userId: userId,
      delta: rule.creditDelta,
      reason: rule.creditReason,
      refType: rule.refType,
      refId: auditRefId,
      scoreAfter: scoreAfter,
      createdAt: now,
      updatedAt: now,
      deleted: false
    }
  });
  await db.collection('users').doc(user._id).update({
    data: { creditScore: scoreAfter, updatedAt: now }
  });
  await db.collection('audit_logs').add({
    data: {
      actorId: 'system',
      action: 'credit_adjust',
      targetType: 'user',
      targetId: userId,
      before: { creditScore: Number.isFinite(before) ? before : null },
      after: { creditScore: scoreAfter },
      result: 'success',
      reason: rule.creditReason,
      refId: auditRefId,
      createdAt: now,
      updatedAt: now,
      deleted: false
    }
  });
  return true;
}

/**
 * 单条积分：幂等查重 → 查钱包（无钱包跳过不报错）→ 写 points_records → wallets.points 累加。
 */
async function awardPoints(userId, role, rule, refId) {
  const taskType = rule.pointTask;
  const recordId = shortId('pt_', refId + '|' + role + '|' + taskType);
  if (await docExists('points_records', recordId)) {
    return false;
  }
  const walletRes = await db.collection('wallets').where({ userId: userId }).limit(1).get();
  const wallet = walletRes.data && walletRes.data[0] ? walletRes.data[0] : null;
  if (!wallet) {
    // 没有钱包记录：跳过积分，不报错（积分以钱包存在为前提）
    return false;
  }
  const now = db.serverDate();
  await db.collection('points_records').doc(recordId).set({
    data: {
      userId: userId,
      delta: rule.pointDelta,
      type: 'earn',
      taskType: taskType,
      reason: taskType,
      // 与 dailyTask 的约定一致：refId = <单据id>_<taskType>（claim 的按 refId 去重依赖它）
      refId: refId + '_' + taskType,
      createdAt: now,
      updatedAt: now,
      deleted: false
    }
  });
  await db.collection('wallets').doc(wallet._id).update({
    data: { points: _.inc(rule.pointDelta), updatedAt: now }
  });
  return true;
}

/**
 * 对外唯一入口。
 * @param {{kind:'deal'|'rental', refId:string, parties:Array<{userId:string, role:string}>}} params
 * @returns {Promise<{kind:string, refId:string}>} 永不抛出
 */
async function grantRewards(params) {
  const input = params || {};
  const kind = input.kind === 'rental' ? 'rental' : 'deal';
  const rule = RULES[kind];
  const refId = String(input.refId || '');
  const parties = Array.isArray(input.parties) ? input.parties : [];

  if (!refId || parties.length === 0) {
    return { kind: kind, refId: refId, skipped: true };
  }

  try {
    // 按 userId 归组：同一用户（如演示自购自卖/自租自还）的多次写入顺序执行，避免同一文档并发覆盖
    const groups = {};
    parties.forEach(function (p) {
      if (!p || !p.userId) {
        return;
      }
      const uid = String(p.userId);
      if (!groups[uid]) {
        groups[uid] = [];
      }
      groups[uid].push(String(p.role || 'party'));
    });

    const jobs = Object.keys(groups).map(function (userId) {
      return (async function () {
        const roles = groups[userId];
        for (let i = 0; i < roles.length; i += 1) {
          const role = roles[i];
          try {
            await awardCredit(userId, role, rule, refId);
          } catch (err) {
            console.warn('[credit_reward] 信用分入账失败（不阻断）：', role, (err && err.errMsg) || err);
          }
          try {
            await awardPoints(userId, role, rule, refId);
          } catch (err) {
            console.warn('[credit_reward] 积分入账失败（不阻断）：', role, (err && err.errMsg) || err);
          }
        }
      })();
    });

    // 并行执行、全部结算；任何单个失败都不会让 grantRewards 抛出
    await Promise.allSettled(jobs);
  } catch (err) {
    console.warn('[credit_reward] 奖励发放异常（不阻断）：', (err && err.errMsg) || err);
  }

  return { kind: kind, refId: refId };
}

module.exports = { grantRewards: grantRewards };
