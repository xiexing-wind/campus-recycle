// cloudfunctions/orderSvc/index.js
// [M1-4] 订单闭环（不含真实支付）：create / list / detail / cancel / updateStatus。
// 状态机单一入口 transitionOrder()，cancel 复用同一实现；金额一律整数分。
// 资金只在订单状态流转内写 wallets + transactions（幂等键 refId+type），walletSvc 不提供外部加钱入口。
// 本步不支持拼货：tradeMode 只接受 buy / barter，rent 返回 5001。

const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const _ = db.command;
const { grantRewards } = require('./credit_reward');

const ACTIONS = {
  create: { params: { itemId: 'string!', tradeMode: 'string!', remark: 'string' }, todo: 'M1-4 已实装：下单' },
  list: { params: { role: 'string!', status: 'string', page: 'number', pageSize: 'number' }, todo: 'M1-4 已实装：我的订单' },
  detail: { params: { orderId: 'string!' }, todo: 'M1-4 已实装：订单详情' },
  cancel: { params: { orderId: 'string!', reason: 'string' }, todo: 'M1-4 已实装：取消（复用 transitionOrder）' },
  updateStatus: { params: { orderId: 'string!', to: 'string!' }, todo: 'M1-4 已实装：状态流转唯一入口' }
};

// 7 条合法流转（buy 与 barter 共用 pending_meet→completed 一条边，按 tradeMode 分派）
const TRANSITIONS = [
  { from: 'pending_pay', to: 'pending_meet', buyerOnly: true, buyOnly: true },  // 模拟支付
  { from: 'pending_meet', to: 'completed' },                                    // buy 确认收货 / barter 双方确认
  { from: 'pending_pay', to: 'cancelled', both: true },                         // 未支付取消
  { from: 'pending_meet', to: 'cancelled', both: true },                        // 已支付取消 → 退款
  { from: 'pending_meet', to: 'refunding', buyerOnly: true },                   // 待面交申请退款
  { from: 'completed', to: 'refunding', buyerOnly: true, withinRefundDays: 7 }, // 完成后 7 天内申请退款
  { from: 'refunding', to: 'refunded', system: true }                           // 申请同次请求内自动退款
];

const ORDER_STATUS = ['pending_pay', 'pending_meet', 'completed', 'cancelled', 'refunding', 'refunded'];
const TRADE_MODES = ['buy', 'barter'];

// 订单列表 / 详情返回字段白名单（不含买卖双方 id 与任何 openid）
const ORDER_FIELDS = ['_id', 'orderNo', 'tradeMode', 'amount', 'status', 'remark', 'itemSnapshot', 'confirmBuyer', 'confirmSeller', 'completedAt', 'createdAt', 'updatedAt'];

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
  }
  return null;
}

function pad2(n) {
  return n < 10 ? '0' + n : '' + n;
}

function genOrderNo() {
  const d = new Date();
  const stamp = '' + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate());
  const rand = Math.floor(Math.random() * 10000);
  return 'ORD' + stamp + ('000' + rand).slice(-4);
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

function toTimeline(order) {
  const list = Array.isArray(order.timeline) ? order.timeline : [];
  return list.map(function (item) {
    return { status: item.status, at: toIso(item.at) };
  });
}

function pickOrder(order, extra) {
  const out = {};
  for (let i = 0; i < ORDER_FIELDS.length; i += 1) {
    out[ORDER_FIELDS[i]] = order[ORDER_FIELDS[i]];
  }
  out.createdAt = toIso(order.createdAt);
  out.updatedAt = toIso(order.updatedAt);
  if (extra) {
    Object.keys(extra).forEach(function (k) {
      out[k] = extra[k];
    });
  }
  return out;
}

async function getOrder(orderId) {
  const res = await db.collection('orders').where({ _id: String(orderId) }).limit(1).get();
  return res.data && res.data[0] ? res.data[0] : null;
}

async function getWallet(openid) {
  const res = await db.collection('wallets').where({ userId: openid }).limit(1).get();
  return res.data && res.data[0] ? res.data[0] : null;
}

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
  return { _id: added._id, userId: openid, balance: 0, depositFrozen: 0, rentIncome: 0, points: 0, growth: 0 };
}

