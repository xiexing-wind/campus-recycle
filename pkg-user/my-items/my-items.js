const { request } = require('../../utils/request');
const { formatAmount, formatTime } = require('../../utils/format');
const { CONDITION_LABEL, ITEM_STATUS_LABEL, RENTAL_STATUS_LABEL } = require('../../utils/constant');

const PAGE_SIZE = 20;

function decorateItem(item) {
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

function decorateRental(row) {
  const rental = row.rental || {};
  const item = row.item || {};
  return {
    _id: rental._id,
    title: item.title || '物品',
    cover: item.image || '',
    coverMark: (item.title || '?').charAt(0),
    statusText: RENTAL_STATUS_LABEL[rental.status] || rental.status,
    depositText: formatAmount(rental.depositAmount),
    rentText: formatAmount(rental.rentAmount),
    timeText: formatTime(rental.createdAt, 'YYYY-MM-DD HH:mm'),
    done: rental.status === 'settled' || rental.status === 'cancelled'
  };
}

Page({
  data: {
    tabs: [
      { key: 'mine', label: '我发布的' },
      { key: 'renter', label: '我租的' },
      { key: 'owner', label: '我租出的' }
    ],
    activeTab: 'mine',
    items: [],
    rentals: [],
    state: 'loading',
    page: 1,
    pageSize: PAGE_SIZE,
    hasMore: true,
    loadingMore: false
  },

  onLoad() {
    this.load(true);
  },

  onShow() {
    // 从详情/发布返回后刷新当前 tab
    if (this.data.state === 'ready') {
      this.load(true);
    }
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

  onTabTap(e) {
    const key = e.currentTarget.dataset.key;
    if (key === this.data.activeTab) {
      return;
    }
    this.setData({ activeTab: key, items: [], rentals: [], hasMore: true });
    this.load(true);
  },

  load(reset) {
    const page = reset ? 1 : this.data.page + 1;
    if (reset) {
      this.setData({ state: 'loading', items: [], rentals: [], page: 1, hasMore: true });
    } else {
      this.setData({ loadingMore: true });
    }

    const tab = this.data.activeTab;
    const promise = tab === 'mine'
      ? request({ fn: 'itemSvc', action: 'myItems', silent: true, data: { page: page, pageSize: PAGE_SIZE } })
      : request({ fn: 'rentalSvc', action: 'list', silent: true, data: { role: tab, page: page, pageSize: PAGE_SIZE } });

    return promise.then((res) => {
      const data = res.data || {};
      if (tab === 'mine') {
        const fresh = (data.items || []).map(decorateItem);
        const merged = reset ? fresh : this.data.items.concat(fresh);
        this.setData({
          items: merged,
          page: page,
          hasMore: !!data.hasMore,
          loadingMore: false,
          state: merged.length > 0 ? 'ready' : 'empty'
        });
      } else {
        const fresh = (data.items || []).map(decorateRental);
        const merged = reset ? fresh : this.data.rentals.concat(fresh);
        this.setData({
          rentals: merged,
          page: page,
          hasMore: !!data.hasMore,
          loadingMore: false,
          state: merged.length > 0 ? 'ready' : 'empty'
        });
      }
    }).catch(() => {
      this.setData({
        loadingMore: false,
        state: (this.data.items.length + this.data.rentals.length) > 0 ? 'ready' : 'error'
      });
    });
  },

  onRetry() {
    this.load(true);
  },

  goDetail(e) {
    const id = e.currentTarget.dataset.id;
    if (this.data.activeTab === 'mine') {
      wx.navigateTo({ url: '/pkg-item/detail/detail?id=' + id });
      return;
    }
    wx.navigateTo({ url: '/pkg-trade/rental-detail/rental-detail?rentalId=' + id });
  },

  goPublish() {
    wx.navigateTo({ url: '/pkg-item/publish/publish' });
  }
});
