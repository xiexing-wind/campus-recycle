const { request } = require('../../utils/request');

Page({
  data: {
    noteId: '',
    state: 'loading',
    note: null,
    itemName: '',
    oneLiner: '',
    text: '',
    textLen: 0,
    submitting: false
  },

  onLoad(options) {
    this.setData({ noteId: (options && options.noteId) || '' });
    this.load();
  },

  load() {
    if (!this.data.noteId) {
      this.setData({ state: 'error' });
      return;
    }
    request({ fn: 'noteSvc', action: 'detail', silent: true, data: { noteId: this.data.noteId } })
      .then((res) => {
        const note = res.data || {};
        const pages = Array.isArray(note.pages) ? note.pages : [];
        const cover = pages.filter(function (p) { return p.type === 'cover'; })[0] || note.cover || {};
        this.setData({
          state: 'ready',
          note: note,
          itemName: cover.itemName || '',
          oneLiner: cover.oneLiner || ''
        });
      })
      .catch(() => {
        this.setData({ state: 'error' });
      });
  },

  onRetry() {
    this.load();
  },

  onTextInput(e) {
    const value = e.detail.value || '';
    this.setData({ text: value, textLen: value.length });
  },

  onSubmit() {
    if (this.data.submitting) {
      return;
    }
    const text = String(this.data.text || '').trim();
    if (!text) {
      wx.showToast({ title: '写一句再提交吧', icon: 'none' });
      return;
    }
    if (text.length > 200) {
      wx.showToast({ title: '最多 200 字', icon: 'none' });
      return;
    }
    this.setData({ submitting: true });
    request({ fn: 'noteSvc', action: 'relay', silent: true, loading: true, data: { noteId: this.data.noteId, text: text } })
      .then(() => {
        this.setData({ submitting: false });
        wx.showToast({ title: '已写下接力', icon: 'success' });
        setTimeout(function () {
          wx.navigateBack();
        }, 700);
      })
      .catch((err) => {
        this.setData({ submitting: false });
        let msg = (err && err.msg) || '接力失败';
        if (err && err.code === 5001) {
          msg = '需先完成该物品的交易才能接力';
        }
        wx.showToast({ title: msg, icon: 'none' });
      });
  }
});
