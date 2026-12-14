const { request } = require('../../utils/request');
const { formatAmount } = require('../../utils/format');
const { CONDITION_LABEL, TRADE_MODE_LABEL } = require('../../utils/constant');

// 无图占位：分类图标（emoji 文本，真实图标落盘后替换为 image）
const CATEGORY_EMOJI = {
  cat_textbook: '📚',
  cat_digital: '📷',
  cat_cloth: '👕',
  cat_music: '🎸',
  cat_sport: '🏃',
  cat_life: '🧺'
};

Page({
  data: {
    id: '',
    state: 'loading', // loading | ready | notfound | error
    item: null,
    images: [],
    seller: null,
    categoryMark: '📦',
    priceText: '',
    conditionText: '',
    modeText: '',
    rentText: '',
    canBuy: false,
    canRent: false,
    buyTradeMode: 'buy'
  },

  onLoad(options) {
    const id = (options && (options.id || options.itemId)) || '';
    this.setData({ id: id });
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
    const id = this.data.id;
    if (!id) {
      this.setData({ state: 'notfound' });
      return Promise.resolve();
    }
    this.setData({ state: 'loading' });
    return request({ fn: 'itemSvc', action: 'detail', silent: true, data: { itemId: id } })
      .then((res) => {
        const it = res.data || {};
        const modes = Array.isArray(it.tradeModes) ? it.tradeModes : [];
        const rent = it.rentConfig || {};
        const rentText = rent.depositAmount
          ? '押金 ' + formatAmount(rent.depositAmount) + ' · 按次 ' + formatAmount(rent.pricePerUse) + ' · 按天 ' + formatAmount(rent.pricePerDay)
          : '';
        this.setData({
          state: 'ready',
          item: it,
          images: Array.isArray(it.images) ? it.images : [],
          seller: it.seller || { shortName: '友', greenStar: false },
          categoryMark: CATEGORY_EMOJI[it.categoryId] || '📦',
          priceText: formatAmount(it.buyPrice),
          conditionText: CONDITION_LABEL[it.condition] || '',
          modeText: modes.map(function (m) { return TRADE_MODE_LABEL[m] || ''; }).filter(Boolean).join(' / '),
          rentText: rentText,
          canBuy: modes.indexOf('buy') >= 0 || modes.indexOf('barter') >= 0,
          canRent: modes.indexOf('rent') >= 0,
          buyTradeMode: modes.indexOf('buy') >= 0 ? 'buy' : 'barter'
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

  onBack() {
    const pages = getCurrentPages();
    if (pages.length > 1) {
      wx.navigateBack();
      return;
    }
    wx.switchTab({ url: '/pages/index/index' });
  },

  onPreview(e) {
    const index = Number(e.currentTarget.dataset.index) || 0;
    const urls = this.data.images;
    if (!urls.length) {
      return;
    }
    wx.previewImage({ current: urls[index], urls: urls });
  },

  onWant() {
    wx.showToast({ title: 'M2 开放', icon: 'none' });
  },

  // M5-3：预约联系 → 确认预约页（本步只支持 buy / barter，rent 在 M2）
  onBuy() {
    if (!this.data.canBuy) {
      wx.showToast({ title: '该物品暂不支持预约', icon: 'none' });
      return;
    }
    wx.navigateTo({
      url: '/pkg-trade/order-confirm/order-confirm?itemId=' + this.data.id + '&tradeMode=' + this.data.buyTradeMode
    });
  },

  // M2-1：预约租用 / 拼货入口（仅当物品支持 rent）
  onRent() {
    wx.navigateTo({ url: '/pkg-trade/rental-create/rental-create?itemId=' + this.data.id });
  },

  onContact() {
    wx.showToast({ title: 'M2 开放', icon: 'none' });
  }
});
