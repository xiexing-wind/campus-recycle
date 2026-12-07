Page({
  data: {
    // 静态占位：M1 由 categorySvc.list + feedSvc.list 替换
    categories: [
      { id: 'cat_digital', name: '数码', mark: '📷' },
      { id: 'cat_book', name: '图书', mark: '📚' },
      { id: 'cat_cloth', name: '服饰', mark: '👕' },
      { id: 'cat_life', name: '生活', mark: '🧺' },
      { id: 'cat_sport', name: '文体', mark: '🎸' },
      { id: 'cat_other', name: '其他', mark: '📦' }
    ]
  },

  onLoad() {}
});
