const ENV = require('./config/env');
const { request, isMockMode } = require('./utils/request');

// 占位符约定（REV-M0-01#P1）：环境 ID 未替换时，M0 走静态骨架模式，不初始化、不报错
const PLACEHOLDER_ENV = 'REPLACE_ME_CLOUD_ENV';

function isEnvConfigured(envId) {
  if (!envId || typeof envId !== 'string') {
    return false;
  }
  return envId.indexOf(PLACEHOLDER_ENV) !== 0;
}

App({
  onLaunch() {
    this.initCloud();
    this.silentLogin();
  },

  /** 云开发初始化：占位符未替换时静默降级 */
  initCloud() {
    if (!isEnvConfigured(ENV.CLOUD_ENV)) {
      console.warn('[app] 云环境未配置，M0 静态骨架模式：请到 config/env.js 填写 CLOUD_ENV');
      return;
    }
    if (!wx.cloud) {
      console.warn('[app] 当前基础库不支持云开发，已跳过初始化');
      return;
    }
    try {
      wx.cloud.init({
        env: ENV.CLOUD_ENV,
        traceUser: true
      });
    } catch (err) {
      console.warn('[app] wx.cloud.init 失败，已降级：', err);
    }
  },

  /**
   * 静默登录（F1-01）：不新增登录页，启动即调 userLogin.login。
   * 失败只 warn，不阻断启动；结果写 globalData + 本地缓存。
   * @returns {Promise<object|null>}
   */
  silentLogin() {
    if (!isEnvConfigured(ENV.CLOUD_ENV) || isMockMode()) {
      return Promise.resolve(null);
    }
    return request({ fn: 'userLogin', action: 'login', silent: true })
      .then((res) => {
        const user = (res && res.data && res.data.user) || null;
        this.globalData.userInfo = user;
        this.globalData.isVerified = !!(user && user.campusVerified);
        this.globalData.campusId = (user && user.campusId) || ENV.CAMPUS_ID;
        try {
          wx.setStorageSync('user', user || null);
        } catch (e) {
          console.warn('[app] 缓存用户失败：', e);
        }
        return user;
      })
      .catch((err) => {
        console.warn('[app] 静默登录失败，不阻断启动：', (err && err.msg) || err);
        return null;
      });
  },

  globalData: {
    userInfo: null,
    campusId: ENV.CAMPUS_ID,
    isVerified: false
  }
});
