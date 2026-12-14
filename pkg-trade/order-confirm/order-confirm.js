const { request } = require('../../utils/request');
const { formatAmount } = require('../../utils/format');
const { CONDITION_LABEL, TRADE_MODE_LABEL } = require('../../utils/constant');

Page({
  data: {
    itemId: '',
    tradeMode: 'buy',
    modeText: '',
    item: null,
    conditionText: '',
    state: 'loading', // loading | ready | error
    amountText: '¥0.00',
    remark: '',
    remarkLen: 0,
    submitting: false
  },

  onLoad(options) {
    const tradeMode = options && options.tradeMode === 'barter' ? 'barter' : 'buy';
    this.setData({
      itemId: (options && options.itemId) || '',
      tradeMode: tradeMode,
      modeText: TRADE_MODE_LABEL[tradeMode] || ''
    });
    this.loadItem();
  },

  loadItem() {
    if (!this.data.itemId) {
      this.setData({ state: 'error' });
      return;
    }
    this.setData({ state: 'loading' });
    request({ fn: 'itemSvc', action: 'detail', silent: true, data: { itemId: this.data.itemId } })
      .then((res) => {
        const it = res.data || {};
        const amount = this.data.tradeMode === 'buy' ? (Number(it.buyPrice) || 0) : 0;
        this.setData({
          state: 'ready',
          item: it,
          conditionText: CONDITION_LABEL[it.condition] || '',
          amountText: this.data.tradeMode === 'buy' ? formatAmount(amount) : '换物（无金额）'
        });
      })
      .catch(() => {
        this.setData({ state: 'error' });
      });
  },

  onRetry() {
    this.loadItem();
  },

  onRemarkInput(e) {
    const value = e.detail.value || '';
    this.setData({ remark: value, remarkLen: value.length });
  },

  onSubmit() {
    if (this.data.submitting || this.data.state !== 'ready') {
      return;
    }
    this.setData({ submitting: true });
    request({
      fn: 'orderSvc',
      action: 'create',
      silent: true,
      loading: true,
      data: {
        itemId: this.data.itemId,
        tradeMode: this.data.tradeMode,
        remark: String(this.data.remark || '').trim()
      }
    }).then((res) => {
      const orderId = res.data && res.data.orderId;
      this.setData({ submitting: false });
      wx.showToast({ title: '下单成功', icon: 'success' });
      // [M5-1] 去掉 setTimeout，直接跳转（toast 跨页保留）
      wx.redirectTo({ url: '/pkg-trade/pay-result/pay-result?orderId=' + orderId });
    }).catch((err) => {
      this.setData({ submitting: false });
      const code = err && err.code;
      let msg = (err && err.msg) || '下单失败，请重试';
      if (code === 3003) {
        msg = '余额不足，请先在钱包模拟充值';
      } else if (code === 2003) {
        msg = '物品已下架或已售出';
      } else if (code === 2004) {
        msg = '你已有一笔未完成的预约';
      } else if (code === 5001) {
        msg = '不能预约自己发布的物品';
      }
      wx.showToast({ title: msg, icon: 'none' });
    });
  }
});