/** 幂等写流水：同一 refId + type 只写一条 */
async function writeTxn(userId, type, direction, amount, balanceAfter, orderId) {
  const exists = await db.collection('transactions').where({ refId: orderId, type: type }).limit(1).get();
  if (exists.data && exists.data.length > 0) {
    return;
  }
  const now = db.serverDate();
  await db.collection('transactions').add({
    data: {
      txnNo: genTxnNo(),
      userId: userId,
      type: type,
      direction: direction,
      amount: amount,
      balanceAfter: balanceAfter,
      refType: 'order',
      refId: orderId,
      status: 'success',
      createdAt: now,
      updatedAt: now,
      deleted: false
    }
  });
}

/**
 * [M5-4] 订单完成后自动加信用分与积分：**本地内联**（credit_reward.js），不再嵌套调用 creditSvc / dailyTask。
 * 原因：云函数默认超时 3s，嵌套两次 callFunction 必超时。失败只 warn，绝不阻断订单主流程。
 */
async function fireCompletedRewards(orderId) {
  try {
    const res = await db.collection('orders').where({ _id: orderId }).limit(1).get();
    const order = res.data && res.data[0] ? res.data[0] : null;
    if (!order) {
      return;
    }
    await grantRewards({
      kind: 'deal',
      refId: orderId,
      parties: [
        { userId: order.buyerId, role: 'buyer' },
        { userId: order.sellerId, role: 'seller' }
      ]
    });
  } catch (err) {
    console.warn('[orderSvc] 自动加分失败（不阻断）：', (err && err.errMsg) || err);
  }
}

async function writeAudit(openid, orderId, before, after) {
  try {
    const now = db.serverDate();
    await db.collection('audit_logs').add({
      data: {
        actorId: openid,
        action: 'order_status',
        targetType: 'order',
        targetId: orderId,
        before: { status: before },
        after: { status: after },
        result: 'ok',
        createdAt: now,
        updatedAt: now,
        deleted: false
      }
    });
  } catch (err) {
    console.warn('[orderSvc] 审计日志写入失败（不阻断）：', (err && err.errMsg) || err);
  }
}

async function debitBuyer(openid, amount, orderId) {
  if (amount <= 0) {
    return fail(0, '无需扣款');
  }
  const wallet = await getWallet(openid);
  if (!wallet || (wallet.balance || 0) < amount) {
    return fail(3003, '余额不足，请先在钱包充值');
  }
  const after = (wallet.balance || 0) - amount;
  await db.collection('wallets').doc(wallet._id).update({
    data: { balance: _.inc(-amount), updatedAt: db.serverDate() }
  });
  await writeTxn(openid, 'order_pay', 'expense', amount, after, orderId);
  return null;
}

async function creditSeller(openid, amount, orderId) {
  if (amount <= 0) {
    return null;
  }
  const wallet = await ensureWallet(openid);
  const after = (wallet.balance || 0) + amount;
  await db.collection('wallets').doc(wallet._id).update({
    data: { balance: _.inc(amount), updatedAt: db.serverDate() }
  });
  await writeTxn(openid, 'order_income', 'income', amount, after, orderId);
  return null;
}

async function refundBuyer(openid, amount, orderId) {
  if (amount <= 0) {
    return null;
  }
  const wallet = await ensureWallet(openid);
  const after = (wallet.balance || 0) + amount;
  await db.collection('wallets').doc(wallet._id).update({
    data: { balance: _.inc(amount), updatedAt: db.serverDate() }
  });
  await writeTxn(openid, 'order_refund', 'income', amount, after, orderId);
  return null;
}

/**
 * 状态流转唯一入口：合法表之外的流转一律 2003
 * @returns {Promise<object|null>} 失败时返回 fail()，成功返回 null
 */
const REFUND_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

async function hasTxn(orderId, type) {
  const res = await db.collection('transactions').where({ refId: orderId, type: type }).limit(1).get();
  return !!(res.data && res.data.length > 0);
}

function withinRefundWindow(order) {
  if (!order.completedAt) {
    return false;
  }
  const at = order.completedAt instanceof Date ? order.completedAt.getTime() : new Date(order.completedAt).getTime();
  if (!at) {
    return false;
  }
  return Date.now() - at <= REFUND_WINDOW_MS;
}

