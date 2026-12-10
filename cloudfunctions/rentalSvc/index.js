// cloudfunctions/rentalSvc/index.js
// [M2-1] 租用 / 拼货闭环：detail / create / start / end / settle / cancel / dispute（7 个 action）。
// 字段严格照 6.2 rentals：rentalNo/itemId/ownerId/renterId/depositAmount/rentAmount/chargeMode/
// status/usageLogs/handoverPhotos/settleDetail + 通用字段，不自创字段。
// 押金记账：wallets.depositFrozen 冻结/解冻，资金写入口只在本函数内（幂等键 rentalId+type）。
// 计费规则 [假设·A 裁定]：per_use = pricePerUse；per_day = ceil(小时/24) * pricePerDay，不足 1 天按 1 天。
// 信用门槛 [假设·A 裁定]：users.creditScore >= 60。

const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const _ = db.command;

const ACTIONS = {
  detail: { params: { rentalId: 'string', itemId: 'string' }, todo: 'M2-1 已实装：单据/物品可租聚合' },
  create: { params: { itemId: 'string!', chargeMode: 'string!' }, todo: 'M2-1 已实装：冻结押金 + 生成单据' },
  start: { params: { rentalId: 'string!' }, todo: 'M2-1 已实装：开始使用' },
  end: { params: { rentalId: 'string!' }, todo: 'M2-1 已实装：结束使用并计费' },
  settle: { params: { rentalId: 'string!' }, todo: 'M2-1 已实装：验货 + 结算' },
  cancel: { params: { rentalId: 'string!' }, todo: 'M2-1 新增：未取用取消，押金退回' },
  dispute: { params: { rentalId: 'string!', reason: 'string' }, todo: 'M2-1 已实装：申请平台介入' }
};

// 7 条合法流转（其余一律 2003；已达 settled/cancelled → 2004）
const TRANSITIONS = [
  { from: 'deposit_frozen', to: 'using', role: 'renter' },
  { from: 'using', to: 'returned', role: 'renter' },
  { from: 'returned', to: 'inspecting', role: 'owner' },
  { from: 'inspecting', to: 'settled', role: 'owner' },
  { from: 'inspecting', to: 'disputed', role: 'both' },
  { from: 'disputed', to: 'settled', role: 'owner' },
  { from: 'deposit_frozen', to: 'cancelled', role: 'renter' }
];

const RENTAL_STATUS = ['deposit_frozen', 'using', 'returned', 'inspecting', 'settled', 'disputed', 'cancelled'];
const CHARGE_MODES = ['per_use', 'per_day'];
const CREDIT_MIN = 60;
const DAY_MS = 24 * 60 * 60 * 1000;

// 单据返回字段白名单（不含 ownerId/renterId 与任何 openid）
const RENTAL_FIELDS = [
  '_id', 'rentalNo', 'itemId', 'depositAmount', 'rentAmount', 'chargeMode', 'status',
  'usageLogs', 'handoverPhotos', 'settleDetail', 'createdAt', 'updatedAt'
];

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
  }
  return null;
}

function pad2(n) {
  return n < 10 ? '0' + n : '' + n;
}

function genRentalNo() {
  const d = new Date();
  const stamp = '' + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate());
  return 'RNT' + stamp + ('000' + Math.floor(Math.random() * 10000)).slice(-4);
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

function pickRental(rental) {
  const out = {};
  for (let i = 0; i < RENTAL_FIELDS.length; i += 1) {
    out[RENTAL_FIELDS[i]] = rental[RENTAL_FIELDS[i]];
  }
  out.createdAt = toIso(rental.createdAt);
  out.updatedAt = toIso(rental.updatedAt);
  const logs = Array.isArray(rental.usageLogs) ? rental.usageLogs : [];
  out.usageLogs = logs.map(function (log) {
    return { startAt: toIso(log.startAt), endAt: toIso(log.endAt), amount: Number(log.amount) || 0 };
  });
  out.settleDetail = rental.settleDetail || null;
  return out;
}

async function getRental(rentalId) {
  const res = await db.collection('rentals').where({ _id: String(rentalId) }).limit(1).get();
  return res.data && res.data[0] ? res.data[0] : null;
}

async function getItem(itemId) {
  const res = await db.collection('items').where({ _id: String(itemId) }).limit(1).get();
  return res.data && res.data[0] ? res.data[0] : null;
}

