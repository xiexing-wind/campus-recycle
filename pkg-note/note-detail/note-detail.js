const { request } = require('../../utils/request');
const { formatTime } = require('../../utils/format');

Page({
  data: {
    noteId: '',
    state: 'loading', // loading | ready | empty | error
    note: null,
    cover: {},
    images: [],
    meetText: '',
    relayPages: [],
    liked: false,
    likeCount: 0,
    isOwner: false,
    canRelay: false,
    ownerName: '友',
    greenStar: false,
    dateText: '',
    liking: false
  },

  onLoad(options) {
    this.setData({ noteId: (options && options.noteId) || '' });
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
    if (!this.data.noteId) {
      this.setData({ state: 'empty' });
      return Promise.resolve();
    }
    this.setData({ state: 'loading' });
    return request({ fn: 'noteSvc', action: 'detail', silent: true, data: { noteId: this.data.noteId } })
      .then((res) => {
        const note = res.data || {};
        const pages = Array.isArray(note.pages) ? note.pages : [];
        const coverPage = pages.filter(function (p) { return p.type === 'cover'; })[0] || note.cover || {};
        const meetPage = pages.filter(function (p) { return p.type === 'meet'; })[0] || {};
        const relayPages = pages.filter(function (p) { return p.type === 'relay'; }).map(function (p) {
          return { text: p.text, dateText: formatTime(p.dateStamp, 'YYYY-MM-DD') };
        });
        const images = Array.isArray(meetPage.images) ? meetPage.images : [];
        const start = coverPage.startDate || '';
        const end = coverPage.endDate || '';
        this.setData({
          state: 'ready',
          note: note,
          cover: coverPage,
          images: images,
          meetText: meetPage.text || '',
          relayPages: relayPages,
          liked: !!note.liked,
          likeCount: note.likeCount || 0,
          isOwner: !!note.isOwner,
          canRelay: !!note.canRelay,
          ownerName: (note.owner && note.owner.shortName) || '友',
          greenStar: !!(note.owner && note.owner.greenStar),
          dateText: start ? (start + (end ? ' — ' + end : '')) : ''
        });
      })
      .catch((err) => {
        this.setData({ state: err && err.code === 2002 ? 'empty' : 'error' });
      });
  },

  onRetry() {
    this.load();
  },

  onPreview(e) {
    const index = Number(e.currentTarget.dataset.index) || 0;
    if (!this.data.images.length) {
      return;
    }
    wx.previewImage({ current: this.data.images[index], urls: this.data.images });
  },

  onLike() {
    if (this.data.liking) {
      return;
    }
    this.setData({ liking: true });
    request({ fn: 'noteSvc', action: 'like', silent: true, data: { noteId: this.data.noteId } })
      .then((res) => {
        const data = res.data || {};
        this.setData({
          liking: false,
          liked: !!data.liked,
          likeCount: data.likeCount || 0
        });
      })
      .catch(() => {
        this.setData({ liking: false });
        wx.showToast({ title: '操作失败', icon: 'none' });
      });
  },

  onRelay() {
    if (!this.data.canRelay) {
      wx.showToast({ title: '需先完成该物品的交易', icon: 'none' });
      return;
    }
    wx.navigateTo({ url: '/pkg-note/relay/relay?noteId=' + this.data.noteId });
  },

  onEdit() {
    wx.navigateTo({ url: '/pkg-note/note-edit/note-edit?noteId=' + this.data.noteId });
  }
});
