const ENV = require('../../config/env');
const { request } = require('../../utils/request');

Page({
  data: {
    campusName: ENV.CAMPUS_NAME,
    campusId: ENV.CAMPUS_ID,
    verifyTypes: [
      { value: 'student_id', label: '学号' },
      { value: 'employee_id', label: '工号' },
      { value: 'campus_email', label: '校园邮箱' }
    ],
    verifyType: 'student_id',
    proof: '',
    // none / pending / approved / rejected
    status: 'none',
    loaded: false,
    submitting: false
  },

  onLoad() {
    this.loadStatus();
  },

  loadStatus() {
    request({ fn: 'authCampus', action: 'getStatus', silent: true })
      .then((res) => {
        const data = res.data || {};
        this.setData({
          status: data.verifyStatus || 'none',
          loaded: true
        });
      })
      .catch(() => {
        this.setData({ loaded: true });
      });
  },

  onTypeChange(e) {
    this.setData({ verifyType: e.detail.value });
  },

  onProofInput(e) {
    this.setData({ proof: e.detail.value });
  },

  onSubmit() {
    if (this.data.submitting) {
      return;
    }
    const proof = (this.data.proof || '').trim();
    if (proof.length < 4) {
      wx.showToast({ title: '请输入至少 4 位凭证', icon: 'none' });
      return;
    }

    this.setData({ submitting: true });
    request({
      fn: 'authCampus',
      action: 'submit',
      loading: true,
      data: {
        campusId: this.data.campusId,
        verifyType: this.data.verifyType,
        proof: proof
      }
    }).then((res) => {
      const data = res.data || {};
      this.setData({
        status: data.verifyStatus || 'approved',
        submitting: false
      });
      wx.showToast({ title: '认证已通过', icon: 'success' });
      // 认证成功后立刻回源刷新全局登录态与本地缓存，
      // 否则「我的」页读到的还是认证前的旧数据（M1-1 实机验收发现的缺陷）
      const app = getApp();
      if (app && typeof app.silentLogin === 'function') {
        app.silentLogin();
      }
    }).catch(() => {
      // request.js 已统一 toast，这里只恢复按钮
      this.setData({ submitting: false });
    });
  },

  goHome() {
    wx.switchTab({ url: '/pages/index/index' });
  }
});