async function getWallet(openid) {
  const res = await db.collection('wallets').where({ userId: openid }).limit(1).get();
  return res.data && res.data[0] ? res.data[0] : null;
}

async function getCredit(openid) {
  const res = await db.collection('users').where({ _openid: openid }).limit(1).get();
  const user = res.data && res.data[0];
  return user ? Number(user.creditScore) || 0 : 0;
}

/** 用户短名（只给首字，不返回 id） */
async function shortName(openid) {
  if (!openid) {
    return '友';
  }
  try {
    const res = await db.collection('users').where({ _openid: openid }).limit(1).get();
    const user = res.data && res.data[0];
    if (!user) {
      return '友';
    }
    return String(user.nickName || '微').charAt(0);
  } catch (err) {
    return '友';
  }
}

async function writeTxn(userId, type, direction, amount, balanceAfter, rentalId) {
  const exists = await db.collection('transactions').where({ refId: rentalId, type: type }).limit(1).get();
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
      refType: 'rental',
      refId: rentalId,
      status: 'success',
      createdAt: now,
      updatedAt: now,
      deleted: false
    }
  });
}

async function writeAudit(openid, rentalId, before, after) {
  try {
    const now = db.serverDate();
    await db.collection('audit_logs').add({
      data: {
        actorId: openid,
        action: 'rental_status',
        targetType: 'rental',
        targetId: rentalId,
        before: { status: before },
        after: { status: after },
        result: 'ok',
        createdAt: now,
        updatedAt: now,
        deleted: false
      }
    });
  } catch (err) {
    console.warn('[rentalSvc] 审计日志写入失败（不阻断）：', (err && err.errMsg) || err);
  }
}

/** 计费：per_use 固定；per_day 不足 1 天按 1 天（[假设·A 裁定]） */
function calcRent(logs, rentConfig, chargeMode) {
  const cfg = rentConfig || {};
  if (chargeMode === 'per_use') {
    return (Number(cfg.pricePerUse) || 0) * Math.max(1, logs.length);
  }
  let total = 0;
  for (let i = 0; i < logs.length; i += 1) {
    const log = logs[i];
    if (!log.endAt) {
      continue;
    }
    const start = log.startAt ? new Date(log.startAt).getTime() : 0;
    const end = new Date(log.endAt).getTime();
    const hours = Math.max(0, end - start) / (60 * 60 * 1000);
    const days = Math.max(1, Math.ceil(hours / 24));
    total += days * (Number(cfg.pricePerDay) || 0);
  }
  return total;
}

/**
 * 状态流转唯一入口：白名单外 2003；已达终态 2004
 * @returns {Promise<object|null>} 失败返回 fail()，成功返回 null
 */
async function transitionRental(rental, to, openid) {
  const from = rental.status;
  if (from === to) {
    return fail(2004, '单据已是该状态');
  }
  const terminal = ['settled', 'cancelled'];
  if (terminal.indexOf(from) >= 0) {
    return fail(2004, '单据已结束');
  }

  let rule = null;
  for (let i = 0; i < TRANSITIONS.length; i += 1) {
    if (TRANSITIONS[i].from === from && TRANSITIONS[i].to === to) {
      rule = TRANSITIONS[i];
      break;
    }
  }
  if (!rule) {
    return fail(2003, '当前状态不允许该操作');
  }
  if (rule.role === 'renter' && openid !== rental.renterId) {
    return fail(1002, '只有租用方可以操作');
  }
  if (rule.role === 'owner' && openid !== rental.ownerId) {
    return fail(1002, '只有出租方可以操作');
  }
  if (rule.role === 'both' && openid !== rental.ownerId && openid !== rental.renterId) {
    return fail(1002, '无权操作该单据');
  }

  const now = db.serverDate();
  const updated = await db.collection('rentals').where({ _id: rental._id, status: from }).update({
    data: { status: to, updatedAt: now }
  });
  if (!updated || !updated.stats || updated.stats.updated === 0) {
    return fail(2004, '单据状态已变化，请刷新后重试');
  }
  await writeAudit(openid, rental._id, from, to);
  return null;
}

