const ENV = require('../../config/env');
const { request } = require('../../utils/request');
const { yuanToFen } = require('../../utils/format');

let uidSeed = 0;

function parseYuan(text) {
  const s = String(text === undefined || text === null ? '' : text).trim();
  if (!/^\d+(\.\d{1,2})?$/.test(s)) {
    return null;
  }
  const n = Number(s);
  if (!isFinite(n) || n < 0) {
    return null;
  }
  return yuanToFen(n);
}

// [需核实] compressImage 在部分基础库不可用，用 canIUse 兜底为原图
function compressImage(src) {
  return new Promise(function (resolve) {
    if (!wx.canIUse || !wx.canIUse('compressImage')) {
      resolve(src);
      return;
    }
    wx.compressImage({
      src: src,
      quality: 80,
      success: function (res) {
        resolve(res.tempFilePath || src);
      },
      fail: function () {
        resolve(src);
      }
    });
  });
}

Page({
  data: {
    categories: [],
    categoryNames: [],
    categoryIndex: 0,
    title: '',
    titleLen: 0,
    description: '',
    descLen: 0,
    conditions: [
      { key: 'new', label: '全新' },
      { key: 'good', label: '良好' },
      { key: 'fair', label: '一般' },
      { key: 'worn', label: '有磨损' }
    ],
    condition: 'good',
    modes: [
      { key: 'buy', label: '购买', checked: true },
      { key: 'barter', label: '换物', checked: false },
      { key: 'rent', label: '拼货租用', checked: false }
    ],
    tradeModes: ['buy'],
    showBuy: true,
    showBarter: false,
    showRent: false,
    buyPriceYuan: '',
    barterWanted: '',
    rentDepositYuan: '',
    rentPerUseYuan: '',
    rentPerDayYuan: '',
    images: [],
    selfOpenid: '',
    submitting: false
  },

  onLoad() {
    this.ensureOpenid();
    this.loadCategories();
  },

  onUnload() {
    this.unloaded = true;
  },

  /** 取本人 openid（仅用于上传路径命名；鉴权仍由云函数从 OPENID 取） */
  ensureOpenid() {
    const app = getApp();
    const cached = app && app.globalData ? app.globalData.selfOpenid : '';
    if (cached) {
      this.setData({ selfOpenid: cached });
      return Promise.resolve(cached);
    }
    let stored = '';
    try {
      stored = wx.getStorageSync('selfOpenid') || '';
    } catch (e) {
      stored = '';
    }
    if (stored) {
      this.setData({ selfOpenid: stored });
      return Promise.resolve(stored);
    }
    return request({ fn: 'userLogin', action: 'login', silent: true }).then((res) => {
      const id = (res.data && res.data.selfOpenid) || '';
      if (id) {
        if (app && app.globalData) {
          app.globalData.selfOpenid = id;
        }
        try {
          wx.setStorageSync('selfOpenid', id);
        } catch (e) {
          // 忽略缓存失败
        }
        this.setData({ selfOpenid: id });
      }
      return id;
    }).catch(function () {
      return '';
    });
  },

  loadCategories() {
    return request({ fn: 'categorySvc', action: 'list', silent: true }).then((res) => {
      const list = (res.data && res.data.items) || [];
      this.setData({
        categories: list,
        categoryNames: list.map(function (c) { return c.name; })
      });
    }).catch(() => {
      // 分类失败不阻断表单，提交时再提示
    });
  },

  onCategoryChange(e) {
    this.setData({ categoryIndex: Number(e.detail.value) || 0 });
  },

  onTitleInput(e) {
    const value = e.detail.value || '';
    this.setData({ title: value, titleLen: value.length });
  },

  onDescInput(e) {
    const value = e.detail.value || '';
    this.setData({ description: value, descLen: value.length });
  },

  onConditionTap(e) {
    this.setData({ condition: e.currentTarget.dataset.key });
  },

  onModeTap(e) {
    const key = e.currentTarget.dataset.key;
    const modes = this.data.modes.map(function (m) {
      return m.key === key ? { key: m.key, label: m.label, checked: !m.checked } : m;
    });
    const tradeModes = modes.filter(function (m) { return m.checked; }).map(function (m) { return m.key; });
    this.setData({
      modes: modes,
      tradeModes: tradeModes,
      showBuy: tradeModes.indexOf('buy') >= 0,
      showBarter: tradeModes.indexOf('barter') >= 0,
      showRent: tradeModes.indexOf('rent') >= 0
    });
  },

  onBuyPriceInput(e) {
    this.setData({ buyPriceYuan: e.detail.value });
  },

  onBarterInput(e) {
    this.setData({ barterWanted: e.detail.value });
  },

  onRentDepositInput(e) {
    this.setData({ rentDepositYuan: e.detail.value });
  },

  onRentPerUseInput(e) {
    this.setData({ rentPerUseYuan: e.detail.value });
  },

  onRentPerDayInput(e) {
    this.setData({ rentPerDayYuan: e.detail.value });
  },

  /* ---------------- 图片上传 ---------------- */

  onChooseImage() {
    const remain = 9 - this.data.images.length;
    if (remain <= 0) {
      wx.showToast({ title: '最多上传 9 张', icon: 'none' });
      return;
    }
    if (!this.data.selfOpenid) {
      this.ensureOpenid().then((id) => {
        if (!id) {
          wx.showToast({ title: '请先登录', icon: 'none' });
          return;
        }
        this.chooseImages(remain);
      });
      return;
    }
    this.chooseImages(remain);
  },

  chooseImages(remain) {
    wx.chooseMedia({
      count: remain,
      mediaType: ['image'],
      sizeType: ['original'],
      success: (res) => {
        const files = res.tempFiles || [];
        for (let i = 0; i < files.length; i += 1) {
          const file = files[i];
          if ((file.size || 0) > 5 * 1024 * 1024) {
            wx.showToast({ title: '单张请小于 5MB', icon: 'none' });
            continue;
          }
          uidSeed += 1;
          const uid = 'img_' + uidSeed;
          const seq = this.data.images.length + 1;
          const images = this.data.images.concat([{
            uid: uid,
            seq: seq,
            tempPath: file.tempFilePath,
            fileID: '',
            progress: 0,
            status: 'pending'
          }]);
          this.setData({ images: images });
          this.uploadByUid(uid);
        }
      },
      fail: () => {
        // 用户取消不提示
      }
    });
  },

  patchImage(uid, patch) {
    if (this.unloaded) {
      return;
    }
    const images = this.data.images.map(function (img) {
      return img.uid === uid ? Object.assign({}, img, patch) : img;
    });
    this.setData({ images: images });
  },

  uploadByUid(uid) {
    const img = this.data.images.filter(function (i) { return i.uid === uid; })[0];
    if (!img) {
      return;
    }
    if (!this.data.selfOpenid) {
      wx.showToast({ title: '请先登录', icon: 'none' });
      this.patchImage(uid, { status: 'fail' });
      return;
    }
    this.patchImage(uid, { status: 'uploading', progress: 0 });

    compressImage(img.tempPath).then((filePath) => {
      const cloudPath = 'items/' + this.data.selfOpenid + '/' + Date.now() + '_' + img.seq + '.jpg';
      const task = wx.cloud.uploadFile({
        cloudPath: cloudPath,
        filePath: filePath
      });
      // [需核实] onProgressUpdate 在低版本基础库可能不存在，用 canIUse 兜底
      if (task && task.onProgressUpdate && wx.canIUse && wx.canIUse('cloud.uploadFile')) {
        task.onProgressUpdate((res) => {
          this.patchImage(uid, { progress: res.progress || 0 });
        });
      }
      task.then((res) => {
        this.patchImage(uid, { fileID: res.fileID, status: 'done', progress: 100 });
      }).catch((err) => {
        console.warn('[publish] 图片上传失败：', (err && err.errMsg) || err);
        this.patchImage(uid, { status: 'fail', progress: 0 });
        wx.showToast({ title: '上传失败，可点重试', icon: 'none' });
      });
    });
  },

  onPreviewImage(e) {
    const uid = e.currentTarget.dataset.uid;
    const list = this.data.images;
    const urls = list.map(function (img) { return img.fileID || img.tempPath; });
    const index = list.map(function (img) { return img.uid; }).indexOf(uid);
    if (index < 0) {
      return;
    }
    wx.previewImage({ current: urls[index], urls: urls });
  },

  onDeleteImage(e) {
    const uid = e.currentTarget.dataset.uid;
    const images = this.data.images.filter(function (img) { return img.uid !== uid; });
    this.setData({ images: images });
  },

  onSetCover(e) {
    const uid = e.currentTarget.dataset.uid;
    const list = this.data.images;
    const target = list.filter(function (img) { return img.uid === uid; })[0];
    if (!target) {
      return;
    }
    const rest = list.filter(function (img) { return img.uid !== uid; });
    this.setData({ images: [target].concat(rest) });
    wx.showToast({ title: '已设为封面', icon: 'none' });
  },

  onRetryImage(e) {
    const uid = e.currentTarget.dataset.uid;
    const img = this.data.images.filter(function (i) { return i.uid === uid; })[0];
    if (!img || img.status !== 'fail') {
      return;
    }
    this.uploadByUid(uid);
  },

  /* ---------------- 提交 ---------------- */

  onSubmit() {
    if (this.data.submitting) {
      return;
    }
    const title = String(this.data.title || '').trim();
    if (title.length < 2 || title.length > 40) {
      wx.showToast({ title: '标题需为 2~40 个字', icon: 'none' });
      return;
    }
    const categories = this.data.categories;
    if (!categories.length) {
      wx.showToast({ title: '分类加载失败，请下拉重试', icon: 'none' });
      return;
    }
    const category = categories[this.data.categoryIndex];
    if (!category) {
      wx.showToast({ title: '请选择分类', icon: 'none' });
      return;
    }
    if (!this.data.tradeModes.length) {
      wx.showToast({ title: '请至少选择一种交易方式', icon: 'none' });
      return;
    }

    const uploading = this.data.images.filter(function (img) {
      return img.status === 'uploading' || img.status === 'pending';
    });
    if (uploading.length > 0) {
      wx.showToast({ title: '请等待图片上传完成', icon: 'none' });
      return;
    }
    const done = this.data.images.filter(function (img) { return img.status === 'done' && img.fileID; });
    if (done.length < 1) {
      wx.showToast({ title: '请至少上传 1 张图片', icon: 'none' });
      return;
    }

    let buyPrice = 0;
    if (this.data.tradeModes.indexOf('buy') >= 0) {
      buyPrice = parseYuan(this.data.buyPriceYuan);
      if (buyPrice === null) {
        wx.showToast({ title: '请填写有效的买断价（元）', icon: 'none' });
        return;
      }
    }

    let rentConfig = {};
    if (this.data.tradeModes.indexOf('rent') >= 0) {
      const deposit = parseYuan(this.data.rentDepositYuan);
      const perUse = parseYuan(this.data.rentPerUseYuan);
      const perDay = parseYuan(this.data.rentPerDayYuan);
      if (deposit === null || perUse === null || perDay === null) {
        wx.showToast({ title: '请填写有效的押金 / 按次 / 按天（元）', icon: 'none' });
        return;
      }
      rentConfig = {
        depositAmount: deposit,
        pricePerUse: perUse,
        pricePerDay: perDay,
        autoRenew: false
      };
    }

    const barterWanted = String(this.data.barterWanted || '').trim();
    if (barterWanted.length > 100) {
      wx.showToast({ title: '换物期望不能超过 100 字', icon: 'none' });
      return;
    }

    const payload = {
      title: title,
      description: String(this.data.description || '').trim(),
      categoryId: category._id,
      images: done.map(function (img) { return img.fileID; }),
      condition: this.data.condition,
      tradeModes: this.data.tradeModes,
      buyPrice: buyPrice,
      barterWanted: barterWanted,
      rentConfig: rentConfig,
      campusId: ENV.CAMPUS_ID,
      areaText: ''
    };

    this.setData({ submitting: true });
    request({ fn: 'itemSvc', action: 'create', loading: true, silent: true, data: payload })
      .then((res) => {
        const id = res.data && res.data._id;
        this.setData({ submitting: false });
        wx.showToast({ title: '发布成功', icon: 'success' });
        setTimeout(function () {
          if (id) {
            wx.redirectTo({ url: '/pkg-item/detail/detail?id=' + id });
          } else {
            wx.switchTab({ url: '/pages/index/index' });
          }
        }, 800);
      })
      .catch((err) => {
        this.setData({ submitting: false });
        wx.showToast({ title: (err && err.msg) || '发布失败，请重试', icon: 'none' });
      });
  }
});
