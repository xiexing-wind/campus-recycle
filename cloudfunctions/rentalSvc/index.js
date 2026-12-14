// cloudfunctions/rentalSvc/index.js
// [M2-2] 租用 / 拼货闭环：9 个 action（detail/create/start/end/settle/cancel/dispute/handover/list）。
// 字段严格照 6.2 rentals，不自创字段。
// 事务约束（云开发）：db.runTransaction 内只做 doc 级 get/update/set，禁止 where 查询。
// 押金：wallets.depositFrozen 冻结/解冻，资金仅本函数写；幂等键 rentalId+type。
// 计费 [假设·A 裁定]：per_use = pricePerUse；per_day = ceil(小时/24) × pricePerDay，不足 1 天按 1 天。
// 信用门槛 [假设·A 裁定]：users.creditScore >= 60。

const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const _ = db.command;
const { grantRewards } = require('./credit_reward');

const ACTIONS = {
  detail: { params: { rentalId: 'string', itemId: 'string' }, todo: 'M2-1 已实装：单据/物品可租聚合' },
  create: { params: { itemId: 'string!', chargeMode: 'string!' }, todo: 'M2-2 事务化：冻结押金 + 写单据同生共死' },
  start: { params: { rentalId: 'string!' }, todo: 'M2-1 已实装：开始使用' },
  end: { params: { rentalId: 'string!' }, todo: 'M2-1 已实装：结束使用并计费' },
  settle: { params: { rentalId: 'string!' }, todo: 'M2-2 事务化：验货结算 + 押金解冻' },
  cancel: { params: { rentalId: 'string!' }, todo: 'M2-2 事务化：未取用取消，押金全额退回' },
  dispute: { params: { rentalId: 'string!', reason: 'string' }, todo: 'M2-1 已实装：申请平台介入' },
  handover: { params: { rentalId: 'string!', photos: 'array!' }, todo: 'M2-2 新增：归还验货拍照，自动转 inspecting' },
  list: { params: { role: 'string!', status: 'string', page: 'number', pageSize: 'number' }, todo: 'M2-2 新增：我的租用/租出列表' }
};

// 7 条合法流转（其余 2003；终态 2004）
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
const ACTIVE_STATUSES = ['deposit_frozen', 'using', 'returned', 'inspecting', 'disputed'];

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
    if (type === 'array' && !Array.isArray(val)) return fail(2001, '参数类型错误：' + key);
    if (type === 'string' && typeof val !== 'string') return fail(2001, '参数类型错误：' + key);
    if (type === 'number' && typeof val !== 'number') return fail(2001, '参数类型错误：' + key);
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

