const { request } = require('../../utils/request');
const { formatAmount } = require('../../utils/format');
const { RENTAL_STATUS_LABEL } = require('../../utils/constant');
const upload = require('../../utils/upload');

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
    canHandover: false,
    photos: [],
    handoverBusy: false,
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
          canSettle: (data.role === 'owner' || data.role === 'both') &&
            (rental.status === 'inspecting' || rental.status === 'disputed'),
          canDispute: rental.status === 'inspecting',
          canHandover: (data.role === 'owner' || data.role === 'both') && rental.status === 'returned',
          // 租客视角：归还后等物主验货，自己点不了任何按钮
          waitOwnerHandover: data.role === 'renter' && rental.status === 'returned',
          photos: Array.isArray(rental.handoverPhotos) ? rental.handoverPhotos : []
        });
      })
      .catch(() => {
        this.setData({ state: 'error' });
      });
  },

  onRetry() {
    this.load();
  },

  onPreviewPhoto(e) {
    const index = Number(e.currentTarget.dataset.index) || 0;
    const urls = this.data.photos;
    if (!urls.length) {
      return;
    }
    wx.previewImage({ current: urls[index], urls: urls });
  },

  /** 归还验货拍照：上传 1~3 张 → rentalSvc.handover → 自动转 inspecting */
  onHandover() {
    if (this.data.handoverBusy) {
      return;
    }
    this.setData({ handoverBusy: true });
    upload.chooseAndUpload({ count: 3, pathPrefix: 'handover' })
      .then((res) => {
        const fileIDs = (res.ok || []).map(function (item) { return item.fileID; });
        if (fileIDs.length === 0) {
          this.setData({ handoverBusy: false });
          wx.showToast({ title: '请至少上传 1 张验货照片', icon: 'none' });
          return;
        }
        return request({
          fn: 'rentalSvc',
          action: 'handover',
          silent: true,
          loading: true,
          data: { rentalId: this.data.rentalId, photos: fileIDs.slice(0, 3) }
        }).then(() => {
          this.setData({ handoverBusy: false });
          wx.showToast({ title: '验货照片已提交', icon: 'success' });
          this.load();
        }).catch((err) => {
          this.setData({ handoverBusy: false });
          wx.showToast({ title: (err && err.msg) || '验货提交失败', icon: 'none' });
        });
      })
      .catch((err) => {
        this.setData({ handoverBusy: false });
        if (err && err.msg) {
          wx.showToast({ title: err.msg, icon: 'none' });
        }
      });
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
