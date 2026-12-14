const { request } = require('../../utils/request');
const { formatAmount, yuanToFen, formatTime } = require('../../utils/format');

const PAGE_SIZE = 20;

// [假设·A 裁定] 每日任务清单：与 cloudfunctions/dailyTask 的 TASK_RULES 一一对应，
// 分值以服务端为准（此处只用于展示），文档未定义签到，待用户确认。
const TASK_LIST = [
  { type: 'sign_in', label: '每日签到', delta: 5, mark: '📅' },
  { type: 'publish_item', label: '发布物品', delta: 10, mark: '📦' },
  { type: 'deal_completed', label: '完成交易', delta: 20, mark: '🤝' },
  { type: 'write_note', label: '写笔记', delta: 10, mark: '📖' },
  { type: 'rental_completed', label: '完成租用', delta: 15, mark: '🔁' }
];

function initialTasks() {
  return TASK_LIST.map(function (t) {
    return { type: t.type, label: t.label, delta: t.delta, mark: t.mark, state: 'todo' };
  });
}
const TYPE_LABEL = {
  recharge: '模拟充值',
  order_pay: '交易支出',
  order_income: '交易收入',
  refund: '退款',
  order_refund: '订单退款',
  order_refund_reverse: '退款回扣',
  deposit_freeze: '押金冻结',
  deposit_refund: '押金退回',
  rent_settle: '租金结算',
  rent_income: '租金收入',
  withdraw: '提现',
  point_exchange: '积分兑换'
};

function decorateTxn(txn) {
  return {
    _id: txn._id,
    typeLabel: TYPE_LABEL[txn.type] || txn.type,
    amountText: formatAmount(txn.amount),
    income: txn.direction === 'income',
    balanceText: formatAmount(txn.balanceAfter),
    timeText: formatTime(txn.createdAt, 'YYYY-MM-DD HH:mm')
  };
}

