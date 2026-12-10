const { request } = require('../../utils/request');
const { formatAmount } = require('../../utils/format');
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
    refundText: '',
    settled: false,
    settleDetail: null,
    canSettle: false,
    canDispute: false,
    acting: false
  },

  onLoad(options) {
    this.setData({ rentalId: (options && options.rentalId) || '' });
    this.load();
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
        const deposit = Number(rental.depositAmount) || 0;
        const rent = Number(rental.rentAmount) || 0;
        const charged = Math.min(rent, deposit);
        this.setData({
          state: 'ready',
          rental: rental,
          role: data.role || '',
          statusText: RENTAL_STATUS_LABEL[rental.status] || rental.status,
          depositText: formatAmount(deposit),
          rentText: formatAmount(rent),
          refundText: formatAmount(deposit - charged),
          settled: rental.status === 'settled',
          settleDetail: rental.settleDetail || null,
          canSettle: data.role === 'owner' &&
            (rental.status === 'returned' || rental.status === 'inspecting' || rental.status === 'disputed'),
          canDispute: rental.status === 'inspecting'
        });
      })
      .catch(() => {
        this.setData({ state: 'error' });
      });
  },

  onRetry() {
    this.load();
  },

  onSettle() {
    wx.showModal({
      title: '确认结算',
      content: '按当前使用记录结算租金并退还剩余押金？',
      success: (res) => {
        if (res.confirm) {
          this.act('settle', '结算完成');
        }
      }
    });
  },

  onDispute() {
    wx.showModal({
      title: '申请平台介入',
      content: '将当前单据转入纠纷处理，资金暂不结算。确定申请？',
      success: (res) => {
        if (res.confirm) {
          this.act('dispute', '已申请平台介入');
        }
      }
    });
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
  }
});
