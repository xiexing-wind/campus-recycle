const ENV = require('../../config/env');
const { request } = require('../../utils/request');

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
      { id: 'my-items', name: '我的上架', mark: '📦', url: '/pkg-user/my-items/my-items' },
      { id: 'my-notes', name: '我的笔记', mark: '📖', url: '/pkg-user/my-notes/my-notes' },
      { id: 'credit', name: '信用中心', mark: '⭐', url: '/pkg-user/credit/credit' },
      { id: 'auth', name: '身份认证', mark: '🎓', url: '/pkg-user/auth/auth' },
      { id: 'settings', name: '设置与注销', mark: '⚙️', url: '/pkg-user/settings/settings' },
      { id: 'wants', name: '想要清单', mark: '🔖', url: '/pkg-user/wants/wants' }
    ],
    // M0 自检用：22 个分包页面直达入口，M1 拆分页时移除
    pages: [
      { route: 'pkg-item/detail/detail', title: '商品详情' },
      { route: 'pkg-item/publish/publish', title: '发布物品' },
      { route: 'pkg-item/edit/edit', title: '编辑物品' },
      { route: 'pkg-item/category/category', title: '分类列表' },
      { route: 'pkg-item/search/search', title: '搜索' },
      { route: 'pkg-trade/order-confirm/order-confirm', title: '订单确认' },
      { route: 'pkg-trade/pay-result/pay-result', title: '支付结果' },
      { route: 'pkg-trade/order-list/order-list', title: '订单列表' },
      { route: 'pkg-trade/rental-detail/rental-detail', title: '拼货详情' },
      { route: 'pkg-trade/rental-create/rental-create', title: '拼货下单' },
      { route: 'pkg-trade/usage/usage', title: '使用记录' },
      { route: 'pkg-trade/settle/settle', title: '归还结算' },
      { route: 'pkg-note/note-detail/note-detail', title: '笔记详情' },
      { route: 'pkg-note/note-edit/note-edit', title: '笔记编辑器' },
      { route: 'pkg-note/relay/relay', title: '接力页' },
      { route: 'pkg-user/wallet/wallet', title: '钱包' },
      { route: 'pkg-user/my-items/my-items', title: '我的上架' },
      { route: 'pkg-user/my-notes/my-notes', title: '我的笔记' },
      { route: 'pkg-user/credit/credit', title: '信用中心' },
      { route: 'pkg-user/auth/auth', title: '身份认证' },
      { route: 'pkg-user/settings/settings', title: '设置与注销' },
      { route: 'pkg-user/wants/wants', title: '想要清单' }
    ]
  },

  onShow() {
    this.refreshUser();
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