function genId(prefix) {
  return prefix + '_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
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
  out.handoverPhotos = Array.isArray(rental.handoverPhotos) ? rental.handoverPhotos.slice(0, 3) : [];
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

async function shortName(openid) {
  if (!openid) {
    return '友';
  }
  try {
    const res = await db.collection('users').where({ _openid: openid }).limit(1).get();
    const user = res.data && res.data[0];
    return user ? String(user.nickName || '微').charAt(0) : '友';
  } catch (err) {
    return '友';
  }
}

/**
 * 流水：事务内用 transaction 的 doc.set（幂等文档 ID = t_{rentalId}_{type}）；
 * 事务外保留查重写入口（历史路径）。
 */
async function writeTxn(userId, type, direction, amount, balanceAfter, rentalId, transaction) {
  const now = db.serverDate();
  const data = {
    txnNo: 'TXN' + Date.now() + ('00' + Math.floor(Math.random() * 100)).slice(-2),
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
  };
  if (transaction) {
    // 幂等：同一单据同一类型只有一条流水
    await transaction.collection('transactions').doc('t_' + rentalId + '_' + type).set({ data: data });
    return;
  }
  const exists = await db.collection('transactions').where({ refId: rentalId, type: type }).limit(1).get();
  if (exists.data && exists.data.length > 0) {
    return;
  }
  await db.collection('transactions').add({ data: data });
}

/**
 * [M5-4] 结算成功后自动加信用分与积分：**本地内联**（credit_reward.js），不再嵌套调用 creditSvc / dailyTask。
 * 原因：云函数默认超时 3s，嵌套两次 callFunction 必超时。失败只 warn，绝不阻断结算主流程。
 */
async function fireSettleRewards(rentalId) {
  try {
    const res = await db.collection('rentals').where({ _id: rentalId }).limit(1).get();
    const rental = res.data && res.data[0] ? res.data[0] : null;
    if (!rental) {
      return;
    }
    await grantRewards({
      kind: 'rental',
      refId: rentalId,
      parties: [
        { userId: rental.renterId, role: 'renter' },
        { userId: rental.ownerId, role: 'owner' }
      ]
    });
  } catch (err) {
    console.warn('[rentalSvc] 自动加分失败（不阻断）：', (err && err.errMsg) || err);
  }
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

/** 状态流转唯一入口（事务外使用；事务场景由事务内条件更新兜底） */
async function transitionRental(rental, to, openid) {
  const from = rental.status;
  if (from === to) {
    return fail(2004, '单据已是该状态');
  }
  if (['settled', 'cancelled'].indexOf(from) >= 0) {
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
    const isOwner = openid === rental.ownerId;
    const isRenter = openid === rental.renterId;
    return ok({
      mode: 'rental',
      // 演示数据自租自还时两种身份都成立：给 'both'，页面据此同时放出双侧按钮
      role: isOwner && isRenter ? 'both' : (isOwner ? 'owner' : 'renter'),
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
    status: _.in(ACTIVE_STATUSES)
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
    // 演示数据（isDemo=true）允许自租自还，否则单人无法在开发期验证物主侧（验货/结算）。
    // 真实用户发布的商品仍然禁止自租。
    const isDemoItem = item.isDemo === true || String(item.title || '').indexOf('[演示]') === 0;
    if (!isDemoItem) {
      return fail(5001, '不能租用自己发布的物品');
    }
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
    status: _.in(ACTIVE_STATUSES)
  }).limit(1).get();
  if (active.data && active.data.length > 0) {
    return fail(2004, '该物品已有进行中的租用单');
  }

  const wallet = await getWallet(openid);
  if (!wallet || (Number(wallet.balance) || 0) < deposit) {
    return fail(3003, '余额不足，无法冻结押金');
  }

  const now = db.serverDate();
  const rentalId = genId('rnt');
  const rentalNo = genRentalNo();
  const balance = Number(wallet.balance) || 0;
  const depositFrozen = Number(wallet.depositFrozen) || 0;
  const rentalDoc = {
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
  };

  // 事务：钱包扣减 + 单据写入 + 流水同生共死；事务内只做 doc 级操作，绝不 where
  try {
    await db.runTransaction(async function (transaction) {
      // 二次校验：重新读钱包余额
      const wRes = await transaction.collection('wallets').doc(wallet._id).get();
      const w = wRes && wRes.data;
      const current = Number(w && w.balance) || 0;
      if (!w || current < deposit) {
        throw { code: 3003, msg: '余额不足，无法冻结押金' };
      }
      await transaction.collection('wallets').doc(wallet._id).update({
        data: {
          balance: current - deposit,
          depositFrozen: (Number(w.depositFrozen) || 0) + deposit,
          updatedAt: now
        }
      });
      await transaction.collection('rentals').doc(rentalId).set({ data: rentalDoc });
      await writeTxn(openid, 'deposit_freeze', 'expense', deposit, current - deposit, rentalId, transaction);
    });
  } catch (err) {
    if (err && err.code) {
      return fail(err.code, err.msg || '租用创建失败');
    }
    console.warn('[rentalSvc.create] 事务失败：', (err && err.errMsg) || err);
    return fail(4001, '租用创建失败，请稍后重试');
  }

  return ok({ rentalId: rentalId, rentalNo: rentalNo, depositAmount: deposit });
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

/** 验货拍照：仅 owner、仅 returned；photos 必须含 owner 本人 openid 路径 */
async function handoverRental(event, openid) {
  const rental = await getRental(event.rentalId);
  if (!rental) {
    return fail(2002, '租用单不存在');
  }
  if (rental.ownerId !== openid) {
    return fail(1002, '只有出租方可以验货拍照');
  }
  if (rental.status !== 'returned') {
    return fail(2003, '当前状态不允许验货拍照');
  }
  const photos = Array.isArray(event.photos) ? event.photos : [];
  if (photos.length < 1 || photos.length > 3) {
    return fail(2001, '请上传 1~3 张验货照片');
  }
  const rejected = [];
  for (let i = 0; i < photos.length; i += 1) {
    const p = photos[i];
    if (typeof p !== 'string' || p.indexOf('cloud://') !== 0 || p.indexOf('/' + openid + '/') < 0) {
      rejected.push(p);
    }
  }
  if (rejected.length > 0) {
    return fail(1002, '照片路径不合法或不属于当前用户', { rejected: rejected });
  }

  await db.collection('rentals').doc(rental._id).update({
    data: { handoverPhotos: photos.slice(0, 3), updatedAt: db.serverDate() }
  });
  const err = await transitionRental(rental, 'inspecting', openid);
  if (err) {
    return err;
  }
  return ok({ rentalId: rental._id, status: 'inspecting', photos: photos.slice(0, 3) });
}

async function settleRental(event, openid) {
  let rental = await getRental(event.rentalId);
  if (!rental) {
    return fail(2002, '租用单不存在');
  }
  if (rental.status === 'settled') {
    return fail(2004, '单据已结算');
  }

  if (rental.status === 'returned') {
    // [M2-2 强制验货] 用户拍板：必须先有验货照片，才允许结算。
    const photos = Array.isArray(rental.handoverPhotos) ? rental.handoverPhotos : [];
    if (photos.length === 0) {
      return fail(2003, '请先拍照验货（1~3 张），再确认结算');
    }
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
  const charged = Math.min(rent, deposit);
  const refund = deposit - charged;
  const settleDetail = { rentIncome: charged, depositRefund: refund, platformFee: 0 };

  const renterWallet = await getWallet(rental.renterId);
  let ownerWallet = await getWallet(rental.ownerId);
  if (!ownerWallet) {
    const now = db.serverDate();
    const added = await db.collection('wallets').add({
      data: {
        userId: rental.ownerId,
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
    ownerWallet = { _id: added._id, balance: 0, depositFrozen: 0, rentIncome: 0 };
  }

  const now = db.serverDate();
  try {
    await db.runTransaction(async function (transaction) {
      // 二次校验单据状态（事务内只读 doc）
      const rRes = await transaction.collection('rentals').doc(rental._id).get();
      const r = rRes && rRes.data;
      if (!r || (r.status !== 'inspecting' && r.status !== 'disputed')) {
        throw { code: 2004, msg: '单据状态已变化，请刷新后重试' };
      }
      if (renterWallet) {
        const wRes = await transaction.collection('wallets').doc(renterWallet._id).get();
        const w = wRes && wRes.data;
        if (w) {
          await transaction.collection('wallets').doc(renterWallet._id).update({
            data: {
              depositFrozen: Math.max(0, (Number(w.depositFrozen) || 0) - deposit),
              balance: (Number(w.balance) || 0) + refund,
              updatedAt: now
            }
          });
        }
      }
      const oRes = await transaction.collection('wallets').doc(ownerWallet._id).get();
      const ow = oRes && oRes.data;
      await transaction.collection('wallets').doc(ownerWallet._id).update({
        data: {
          rentIncome: (Number(ow && ow.rentIncome) || 0) + charged,
          updatedAt: now
        }
      });
      await transaction.collection('rentals').doc(rental._id).update({
        data: { status: 'settled', settleDetail: _.set(settleDetail), updatedAt: now }
      });
      await writeTxn(rental.renterId, 'deposit_refund', 'income', refund, (Number(renterWallet && renterWallet.balance) || 0) + refund, rental._id, transaction);
      await writeTxn(rental.ownerId, 'rent_settle', 'income', charged, (Number(ownerWallet.rentIncome) || 0) + charged, rental._id, transaction);
    });
  } catch (err) {
    if (err && err.code) {
      return fail(err.code, err.msg || '结算失败');
    }
    console.warn('[rentalSvc.settle] 事务失败：', (err && err.errMsg) || err);
    return fail(4001, '结算失败，请稍后重试');
  }

  await writeAudit(openid, rental._id, rental.status, 'settled');
  // [M4-2] 结算成功 → 自动加信用分 + 积分（失败不阻断，见 fireSettleRewards）
  await fireSettleRewards(rental._id);
  return ok({ rentalId: rental._id, status: 'settled', settleDetail: settleDetail });
}

async function cancelRental(event, openid) {
  const rental = await getRental(event.rentalId);
  if (!rental) {
    return fail(2002, '租用单不存在');
  }
  if (rental.status !== 'deposit_frozen') {
    return fail(rental.status === 'cancelled' ? 2004 : 2003, rental.status === 'cancelled' ? '单据已取消' : '当前状态不允许取消');
  }
  if (rental.renterId !== openid) {
    return fail(1002, '只有租用方可以取消');
  }
  const deposit = Number(rental.depositAmount) || 0;
  const wallet = await getWallet(rental.renterId);
  if (!wallet) {
    return fail(4001, '钱包不存在，无法退回押金');
  }
  const now = db.serverDate();
  try {
    await db.runTransaction(async function (transaction) {
      const rRes = await transaction.collection('rentals').doc(rental._id).get();
      const r = rRes && rRes.data;
      if (!r || r.status !== 'deposit_frozen') {
        throw { code: 2004, msg: '单据状态已变化，请刷新后重试' };
      }
      const wRes = await transaction.collection('wallets').doc(wallet._id).get();
      const w = wRes && wRes.data;
      if (w) {
        await transaction.collection('wallets').doc(wallet._id).update({
          data: {
            depositFrozen: Math.max(0, (Number(w.depositFrozen) || 0) - deposit),
            balance: (Number(w.balance) || 0) + deposit,
            updatedAt: now
          }
        });
      }
      await transaction.collection('rentals').doc(rental._id).update({
        data: { status: 'cancelled', updatedAt: now }
      });
      await writeTxn(openid, 'deposit_refund', 'income', deposit, (Number(wallet.balance) || 0) + deposit, rental._id, transaction);
    });
  } catch (err) {
    if (err && err.code) {
      return fail(err.code, err.msg || '取消失败');
    }
    console.warn('[rentalSvc.cancel] 事务失败：', (err && err.errMsg) || err);
    return fail(4001, '取消失败，请稍后重试');
  }

  await writeAudit(openid, rental._id, 'deposit_frozen', 'cancelled');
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
  } catch (err2) {
    console.warn('[rentalSvc.dispute] 举报记录写入失败（不阻断）：', (err2 && err2.errMsg) || err2);
  }
  return ok({ rentalId: rental._id, status: 'disputed' });
}

async function listRentals(event, openid) {
  const role = event.role === 'owner' ? 'owner' : 'renter';
  const page = Math.max(1, parseInt(event.page, 10) || 1);
  const pageSize = Math.min(20, Math.max(1, parseInt(event.pageSize, 10) || 20));
  const where = { deleted: _.neq(true) };
  if (role === 'owner') {
    where.ownerId = openid;
  } else {
    where.renterId = openid;
  }
  if (event.status && RENTAL_STATUS.indexOf(event.status) >= 0) {
    where.status = event.status;
  }
  const coll = db.collection('rentals');
  const results = await Promise.all([
    coll.where(where).count(),
    coll.where(where).orderBy('createdAt', 'desc').skip((page - 1) * pageSize).limit(pageSize).get()
  ]);
  const total = results[0].total;
  const rentals = results[1].data || [];
  const items = [];
  for (let i = 0; i < rentals.length; i += 1) {
    const rental = rentals[i];
    const item = await getItem(rental.itemId);
    const images = item && Array.isArray(item.images) ? item.images : [];
    items.push({
      rental: pickRental(rental),
      item: {
        itemId: rental.itemId,
        title: item ? item.title : '',
        image: images.length > 0 ? images[0] : ''
      }
    });
  }
  return { items: items, total: total, hasMore: page * pageSize < total, page: page, pageSize: pageSize, role: role };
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
    if (action === 'handover') {
      return await handoverRental(event, openid);
    }
    if (action === 'list') {
      return ok(await listRentals(event, openid));
    }
  } catch (err) {
    console.warn('[rentalSvc.' + action + '] 失败：', (err && err.errMsg) || err);
    return fail(4001, '操作失败，请稍后重试');
  }

  return fail(4001, '[M2 骨架] rentalSvc.' + action + ' 未实装');
};
