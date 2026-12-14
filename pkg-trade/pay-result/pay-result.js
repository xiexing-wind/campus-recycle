const { request } = require('../../utils/request');
const { formatAmount } = require('../../utils/format');
const { ORDER_STATUS_LABEL } = require('../../utils/constant');

Page({
  data: {
    orderId: '',
    state: 'loading', // loading | ready | notfound | error
    order: null,
    amountText: '',
    statusText: '',
    paying: false
  },

  onLoad(options) {
    this.setData({ orderId: (options && options.orderId) || '' });
    this.load();
  },

  load() {
    if (!this.data.orderId) {
      this.setData({ state: 'notfound' });
      return Promise.resolve();
    }
    this.setData({ state: 'loading' });
    return request({ fn: 'orderSvc', action: 'detail', silent: true, data: { orderId: this.data.orderId } })
      .then((res) => {
        const order = res.data || {};
        this.setData({
          state: 'ready',
          order: order,
          amountText: formatAmount(order.amount),
          statusText: ORDER_STATUS_LABEL[order.status] || order.status
        });
      })
      .catch((err) => {
        if (err && err.code === 2002) {
          this.setData({ state: 'notfound' });
        } else {
          this.setData({ state: 'error' });
        }
      });
  },

  onRetry() {
    this.load();
  },

  onPay() {
    if (this.data.paying) {
      return;
    }
    this.setData({ paying: true });
    request({
      fn: 'orderSvc',
      action: 'updateStatus',
      silent: true,
      loading: true,
      data: { orderId: this.data.orderId, to: 'pending_meet' }
    }).then(() => {
      this.setData({ paying: false });
      wx.showToast({ title: '已确认线下成交', icon: 'success' });
      this.load();
    }).catch((err) => {
      this.setData({ paying: false });
      let msg = (err && err.msg) || '确认失败';
      if (err && err.code === 3003) {
        msg = '余额不足，请先在钱包模拟充值';
      } else if (err && err.code === 2004) {
        msg = '订单已处理，请刷新';
      }
      wx.showToast({ title: msg, icon: 'none' });
      this.load();
    });
  },

  onViewOrders() {
    wx.redirectTo({ url: '/pkg-trade/order-list/order-list' });
  }
});
