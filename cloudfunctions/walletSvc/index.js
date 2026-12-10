// cloudfunctions/walletSvc/index.js
// [M2-2] 钱包：get / transactions / recharge 已实装；credit / debit / couponList 仍为桩。
// 资金变动：充值在 recharge 内用事务；订单/租用资金仍由 orderSvc / rentalSvc 在自己事务内写。
// 事务约束：db.runTransaction 内只做 doc 级 get/update/set，不写 where。
// recharge 为开发期模拟充值（上限 100000 分/次，幂等键 requestId），M5 前替换为真实微信支付。

const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const _ = db.command;

const ACTIONS = {
  get: { params: {}, todo: 'M1-4 已实装：读本人钱包' },
  transactions: { params: { page: 'number', pageSize: 'number' }, todo: 'M2-2 新增：本人流水分页' },
  recharge: { params: { amount: 'number!', requestId: 'string!' }, todo: 'M2-2 新增：模拟充值（幂等）' },
  credit: { params: { userId: 'string!', amount: 'integer!', type: 'string' }, todo: 'M2 拼货结算后评估，当前禁止外部调用' },
  debit: { params: { userId: 'string!', amount: 'integer!', type: 'string' }, todo: 'M2 拼货结算后评估，当前禁止外部调用' },
  couponList: { params: {}, todo: 'M4 优惠券启用' }
};

// 流水返回白名单（不含 _openid / userId）
const TXN_FIELDS = ['_id', 'type', 'direction', 'amount', 'balanceAfter', 'refType', 'refId', 'createdAt'];
const RECHARGE_MAX = 100000;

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
    if (type === 'string' && typeof val !== 'string') return fail(2001, '参数类型错误：' + key);
    if (type === 'number' && typeof val !== 'number') return fail(2001, '参数类型错误：' + key);
    if (type === 'integer' && (!Number.isInteger(val) || val < 0)) return fail(2001, '参数类型错误：' + key);
  }
  return null;
}

function genTxnNo() {
  return 'TXN' + Date.now() + ('00' + Math.floor(Math.random() * 100)).slice(-2);
}

function toIso(value) {
  if (!value) {
    return null;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  return value;
}

function pickTxn(txn) {
  const out = {};
  for (let i = 0; i < TXN_FIELDS.length; i += 1) {
    out[TXN_FIELDS[i]] = txn[TXN_FIELDS[i]];
  }
  out.createdAt = toIso(txn.createdAt);
  return out;
}

async function getWallet(openid) {
  const res = await db.collection('wallets').where({ userId: openid }).limit(1).get();
  return res.data && res.data[0] ? res.data[0] : null;
}

/** 无钱包时创建零值钱包（返回 _id） */
async function ensureWallet(openid) {
  const wallet = await getWallet(openid);
  if (wallet) {
    return wallet;
  }
  const now = db.serverDate();
  const added = await db.collection('wallets').add({
    data: {
      userId: openid,
      balance: 0,
      depositFrozen: 0,
      rentIncome: 0,
      points: 0,
      growth: 0,
      createdAt: now,
      updatedAt: now,
      deleted: false
    }
  });
  return { _id: added._id, balance: 0, depositFrozen: 0, rentIncome: 0, points: 0, growth: 0 };
}

async function listTransactions(event, openid) {
  const page = Math.max(1, parseInt(event.page, 10) || 1);
  const pageSize = Math.min(20, Math.max(1, parseInt(event.pageSize, 10) || 20));
  const where = { userId: openid, deleted: _.neq(true) };
  const coll = db.collection('transactions');
  const results = await Promise.all([
    coll.where(where).count(),
    coll.where(where).orderBy('createdAt', 'desc').skip((page - 1) * pageSize).limit(pageSize).get()
  ]);
  const total = results[0].total;
  const items = (results[1].data || []).map(pickTxn);
  return { items: items, total: total, hasMore: page * pageSize < total, page: page, pageSize: pageSize };
}

async function recharge(event, openid) {
  const amount = event.amount;
  if (typeof amount !== 'number' || !Number.isInteger(amount) || amount < 1 || amount > RECHARGE_MAX) {
    return fail(2001, '充值金额需为 1~100000 分之间的整数');
  }
  const requestId = String(event.requestId || '').trim();
  if (!requestId || requestId.length > 64) {
    return fail(2001, '缺少有效的 requestId');
  }

  // 事务外查重（事务内不能 where）
  const dup = await db.collection('transactions').where({ userId: openid, requestId: requestId }).limit(1).get();
  if (dup.data && dup.data.length > 0) {
    return fail(2004, '该笔充值已处理');
  }

  const wallet = await ensureWallet(openid);
  const now = db.serverDate();
  const txnId = 'rc_' + requestId;
  let balanceAfter = 0;

  try {
    await db.runTransaction(async function (transaction) {
      const wRes = await transaction.collection('wallets').doc(wallet._id).get();
      const w = wRes && wRes.data;
      if (!w) {
        throw { code: 4001, msg: '钱包不存在' };
      }
      const balance = Number(w.balance) || 0;
      balanceAfter = balance + amount;
      await transaction.collection('wallets').doc(wallet._id).update({
        data: { balance: balanceAfter, updatedAt: now }
      });
      // 幂等文档 ID：同一 requestId 只可能有一条
      await transaction.collection('transactions').doc(txnId).set({
        data: {
          txnNo: genTxnNo(),
          userId: openid,
          type: 'recharge',
          direction: 'income',
          amount: amount,
          balanceAfter: balanceAfter,
          refType: 'recharge',
          refId: requestId,
          requestId: requestId,
          status: 'success',
          createdAt: now,
          updatedAt: now,
          deleted: false
        }
      });
    });
  } catch (err) {
    if (err && err.code) {
      return fail(err.code, err.msg || '充值失败');
    }
    console.warn('[walletSvc.recharge] 事务失败：', (err && err.errMsg) || err);
    return fail(4001, '充值失败，请稍后重试');
  }

  return ok({ balance: balanceAfter, credited: amount, requestId: requestId });
}

exports.main = async (event) => {
  const action = event && event.action;
  if (!action || !ACTIONS[action]) {
    return fail(2001, '不支持的 action：' + (action || '(空)'));
  }

  const invalid = validate(event, ACTIONS[action].params);
  if (invalid) return invalid;

  const openid = cloud.getWXContext().OPENID || '';
  if (!openid && action !== 'get') {
    return fail(1001, '请先登录');
  }

  try {
    if (action === 'get') {
      if (!openid) {
        return fail(1001, '请先登录');
      }
      const wallet = await getWallet(openid);
      return ok({
        balance: wallet ? Number(wallet.balance) || 0 : 0,
        frozenAmount: wallet ? Number(wallet.depositFrozen) || 0 : 0,
        depositFrozen: wallet ? Number(wallet.depositFrozen) || 0 : 0,
        rentIncome: wallet ? Number(wallet.rentIncome) || 0 : 0,
        points: wallet ? Number(wallet.points) || 0 : 0,
        growth: wallet ? Number(wallet.growth) || 0 : 0
      });
    }
    if (action === 'transactions') {
      return ok(await listTransactions(event, openid));
    }
    if (action === 'recharge') {
      return await recharge(event, openid);
    }
  } catch (err) {
    console.warn('[walletSvc.' + action + '] 失败：', (err && err.errMsg) || err);
    return fail(4001, '操作失败，请稍后重试');
  }

  // credit / debit / couponList：M5 前不提供外部资金入口
  return fail(4001, '[M2 骨架] walletSvc.' + action + ' 未开放（M2 拼货结算启用后评估）');
};
