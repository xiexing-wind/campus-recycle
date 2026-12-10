// cloudfunctions/categorySvc/index.js
// [M1-2] 分类：读 categories 集合（status=active，按 order 升序）。
// 鉴权：公开只读。
// 只读：本文件对 categories 只做查询，不写库。

const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();

const ACTIONS = {
  list: {
    params: { parentId: 'string' },
    todo: 'M1-2 已实装：返回启用分类（_id/name/iconMark/order）'
  }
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
    if (type === 'string' && typeof val !== 'string') return fail(2001, '参数类型错误：' + key);
  }
  return null;
}

async function listCategories(event) {
  const where = { status: 'active' };
  if (event && event.parentId) {
    where.parentId = String(event.parentId);
  }
  const res = await db.collection('categories')
    .where(where)
    .orderBy('order', 'asc')
    .limit(100)
    .get();
  const items = (res.data || []).map(function (c) {
    return {
      _id: c._id,
      name: c.name,
      iconMark: c.iconMark || '',
      order: typeof c.order === 'number' ? c.order : 0
    };
  });
  return { items: items, total: items.length };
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
      const data = await listCategories(event);
      return ok(data);
    } catch (err) {
      console.warn('[categorySvc.list] 查询失败：', (err && err.errMsg) || err);
      return fail(4001, '分类加载失败，请稍后重试');
    }
  }

  return fail(4001, '[M1 骨架] categorySvc.' + action + ' 未实装');
};
