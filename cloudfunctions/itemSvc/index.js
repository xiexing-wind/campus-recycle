// cloudfunctions/itemSvc/index.js
// [M1-3] 物品服务：list / detail / create / myItems 已实装；update / search / offShelf 仍为骨架桩。
// 安全：list/detail 公开只读；create/myItems 需登录本人；sellerId 只取 OPENID，不信任前端。
// 只读约束：detail 的 viewCount+1 是非关键路径（失败吞掉）；其余查询不写库。

const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const _ = db.command;

const ACTIONS = {
  create: {
    params: { title: 'string!', description: 'string', categoryId: 'string!', images: 'array!', condition: 'string!', tradeModes: 'array!', buyPrice: 'integer', barterWanted: 'string', rentConfig: 'object', campusId: 'string', areaText: 'string', noteId: 'string' },
    todo: 'M1-3 已实装：服务端校验 + sellerId 取 OPENID + 图片归属校验'
  },
  update: {
    params: { itemId: 'string!', patch: 'object!' },
    todo: 'M1-4 实装 itemSvc.update'
  },
  detail: {
    params: { itemId: 'string!' },
    todo: 'M1-3 已实装：详情 + 卖家脱敏摘要 + viewCount+1'
  },
  list: {
    params: { page: 'number', pageSize: 'number', sortType: 'string', categoryId: 'string', campusId: 'string', keyword: 'string', status: 'string' },
    todo: 'M1-2 已实装：在架物品分页 / 排序 / 分类 / 关键词'
  },
  search: {
    params: { keyword: 'string!', page: 'number!', size: 'number!' },
    todo: 'M1-4 实装 itemSvc.search'
  },
  offShelf: {
    params: { itemId: 'string!', reason: 'string' },
    todo: 'M1-4 实装 itemSvc.offShelf'
  },
  myItems: {
    params: { page: 'number', pageSize: 'number' },
    todo: 'M1-3 已实装：本人上架（含已下架）'
  }
};

// 列表返回字段白名单
const LIST_FIELDS = [
  '_id', 'title', 'images', 'buyPrice', 'condition', 'tradeModes', 'categoryId',
  'campusId', 'areaText', 'noteId', 'relayCount', 'viewCount', 'wantCount', 'createdAt', 'sellerId'
];

// 详情返回字段白名单（不含 status / deleted / 任何身份敏感字段）
const DETAIL_FIELDS = [
  '_id', 'title', 'description', 'images', 'buyPrice', 'barterWanted', 'rentConfig',
  'condition', 'tradeModes', 'categoryId', 'campusId', 'areaText', 'noteId',
  'noteVisibility', 'viewCount', 'wantCount', 'likeCount', 'relayCount', 'createdAt', 'sellerId'
];

// myItems 额外允许 status（本人看自己的上下架状态）
const MY_FIELDS = LIST_FIELDS.concat(['status']);

const CONDITIONS = ['new', 'good', 'fair', 'worn'];
const TRADE_MODES = ['buy', 'barter', 'rent'];

function ok(data) {
  return { code: 0, data: data === undefined ? null : data, msg: 'ok' };
}