/**
 * 退款：一次请求内顺序完成 pending_meet/completed → refunding → refunded
 * 资金与状态在同一事务内完成；completed 退款需先从卖家余额扣回同额
 */
async function applyRefund(order, openid) {
  if (order.tradeMode !== 'buy') {
    return fail(5001, '换物订单无需退款');
  }
  if (openid !== order.buyerId) {
    return fail(1002, '只有买家可以申请退款');
  }
  if (order.status !== 'pending_meet' && order.status !== 'completed') {
    return fail(2003, '当前状态不允许退款');
  }
  if (order.status === 'completed' && !withinRefundWindow(order)) {
    return fail(2003, '已超过 7 天退款期');
  }
  if (await hasTxn(order._id, 'order_refund')) {
    return fail(2004, '该订单已退款');
  }
  const amount = Number(order.amount) || 0;
  if (amount <= 0) {
    return fail(5001, '订单金额为 0，无需退款');
  }
  const buyerWallet = await getWallet(order.buyerId);
  if (!buyerWallet) {
    return fail(4001, '买家钱包不存在，无法退款');
  }
  const sellerWallet = order.status === 'completed' ? await getWallet(order.sellerId) : null;
  if (order.status === 'completed' && (!sellerWallet || (Number(sellerWallet.balance) || 0) < amount)) {
    return fail(3003, '卖家余额不足，暂无法退款');
  }

  const now = db.serverDate();
  try {
    await db.runTransaction(async function (transaction) {
      const oRes = await transaction.collection('orders').doc(order._id).get();
      const current = oRes && oRes.data;
      if (!current || (current.status !== 'pending_meet' && current.status !== 'completed')) {
        throw { code: 2004, msg: '订单状态已变化，请刷新后重试' };
      }
      const baseTimeline = Array.isArray(current.timeline) ? current.timeline : [];
      // 1) → refunding
      await transaction.collection('orders').doc(order._id).update({
        data: {
          status: 'refunding',
          updatedAt: now,
          timeline: baseTimeline.concat([{ status: 'refunding', at: new Date() }])
        }
      });

      // 2) 资金：completed 先从卖家扣回，再退买家；pending_meet 只退买家
      if (current.status === 'completed') {
        const sRes = await transaction.collection('wallets').doc(sellerWallet._id).get();
        const sw = sRes && sRes.data;
        const sellerBalance = Number(sw && sw.balance) || 0;
        if (!sw || sellerBalance < amount) {
          throw { code: 3003, msg: '卖家余额不足，暂无法退款' };
        }
        await transaction.collection('wallets').doc(sellerWallet._id).update({
          data: { balance: sellerBalance - amount, updatedAt: now }
        });
        await transaction.collection('transactions').doc('t_' + order._id + '_order_refund_reverse').set({
          data: {
            txnNo: genTxnNo(),
            userId: order.sellerId,
            type: 'order_refund_reverse',
            direction: 'expense',
            amount: amount,
            balanceAfter: sellerBalance - amount,
            refType: 'order',
            refId: order._id,
            status: 'success',
            createdAt: now,
            updatedAt: now,
            deleted: false
          }
        });
      }

      const bRes = await transaction.collection('wallets').doc(buyerWallet._id).get();
      const bw = bRes && bRes.data;
      const buyerBalance = Number(bw && bw.balance) || 0;
      await transaction.collection('wallets').doc(buyerWallet._id).update({
        data: { balance: buyerBalance + amount, updatedAt: now }
      });
      await transaction.collection('transactions').doc('t_' + order._id + '_order_refund').set({
        data: {
          txnNo: genTxnNo(),
          userId: order.buyerId,
          type: 'order_refund',
          direction: 'income',
          amount: amount,
          balanceAfter: buyerBalance + amount,
          refType: 'order',
          refId: order._id,
          status: 'success',
          createdAt: now,
          updatedAt: now,
          deleted: false
        }
      });

      // 3) → refunded
      await transaction.collection('orders').doc(order._id).update({
        data: {
          status: 'refunded',
          refundAmount: amount,
          updatedAt: now,
          timeline: baseTimeline.concat([
            { status: 'refunding', at: new Date() },
            { status: 'refunded', at: new Date() }
          ])
        }
      });
    });
  } catch (err) {
    if (err && err.code) {
      return fail(err.code, err.msg || '退款失败');
    }
    console.warn('[orderSvc.refund] 事务失败：', (err && err.errMsg) || err);
    return fail(4001, '退款失败，请稍后重试');
  }

  await writeAudit(openid, order._id, order.status, 'refunding');
  await writeAudit(openid, order._id, 'refunding', 'refunded');
  return null;
}