Page({
  data: {
    balanceText: '¥0.00',
    frozenText: '¥0.00',
    incomeText: '¥0.00',
    pointsText: '0',
    growthText: '0',
    tasks: initialTasks(),
    claimingType: '',
    focusTasks: false,
    todayPointsText: '0',
    txns: [],
    state: 'loading',
    page: 1,
    pageSize: PAGE_SIZE,
    hasMore: true,
    loadingMore: false,
    rechargeYuan: '',
    recharging: false
  },

  onLoad(options) {
    const focusTasks = !!(options && options.tab === 'tasks');
    this.setData({ focusTasks: focusTasks });
    this.loadAll(true).then(() => {
      if (focusTasks) {
        this.scrollToTasks();
      }
    });
    this.loadTaskStatus();
  },

  /** [M4-2] 批量查今日任务状态：进页面就能显示「今日已领」 */
  loadTaskStatus() {
    return request({ fn: 'dailyTask', action: 'status', silent: true })
      .then((res) => {
        const data = res.data || {};
        const map = {};
        (data.tasks || []).forEach(function (t) {
          map[t.taskType] = !!t.claimed;
        });
        const tasks = this.data.tasks.map(function (t) {
          return Object.assign({}, t, { state: map[t.type] ? 'claimed' : 'todo' });
        });
        this.setData({
          tasks: tasks,
          todayPointsText: String(data.todayPoints || 0)
        });
      })
      .catch(function () {
        // 状态查询失败不打断钱包；领取时服务端仍会拦截重复
      });
  },

  scrollToTasks() {
    wx.pageScrollTo({ selector: '#tasks', duration: 300, offsetTop: -10 });
  },

  onPullDownRefresh() {
    this.loadAll(true).then(function () {
      wx.stopPullDownRefresh();
    }).catch(function () {
      wx.stopPullDownRefresh();
    });
  },

  onReachBottom() {
    if (!this.data.hasMore || this.data.loadingMore) {
      return;
    }
    this.loadTx(false);
  },

  loadAll(reset) {
    return Promise.all([this.loadWallet(), this.loadTx(reset)]).catch(function () {
      return null;
    });
  },

  loadWallet() {
    return request({ fn: 'walletSvc', action: 'get', silent: true })
      .then((res) => {
        const data = res.data || {};
        this.setData({
          balanceText: formatAmount(data.balance),
          frozenText: formatAmount(data.depositFrozen),
          incomeText: formatAmount(data.rentIncome),
          pointsText: String(data.points || 0),
          growthText: String(data.growth || 0)
        });
      })
      .catch(function () {
        // 余额失败不阻断流水
      });
  },

  loadTx(reset) {
    const page = reset ? 1 : this.data.page + 1;
    if (reset) {
      this.setData({ state: 'loading', txns: [], page: 1, hasMore: true });
    } else {
      this.setData({ loadingMore: true });
    }
    return request({ fn: 'walletSvc', action: 'transactions', silent: true, data: { page: page, pageSize: PAGE_SIZE } })
      .then((res) => {
        const data = res.data || {};
        const fresh = (data.items || []).map(decorateTxn);
        const merged = reset ? fresh : this.data.txns.concat(fresh);
        this.setData({
          txns: merged,
          page: page,
          hasMore: !!data.hasMore,
          loadingMore: false,
          state: merged.length > 0 ? 'ready' : 'empty'
        });
      })
      .catch(() => {
        this.setData({
          loadingMore: false,
          state: this.data.txns.length > 0 ? 'ready' : 'error'
        });
      });
  },

  onRetry() {
    this.loadAll(true);
  },

  onRechargeInput(e) {
    this.setData({ rechargeYuan: e.detail.value });
  },

  onRecharge() {
    if (this.data.recharging) {
      return;
    }
    const text = String(this.data.rechargeYuan || '').trim();
    if (!/^\d+(\.\d{1,2})?$/.test(text)) {
      wx.showToast({ title: '请输入有效金额（元）', icon: 'none' });
      return;
    }
    const fen = yuanToFen(Number(text));
    if (fen < 1 || fen > 100000) {
      wx.showToast({ title: '单次充值 0.01~1000 元', icon: 'none' });
      return;
    }
    this.setData({ recharging: true });
    const requestId = 't' + Date.now() + Math.floor(Math.random() * 1000);
    request({
      fn: 'walletSvc',
      action: 'recharge',
      silent: true,
      loading: true,
      data: { amount: fen, requestId: requestId }
    }).then(() => {
      this.setData({ recharging: false, rechargeYuan: '' });
      wx.showToast({ title: '模拟充值成功', icon: 'success' });
      this.loadAll(true);
    }).catch((err) => {
      this.setData({ recharging: false });
      let msg = (err && err.msg) || '充值失败';
      if (err && err.code === 2004) {
        msg = '该笔充值已处理';
      }
      wx.showToast({ title: msg, icon: 'none' });
    });
  },

  /** 每日任务领取：状态完全来自 claim 返回（2004 = 今日已领） */
  onClaimTask(e) {
    const type = String((e.currentTarget.dataset && e.currentTarget.dataset.type) || '');
    if (!type || this.data.claimingType) {
      return;
    }
    const tasks = this.data.tasks.slice();
    const idx = tasks.map(function (t) { return t.type; }).indexOf(type);
    if (idx < 0) {
      return;
    }
    if (tasks[idx].state === 'claimed') {
      wx.showToast({ title: '今日已领', icon: 'none' });
      return;
    }
    this.setData({ claimingType: type });
    request({ fn: 'dailyTask', action: 'claim', silent: true, data: { taskType: type } })
      .then((res) => {
        const data = res.data || {};
        const gained = Number(data.delta) || tasks[idx].delta;
        tasks[idx] = Object.assign({}, tasks[idx], { state: 'claimed' });
        this.setData({
          tasks: tasks,
          claimingType: '',
          pointsText: String(typeof data.points === 'number' ? data.points : this.data.pointsText),
          todayPointsText: String((Number(this.data.todayPointsText) || 0) + gained)
        });
        wx.showToast({ title: '已领取 +' + gained + ' 积分', icon: 'success' });
      })
      .catch((err) => {
        const code = err && err.code;
        if (code === 2004) {
          tasks[idx] = Object.assign({}, tasks[idx], { state: 'claimed' });
        }
        this.setData({ tasks: tasks, claimingType: '' });
        wx.showToast({
          title: code === 2004 ? '今日已领' : ((err && err.msg) || '领取失败'),
          icon: 'none'
        });
      });
  }
});
