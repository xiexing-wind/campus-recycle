const { request } = require('../../utils/request');
const { formatRelative } = require('../../utils/format');

const PAGE_SIZE = 20;

function decorate(note) {
  const cover = note.firstPage || note.cover || {};
  const coverImages = Array.isArray(cover.images) ? cover.images : [];
  return {
    _id: note._id,
    itemName: cover.itemName || '物品笔记',
    oneLiner: cover.oneLiner || '',
    likeCount: note.likeCount || 0,
    relayCount: note.relayCount || 0,
    ownerName: (note.owner && note.owner.shortName) || '友',
    timeText: formatRelative(note.createdAt),
    coverImage: coverImages.length > 0 ? coverImages[0] : '',
    isExternal: !!note.isExternal
  };
}

Page({
  data: {
    tabs: [
      { key: 'like', label: '最打动人' },
      { key: 'latest', label: '最新公开' }
    ],
    activeTab: 'like',
    // 跨校流转（M3-2）：全平台 / 只看本校
    scopeTabs: [
      { key: 'all', label: '全平台' },
      { key: 'mine', label: '只看本校' }
    ],
    activeScope: 'all',
    notes: [],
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

  onTabTap(e) {
    const key = e.currentTarget.dataset.key;
    if (key === this.data.activeTab) {
      return;
    }
    this.setData({ activeTab: key });
    this.load(true);
  },

  onScopeTap(e) {
    const key = e.currentTarget.dataset.key;
    if (key === this.data.activeScope) {
      return;
    }
    this.setData({ activeScope: key });
    this.load(true);
  },

  load(reset) {
    const page = reset ? 1 : this.data.page + 1;
    if (reset) {
      this.setData({ state: 'loading', notes: [], page: 1, hasMore: true });
    } else {
      this.setData({ loadingMore: true });
    }
    return request({
      fn: 'noteSvc',
      action: 'list',
      silent: true,
      data: {
        scope: 'square',
        sortType: this.data.activeTab,
        campusScope: this.data.activeScope,
        page: page,
        pageSize: PAGE_SIZE
      }
    }).then((res) => {
      const data = res.data || {};
      const fresh = (data.items || []).map(decorate);
      const merged = reset ? fresh : this.data.notes.concat(fresh);
      this.setData({
        notes: merged,
        page: page,
        hasMore: !!data.hasMore,
        loadingMore: false,
        state: merged.length > 0 ? 'ready' : 'empty'
      });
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

  goCreate() {
    wx.navigateTo({ url: '/pkg-note/note-edit/note-edit' });
  }
});
