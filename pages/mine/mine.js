Page({
  data: {
    // 静态占位：M1 由 profile.get / walletSvc.get 替换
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
    // M0 自检用：22 个分包页面直达入口，M1 移除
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

  onLoad() {}
});
