const ENV = require('./config/env');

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
    // 占位符未替换：静默降级，只留 warn，不触发 init 异常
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
      // 初始化失败不阻塞启动，页面各自降级
      console.warn('[app] wx.cloud.init 失败，已降级：', err);
    }
  },

  globalData: {
    userInfo: null,
    campusId: '',
    isVerified: false
  }
});
