Page({
  data: {
    // 静态占位数据，M1 由 feedSvc.list 替换
    categories: [
      { id: 'cat_digital', name: '数码', mark: '📷' },
      { id: 'cat_book', name: '图书', mark: '📚' },
      { id: 'cat_cloth', name: '服饰', mark: '👕' },
      { id: 'cat_life', name: '生活', mark: '🧺' },
      { id: 'cat_sport', name: '文体', mark: '🎸' },
      { id: 'cat_other', name: '其他', mark: '📦' }
    ],
    feeds: [
      {
        id: 'item_demo_001',
        mark: '🎧',
        title: '降噪头戴耳机（占位）',
        condition: '良好',
        area: '3 号楼 · 自提',
        priceText: '¥120.00',
        mode: '可换物'
      },
      {
        id: 'item_demo_002',
        mark: '🪑',
        title: '折叠人体工学椅（占位）',
        condition: '全新',
        area: '图书馆东门',
        priceText: '¥260.00',
        mode: '可拼货'
      },
      {
        id: 'item_demo_003',
        mark: '🎸',
        title: '入门民谣吉他（占位）',
        condition: '一般',
        area: '2 号楼 · 面交',
        priceText: '¥80.00',
        mode: '可租用'
      }
    ]
  },

  onLoad() {}
});
