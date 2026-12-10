const { request } = require('../../utils/request');
const { formatAmount, formatTime } = require('../../utils/format');
const { RENTAL_STATUS_LABEL } = require('../../utils/constant');

Page({
  data: {
    rentalId: '',
    state: 'loading',
    rental: null,
    role: '',
    statusText: '',
    depositText: '',
    rentText: '',
    usage: [],
    canStart: false,
    canEnd: false,
    acting: false
  },

  onLoad(options) {
    this.setData({ rentalId: (options && options.rentalId) || '' });
    this.load();
  },

  onPullDownRefresh() {
    this.load().then(function () {
      wx.stopPullDownRefresh();
    }).catch(function () {
      wx.stopPullDownRefresh();
    });
  },

  load() {
    if (!this.data.rentalId) {
      this.setData({ state: 'error' });
      return Promise.resolve();
    }
    this.setData({ state: 'loading' });
    return request({ fn: 'rentalSvc', action: 'detail', silent: true, data: { rentalId: this.data.rentalId } })
      .then((res) => {
        const data = res.data || {};
        const rental = data.rental || {};
        const logs = rental.usageLogs || [];
        this.setData({
          state: 'ready',
          rental: rental,
          role: data.role || '',
          statusText: RENTAL_STATUS_LABEL[rental.status] || rental.status,
          depositText: formatAmount(rental.depositAmount),
          rentText: formatAmount(rental.rentAmount),
          usage: logs.map(function (log, index) {
            return {
              index: index + 1,
              startText: log.startAt ? formatTime(log.startAt, 'MM-DD HH:mm') : '—',
              endText: log.endAt ? formatTime(log.endAt, 'MM-DD HH:mm') : '进行中',
              amountText: formatAmount(log.amount)
            };
          }),
          canStart: (data.role === 'renter' || data.role === 'both') && rental.status === 'deposit_frozen',
          canEnd: (data.role === 'renter' || data.role === 'both') && rental.status === 'using'
        });
      })
      .catch(() => {
        this.setData({ state: 'error' });
      });
  },

  onRetry() {
    this.load();
  },

  onStart() {
    this.act('start', '已开始使用');
  },

  onEnd() {
    this.act('end', '已结束使用');
  },

  act(action, successText) {
    if (this.data.acting) {
      return;
    }
    this.setData({ acting: true });
    request({ fn: 'rentalSvc', action: action, silent: true, loading: true, data: { rentalId: this.data.rentalId } })
      .then(() => {
        this.setData({ acting: false });
        wx.showToast({ title: successText, icon: 'success' });
        this.load();
      })
      .catch((err) => {
        this.setData({ acting: false });
        wx.showToast({ title: (err && err.msg) || '操作失败', icon: 'none' });
        this.load();
      });
  },

  goSettle() {
    wx.navigateTo({ url: '/pkg-trade/settle/settle?rentalId=' + this.data.rentalId });
  }
});
