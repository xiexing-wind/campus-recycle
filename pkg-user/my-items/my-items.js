const { request } = require('../../utils/request');
const { formatAmount } = require('../../utils/format');
const { CONDITION_LABEL, ITEM_STATUS_LABEL } = require('../../utils/constant');

const PAGE_SIZE = 20;

function decorate(item) {
  const images = Array.isArray(item.images) ? item.images : [];
  return {
    _id: item._id,
    title: item.title || '',
    cover: images.length > 0 ? images[0] : '',
    coverMark: (item.title || '?').charAt(0),
    priceText: formatAmount(item.buyPrice),
    conditionText: CONDITION_LABEL[item.condition] || '',
    statusText: ITEM_STATUS_LABEL[item.status] || '未知',
    offShelf: item.status !== 'on_sale'
  };
}

Page({
  data: {
    items: [],
    state: 'loading', // loading | ready | empty | error
    page: 1,
    pageSize: PAGE_SIZE,
    hasMore: true,
    loadingMore: false
  },

  onLoad() {
    this.load(true);
  },

  onPullDownRefresh() {
    this.load(true).then(function () {
      wx.stopPullDownRefresh();
    }).catch(function () {
      wx.stopPullDownRefresh();
    });
  },

  onReachBottom() {
    if (!this.data.hasMore || this.data.loadingMore || this.data.state === 'loading') {
      return;
    }
    this.load(false);
  },

  load(reset) {
    const page = reset ? 1 : this.data.page + 1;
    if (reset) {
      this.setData({ state: 'loading', items: [], page: 1, hasMore: true });
    } else {
      this.setData({ loadingMore: true });
    }
    return request({
      fn: 'itemSvc',
      action: 'myItems',
      silent: true,
      data: { page: page, pageSize: PAGE_SIZE }
    }).then((res) => {
      const data = res.data || {};
      const fresh = (data.items || []).map(decorate);
      const merged = reset ? fresh : this.data.items.concat(fresh);
      this.setData({
        items: merged,
        page: page,
        hasMore: !!data.hasMore,
        loadingMore: false,
        state: merged.length > 0 ? 'ready' : 'empty'
      });
    }).catch(() => {
      this.setData({
        loadingMore: false,
        state: this.data.items.length > 0 ? 'ready' : 'error'
      });
    });
  },

  onRetry() {
    this.load(true);
  },

  goDetail(e) {
    const id = e.currentTarget.dataset.id;
    if (id) {
      wx.navigateTo({ url: '/pkg-item/detail/detail?id=' + id });
    }
  },

  goPublish() {
    wx.navigateTo({ url: '/pkg-item/publish/publish' });
  }
});
