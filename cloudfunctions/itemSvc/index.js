// cloudfunctions/itemSvc/index.js
// [M1-2] 物品服务：本步只实装 list（公开只读列表），其余 action 仍为骨架桩（M1-3 起）。
// 鉴权：list 公开（只返回在架物品）；写操作 M1-3 再实装。
// 安全：只返回公开字段白名单，禁止返回 _openid / 手机号 / 信用分 / 状态 / rentConfig 等。
// 只读：本文件对 items 只做查询（count / get），不写库。

const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const _ = db.command;

const ACTIONS = {
  create: {
    params: { clientToken: 'string!', title: 'string!', description: 'string', categoryId: 'string!', images: 'array!', condition: 'string!', tradeModes: 'array!', buyPrice: 'integer', barterWanted: 'string', rentConfig: 'object', campusId: 'string!', areaText: 'string', noteId: 'string' },
    todo: 'M1-3 实装 itemSvc.create'
  },
  update: {
    params: { itemId: 'string!', patch: 'object!' },
    todo: 'M1-3 实装 itemSvc.update'
  },
  detail: {
    params: { itemId: 'string!' },
    todo: 'M1-3 实装 itemSvc.detail'
  },
  list: {
    params: { page: 'number', pageSize: 'number', sortType: 'string', categoryId: 'string', campusId: 'string', keyword: 'string', status: 'string' },
    todo: 'M1-2 已实装：在架物品分页 / 排序 / 分类 / 关键词'
  },
  search: {
    params: { keyword: 'string!', page: 'number!', size: 'number!' },
    todo: 'M1-3 实装 itemSvc.search'
  },
  offShelf: {
    params: { itemId: 'string!', reason: 'string' },
    todo: 'M1-3 实装 itemSvc.offShelf'
  },
  myItems: {
    params: { status: 'string', page: 'number!', size: 'number!' },
    todo: 'M1-3 实装 itemSvc.myItems'
  }
};

// 列表返回字段白名单（与 TSK-M1-02 第三节一致）
const LIST_FIELDS = [
  '_id', 'title', 'images', 'buyPrice', 'condition', 'tradeModes', 'categoryId',
  'campusId', 'areaText', 'noteId', 'relayCount', 'viewCount', 'wantCount', 'createdAt', 'sellerId'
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

/** 只挑公开字段；images 只留第 1 张 */
function pickPublic(item) {
  const out = {};
  for (let i = 0; i < LIST_FIELDS.length; i += 1) {
    const key = LIST_FIELDS[i];
    out[key] = item[key];
  }
  const images = Array.isArray(item.images) ? item.images : [];
  out.images = images.length > 0 ? [images[0]] : [];
  out.createdAt = toIso(item.createdAt);
  return out;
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
    // 只检索标题，避免描述全表扫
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

exports.main = async (event) => {
  const action = event && event.action;
  if (!action || !ACTIONS[action]) {
    return fail(2001, '不支持的 action：' + (action || '(空)'));
  }

  const invalid = validate(event, ACTIONS[action].params);
  if (invalid) return invalid;

  if (action === 'list') {
    try {
      const data = await listItems(event);
      return ok(data);
    } catch (err) {
      console.warn('[itemSvc.list] 查询失败：', (err && err.errMsg) || err);
      return fail(4001, '加载失败，请稍后重试');
    }
  }

  return fail(4001, '[M1 骨架] itemSvc.' + action + ' 未实装');
};
