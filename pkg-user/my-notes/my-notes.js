const { request } = require('../../utils/request');
const { formatRelative } = require('../../utils/format');

const PAGE_SIZE = 20;
const STATUS_LABEL = { draft: '草稿', published: '已发布', hidden: '已隐藏' };

function decorate(note) {
  const pages = Array.isArray(note.pages) ? note.pages : [];
  const coverPage = pages.filter(function (p) { return p.type === 'cover'; })[0] || note.cover || {};
  return {
    _id: note._id,
    itemName: coverPage.itemName || '未命名笔记',
    oneLiner: coverPage.oneLiner || '',
    likeCount: note.likeCount || 0,
    relayCount: note.relayCount || 0,
    status: note.status,
    statusText: STATUS_LABEL[note.status] || note.status,
    timeText: formatRelative(note.createdAt),
    draft: note.status === 'draft'
  };
}

Page({
  data: {
    tabs: [
      { key: 'all', label: '全部' },
      { key: 'published', label: '已发布' },
      { key: 'draft', label: '草稿' }
    ],
    activeTab: 'all',
    notes: [],
    filtered: [],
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
    if (!this.data.hasMore || this.data.loadingMore) {
      return;
    }
    this.load(false);
  },

  onTabTap(e) {
    const key = e.currentTarget.dataset.key;
    if (key === this.data.activeTab) {
      return;
    }
    this.setData({ activeTab: key });
    this.applyFilter(this.data.notes, key);
  },

  applyFilter(notes, tab) {
    const filtered = tab === 'all' ? notes : notes.filter(function (n) { return n.status === tab; });
    this.setData({ filtered: filtered, state: notes.length > 0 ? 'ready' : 'empty' });
  },

  load(reset) {
    const page = reset ? 1 : this.data.page + 1;
    if (reset) {
      this.setData({ state: 'loading', notes: [], filtered: [], page: 1, hasMore: true });
    } else {
      this.setData({ loadingMore: true });
    }
    return request({
      fn: 'noteSvc',
      action: 'list',
      silent: true,
      data: { scope: 'mine', sortType: 'latest', page: page, pageSize: PAGE_SIZE }
    }).then((res) => {
      const data = res.data || {};
      const fresh = (data.items || []).map(decorate);
      const merged = reset ? fresh : this.data.notes.concat(fresh);
      this.setData({
        notes: merged,
        page: page,
        hasMore: !!data.hasMore,
        loadingMore: false
      });
      this.applyFilter(merged, this.data.activeTab);
    }).catch(() => {
      this.setData({
        loadingMore: false,
        state: this.data.notes.length > 0 ? 'ready' : 'error'
      });
    });
  },

  onRetry() {
    this.load(true);
  },

  goDetail(e) {
    wx.navigateTo({ url: '/pkg-note/note-detail/note-detail?noteId=' + e.currentTarget.dataset.id });
  },

  goEdit(e) {
    const id = e.currentTarget.dataset.id || '';
    wx.navigateTo({ url: '/pkg-note/note-edit/note-edit' + (id ? '?noteId=' + id : '') });
  }
});