async function detailRental(event, openid) {
  if (event.rentalId) {
    const rental = await getRental(event.rentalId);
    if (!rental) {
      return fail(2002, '租用单不存在');
    }
    if (openid !== rental.ownerId && openid !== rental.renterId) {
      return fail(1002, '无权查看该单据');
    }
    const item = await getItem(rental.itemId);
    const images = item && Array.isArray(item.images) ? item.images : [];
    return ok({
      mode: 'rental',
      role: openid === rental.ownerId ? 'owner' : 'renter',
      rental: pickRental(rental),
      item: {
        itemId: rental.itemId,
        title: item ? item.title : '',
        image: images.length > 0 ? images[0] : '',
        areaText: item ? item.areaText : '',
        rentConfig: item ? item.rentConfig || {} : {}
      },
      owner: { shortName: await shortName(rental.ownerId) },
      renter: { shortName: await shortName(rental.renterId) }
    });
  }

  if (!event.itemId) {
    return fail(2001, '请提供 rentalId 或 itemId');
  }
  const item = await getItem(event.itemId);
  if (!item || item.deleted === true) {
    return fail(2002, '物品不存在');
  }
  const cfg = item.rentConfig || {};
  const credit = openid ? await getCredit(openid) : 0;
  const images = Array.isArray(item.images) ? item.images : [];
  const active = await db.collection('rentals').where({
    itemId: item._id,
    status: _.in(['deposit_frozen', 'using', 'returned', 'inspecting', 'disputed'])
  }).limit(1).get();

  return ok({
    mode: 'item',
    item: {
      itemId: item._id,
      title: item.title || '',
      image: images.length > 0 ? images[0] : '',
      areaText: item.areaText || '',
      sellable: item.status === 'on_sale',
      rentConfig: cfg
    },
    owner: { shortName: await shortName(item.sellerId) },
    depositAmount: Number(cfg.depositAmount) || 0,
    pricePerUse: Number(cfg.pricePerUse) || 0,
    pricePerDay: Number(cfg.pricePerDay) || 0,
    creditRequired: CREDIT_MIN,
    myCreditScore: credit,
    canRent: !!openid && item.sellerId !== openid && item.status === 'on_sale' &&
      active.data.length === 0 && credit >= CREDIT_MIN,
    busy: active.data.length > 0
  });
}

async function createRental(event, openid) {
  const chargeMode = String(event.chargeMode || '');
  if (CHARGE_MODES.indexOf(chargeMode) < 0) {
    return fail(2001, '计费方式不支持');
  }
  const item = await getItem(event.itemId);
  if (!item || item.deleted === true) {
    return fail(2002, '物品不存在');
  }
  if (item.status !== 'on_sale') {
    return fail(2003, '物品当前不可租用');
  }
  if (item.sellerId === openid) {
    return fail(5001, '不能租用自己发布的物品');
  }
  const cfg = item.rentConfig || {};
  const deposit = Number(cfg.depositAmount) || 0;
  if (chargeMode === 'per_use' && !(Number(cfg.pricePerUse) > 0)) {
    return fail(2001, '该物品未配置按次租金');
  }
  if (chargeMode === 'per_day' && !(Number(cfg.pricePerDay) > 0)) {
    return fail(2001, '该物品未配置按天租金');
  }

  const credit = await getCredit(openid);
  if (credit < CREDIT_MIN) {
    return fail(3002, '信用分不足，暂时无法租用');
  }

  const active = await db.collection('rentals').where({
    itemId: item._id,
    status: _.in(['deposit_frozen', 'using', 'returned', 'inspecting', 'disputed'])
  }).limit(1).get();
  if (active.data && active.data.length > 0) {
    return fail(2004, '该物品已有进行中的租用单');
  }

  const wallet = await getWallet(openid);
  if (!wallet || (Number(wallet.balance) || 0) < deposit) {
    return fail(3003, '余额不足，无法冻结押金');
  }

  const now = db.serverDate();
  const rentalNo = genRentalNo();
  // 先建单（拿到 rentalId 作为流水幂等键），再条件冻结押金；冻结失败则把单据置为 cancelled
  const added = await db.collection('rentals').add({
    data: {
      rentalNo: rentalNo,
      itemId: item._id,
      ownerId: item.sellerId,
      renterId: openid,
      depositAmount: deposit,
      rentAmount: chargeMode === 'per_use' ? (Number(cfg.pricePerUse) || 0) : 0,
      chargeMode: chargeMode,
      status: 'deposit_frozen',
      usageLogs: [],
      handoverPhotos: [],
      settleDetail: null,
      createdAt: now,
      updatedAt: now,
      deleted: false
    }
  });

  const frozen = await db.collection('wallets').where({
    userId: openid,
    balance: _.gte(deposit)
  }).update({
    data: { balance: _.inc(-deposit), depositFrozen: _.inc(deposit), updatedAt: db.serverDate() }
  });
  if (!frozen || !frozen.stats || frozen.stats.updated === 0) {
    await db.collection('rentals').doc(added._id).update({
      data: { status: 'cancelled', updatedAt: db.serverDate() }
    });
    return fail(3003, '余额不足，无法冻结押金');
  }

  await writeTxn(openid, 'deposit_freeze', 'expense', deposit, (Number(wallet.balance) || 0) - deposit, added._id);
  return ok({ rentalId: added._id, rentalNo: rentalNo, depositAmount: deposit });
}

