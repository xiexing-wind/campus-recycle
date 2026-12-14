const { request } = require('../../utils/request');
const { formatAmount, formatTime } = require('../../utils/format');
const { ORDER_STATUS_LABEL, TRADE_MODE_LABEL } = require('../../utils/constant');

const PAGE_SIZE = 20;
const STEPS = [
  { key: 'pending_pay', label: '待确认' },
  { key: 'pending_meet', label: '待面交' },
  { key: 'completed', label: '已完成' }
];

function decorate(order) {
  const snap = order.itemSnapshot || {};
  const images = Array.isArray(order.images) ? order.images : [];
  return {
    _id: order._id,
    orderNo: order.orderNo,
    title: snap.title || '物品',
    image: snap.image || (images.length > 0 ? images[0] : ''),
    coverMark: (snap.title || '?').charAt(0),
    amountText: formatAmount(order.amount),
    status: order.status,
    statusText: ORDER_STATUS_LABEL[order.status] || order.status,
    tradeText: TRADE_MODE_LABEL[order.tradeMode] || '',
    timeText: formatTime(order.createdAt, 'YYYY-MM-DD HH:mm')
  };
}

Page({
  data: {
    mode: 'list', // list | detail
    role: 'buyer', // buyer | seller
    orderId: '',
    tabs: [
      { key: '', label: '全部' },
      { key: 'pending_pay', label: '待确认' },
      { key: 'pending_meet', label: '待面交' },
      { key: 'completed', label: '已完成' }
    ],
    activeTab: '',
    orders: [],
    state: 'loading', // loading | ready | empty | error
    page: 1,
    pageSize: PAGE_SIZE,
    hasMore: true,
    loadingMore: false,
    // 详情模式
    order: null,
    amountText: '',
    statusText: '',
    timeline: [],
    steps: STEPS,
    stepIndex: 0,
    cancelled: false,
    canPay: false,
    canComplete: false,
    canCancel: false,
    canConfirmBarter: false,
    barterWaiting: false,
    canRefund: false,
    refunded: false,
    acting: false
  },

  onLoad(options) {
    if (options && options.orderId) {
      this.setData({
        mode: 'detail',
        orderId: options.orderId,
        role: options.role === 'seller' ? 'seller' : 'buyer'
      });
      this.loadDetail();
      return;
    }
    this.loadList(true);
  },

  onPullDownRefresh() {
    const done = () => wx.stopPullDownRefresh();
    if (this.data.mode === 'detail') {
      this.loadDetail().then(done).catch(done);
      return;
    }
    this.loadList(true).then(done).catch(done);
  },

  onReachBottom() {
    if (this.data.mode !== 'list') {
      return;
    }
    if (!this.data.hasMore || this.data.loadingMore || this.data.state === 'loading') {
      return;
    }
    this.loadList(false);
  },

  /* ---------------- 列表模式 ---------------- */

  loadList(reset) {
    const page = reset ? 1 : this.data.page + 1;
    if (reset) {
      this.setData({ state: 'loading', orders: [], page: 1, hasMore: true });
    } else {
      this.setData({ loadingMore: true });
    }
    const payload = {
      role: this.data.role,
      page: page,
      pageSize: PAGE_SIZE
    };
    if (this.data.activeTab) {
      payload.status = this.data.activeTab;
    }
    return request({ fn: 'orderSvc', action: 'list', silent: true, data: payload })
      .then((res) => {
        const data = res.data || {};
        const fresh = (data.items || []).map(decorate);
        const merged = reset ? fresh : this.data.orders.concat(fresh);
        this.setData({
          orders: merged,
          page: page,
          hasMore: !!data.hasMore,
          loadingMore: false,
          state: merged.length > 0 ? 'ready' : 'empty'
        });
      })
      .catch(() => {
        this.setData({
          loadingMore: false,
          state: this.data.orders.length > 0 ? 'ready' : 'error'
        });
      });
  },

  onTabTap(e) {
    const key = e.currentTarget.dataset.key || '';
    if (key === this.data.activeTab) {
      return;
    }
    this.setData({ activeTab: key });
    this.loadList(true);
  },

  onRoleTap(e) {
    const role = e.currentTarget.dataset.role;
    if (role === this.data.role) {
      return;
    }
    this.setData({ role: role });
    if (this.data.mode === 'detail') {
      this.applyDetail(this.data.order);
      return;
    }
    this.loadList(true);
  },

  onRetry() {
    if (this.data.mode === 'detail') {
      this.loadDetail();
      return;
    }
    this.loadList(true);
  },

  /**
   * [M4-2] 详情改为**页内模式切换**，不再 navigateTo 到同一路由。
   * 原因：同一路由反复 navigateTo/redirectTo 会不断建/替 webview，
   * 真机 Console 出现 `routeDone with a webviewId ... is not found`。
   */
  goDetail(e) {
    const id = e.currentTarget.dataset.id;
    if (!id) {
      return;
    }
    this.setData({ mode: 'detail', orderId: id, order: null, state: 'loading' });
    wx.pageScrollTo({ scrollTop: 0, duration: 0 });
    this.loadDetail();
  },

  goOrders() {
    this.setData({ mode: 'list', orderId: '', state: 'loading' });
    wx.pageScrollTo({ scrollTop: 0, duration: 0 });
    this.loadList(true);
  },

  /* ---------------- 详情模式 ---------------- */

  loadDetail() {
    if (!this.data.orderId) {
      this.setData({ state: 'error' });
      return Promise.resolve();
    }
    this.setData({ state: 'loading' });
    return request({ fn: 'orderSvc', action: 'detail', silent: true, data: { orderId: this.data.orderId } })
      .then((res) => {
        this.applyDetail(res.data || {});
        this.setData({ state: 'ready' });
      })
      .catch((err) => {
        this.setData({ state: err && err.code === 2002 ? 'empty' : 'error' });
      });
  },

  applyDetail(order) {
    if (!order) {
      return;
    }
    const timeline = (order.timeline || []).map(function (item) {
      return {
        status: item.status,
        label: ORDER_STATUS_LABEL[item.status] || item.status,
        timeText: formatTime(item.at, 'YYYY-MM-DD HH:mm')
      };
    });
    let stepIndex = 0;
    if (order.status === 'completed') {
      stepIndex = 2;
    } else if (order.status === 'pending_meet') {
      stepIndex = 1;
    }
    const role = this.data.role;
    const isBuyer = role === 'buyer';
    const isBarter = order.tradeMode === 'barter';
    const confirmedMine = isBarter && order.status === 'pending_meet' &&
      ((isBuyer && !!order.confirmBuyer) || (!isBuyer && !!order.confirmSeller));
    this.setData({
      order: order,
      amountText: formatAmount(order.amount),
      statusText: ORDER_STATUS_LABEL[order.status] || order.status,
      timeline: timeline,
      stepIndex: stepIndex,
      cancelled: order.status === 'cancelled',
      canPay: isBuyer && order.status === 'pending_pay' && order.tradeMode === 'buy',
      canComplete: isBuyer && order.status === 'pending_meet' && order.tradeMode === 'buy',
      canCancel: order.status === 'pending_pay' || order.status === 'pending_meet',
      canConfirmBarter: isBarter && order.status === 'pending_meet' && !confirmedMine,
      barterWaiting: isBarter && order.status === 'pending_meet' && confirmedMine,
      canRefund: !!order.canRefund,
      refunded: order.status === 'refunded' || order.status === 'refunding'
    });
  },

  onPay() {
    this.doAction('updateStatus', { orderId: this.data.orderId, to: 'pending_meet' }, '已确认线下成交');
  },

  onComplete() {
    wx.showModal({
      title: '确认收货',
      content: '确认已收到物品并完成交易？',
      success: (res) => {
        if (res.confirm) {
          this.doAction('updateStatus', { orderId: this.data.orderId, to: 'completed' }, '交易完成');
        }
      }
    });
  },

  onBarterConfirm() {
    this.doAction('updateStatus', { orderId: this.data.orderId, to: 'completed' }, '换物已完成');
  },

  onRefund() {
    wx.showModal({
      title: '申请退款',
      content: '退款将原路退回余额；完成后 7 天内可申请。确定退款？',
      success: (res) => {
        if (res.confirm) {
          this.doAction('updateStatus', { orderId: this.data.orderId, to: 'refunding' }, '退款成功');
        }
      }
    });
  },

  onCancel() {
    wx.showModal({
      title: '取消订单',
      content: '取消后不可恢复，确定取消？',
      success: (res) => {
        if (res.confirm) {
          this.doAction('cancel', { orderId: this.data.orderId, reason: '用户取消' }, '订单已取消');
        }
      }
    });
  },

  doAction(action, data, successText) {
    if (this.data.acting) {
      return;
    }
    this.setData({ acting: true });
    request({ fn: 'orderSvc', action: action, silent: true, loading: true, data: data })
      .then((res) => {
        const waiting = !!(res && res.data && res.data.waitingForOther);
        this.setData({ acting: false });
        wx.showToast({ title: waiting ? '已确认，等待对方确认' : successText, icon: waiting ? 'none' : 'success' });
        this.loadDetail();
      })
      .catch((err) => {
        this.setData({ acting: false });
        let msg = (err && err.msg) || '操作失败';
        if (err && err.code === 3003) {
          msg = '余额不足，请先在钱包模拟充值';
        }
        wx.showToast({ title: msg, icon: 'none' });
        this.loadDetail();
      });
  }
});
