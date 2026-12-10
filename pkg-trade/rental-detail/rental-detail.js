const { request } = require('../../utils/request');
const { formatAmount, formatTime } = require('../../utils/format');
const { RENTAL_STATUS_LABEL } = require('../../utils/constant');

Page({
  data: {
    mode: 'item', // item | rental
    state: 'loading',
    itemId: '',
    rentalId: '',
    item: null,
    rental: null,
    role: '',
    statusText: '',
    depositText: '',
    perUseText: '',
    perDayText: '',
    creditRequired: 60,
    myCredit: 0,
    canRent: false,
    busy: false,
    usage: [],
    usageLabel: '使用记录',
    usagePrimary: false
  },

  onLoad(options) {
    this.setData({
      rentalId: (options && options.rentalId) || '',
      itemId: (options && options.itemId) || '',
      mode: options && options.rentalId ? 'rental' : 'item'
    });
    this.load();
  },

  load() {
    const payload = this.data.mode === 'rental'
      ? { rentalId: this.data.rentalId }
      : { itemId: this.data.itemId };
    if (!payload.rentalId && !payload.itemId) {
      this.setData({ state: 'error' });
      return;
    }
    this.setData({ state: 'loading' });
    request({ fn: 'rentalSvc', action: 'detail', silent: true, data: payload })
      .then((res) => {
        const data = res.data || {};
        if (data.mode === 'rental') {
          this.applyRental(data);
        } else {
          this.applyItem(data);
        }
      })
      .catch((err) => {
        this.setData({ state: err && err.code === 2002 ? 'empty' : 'error' });
      });
  },

  applyItem(data) {
    const rent = (data.item && data.item.rentConfig) || {};
    this.setData({
      state: 'ready',
      mode: 'item',
      item: data.item,
      rental: null,
      canRent: !!data.canRent,
      busy: !!data.busy,
      depositText: formatAmount(data.depositAmount),
      perUseText: formatAmount(data.pricePerUse),
      perDayText: formatAmount(data.pricePerDay),
      creditRequired: data.creditRequired || 60,
      myCredit: data.myCreditScore || 0,
      statusText: ''
    });
  },

  applyRental(data) {
    const rental = data.rental || {};
    const logs = rental.usageLogs || [];
    const usage = logs.map(function (log) {
      return {
        startText: log.startAt ? formatTime(log.startAt, 'YYYY-MM-DD HH:mm') : '—',
        endText: log.endAt ? formatTime(log.endAt, 'YYYY-MM-DD HH:mm') : '进行中',
        amountText: formatAmount(log.amount)
      };
    });
    this.setData({
      state: 'ready',
      mode: 'rental',
      rental: rental,
      item: data.item,
      role: data.role,
      statusText: RENTAL_STATUS_LABEL[rental.status] || rental.status,
      depositText: formatAmount(rental.depositAmount),
      usage: usage,
      // 按状态给出明确动作文案，避免「使用记录」被当成只读入口而找不到开始使用
      usageLabel: rental.status === 'deposit_frozen' ? '开始使用' : (rental.status === 'using' ? '结束使用' : '使用记录'),
      usagePrimary: rental.status === 'deposit_frozen' || rental.status === 'using'
    });
  },

  onRetry() {
    this.load();
  },

  goCreate() {
    if (!this.data.canRent) {
      wx.showToast({ title: this.data.busy ? '该物品已有进行中的租用单' : '暂不可租用', icon: 'none' });
      return;
    }
    wx.navigateTo({ url: '/pkg-trade/rental-create/rental-create?itemId=' + this.data.item.itemId });
  },

  goUsage() {
    wx.navigateTo({ url: '/pkg-trade/usage/usage?rentalId=' + this.data.rental._id });
  },

  goSettle() {
    wx.navigateTo({ url: '/pkg-trade/settle/settle?rentalId=' + this.data.rental._id });
  }
});