/**
 * 状态流转唯一入口：合法表之外的流转一律 2003
 * @returns {Promise<object|null>} 失败返回 fail()，等待对方确认返回 {waiting:true,data}，成功返回 null
 */
async function transitionOrder(orderId, to, openid, reason) {
  const order = await getOrder(orderId);
  if (!order || order.deleted === true) {
    return fail(2002, '订单不存在');
  }
  const from = order.status;

  if (from === to) {
    return fail(2004, '订单已是该状态');
  }

  if (to === 'refunding') {
    return await applyRefund(order, openid);
  }

  let rule = null;
  for (let i = 0; i < TRANSITIONS.length; i += 1) {
    const candidate = TRANSITIONS[i];
    if (candidate.from !== from || candidate.to !== to) {
      continue;
    }
    if (candidate.buyOnly && order.tradeMode !== 'buy') {
      continue;
    }
    rule = candidate;
    break;
  }
  if (!rule) {
    return fail(2003, '当前状态不允许该操作');
  }

  if (rule.buyerOnly && openid !== order.buyerId) {
    return fail(1002, '只有买家可以操作');
  }
  if (rule.both && openid !== order.buyerId && openid !== order.sellerId) {
    return fail(1002, '无权操作该订单');
  }

  const amount = Number(order.amount) || 0;

  // 支付分支：扣款 + 改状态 + 写流水放在同一事务（事务内只做 doc 级操作）
  if (from === 'pending_pay' && to === 'pending_meet') {
    return await payPendingOrder(order, openid, amount);
  }

  let extraPatch = null;

  if (to === 'completed') {
    if (order.tradeMode === 'buy') {
      if (openid !== order.buyerId) {
        return fail(1002, '只有买家可以操作');
      }
      await creditSeller(order.sellerId, amount, orderId);
    } else {
      // barter：买卖双方各自确认，两边都 true 才完成
      const isBuyer = openid === order.buyerId;
      const isSeller = openid === order.sellerId;
      if (!isBuyer && !isSeller) {
        return fail(1002, '无权操作该订单');
      }
      const confirmBuyer = isBuyer ? true : !!order.confirmBuyer;
      const confirmSeller = isSeller ? true : !!order.confirmSeller;
      if (!(confirmBuyer && confirmSeller)) {
        await db.collection('orders').doc(orderId).update({
          data: isBuyer
            ? { confirmBuyer: true, updatedAt: db.serverDate() }
            : { confirmSeller: true, updatedAt: db.serverDate() }
        });
        await writeAudit(openid, orderId, from, from + ':confirm');
        return {
          waiting: true,
          data: {
            orderId: orderId,
            status: 'pending_meet',
            waitingForOther: true,
            confirmBuyer: confirmBuyer,
            confirmSeller: confirmSeller
          }
        };
      }
      extraPatch = { confirmBuyer: true, confirmSeller: true };
    }
  } else if (to === 'cancelled' && from === 'pending_meet') {
    await refundBuyer(order.buyerId, amount, orderId);
  }

  const now = db.serverDate();
  const patch = {
    status: to,
    updatedAt: now,
    timeline: _.push([{ status: to, at: new Date() }])
  };
  if (to === 'cancelled') {
    patch.cancelReason = String(reason || '');
  }
  if (to === 'completed') {
    patch.completedAt = now;
  }
  if (extraPatch) {
    Object.assign(patch, extraPatch);
  }
  // 条件更新：仅当状态仍是 from 时才改，避免并发重复扣款
  const updated = await db.collection('orders').where({ _id: orderId, status: from }).update({ data: patch });
  if (!updated || updated.stats === undefined || updated.stats.updated === 0) {
    return fail(2004, '订单状态已变化，请刷新后重试');
  }

  await writeAudit(openid, orderId, from, to);
  return null;
}

/**
 * 模拟支付：扣款 + 订单状态 + 流水 同事务（A3：事务内不 where，只 doc 级操作）
 * @returns {Promise<object|null>} 失败返回 fail()，成功返回 null
 */
