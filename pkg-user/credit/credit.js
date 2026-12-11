const { request } = require('../../utils/request');
const { formatTime } = require('../../utils/format');

const PAGE_SIZE = 20;

function decorateRecord(row) {
  const delta = Number(row.delta) || 0;
  return {
    _id: row._id,
    deltaText: delta > 0 ? '+' + delta : String(delta),
    positive: delta > 0,
    reasonText: row.reasonText || row.reason || '信用变动',
    scoreAfter: row.scoreAfter,
    timeText: formatTime(row.createdAt, 'YYYY-MM-DD HH:mm')
  };
}

Page({
  data: {
    state: 'loading', // loading | ready | error
    creditScore: 0,
    percent: 0,
    min: 0,
    max: 150,
    levelText: '',
    levelDesc: '',
    benefits: [],
    records: [],
    page: 1,
    pageSize: PAGE_SIZE,
    total: 0,
    hasMore: true,
    loadingMore: false
  },

  onLoad() {
    this.load(true);
  },

  onPullDownRefresh() {
    this.load(true).then(function () {
      wx.stopPullDownRefresh();
    }).catch(function () {
      wx.stopPullDownRefresh();
    });
  },

  onReachBottom() {
    if (!this.data.hasMore || this.data.loadingMore || this.data.state === 'loading') {
      return;
    }
    this.load(false);
  },

  load(reset) {
    const page = reset ? 1 : this.data.page + 1;
    if (reset) {
      this.setData({ state: 'loading', records: [], page: 1, hasMore: true });
    } else {
      this.setData({ loadingMore: true });
    }
    return request({
      fn: 'creditSvc',
      action: 'get',
      silent: true,
      data: { page: page, pageSize: PAGE_SIZE }
    }).then((res) => {
      const data = res.data || {};
      const fresh = (data.records || []).map(decorateRecord);
      const merged = reset ? fresh : this.data.records.concat(fresh);
      const max = Number(data.max) || 150;
      const score = Number(data.creditScore) || 0;
      this.setData({
        state: 'ready',
        creditScore: score,
        percent: Math.max(0, Math.min(100, Math.round((score / max) * 100))),
        min: Number(data.min) || 0,
        max: max,
        levelText: data.levelText || '正常',
        levelDesc: data.levelDesc || '',
        benefits: data.benefits || [],
        records: merged,
        page: page,
        total: Number(data.total) || 0,
        hasMore: !!data.hasMore,
        loadingMore: false
      });
    }).catch(() => {
      this.setData({
        loadingMore: false,
        state: 'error'
      });
    });
  },

  onRetry() {
    this.load(true);
  }
});
