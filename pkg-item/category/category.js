const { request } = require('../../utils/request');
const { formatAmount } = require('../../utils/format');
const { CONDITION_LABEL, TRADE_MODE_LABEL } = require('../../utils/constant');

// 分类图标映射：与首页保持一致（键 = categories._id）
const CATEGORY_ICON_MAP = {
  cat_textbook: '/assets/icons/cat_textbook.png',
  cat_digital: '/assets/icons/cat_digital.png',
  cat_cloth: '/assets/icons/cat_cloth.png',
  cat_music: '/assets/icons/cat_music.png',
  cat_sport: '/assets/icons/cat_sport.png',
  cat_life: '/assets/icons/cat_life.png'
};

const PAGE_SIZE = 20;

function decorateItem(it) {
  const images = Array.isArray(it.images) ? it.images : [];
  const modes = Array.isArray(it.tradeModes) ? it.tradeModes : [];
  const plainTitle = String(it.title || '').replace(/^\[[^\]]*\]\s*/, '').trim();
  return {
    _id: it._id,
    title: plainTitle || it.title || '物品',
    cover: images.length > 0 ? images[0] : '',
    coverMark: (plainTitle || '?').charAt(0),
    priceText: formatAmount(it.buyPrice),
    conditionText: CONDITION_LABEL[it.condition] || '',
    areaText: it.areaText || '',
    modeText: modes.map(function (m) { return TRADE_MODE_LABEL[m] || ''; }).filter(Boolean).join(' / ')
  };
}

Page({
  data: {
    categoryId: '',
    categoryName: '分类',
    categoryIcon: '',
    total: 0,
    items: [],
    state: 'loading', // loading | ready | empty | error
    page: 1,
    pageSize: PAGE_SIZE,
    hasMore: true,
    loadingMore: false
  },

  onLoad(options) {
    const categoryId = (options && options.categoryId) || '';
    this.setData({
      categoryId: categoryId,
      categoryIcon: CATEGORY_ICON_MAP[categoryId] || ''
    });
    this.loadCategoryName();
    this.loadItems(true);
  },

  onPullDownRefresh() {
    this.loadItems(true).then(function () {
      wx.stopPullDownRefresh();
    }).catch(function () {
      wx.stopPullDownRefresh();
    });
  },

  onReachBottom() {
    if (!this.data.hasMore || this.data.loadingMore || this.data.state === 'loading') {
      return;
    }
    this.loadItems(false);
  },

  /** 页头分类名：读 categorySvc.list 匹配当前 categoryId */
  loadCategoryName() {
    if (!this.data.categoryId) {
      return;
    }
    request({ fn: 'categorySvc', action: 'list', silent: true })
      .then((res) => {
        const list = (res.data && res.data.items) || res.data || [];
        const hit = (Array.isArray(list) ? list : []).filter((c) => c._id === this.data.categoryId)[0];
        if (hit && hit.name) {
          this.setData({ categoryName: hit.name });
          wx.setNavigationBarTitle({ title: hit.name });
        }
      })
      .catch(function () {
        // 分类名失败不阻断列表，页头保留「分类」
      });
  },

  loadItems(reset) {
    if (!this.data.categoryId) {
      this.setData({ state: 'empty' });
      return Promise.resolve();
    }
    const page = reset ? 1 : this.data.page + 1;
    if (reset) {
      this.setData({ state: 'loading', items: [], page: 1, hasMore: true });
    } else {
      this.setData({ loadingMore: true });
    }
    return request({
      fn: 'itemSvc',
      action: 'list',
      silent: true,
      data: { categoryId: this.data.categoryId, page: page, pageSize: PAGE_SIZE }
    }).then((res) => {
      const data = res.data || {};
      const fresh = (data.items || []).map(decorateItem);
      const merged = reset ? fresh : this.data.items.concat(fresh);
      this.setData({
        items: merged,
        total: Number(data.total) || merged.length,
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
    this.loadItems(true);
  },

  goDetail(e) {
    const id = e.currentTarget.dataset.id;
    if (!id) {
      return;
    }
    wx.navigateTo({ url: '/pkg-item/detail/detail?id=' + id });
  },

  goPublish() {
    wx.navigateTo({ url: '/pkg-item/publish/publish' });
  },

  goHome() {
    wx.switchTab({ url: '/pages/index/index' });
  }
});