async function startRental(event, openid) {
  const rental = await getRental(event.rentalId);
  if (!rental) {
    return fail(2002, '租用单不存在');
  }
  const err = await transitionRental(rental, 'using', openid);
  if (err) {
    return err;
  }
  await db.collection('rentals').doc(rental._id).update({
    data: {
      usageLogs: _.push([{ startAt: new Date(), endAt: null, amount: 0 }]),
      updatedAt: db.serverDate()
    }
  });
  return ok({ rentalId: rental._id, status: 'using' });
}

async function endRental(event, openid) {
  const rental = await getRental(event.rentalId);
  if (!rental) {
    return fail(2002, '租用单不存在');
  }
  const item = await getItem(rental.itemId);
  const cfg = item ? item.rentConfig || {} : {};

  const err = await transitionRental(rental, 'returned', openid);
  if (err) {
    return err;
  }

  const logs = Array.isArray(rental.usageLogs) ? rental.usageLogs.slice() : [];
  if (logs.length === 0) {
    logs.push({ startAt: null, endAt: new Date(), amount: 0 });
  }
  const last = logs[logs.length - 1];
  const lastIndex = logs.length - 1;
  last.endAt = new Date();
  if (rental.chargeMode === 'per_use') {
    last.amount = Number(cfg.pricePerUse) || 0;
  } else {
    const start = last.startAt ? new Date(last.startAt).getTime() : last.endAt.getTime();
    const hours = Math.max(0, last.endAt.getTime() - start) / (60 * 60 * 1000);
    const days = Math.max(1, Math.ceil(hours / 24));
    last.amount = days * (Number(cfg.pricePerDay) || 0);
  }
  const total = logs.reduce(function (sum, log) {
    return sum + (Number(log.amount) || 0);
  }, 0);

  await db.collection('rentals').doc(rental._id).update({
    data: { usageLogs: logs, rentAmount: total, updatedAt: db.serverDate() }
  });
  return ok({ rentalId: rental._id, status: 'returned', rentAmount: total });
}

