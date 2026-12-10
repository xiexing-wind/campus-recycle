const { request } = require('../../utils/request');
const { formatAmount } = require('../../utils/format');
const { CONDITION_LABEL, TRADE_MODE_LABEL } = require('../../utils/constant');

// 分类图标映射：键 = categories._id，值 = 未来 PNG 路径（当前为 null，走「纯色圆底 + 首字」兜底）
// 图标落盘后只改这一处，例如 cat_textbook: '/assets/icons/cat_textbook.png'
const CATEGORY_ICON_MAP = {
  cat_textbook: '/assets/icons/cat_textbook.png',
  cat_digital: '/assets/icons/cat_digital.png',
  cat_cloth: '/assets/icons/cat_cloth.png',
  cat_music: '/assets/icons/cat_music.png',
  cat_sport: '/assets/icons/cat_sport.png',
  cat_life: '/assets/icons/cat_life.png'
};

const PAGE_SIZE = 20;

function decorateCategory(c) {
  const name = c.name || '';
  return {
    _id: c._id,
    name: name,
    icon: CATEGORY_ICON_MAP[c._id] || '',
    mark: name.charAt(0)
  };
}

function decorateItem(it) {
  const images = Array.isArray(it.images) ? it.images : [];
  const modes = Array.isArray(it.tradeModes) ? it.tradeModes : [];
  // 标题可能带 [演示] 这类前缀，取封面字前要先剥掉方括号前缀，否则会显示成 "["
  const plainTitle = String(it.title || '').replace(/^\[[^\]]*\]\s*/, '').trim();
  return {
    _id: it._id,
    title: plainTitle || it.title || '',
    cover: images.length > 0 ? images[0] : '',
    coverMark: (plainTitle || '?').charAt(0),
    coverIcon: CATEGORY_ICON_MAP[it.categoryId] || '',
    priceText: formatAmount(it.buyPrice),
    conditionText: CONDITION_LABEL[it.condition] || '',
    areaText: it.areaText || '',
    modeText: modes.map(function (m) { return TRADE_MODE_LABEL[m] || ''; }).filter(Boolean).join(' / ')
  };
}

Page({
  data: {
    categories: [],
    catState: 'loading',
    items: [],
    listState: 'loading',
    page: 1,
    pageSize: PAGE_SIZE,
    hasMore: true,
    loadingMore: false
  },

  onLoad() {
    this.loadCategories();
    this.loadItems(true);
  },

  onPullDownRefresh() {
    Promise.all([this.loadCategories(), this.loadItems(true)]).then(function () {
      wx.stopPullDownRefresh();
    }).catch(function () {
      wx.stopPullDownRefresh();
    });
  },

  onReachBottom() {
    if (!this.data.hasMore || this.data.loadingMore || this.data.listState === 'loading') {
      return;
    }
    this.loadMore();
  },

  loadCategories() {
    return request({ fn: 'categorySvc', action: 'list', silent: true })
      .then((res) => {
        const list = (res.data && res.data.items) || [];
        this.setData({
          categories: list.map(decorateCategory),
          catState: list.length > 0 ? 'ready' : 'empty'
        });
      })
      .catch(() => {
        this.setData({ catState: 'error' });
      });
  },

  loadItems(reset) {
    const page = reset ? 1 : this.data.page + 1;
    if (reset) {
      this.setData({ listState: 'loading', items: [], page: 1, hasMore: true });
    } else {
      this.setData({ loadingMore: true });
    }
    return request({
      fn: 'itemSvc',
      action: 'list',
      silent: true,
      data: { page: page, pageSize: PAGE_SIZE, sortType: 'latest' }
    }).then((res) => {
      const data = res.data || {};
      const fresh = (data.items || []).map(decorateItem);
      const merged = reset ? fresh : this.data.items.concat(fresh);
      this.setData({
        items: merged,
        page: page,
        hasMore: !!data.hasMore,
        loadingMore: false,
        listState: merged.length > 0 ? 'ready' : 'empty'
      });
    }).catch(() => {
      this.setData({
        loadingMore: false,
        listState: this.data.items.length > 0 ? 'ready' : 'error'
      });
    });
  },

  loadMore() {
    return this.loadItems(false);
  },

  onRetry() {
    this.loadItems(true);
  }
});
