const ENV = require('../../config/env');
const { request } = require('../../utils/request');
const { formatAmount } = require('../../utils/format');

// formatAmount 对 0 / 空值返回「面议」，钱包数字需要显示 ¥0.00，所以这里单独兜底
const formatYuan = function (fen) {
  const n = Number(fen);
  if (!isFinite(n) || n <= 0) {
    return '¥0.00';
  }
  return formatAmount(n);
};

Page({
  data: {
    // 登录态三态：loading / guest / unverified / verified
    loginState: 'loading',
    user: null,
    isVerified: false,
    campusName: ENV.CAMPUS_NAME,
    phoneBound: false,
    loading: false,
    assets: [
      { key: 'balance', label: '余额', value: '¥0.00' },
      { key: 'frozen', label: '冻结押金', value: '¥0.00' },
      { key: 'points', label: '积分', value: '0' }
    ],
    entries: [
      { id: 'wallet', name: '钱包', mark: '💰', url: '/pkg-user/wallet/wallet' },
      { id: 'tasks', name: '每日任务', mark: '🎯', url: '/pkg-user/wallet/wallet?tab=tasks' },
      { id: 'my-items', name: '我的上架', mark: '📦', url: '/pkg-user/my-items/my-items' },
      { id: 'my-notes', name: '我的笔记', mark: '📖', url: '/pkg-user/my-notes/my-notes' },
      { id: 'credit', name: '信用中心', mark: '⭐', url: '/pkg-user/credit/credit' },
      { id: 'auth', name: '身份认证', mark: '🎓', url: '/pkg-user/auth/auth' },
      { id: 'settings', name: '设置与注销', mark: '⚙️', url: '/pkg-user/settings/settings' },
      { id: 'wants', name: '想要清单', mark: '🔖', url: '/pkg-user/wants/wants' }
    ]
  },

  onShow() {
    this.refreshUser();
    this.refreshWallet();
  },

  /** 钱包数字：来自 walletSvc.get（此前是写死的 ¥0.00，导致造了钱也显示 0） */
  refreshWallet() {
    request({ fn: 'walletSvc', action: 'get', silent: true }).then((res) => {
      const d = (res && res.data) || {};
      this.setData({
        assets: [
          { key: 'balance', label: '余额', value: formatYuan(d.balance) },
          { key: 'frozen', label: '冻结押金', value: formatYuan(d.frozenAmount) },
          { key: 'points', label: '积分', value: String(d.points || 0) }
        ]
      });
    }).catch(() => {
      // 静默失败：保留 0 值展示，不打断页面
    });
  },

  /** 先用缓存秒出，再始终向服务端刷新一次（否则认证完回到本页仍是旧状态） */
  refreshUser() {
    const app = getApp();
    let cached = null;
    try {
      cached = wx.getStorageSync('user') || null;
    } catch (e) {
      cached = null;
    }
    const user = (app.globalData && app.globalData.userInfo) || cached;
    if (user) {
      this.applyUser(user);
    }
    // 无条件拉一次服务端状态：认证/资料变更后靠这一步同步
    this.login();
  },

  login() {
    const app = getApp();
    if (!app.silentLogin) {
      this.setData({ loginState: 'guest' });
      return;
    }
    if (this.data.loading) {
      return;
    }
    this.setData({ loading: true });
    app.silentLogin().then((user) => {
      this.applyUser(user);
      this.setData({ loading: false });
    }).catch(() => {
      this.setData({ loading: false, loginState: 'guest' });
    });
  },

  applyUser(user) {
    if (!user) {
      this.setData({ user: null, isVerified: false, loginState: 'guest' });
      return;
    }
    this.setData({
      user: user,
      isVerified: !!user.campusVerified,
      loginState: user.campusVerified ? 'verified' : 'unverified'
    });
  },

  onGoAuth() {
    wx.navigateTo({ url: '/pkg-user/auth/auth' });
  },

  // TODO(M2) [需核实] getPhoneNumber 需服务端解密，本步只留入口
  onGetPhone(e) {
    if (e && e.detail && e.detail.errMsg && e.detail.errMsg.indexOf('ok') < 0) {
      wx.showToast({ title: '已取消授权', icon: 'none' });
      return;
    }
    wx.showToast({ title: '手机号绑定将在 M2 实装', icon: 'none' });
  }
});
