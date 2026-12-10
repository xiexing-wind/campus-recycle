const { request } = require('../../utils/request');
const { formatAmount } = require('../../utils/format');
const { CONDITION_LABEL, TRADE_MODE_LABEL } = require('../../utils/constant');

const PAGE_SIZE = 20;

// 分类图标映射：键 = categories._id，值 = 未来 PNG 路径（当前 null，走首字兜底）
const CATEGORY_ICON_MAP = {
  cat_textbook: null,
  cat_digital: null,
  cat_cloth: null,
  cat_music: null,
  cat_sport: null,
  cat_life: null
};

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
  return {
    _id: it._id,
    title: it.title || '',
    cover: images.length > 0 ? images[0] : '',
    coverMark: (it.title || '?').charAt(0),
    priceText: formatAmount(it.buyPrice),
    conditionText: CONDITION_LABEL[it.condition] || '',
    areaText: it.areaText || '',
    modeText: modes.map(function (m) { return TRADE_MODE_LABEL[m] || ''; }).filter(Boolean).join(' / ')
  };
}

Page({
  data: {
    chips: [{ _id: '', name: '全部' }],
    activeCategoryId: '',
    keyword: '',
    sorts: [
      { key: 'latest', label: '最新' },
      { key: 'priceAsc', label: '价格↑' },
      { key: 'priceDesc', label: '价格↓' }
    ],
    sortType: 'latest',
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

  onUnload() {
    if (this.searchTimer) {
      clearTimeout(this.searchTimer);
      this.searchTimer = null;
    }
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
    this.loadItems(false);
  },

  loadCategories() {
    return request({ fn: 'categorySvc', action: 'list', silent: true })
      .then((res) => {
        const list = (res.data && res.data.items) || [];
        this.setData({ chips: [{ _id: '', name: '全部' }].concat(list.map(decorateCategory)) });
      })
      .catch(() => {
        // 分类失败不阻断列表
      });
  },

  onCategoryTap(e) {
    const id = e.currentTarget.dataset.id || '';
    if (id === this.data.activeCategoryId) {
      return;
    }
    this.setData({ activeCategoryId: id });
    this.loadItems(true);
  },

  onSortTap(e) {
    const key = e.currentTarget.dataset.key;
    if (key === this.data.sortType) {
      return;
    }
    this.setData({ sortType: key });
    this.loadItems(true);
  },

  onSearchInput(e) {
    const value = e.detail.value || '';
    this.setData({ keyword: value });
    if (this.searchTimer) {
      clearTimeout(this.searchTimer);
    }
    // 防抖 300ms
    this.searchTimer = setTimeout(() => {
      this.loadItems(true);
    }, 300);
  },

  onClearFilters() {
    if (this.searchTimer) {
      clearTimeout(this.searchTimer);
      this.searchTimer = null;
    }
    this.setData({ keyword: '', activeCategoryId: '', sortType: 'latest' });
    this.loadItems(true);
  },

  loadItems(reset) {
    const page = reset ? 1 : this.data.page + 1;
    if (reset) {
      this.setData({ listState: 'loading', items: [], page: 1, hasMore: true });
    } else {
      this.setData({ loadingMore: true });
    }
    const payload = {
      page: page,
      pageSize: PAGE_SIZE,
      sortType: this.data.sortType
    };
    if (this.data.activeCategoryId) {
      payload.categoryId = this.data.activeCategoryId;
    }
    if (this.data.keyword && this.data.keyword.trim()) {
      payload.keyword = this.data.keyword.trim();
    }
    return request({ fn: 'itemSvc', action: 'list', silent: true, data: payload })
      .then((res) => {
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
      })
      .catch(() => {
        this.setData({
          loadingMore: false,
          listState: this.data.items.length > 0 ? 'ready' : 'error'
        });
      });
  },

  onRetry() {
    this.loadItems(true);
  }
});
