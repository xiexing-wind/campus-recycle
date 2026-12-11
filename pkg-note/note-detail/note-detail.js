const { request } = require('../../utils/request');
const { formatTime, formatRelative } = require('../../utils/format');

// 页类型 → 小标题（M3-2 swiper 分页）
const PAGE_KICKER = {
  meet: '遇见',
  together: '陪伴',
  farewell: '告别',
  relay: '接力'
};

Page({
  data: {
    noteId: '',
    state: 'loading', // loading | ready | empty | error
    note: null,
    cover: {},
    ownerName: '友',
    greenStar: false,
    dateText: '',
    readerPages: [],
    readerIndex: 0,
    liked: false,
    likeCount: 0,
    isOwner: false,
    canRelay: false,
    relayHint: '',
    // 留言（M3-2）
    comments: [],
    commentCount: 0,
    commentsTruncated: false,
    canComment: false,
    commentHint: '',
    commentText: '',
    commentLen: 0,
    replyTo: '',
    replyName: '',
    sending: false,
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
        const ownerName = (note.owner && note.owner.shortName) || '友';
        const greenStar = !!(note.owner && note.owner.greenStar);
        const start = coverPage.startDate || '';
        const end = coverPage.endDate || '';
        const dateText = start ? (start + (end ? ' — ' + end : '')) : '';

        // swiper 分页：第 1 页封面，其后每页对应 pages[] 一条（封面不重复）
        const readerPages = [{
          key: 'cover',
          type: 'cover',
          itemName: coverPage.itemName || '物品笔记',
          oneLiner: coverPage.oneLiner || '一段和旧物的故事',
          dateText: dateText,
          ownerName: ownerName,
          greenStar: greenStar,
          kicker: '',
          text: '',
          dateStamp: '',
          images: []
        }];
        pages.forEach(function (p, idx) {
          if (!p || p.type === 'cover') {
            return;
          }
          readerPages.push({
            key: 'p' + idx,
            type: p.type || 'meet',
            itemName: '',
            oneLiner: '',
            dateText: '',
            ownerName: '',
            greenStar: false,
            kicker: PAGE_KICKER[p.type] || '记录',
            text: p.text || '',
            dateStamp: p.dateStamp ? formatTime(p.dateStamp, 'YYYY-MM-DD') : '',
            images: Array.isArray(p.images) ? p.images : []
          });
        });

        // 留言：补相对时间与「回复谁」
        const rawComments = Array.isArray(note.comments) ? note.comments : [];
        const nameMap = {};
        rawComments.forEach(function (c) {
          nameMap[c.commentId] = c.isMine ? '我' : (c.shortName || '友');
        });
        const comments = rawComments.map(function (c) {
          return {
            commentId: c.commentId,
            text: c.text,
            shortName: c.shortName || '友',
            isMine: !!c.isMine,
            replyName: c.replyTo ? (nameMap[c.replyTo] || '') : '',
            timeText: formatRelative(c.createdAt)
          };
        });

        const canComment = !!note.canComment;
        let commentHint = '';
        if (!canComment) {
          commentHint = note.status === 'published'
            ? '这条笔记不开放留言'
            : '笔记发布之后才开放留言';
        }

        this.setData({
          state: 'ready',
          note: note,
          cover: coverPage,
          readerPages: readerPages,
          readerIndex: 0,
          liked: !!note.liked,
          likeCount: note.likeCount || 0,
          isOwner: !!note.isOwner,
          canRelay: !!note.canRelay,
          // 不满足接力条件时给出原因，避免按钮凭空消失
          relayHint: (!note.canRelay && note.itemId) ? '这件物品还没有已完成的交易，成交后才能写下接力' : '',
          ownerName: ownerName,
          greenStar: greenStar,
          dateText: dateText,
          comments: comments,
          commentCount: typeof note.commentCount === 'number' ? note.commentCount : comments.length,
          commentsTruncated: !!note.commentsTruncated,
          canComment: canComment,
          commentHint: commentHint,
          replyTo: '',
          replyName: ''
        });
      })
      .catch((err) => {
        this.setData({ state: err && err.code === 2002 ? 'empty' : 'error' });
      });
  },

  onRetry() {
    this.load();
  },

  onReaderChange(e) {
    this.setData({ readerIndex: Number(e.detail.current) || 0 });
  },

  onPreview(e) {
    const ds = e.currentTarget.dataset;
    const slide = this.data.readerPages[Number(ds.s)] || {};
    const urls = Array.isArray(slide.images) ? slide.images : [];
    if (!urls.length) {
      return;
    }
    wx.previewImage({ current: urls[Number(ds.i)] || urls[0], urls: urls });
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
  },

  onReplyTap(e) {
    const ds = e.currentTarget.dataset;
    this.setData({ replyTo: String(ds.cid || ''), replyName: String(ds.name || '') });
  },

  onReplyClear() {
    this.setData({ replyTo: '', replyName: '' });
  },

  onCommentInput(e) {
    const value = String((e.detail && e.detail.value) || '');
    this.setData({ commentText: value, commentLen: value.length });
  },

  onSendComment() {
    if (this.data.sending) {
      return;
    }
    const text = String(this.data.commentText || '').trim();
    if (!text) {
      wx.showToast({ title: '先写点什么吧', icon: 'none' });
      return;
    }
    if (text.length > 200) {
      wx.showToast({ title: '留言最多 200 字', icon: 'none' });
      return;
    }
    const payload = { noteId: this.data.noteId, text: text };
    if (this.data.replyTo) {
      payload.replyTo = this.data.replyTo;
    }
    this.setData({ sending: true });
    request({ fn: 'noteSvc', action: 'comment', silent: true, data: payload })
      .then((res) => {
        const data = res.data || {};
        const mine = {
          commentId: data.commentId,
          text: text,
          shortName: '我',
          isMine: true,
          replyName: this.data.replyName || '',
          timeText: '刚刚'
        };
        const comments = this.data.comments.concat([mine]);
        this.setData({
          sending: false,
          comments: comments,
          commentCount: typeof data.commentCount === 'number' ? data.commentCount : comments.length,
          commentText: '',
          commentLen: 0,
          replyTo: '',
          replyName: ''
        });
        wx.showToast({ title: '已留言', icon: 'success' });
      })
      .catch((err) => {
        this.setData({ sending: false });
        wx.showToast({ title: (err && err.msg) || '留言失败', icon: 'none' });
      });
  }
});