async function settleRental(event, openid) {
  let rental = await getRental(event.rentalId);
  if (!rental) {
    return fail(2002, '租用单不存在');
  }
  if (rental.status === 'settled') {
    return fail(2004, '单据已结算');
  }

  // returned → inspecting（owner 验货），再 inspecting → settled
  if (rental.status === 'returned') {
    const err = await transitionRental(rental, 'inspecting', openid);
    if (err) {
      return err;
    }
    rental = await getRental(event.rentalId);
  }

  if (rental.status !== 'inspecting' && rental.status !== 'disputed') {
    return fail(2003, '当前状态不允许结算');
  }

  const item = await getItem(rental.itemId);
  const cfg = item ? item.rentConfig || {} : {};
  const logs = Array.isArray(rental.usageLogs) ? rental.usageLogs : [];
  const deposit = Number(rental.depositAmount) || 0;
  let rent = 0;
  for (let i = 0; i < logs.length; i += 1) {
    rent += Number(logs[i].amount) || 0;
  }
  if (rent === 0) {
    rent = calcRent(logs, cfg, rental.chargeMode);
  }
  // 扣款不超过押金 [假设·A 裁定]
  const charged = Math.min(rent, deposit);
  const refund = deposit - charged;

  const err = await transitionRental(rental, 'settled', openid);
  if (err) {
    return err;
  }

  const renterWallet = await getWallet(rental.renterId);
  if (renterWallet) {
    await db.collection('wallets').doc(renterWallet._id).update({
      data: {
        depositFrozen: _.inc(-deposit),
        balance: _.inc(refund),
        updatedAt: db.serverDate()
      }
    });
  }
  const ownerWallet = await getWallet(rental.ownerId);
  if (ownerWallet) {
    await db.collection('wallets').doc(ownerWallet._id).update({
      data: { rentIncome: _.inc(charged), updatedAt: db.serverDate() }
    });
  } else {
    const now = db.serverDate();
    await db.collection('wallets').add({
      data: {
        userId: rental.ownerId,
        balance: 0,
        depositFrozen: 0,
        rentIncome: charged,
        points: 0,
        growth: 0,
        createdAt: now,
        updatedAt: now,
        deleted: false
      }
    });
  }

  const settleDetail = { rentIncome: charged, depositRefund: refund, platformFee: 0 };
  await db.collection('rentals').doc(rental._id).update({
    data: { settleDetail: settleDetail, updatedAt: db.serverDate() }
  });

  await writeTxn(rental.renterId, 'deposit_refund', 'income', refund, (Number(renterWallet && renterWallet.balance) || 0) + refund, rental._id);
  await writeTxn(rental.ownerId, 'rent_settle', 'income', charged, 0, rental._id);

  return ok({ rentalId: rental._id, status: 'settled', settleDetail: settleDetail });
}

async function cancelRental(event, openid) {
  const rental = await getRental(event.rentalId);
  if (!rental) {
    return fail(2002, '租用单不存在');
  }
  const err = await transitionRental(rental, 'cancelled', openid);
  if (err) {
    return err;
  }
  const deposit = Number(rental.depositAmount) || 0;
  const wallet = await getWallet(rental.renterId);
  if (wallet) {
    await db.collection('wallets').doc(wallet._id).update({
      data: {
        depositFrozen: _.inc(-deposit),
        balance: _.inc(deposit),
        updatedAt: db.serverDate()
      }
    });
  }
  await writeTxn(rental.renterId, 'deposit_refund', 'income', deposit, (Number(wallet && wallet.balance) || 0) + deposit, rental._id);
  return ok({ rentalId: rental._id, status: 'cancelled' });
}

async function disputeRental(event, openid) {
  const rental = await getRental(event.rentalId);
  if (!rental) {
    return fail(2002, '租用单不存在');
  }
  const err = await transitionRental(rental, 'disputed', openid);
  if (err) {
    return err;
  }
  try {
    const now = db.serverDate();
    await db.collection('reports').add({
      data: {
        reporterId: openid,
        targetType: 'rental',
        targetId: rental._id,
        reason: String(event.reason || '租用纠纷'),
        images: [],
        status: 'pending',
        handledBy: '',
        handledAt: null,
        createdAt: now,
        updatedAt: now,
        deleted: false
      }
    });
  } catch (err) {
    console.warn('[rentalSvc.dispute] 举报记录写入失败（不阻断）：', (err && err.errMsg) || err);
  }
  return ok({ rentalId: rental._id, status: 'disputed' });
}

exports.main = async (event) => {
  const action = event && event.action;
  if (!action || !ACTIONS[action]) {
    return fail(2001, '不支持的 action：' + (action || '(空)'));
  }

  const invalid = validate(event, ACTIONS[action].params);
  if (invalid) return invalid;

  const openid = cloud.getWXContext().OPENID || '';

  try {
    if (action === 'detail') {
      return await detailRental(event, openid);
    }
    if (!openid) {
      return fail(1001, '请先登录');
    }
    if (action === 'create') {
      return await createRental(event, openid);
    }
    if (action === 'start') {
      return await startRental(event, openid);
    }
    if (action === 'end') {
      return await endRental(event, openid);
    }
    if (action === 'settle') {
      return await settleRental(event, openid);
    }
    if (action === 'cancel') {
      return await cancelRental(event, openid);
    }
    if (action === 'dispute') {
      return await disputeRental(event, openid);
    }
  } catch (err) {
    console.warn('[rentalSvc.' + action + '] 失败：', (err && err.errMsg) || err);
    return fail(4001, '操作失败，请稍后重试');
  }

  return fail(4001, '[M2 骨架] rentalSvc.' + action + ' 未实装');
};