function fail(code, msg, extra) {
  return { code: code, data: extra === undefined ? null : extra, msg: msg || '操作失败' };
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

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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

function pick(item, fields) {
  const out = {};
  for (let i = 0; i < fields.length; i += 1) {
    out[fields[i]] = item[fields[i]];
  }
  const images = Array.isArray(item.images) ? item.images : [];
  out.images = images.length > 0 ? [images[0]] : [];
  out.createdAt = toIso(item.createdAt);
  return out;
}

/** 只挑公开字段；images 只留第 1 张 */
function pickPublic(item) {
  return pick(item, LIST_FIELDS);
}

/** 详情字段：图片全保留（轮播需要） */
function pickDetail(item) {
  const out = pick(item, DETAIL_FIELDS);
  out.images = Array.isArray(item.images) ? item.images.slice(0, 9) : [];
  return out;
}

function isInteger(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/**
 * 图片合法性：https 外链 或 云存储 fileID（路径必须包含本人 openid，防止引用他人文件）
 */
function isValidImage(value, openid) {
  if (typeof value !== 'string' || !value) {
    return false;
  }
  if (value.indexOf('https://') === 0) {
    return value.length <= 512;
  }
  if (value.indexOf('cloud://') !== 0) {
    return false;
  }
  if (!openid) {
    return false;
  }
  return value.indexOf('/' + openid + '/') >= 0;
}

/** 卖家脱敏摘要：只给昵称首字 + 是否绿星，不返回任何 id */
async function getSellerBrief(sellerId) {
  if (!sellerId) {
    return { shortName: '友', greenStar: false };
  }
  try {
    const res = await db.collection('users').where({ _openid: String(sellerId) }).limit(1).get();
    const user = res.data && res.data[0];
    if (!user) {
      return { shortName: '友', greenStar: false };
    }
    const name = String(user.nickName || '微信用户');
    return {
      shortName: name.charAt(0),
      greenStar: !!user.campusVerified
    };
  } catch (err) {
    console.warn('[itemSvc.detail] 卖家摘要失败：', (err && err.errMsg) || err);
    return { shortName: '友', greenStar: false };
  }
}

async function listItems(event) {
  const page = Math.max(1, parseInt(event.page, 10) || 1);
  const pageSize = Math.min(20, Math.max(1, parseInt(event.pageSize, 10) || 20));
  let sortType = event.sortType;
  if (['latest', 'priceAsc', 'priceDesc'].indexOf(sortType) < 0) {
    sortType = 'latest';
  }

  // 固定只查在架；前端传其他 status 也强制 on_sale（数据模型枚举值为下划线）
  const where = {
    status: 'on_sale',
    deleted: _.neq(true)
  };
  if (event.categoryId) {
    where.categoryId = String(event.categoryId);
  }
  if (event.campusId) {
    where.campusId = String(event.campusId);
  }
  const keyword = event.keyword ? String(event.keyword).trim() : '';
  if (keyword) {
    where.title = db.RegExp({ regexp: escapeRegExp(keyword), options: 'i' });
  }

  const coll = db.collection('items');
  let query = coll.where(where);
  if (sortType === 'priceAsc') {
    query = query.orderBy('buyPrice', 'asc');
  } else if (sortType === 'priceDesc') {
    query = query.orderBy('buyPrice', 'desc');
  } else {
    query = query.orderBy('createdAt', 'desc');
  }

  const results = await Promise.all([
    coll.where(where).count(),
    query.skip((page - 1) * pageSize).limit(pageSize).get()
  ]);
  const total = results[0].total;
  const items = (results[1].data || []).map(pickPublic);

  return {
    items: items,
    total: total,
    hasMore: page * pageSize < total,
    page: page,
    pageSize: pageSize
  };
}

async function detailItem(event) {
  const itemId = String(event.itemId || '');
  const res = await db.collection('items').where({ _id: itemId }).limit(1).get();
  const item = res.data && res.data[0];
  if (!item || item.deleted === true) {
    return fail(2002, '物品不存在或已下架');
  }

  // 非关键路径：浏览数 +1，失败不影响返回
  try {
    await db.collection('items').doc(item._id).update({ data: { viewCount: _.inc(1) } });
  } catch (err) {
    console.warn('[itemSvc.detail] viewCount 自增失败（忽略）：', (err && err.errMsg) || err);
  }

  const seller = await getSellerBrief(item.sellerId);
  const data = pickDetail(item);
  data.seller = seller;
  return ok(data);
}

/**
 * [M5-2] 内容安全（fail-closed）：调 secCheck（真实 msgSecCheck）。
 * 命中 → 3001；接口异常/不可用（含 secCheck 返回 4002）→ 直接拒绝 4002，绝不降级放行。
 * 注意：`itemSvc.update` 目前仍是 M0 骨架（未实装）；**将来实装编辑时必须在写库前复用本函数**。
 */
async function runContentCheck(text, openid) {
  if (!text || !String(text).trim()) {
    return { blocked: false };
  }
  try {
    const res = await cloud.callFunction({
      name: 'secCheck',
      data: { action: 'text', content: String(text), scene: 3, openid: openid }
    });
    const body = (res && res.result) || {};
    if (body.code === 0 && body.data) {
      if (body.data.pass === true) {
        return { blocked: false };
      }
      return { blocked: true, code: 3001, reason: '内容含有敏感信息，请修改后再提交' };
    }
    return { blocked: true, code: 4002, reason: '内容安全检测暂时不可用，请稍后重试' };
  } catch (err) {
    console.warn('[itemSvc] secCheck 调用失败，已拒绝发布：', (err && err.errMsg) || err);
    return { blocked: true, code: 4002, reason: '内容安全检测暂时不可用，请稍后重试' };
  }
}

async function createItem(event, openid) {
  const title = String(event.title || '').trim();
  if (title.length < 2 || title.length > 40) {
    return fail(2001, '标题需为 2~40 个字');
  }
  const description = String(event.description || '').trim();
  if (description.length > 500) {
    return fail(2001, '描述不能超过 500 字');
  }

  const categoryId = String(event.categoryId || '');
  if (!categoryId) {
    return fail(2001, '请选择分类');
  }
  const catRes = await db.collection('categories').where({ _id: categoryId, status: 'active' }).limit(1).get();
  if (!catRes.data || catRes.data.length === 0) {
    return fail(2001, '分类不存在或已停用');
  }

  const condition = String(event.condition || '');
  if (CONDITIONS.indexOf(condition) < 0) {
    return fail(2001, '成色不合法');
  }

  const rawModes = Array.isArray(event.tradeModes) ? event.tradeModes : [];
  const tradeModes = [];
  for (let i = 0; i < rawModes.length; i += 1) {
    if (TRADE_MODES.indexOf(rawModes[i]) < 0) {
      return fail(2001, '交易方式不合法');
    }
    if (tradeModes.indexOf(rawModes[i]) < 0) {
      tradeModes.push(rawModes[i]);
    }
  }
  if (tradeModes.length === 0) {
    return fail(2001, '请至少选择一种交易方式');
  }

  let buyPrice = 0;
  if (tradeModes.indexOf('buy') >= 0) {
    if (!isInteger(event.buyPrice)) {
      return fail(2001, '买断价需为整数分且不小于 0');
    }
    buyPrice = event.buyPrice;
  }

  const barterWanted = String(event.barterWanted || '').trim();
  if (barterWanted.length > 100) {
    return fail(2001, '换物期望不能超过 100 字');
  }

  // [M5-2] 内容安全（fail-closed）：标题 / 描述 / 换物期望一起送检
  const secResult = await runContentCheck([title, description, barterWanted].join(' '), openid);
  if (secResult.blocked) {
    return fail(secResult.code, secResult.reason);
  }

  let rentConfig = {};
  if (tradeModes.indexOf('rent') >= 0) {
    const rc = event.rentConfig || {};
    if (!isInteger(rc.depositAmount) || !isInteger(rc.pricePerUse) || !isInteger(rc.pricePerDay)) {
      return fail(2001, '租用配置需填写押金 / 按次 / 按天（整数分，≥0）');
    }
    rentConfig = {
      depositAmount: rc.depositAmount,
      pricePerUse: rc.pricePerUse,
      pricePerDay: rc.pricePerDay,
      autoRenew: !!rc.autoRenew
    };
  }

  const images = Array.isArray(event.images) ? event.images : [];
  if (images.length < 1 || images.length > 9) {
    return fail(2001, '请上传 1~9 张图片');
  }
  const rejected = [];
  for (let i = 0; i < images.length; i += 1) {
    if (!isValidImage(images[i], openid)) {
      rejected.push(images[i]);
    }
  }
  if (rejected.length > 0) {
    return fail(1002, '图片路径不合法或不属于当前用户', { rejected: rejected });
  }

  // 白名单外的一切入参键（status / deleted / sellerId / viewCount 等）一律忽略
  const now = db.serverDate();
  const doc = {
    sellerId: openid, // 只取微信身份，不信任前端
    title: title,
    description: description,
    categoryId: categoryId,
    images: images.slice(0, 9),
    condition: condition,
    tradeModes: tradeModes,
    buyPrice: buyPrice,
    barterWanted: barterWanted,
    rentConfig: rentConfig,
    campusId: String(event.campusId || ''),
    areaText: String(event.areaText || ''),
    status: 'on_sale',
    noteId: String(event.noteId || ''),
    noteVisibility: 'private',
    viewCount: 0,
    wantCount: 0,
    likeCount: 0,
    relayCount: 0,
    createdAt: now,
    updatedAt: now,
    deleted: false
  };

  const added = await db.collection('items').add({ data: doc });
  return ok({ _id: added._id });
}

async function myItems(event, openid) {
  const page = Math.max(1, parseInt(event.page, 10) || 1);
  const pageSize = Math.min(20, Math.max(1, parseInt(event.pageSize, 10) || 20));
  const where = {
    sellerId: openid,
    deleted: _.neq(true)
  };
  const coll = db.collection('items');
  const results = await Promise.all([
    coll.where(where).count(),
    coll.where(where).orderBy('createdAt', 'desc').skip((page - 1) * pageSize).limit(pageSize).get()
  ]);
  const total = results[0].total;
  const items = (results[1].data || []).map(function (it) {
    return pick(it, MY_FIELDS);
  });
  return {
    items: items,
    total: total,
    hasMore: page * pageSize < total,
    page: page,
    pageSize: pageSize
  };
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
    if (action === 'list') {
      return ok(await listItems(event));
    }
    if (action === 'detail') {
      return await detailItem(event);
    }
    if (action === 'create') {
      if (!openid) {
        return fail(1001, '请先登录');
      }
      return await createItem(event, openid);
    }
    if (action === 'myItems') {
      if (!openid) {
        return fail(1001, '请先登录');
      }
      return ok(await myItems(event, openid));
    }
  } catch (err) {
    console.warn('[itemSvc.' + action + '] 失败：', (err && err.errMsg) || err);
    return fail(4001, '操作失败，请稍后重试');
  }

  return fail(4001, '[M1 骨架] itemSvc.' + action + ' 未实装');
};
