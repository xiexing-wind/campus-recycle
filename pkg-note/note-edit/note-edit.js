const { request } = require('../../utils/request');
const { formatTime } = require('../../utils/format');
const upload = require('../../utils/upload');

function today() {
  const d = new Date();
  const m = d.getMonth() + 1;
  const day = d.getDate();
  return d.getFullYear() + '-' + (m < 10 ? '0' + m : m) + '-' + (day < 10 ? '0' + day : day);
}

Page({
  data: {
    noteId: '',
    editing: false,
    loading: false,
    saving: false,
    itemName: '',
    oneLiner: '',
    startDate: '',
    endDate: '',
    text: '',
    textLen: 0,
    images: [],
    visibility: 'private',
    visibilities: [
      { key: 'private', label: '仅自己' },
      { key: 'public', label: '公开' },
      { key: 'after_deal', label: '交易后公开' }
    ],
    myItems: [],
    itemNames: ['不绑定物品'],
    itemIndex: 0
  },

  onLoad(options) {
    const noteId = (options && options.noteId) || '';
    this.setData({
      noteId: noteId,
      editing: !!noteId,
      startDate: today()
    });
    this.loadMyItems();
    if (noteId) {
      this.loadNote(noteId);
    }
  },

  loadMyItems() {
    request({ fn: 'itemSvc', action: 'myItems', silent: true, data: { page: 1, pageSize: 20 } })
      .then((res) => {
        const list = (res.data && res.data.items) || [];
        const onSale = list.filter(function (it) { return it.status === 'on_sale'; });
        this.setData({
          myItems: onSale,
          itemNames: ['不绑定物品'].concat(onSale.map(function (it) { return it.title; }))
        });
      })
      .catch(function () {
        // 物品列表失败不阻断写笔记
      });
  },

  loadNote(noteId) {
    this.setData({ loading: true });
    request({ fn: 'noteSvc', action: 'detail', silent: true, data: { noteId: noteId } })
      .then((res) => {
        const note = res.data || {};
        const pages = Array.isArray(note.pages) ? note.pages : [];
        const coverPage = pages.filter(function (p) { return p.type === 'cover'; })[0] || note.cover || {};
        const meetPage = pages.filter(function (p) { return p.type === 'meet'; })[0] || {};
        const images = Array.isArray(meetPage.images) ? meetPage.images : [];
        const idx = this.data.myItems.map(function (it) { return it._id; }).indexOf(note.itemId);
        this.setData({
          loading: false,
          itemName: coverPage.itemName || '',
          oneLiner: coverPage.oneLiner || '',
          startDate: coverPage.startDate || this.data.startDate,
          endDate: coverPage.endDate || '',
          text: meetPage.text || '',
          textLen: (meetPage.text || '').length,
          images: images.map(function (id) { return { fileID: id }; }),
          visibility: note.visibility || 'private',
          itemIndex: idx >= 0 ? idx + 1 : 0
        });
      })
      .catch(() => {
        this.setData({ loading: false });
        wx.showToast({ title: '笔记加载失败', icon: 'none' });
      });
  },

  onItemNameInput(e) {
    this.setData({ itemName: e.detail.value });
  },

  onOneLinerInput(e) {
    this.setData({ oneLiner: e.detail.value });
  },

  onTextInput(e) {
    const value = e.detail.value || '';
    this.setData({ text: value, textLen: value.length });
  },

  onStartDateChange(e) {
    this.setData({ startDate: e.detail.value });
  },

  onEndDateChange(e) {
    this.setData({ endDate: e.detail.value });
  },

  onItemChange(e) {
    this.setData({ itemIndex: Number(e.detail.value) || 0 });
  },

  onVisibilityTap(e) {
    this.setData({ visibility: e.currentTarget.dataset.key });
  },

  onChooseImage() {
    const remain = 9 - this.data.images.length;
    if (remain <= 0) {
      wx.showToast({ title: '最多 9 张图片', icon: 'none' });
      return;
    }
    upload.chooseAndUpload({ count: remain, pathPrefix: 'notes' }).then((res) => {
      const ok = res.ok || [];
      if (ok.length === 0) {
        wx.showToast({ title: '未上传成功，请重试', icon: 'none' });
        return;
      }
      const images = this.data.images.concat(ok.map(function (item) {
        return { fileID: item.fileID };
      }));
      this.setData({ images: images });
    }).catch((err) => {
      if (err && err.msg) {
        wx.showToast({ title: err.msg, icon: 'none' });
      }
    });
  },

  onDeleteImage(e) {
    const index = Number(e.currentTarget.dataset.index) || 0;
    const images = this.data.images.slice();
    images.splice(index, 1);
    this.setData({ images: images });
  },

  onPreviewImage(e) {
    const index = Number(e.currentTarget.dataset.index) || 0;
    const urls = this.data.images.map(function (item) { return item.fileID; });
    if (!urls.length) {
      return;
    }
    wx.previewImage({ current: urls[index], urls: urls });
  },

  buildPayload() {
    const itemName = String(this.data.itemName || '').trim();
    if (!itemName || itemName.length > 40) {
      wx.showToast({ title: '物品名需为 1~40 字', icon: 'none' });
      return null;
    }
    if (String(this.data.oneLiner || '').length > 60) {
      wx.showToast({ title: '一句话不能超过 60 字', icon: 'none' });
      return null;
    }
    if (String(this.data.text || '').length > 2000) {
      wx.showToast({ title: '正文不能超过 2000 字', icon: 'none' });
      return null;
    }
    const item = this.data.itemIndex > 0 ? this.data.myItems[this.data.itemIndex - 1] : null;
    return {
      noteId: this.data.noteId || undefined,
      cover: {
        itemName: itemName,
        oneLiner: String(this.data.oneLiner || '').trim(),
        startDate: this.data.startDate || '',
        endDate: this.data.endDate || ''
      },
      text: String(this.data.text || '').trim(),
      images: this.data.images.map(function (item2) { return item2.fileID; }),
      itemId: item ? item._id : '',
      visibility: this.data.visibility
    };
  },

  onSaveDraft() {
    this.submit('save', '草稿已保存');
  },

  onPublish() {
    this.submit('publish', '发布成功');
  },

  submit(action, successText) {
    if (this.data.saving) {
      return;
    }
    const payload = this.buildPayload();
    if (!payload) {
      return;
    }
    this.setData({ saving: true });
    request({ fn: 'noteSvc', action: action, silent: true, loading: true, data: payload })
      .then((res) => {
        const noteId = res.data && res.data.noteId;
        this.setData({ saving: false, noteId: noteId || this.data.noteId });
        wx.showToast({ title: successText, icon: 'success' });
        setTimeout(function () {
          if (action === 'publish' && noteId) {
            wx.redirectTo({ url: '/pkg-note/note-detail/note-detail?noteId=' + noteId });
          } else {
            wx.navigateBack();
          }
        }, 700);
      })
      .catch((err) => {
        this.setData({ saving: false });
        let msg = (err && err.msg) || '保存失败，请重试';
        if (err && err.code === 3001) {
          msg = '内容未通过安全检测，请修改后重试';
        }
        wx.showToast({ title: msg, icon: 'none' });
      });
  }
});
