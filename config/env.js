/**
 * 环境配置（依据 TSK-M0-01@v1 第 4 条 / TSK-M1-01@v1）
 * 敏感值不入库：本文件只放环境 ID 与展示用常量，不放 AppSecret / 密钥。
 * 云环境 ID 查看路径：微信开发者工具 → 云开发 → 设置 → 环境 ID。
 */
module.exports = {
  CLOUD_ENV: 'cloud1-d0gqugc3u7f7a1674', // 云开发环境 ID（2026-12-07 已开通并填入）
  CAMPUS_ID: 'campus_demo_001',          // 演示校区占位（M1 认证页使用）
  CAMPUS_NAME: '演示校区',               // 认证页展示用校区名（M1 新增）
  MOCK_MODE: false,                      // true = 强制走 mock 数据（离线调试用，mock/ 不在上传包内）；false = 走真实云函数
  DEV_TOOLS: false                       // 前端开发期开关，上架版必须 false；当前无引用，仅占位
};
