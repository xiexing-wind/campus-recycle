/**
 * 前端统一云调用封装（依据 TSK-M0-02@v1 第 6 条）
 * - 统一 action 路由：event = { action, ...data }
 * - 统一响应：{ code, data, msg }；code !== 0 抛错并 toast
 * - mock 模式：config/env.js 的 CLOUD_ENV 未配置时，直接读 mock/ 返回，不发起真实调用、不报错
 * - 不输出 error 级日志（9.3 DoD 要求无报错），异常只打 console.warn
 */
const ENV = require('../config/env');

const PLACEHOLDER_ENV = 'REPLACE_ME_CLOUD_ENV';

/** 错误码 → 中文提示（与 docs/云函数契约.md 第 2 节一致） */
const ERR_MSG = {
  0: '成功',
  1001: '请先登录',
  1002: '无权限操作',
  2001: '参数不正确',
  2002: '内容不存在或已删除',
  2003: '当前状态不允许该操作',
  2004: '操作已处理，请勿重复提交',
  3001: '内容未通过安全检测',
  3002: '信用分不足',
  3003: '押金或余额不足',
  3004: '上传失败，请重试',
  4001: '服务暂时不可用，请稍后重试',
  4002: '外部服务不可用，请稍后重试',
  5001: '业务规则不允许该操作'
};

/** mock 数据（静态 require，M0 专用；M1 接真实云函数后保留为离线调试数据） */
const MOCK_DATA = {
  campuses: require('../mock/campuses.json'),
  users: require('../mock/users.json'),
  items: require('../mock/items.json'),
  rentals: require('../mock/rentals.json'),
  notes: require('../mock/notes.json'),
  orders: require('../mock/orders.json'),
  conversations: require('../mock/conversations.json'),
  messages: require('../mock/messages.json'),
  wants: require('../mock/wants.json'),
  wallets: require('../mock/wallets.json'),
  transactions: require('../mock/transactions.json'),
  credit_records: require('../mock/credit_records.json'),
  coupons: require('../mock/coupons.json'),
  points_records: require('../mock/points_records.json'),
  reports: require('../mock/reports.json'),
  activities: require('../mock/activities.json'),
  audit_logs: require('../mock/audit_logs.json')
};

/** 内置 mock：分类常量（categories 不在 17 集合口径内） */
const MOCK_CATEGORIES = [
  { _id: 'cat_digital', parentId: null, name: '数码', iconMark: '📷', order: 1, status: 'active' },
  { _id: 'cat_book', parentId: null, name: '图书', iconMark: '📚', order: 2, status: 'active' },
  { _id: 'cat_cloth', parentId: null, name: '服饰', iconMark: '👕', order: 3, status: 'active' },
  { _id: 'cat_life', parentId: null, name: '生活', iconMark: '🧺', order: 4, status: 'active' },
  { _id: 'cat_sport', parentId: null, name: '文体', iconMark: '🎸', order: 5, status: 'active' },
  { _id: 'cat_other', parentId: null, name: '其他', iconMark: '📦', order: 6, status: 'active' }
];

/** fn.action → mock 集合名（'#xxx' 为内置常量） */
const MOCK_ROUTE = {
  'userLogin.login': 'users',
  'profile.get': 'users',
  'profile.update': 'users',
  'authCampus.submit': 'users',
  'authExternal.submit': 'users',
  'accountClose.close': 'users',
  'itemSvc.create': 'items',
  'itemSvc.update': 'items',
  'itemSvc.detail': 'items',
  'itemSvc.list': 'items',
  'itemSvc.search': 'items',
  'itemSvc.offShelf': 'items',
  'itemSvc.myItems': 'items',
  'categorySvc.list': '#categories',
  'feedSvc.list': 'items',
  'orderSvc.create': 'orders',
  'orderSvc.list': 'orders',
  'orderSvc.detail': 'orders',
  'orderSvc.cancel': 'orders',
  'payCallback.notify': 'orders',
  'rentalSvc.detail': 'rentals',
  'rentalSvc.create': 'rentals',
  'rentalSvc.start': 'rentals',
  'rentalSvc.end': 'rentals',
  'rentalSvc.settle': 'rentals',
  'rentalSvc.dispute': 'rentals',
  'noteSvc.save': 'notes',
  'noteSvc.publish': 'notes',
  'noteSvc.detail': 'notes',
  'noteSvc.list': 'notes',
  'noteSvc.like': 'notes',
  'noteSvc.comment': 'notes',
  'noteSvc.relay': 'notes',
  'secCheck.text': '#secCheck',
  'secCheck.image': '#secCheck',
  'chatSvc.conversationList': 'conversations',
  'chatSvc.send': 'messages',
  'chatSvc.messageList': 'messages',
  'wantSvc.add': 'wants',
  'wantSvc.list': 'wants',
  'wantSvc.remove': 'wants',
  'walletSvc.get': 'wallets',
  'walletSvc.credit': 'transactions',
  'walletSvc.debit': 'transactions',
  'walletSvc.couponList': 'coupons',
  'creditSvc.get': 'credit_records',
  'creditSvc.adjust': 'credit_records',
  'notifySvc.subscribe': 'users',
  'notifySvc.wantNotify': 'wants',
  'dailyTask.tick': 'orders'
};

