// cloudfunctions/notifySvc/index.js
// [M4-1] 通知：只做「服务端准备」——保存订阅授权状态 + 定义事件模板清单
//        subscribe：写 users.notifySubscriptions（[假设·A 裁定] 新增字段）
//        wantNotify：保持桩（M4-2 实装「想要上新推送」）
// 真实发送：sendStub() 仅 console.warn + 返回 { stub: true }，**不调用任何外部 API**
//   [需核实] 真发需真实 AppID 与订阅消息模板 ID（templateId），上线前必须有。
// 禁止：不写密钥、不输出 error 级日志、不建新集合。

const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();

const ACTIONS = {
  subscribe: {
    params: { templates: 'array!', accept: 'boolean' },
    todo: 'M4-1 已实装：保存订阅授权状态到 users.notifySubscriptions（白名单校验）'
  },
  wantNotify: {
    params: { itemId: 'string!', categoryId: 'string' },
    todo: 'M4-2 实装：想要上新推送（本步保持桩）'
  }
};

// 事件模板清单（键 + 用途，**不含真实 templateId**，真实 ID 由运营在后台申请后填入）
const TEMPLATE_KEYS = {
  item_on_shelf: '心愿物品上新提醒',
  order_status: '订单状态变更提醒',
  rental_due: '租用到期提醒',
  note_relay: '笔记接力提醒',
  task_reward: '每日任务奖励到账'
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

/**
 * 订阅消息发送**留桩**：[需核实] 真实发送需要 AppID + 模板 ID，
 * 上线前替换为微信订阅消息发送接口。本步绝不调用任何外部 API。
 */
async function sendStub(userId, templateKey, payload) {
  console.warn('[M4-1] 订阅消息发送留桩，需真实 templateId', templateKey, userId, (payload && payload.refId) || '');
  return { code: 0, data: { stub: true, templateKey: templateKey } };
}

async function getUser(openid) {
  const res = await db.collection('users').where({ _openid: String(openid) }).limit(1).get();
  return res.data && res.data[0] ? res.data[0] : null;
}

/** subscribe：保存订阅授权状态（模板键 → 是否已授权 + 更新时间） */
async function subscribeTemplates(event, openid) {
  if (!openid) {
    return fail(1001, '请先登录');
  }
  const templates = Array.isArray(event.templates) ? event.templates : [];
  if (templates.length === 0) {
    return fail(2001, '请至少选择一个订阅事件');
  }
  const invalid = templates.filter(function (k) { return !TEMPLATE_KEYS[k]; });
  if (invalid.length > 0) {
    return fail(2001, '未知的订阅事件：' + invalid.join(','));
  }
  const user = await getUser(openid);
  if (!user) {
    return fail(2002, '用户不存在，请先在「我的」页完成登录');
  }

  const accept = event.accept === undefined ? true : !!event.accept;
  const nowIso = new Date().toISOString();
  const existed = user.notifySubscriptions && typeof user.notifySubscriptions === 'object'
    ? user.notifySubscriptions
    : {};
  const next = {};
  Object.keys(existed).forEach(function (k) {
    next[k] = existed[k];
  });
  templates.forEach(function (k) {
    next[k] = { subscribed: accept, updatedAt: nowIso };
  });

  try {
    await db.collection('users').doc(user._id).update({
      data: { notifySubscriptions: next, updatedAt: db.serverDate() }
    });
  } catch (err) {
    console.warn('[notifySvc.subscribe] 写入失败：', (err && err.errMsg) || err);
    return fail(4001, '订阅状态保存失败，请稍后重试');
  }

  // 真实推送留桩：只记录意图，不发任何消息
  await sendStub(openid, templates[0], { refId: 'subscribe' });

  return ok({
    subscribed: accept,
    accepted: templates,
    known: Object.keys(TEMPLATE_KEYS)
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
    if (action === 'subscribe') {
      return await subscribeTemplates(event, openid);
    }
    if (action === 'wantNotify') {
      // M4-2 实装：想要上新推送
      return fail(4001, '想要上新推送将在 M4-2 实装');
    }
  } catch (err) {
    console.warn('[notifySvc.' + action + '] 失败：', (err && err.errMsg) || err);
    return fail(4001, '操作失败，请稍后重试');
  }

  return fail(2001, '不支持的 action：' + action);
};