async function payPendingOrder(order, openid, amount) {
  const orderId = order._id;
  const wallet = amount > 0 ? await getWallet(order.buyerId) : null;
  if (amount > 0 && (!wallet || (Number(wallet.balance) || 0) < amount)) {
    return fail(3003, '余额不足，请先在钱包充值');
  }
  const now = db.serverDate();
  const txnId = 't_' + orderId + '_order_pay';
  try {
    await db.runTransaction(async function (transaction) {
      const oRes = await transaction.collection('orders').doc(orderId).get();
      const current = oRes && oRes.data;
      if (!current || current.status !== 'pending_pay') {
        throw { code: 2004, msg: '订单状态已变化，请刷新后重试' };
      }
      if (amount > 0) {
        const wRes = await transaction.collection('wallets').doc(wallet._id).get();
        const w = wRes && wRes.data;
        const balance = Number(w && w.balance) || 0;
        if (!w || balance < amount) {
          throw { code: 3003, msg: '余额不足，请先在钱包充值' };
        }
        await transaction.collection('wallets').doc(wallet._id).update({
          data: { balance: balance - amount, updatedAt: now }
        });
      }
      const baseTimeline = Array.isArray(current.timeline) ? current.timeline : [];
      await transaction.collection('orders').doc(orderId).update({
        data: {
          status: 'pending_meet',
          updatedAt: now,
          timeline: baseTimeline.concat([{ status: 'pending_meet', at: new Date() }])
        }
      });
      await transaction.collection('transactions').doc(txnId).set({
        data: {
          txnNo: genTxnNo(),
          userId: order.buyerId,
          type: 'order_pay',
          direction: 'expense',
          amount: amount,
          balanceAfter: amount > 0 ? (Number(wallet.balance) || 0) - amount : 0,
          refType: 'order',
          refId: orderId,
          status: 'success',
          createdAt: now,
          updatedAt: now,
          deleted: false
        }
      });
    });
  } catch (err) {
    if (err && err.code) {
      return fail(err.code, err.msg || '支付失败');
    }
    console.warn('[orderSvc.pay] 事务失败：', (err && err.errMsg) || err);
    return fail(4001, '支付失败，请稍后重试');
  }
  await writeAudit(openid, orderId, 'pending_pay', 'pending_meet');
  return null;
}

async function createOrder(event, openid) {
  const tradeMode = String(event.tradeMode || '');
  if (tradeMode === 'rent') {
    return fail(5001, '租用请走拼货入口');
  }
  if (TRADE_MODES.indexOf(tradeMode) < 0) {
    return fail(2001, '交易方式不支持');
  }
  const remark = String(event.remark || '').trim();
  if (remark.length > 100) {
    return fail(2001, '备注不能超过 100 字');
  }

  const itemRes = await db.collection('items').where({ _id: String(event.itemId) }).limit(1).get();
  const item = itemRes.data && itemRes.data[0];
  if (!item || item.deleted === true) {
    return fail(2002, '物品不存在或已删除');
  }
  if (item.status !== 'on_sale') {
    return fail(2003, '物品已下架或已售出');
  }
  if (item.sellerId === openid) {
    // 演示数据（isDemo=true）允许自购，否则单人无法在开发期验证买家侧流程；
    // 真实用户发布的物品仍然禁止自购。
    const isDemoItem = item.isDemo === true || String(item.title || '').indexOf('[演示]') === 0;
    if (!isDemoItem) {
      return fail(5001, '不能购买自己的物品');
    }
  }

  const dup = await db.collection('orders').where({
    buyerId: openid,
    itemId: item._id,
    status: _.in(['pending_pay', 'pending_meet']),
    deleted: _.neq(true)
  }).limit(1).get();
  if (dup.data && dup.data.length > 0) {
    return fail(2004, '你已有一笔未完成的订单');
  }

  const amount = tradeMode === 'buy' ? (Number(item.buyPrice) || 0) : 0;
  const now = db.serverDate();
  const orderNo = genOrderNo();
  const images = Array.isArray(item.images) ? item.images : [];

  const added = await db.collection('orders').add({
    data: {
      orderNo: orderNo,
      buyerId: openid,
      sellerId: item.sellerId,
      itemId: item._id,
      tradeMode: tradeMode,
      amount: amount,
      status: 'pending_pay',
      confirmBuyer: false,
      confirmSeller: false,
      completedAt: null,
      remark: remark,
      itemSnapshot: {
        itemId: item._id,
        title: item.title || '',
        image: images.length > 0 ? images[0] : '',
        buyPrice: Number(item.buyPrice) || 0
      },
      payInfo: {},
      meetInfo: {},
      refundAmount: 0,
      cancelReason: '',
      noteId: item.noteId || '',
      timeline: [{ status: 'pending_pay', at: new Date() }],
      createdAt: now,
      updatedAt: now,
      deleted: false
    }
  });

  return ok({ orderId: added._id, orderNo: orderNo, payAmount: amount });
}