function isMockMode() {
  const id = ENV.CLOUD_ENV;
  if (!id || typeof id !== 'string') {
    return true;
  }
  return id.indexOf(PLACEHOLDER_ENV) === 0;
}

function clone(data) {
  return JSON.parse(JSON.stringify(data));
}

function mockCall(fn, action) {
  const key = fn + '.' + action;
  const route = MOCK_ROUTE[key];
  if (route === '#categories') {
    return { code: 0, data: clone(MOCK_CATEGORIES), msg: 'ok (mock)' };
  }
  if (route === '#secCheck') {
    return { code: 0, data: { pass: true, label: 'ok' }, msg: 'ok (mock)' };
  }
  if (!route || !MOCK_DATA[route]) {
    return { code: 2001, data: null, msg: 'mock 未覆盖：' + key };
  }
  return { code: 0, data: clone(MOCK_DATA[route]), msg: 'ok (mock)' };
}

function toast(msg) {
  if (wx.showToast) {
    wx.showToast({ title: msg, icon: 'none', duration: 2000 });
  }
}

/**
 * @param {object} options { fn, action, data, loading, silent }
 * @returns {Promise<{code:number,data:any,msg:string}>}
 */
function request(options) {
  const opt = options || {};
  const fn = opt.fn;
  const action = opt.action;
  const payload = opt.data || {};

  if (!fn || !action) {
    return Promise.reject({ code: 2001, data: null, msg: '缺少 fn 或 action' });
  }

  // M0：未配置云环境 → 走 mock，不发起真实调用
  if (isMockMode()) {
    return Promise.resolve(mockCall(fn, action));
  }

  if (!wx.cloud || !wx.cloud.callFunction) {
    const err = { code: -1, data: null, msg: '当前基础库不支持云开发' };
    if (!opt.silent) toast(err.msg);
    return Promise.reject(err);
  }

  if (opt.loading && wx.showLoading) {
    wx.showLoading({ title: opt.loadingText || '加载中', mask: true });
  }

  const finish = () => {
    if (opt.loading && wx.hideLoading) {
      wx.hideLoading();
    }
  };

  return wx.cloud.callFunction({
    name: fn,
    data: Object.assign({ action: action }, payload)
  }).then((res) => {
    finish();
    const body = (res && res.result) || {};
    if (typeof body.code !== 'number') {
      const err = { code: -2, data: null, msg: '返回格式异常' };
      if (!opt.silent) toast(err.msg);
      return Promise.reject(err);
    }
    if (body.code === 0) {
      return { code: 0, data: body.data, msg: body.msg || 'ok' };
    }
    const msg = ERR_MSG[body.code] || body.msg || '操作失败';
    if (!opt.silent) toast(msg);
    return Promise.reject({ code: body.code, data: null, msg: msg });
  }).catch((e) => {
    finish();
    // 已是业务错误则原样抛出，避免二次 toast
    if (e && typeof e.code === 'number') {
      return Promise.reject(e);
    }
    const msg = (e && e.errMsg) || '网络异常，请稍后重试';
    console.warn('[request] ' + fn + '.' + action + ' failed:', msg);
    if (!opt.silent) toast(msg);
    return Promise.reject({ code: -1, data: null, msg: msg });
  });
}

module.exports = {
  request,
  isMockMode,
  ERR_MSG,
  MOCK_ROUTE
};
