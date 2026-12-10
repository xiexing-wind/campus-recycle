// cloudfunctions/walletSvc/index.js
// [M1-4] 钱包：只实装 get（前端读本人钱包）。
// 资金变动统一在 orderSvc 状态流转内完成（唯一写入口，幂等键 refId+type）。
// credit / debit 保持桩：M2 拼货结算启用，当前禁止外部调用，避免双写入口与前端越权加钱。

const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();

const ACTIONS = {
  get: { params: {}, todo: 'M1-4 已实装：读本人钱包' },
  credit: { params: { userId: 'string!', amount: 'integer!', type: 'string' }, todo: 'M2 拼货结算启用，当前禁止外部调用' },
  debit: { params: { userId: 'string!', amount: 'integer!', type: 'string' }, todo: 'M2 拼货结算启用，当前禁止外部调用' },
  couponList: { params: {}, todo: 'M2 优惠券启用' }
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
    if (type === 'integer' && (!Number.isInteger(val) || val < 0)) return fail(2001, '参数类型错误：' + key);
  }
  return null;
}

async function getWallet(openid) {
  const res = await db.collection('wallets').where({ userId: openid }).limit(1).get();
  return res.data && res.data[0] ? res.data[0] : null;
}

exports.main = async (event) => {
  const action = event && event.action;
  if (!action || !ACTIONS[action]) {
    return fail(2001, '不支持的 action：' + (action || '(空)'));
  }

  const invalid = validate(event, ACTIONS[action].params);
  if (invalid) return invalid;

  if (action === 'get') {
    const openid = cloud.getWXContext().OPENID;
    if (!openid) {
      return fail(1001, '请先登录');
    }
    try {
      const wallet = await getWallet(openid);
      return ok({
        balance: wallet ? Number(wallet.balance) || 0 : 0,
        frozenAmount: wallet ? Number(wallet.depositFrozen) || 0 : 0,
        depositFrozen: wallet ? Number(wallet.depositFrozen) || 0 : 0,
        rentIncome: wallet ? Number(wallet.rentIncome) || 0 : 0,
        points: wallet ? Number(wallet.points) || 0 : 0,
        growth: wallet ? Number(wallet.growth) || 0 : 0
      });
    } catch (err) {
      console.warn('[walletSvc.get] 查询失败：', (err && err.errMsg) || err);
      return fail(4001, '钱包加载失败，请稍后重试');
    }
  }

  // credit / debit / couponList：M2 前不提供外部资金入口
  return fail(4001, '[M1 骨架] walletSvc.' + action + ' 未开放（M2 拼货结算启用）');
};