async function listOrders(event, openid) {
  const role = event.role === 'seller' ? 'seller' : 'buyer';
  const page = Math.max(1, parseInt(event.page, 10) || 1);
  const pageSize = Math.min(20, Math.max(1, parseInt(event.pageSize, 10) || 20));

  const where = { deleted: _.neq(true) };
  if (role === 'seller') {
    where.sellerId = openid;
  } else {
    where.buyerId = openid;
  }
  if (event.status && ORDER_STATUS.indexOf(event.status) >= 0) {
    where.status = event.status;
  }

  const coll = db.collection('orders');
  const results = await Promise.all([
    coll.where(where).count(),
    coll.where(where).orderBy('createdAt', 'desc').skip((page - 1) * pageSize).limit(pageSize).get()
  ]);
  const total = results[0].total;
  const items = (results[1].data || []).map(function (o) {
    return pickOrder(o);
  });
  return { items: items, total: total, hasMore: page * pageSize < total, page: page, pageSize: pageSize };
}

async function detailOrder(event, openid) {
  const order = await getOrder(event.orderId);
  if (!order || order.deleted === true) {
    return fail(2002, '订单不存在');
  }
  if (openid !== order.buyerId && openid !== order.sellerId) {
    return fail(1002, '无权查看该订单');
  }
  const canRefund = openid === order.buyerId && order.tradeMode === 'buy' &&
    (order.status === 'pending_meet' ||
      (order.status === 'completed' && withinRefundWindow(order))) &&
    !(await hasTxn(order._id, 'order_refund'));
  const data = pickOrder(order, {
    timeline: toTimeline(order),
    itemSnapshot: Object.assign({}, order.itemSnapshot || {}),
    canRefund: canRefund
  });
  return ok(data);
}

exports.main = async (event) => {
  const action = event && event.action;
  if (!action || !ACTIONS[action]) {
    return fail(2001, '不支持的 action：' + (action || '(空)'));
  }

  const invalid = validate(event, ACTIONS[action].params);
  if (invalid) return invalid;

  const openid = cloud.getWXContext().OPENID || '';
  if (!openid) {
    return fail(1001, '请先登录');
  }

  try {
    if (action === 'create') {
      return await createOrder(event, openid);
    }
    if (action === 'list') {
      return ok(await listOrders(event, openid));
    }
    if (action === 'detail') {
      return await detailOrder(event, openid);
    }
    if (action === 'updateStatus') {
      const to = String(event.to || '');
      const result = await transitionOrder(event.orderId, to, openid, '');
      if (result) {
        if (result.waiting) {
          // barter 单方确认：状态不变，返回等待对方
          return ok(result.data);
        }
        return result;
      }
      // [M4-2] 订单真正完成后自动加分（失败不阻断，见 fireCompletedRewards）
      if (to === 'completed') {
        await fireCompletedRewards(event.orderId);
      }
      return ok({ orderId: event.orderId, status: to === 'refunding' ? 'refunded' : to });
    }
    if (action === 'cancel') {
      const err = await transitionOrder(event.orderId, 'cancelled', openid, event.reason || '');
      if (err) {
        return err;
      }
      return ok({ orderId: event.orderId, status: 'cancelled' });
    }
  } catch (err) {
    console.warn('[orderSvc.' + action + '] 失败：', (err && err.errMsg) || err);
    return fail(4001, '操作失败，请稍后重试');
  }

  return fail(4001, '[M1 骨架] orderSvc.' + action + ' 未实装');
};
