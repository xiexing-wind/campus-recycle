const { request } = require('../../utils/request');
const { formatAmount } = require('../../utils/format');

Page({
  data: {
    itemId: '',
    state: 'loading',
    item: null,
    depositText: '',
    perUseText: '',
    perDayText: '',
    creditRequired: 60,
    myCredit: 0,
    chargeMode: 'per_use',
    canUsePerUse: false,
    canUsePerDay: false,
    submitting: false
  },

  onLoad(options) {
    this.setData({ itemId: (options && options.itemId) || '' });
    this.load();
  },

  load() {
    if (!this.data.itemId) {
      this.setData({ state: 'error' });
      return;
    }
    this.setData({ state: 'loading' });
    request({ fn: 'rentalSvc', action: 'detail', silent: true, data: { itemId: this.data.itemId } })
      .then((res) => {
        const data = res.data || {};
        const perUse = Number(data.pricePerUse) || 0;
        const perDay = Number(data.pricePerDay) || 0;
        this.setData({
          state: 'ready',
          item: data.item,
          depositText: formatAmount(data.depositAmount),
          perUseText: formatAmount(perUse),
          perDayText: formatAmount(perDay),
          creditRequired: data.creditRequired || 60,
          myCredit: data.myCreditScore || 0,
          canUsePerUse: perUse > 0,
          canUsePerDay: perDay > 0,
          chargeMode: perUse > 0 ? 'per_use' : 'per_day'
        });
      })
      .catch(() => {
        this.setData({ state: 'error' });
      });
  },

  onRetry() {
    this.load();
  },

  onModeTap(e) {
    this.setData({ chargeMode: e.currentTarget.dataset.mode });
  },

  onSubmit() {
    if (this.data.submitting || this.data.state !== 'ready') {
      return;
    }
    this.setData({ submitting: true });
    request({
      fn: 'rentalSvc',
      action: 'create',
      silent: true,
      loading: true,
      data: { itemId: this.data.itemId, chargeMode: this.data.chargeMode }
    }).then((res) => {
      const rentalId = res.data && res.data.rentalId;
      this.setData({ submitting: false });
      wx.showToast({ title: '租用单已创建', icon: 'success' });
      setTimeout(function () {
        wx.redirectTo({ url: '/pkg-trade/rental-detail/rental-detail?rentalId=' + rentalId });
      }, 600);
    }).catch((err) => {
      this.setData({ submitting: false });
      const code = err && err.code;
      let msg = (err && err.msg) || '创建失败，请重试';
      if (code === 3002) {
        msg = '信用分不足，暂时无法租用';
      } else if (code === 3003) {
        msg = '余额不足，无法冻结押金';
      } else if (code === 2004) {
        msg = '该物品已有进行中的租用单';
      } else if (code === 5001) {
        msg = '不能租用自己发布的物品';
      }
      wx.showToast({ title: msg, icon: 'none' });
    });
  }
});
