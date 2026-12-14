// cloudfunctions/itemSvc/content_check.js 与 cloudfunctions/noteSvc/content_check.js（两份逐字一致）
// [M5-5] 内容安全本地内联：不再 cloud.callFunction 调 secCheck（跨函数链路在真机不稳定 + 默认 3s 超时）。
// 云函数目录独立部署、不能跨目录 require，所以两份副本必须保持逐字一致（tools/check_m5_5.py 校 sha256）。
//
// 开关：DEV_TOOLS=true 时只用本地敏感词表（不调微信接口）；false 时调微信 msgSecCheck（当前上架版）。
//       **上架前三处 DEV_TOOLS 必须一起改成 false**：secCheck/index.js、itemSvc/content_check.js、noteSvc/content_check.js。
//       改 false 后走微信 msgSecCheck v2；云调用权限已预先声明在本目录 config.json 的 permissions.openapi。
// 硬规则：DEV_TOOLS=false 时接口异常/超时一律 fail-closed（pass:false），绝不伪装成 pass，也不抛错。

const cloud = require('wx-server-sdk');

// true = 只用本地词表；false = 调微信 msgSecCheck（上架版必须 false，三处开关同值）
const DEV_TOOLS = false;

// 本地敏感词表（与 secCheck/index.js 的 17 词逐字一致，不得增删）
const SENSITIVE_WORDS = [
  '代写', '代考', '替考', '博彩', '赌博', '贷款', '刷单', '色情', '毒品',
  '枪支', '诈骗', '传销', '办证', '发票', '私下转账', '加微信转账', '裸聊'
];

const MAX_LEN = 2000;

/**
 * 文本内容安全检测（本地词表 + 可选微信 msgSecCheck v2）。
 * @param {string} content 待检测文本
 * @returns {Promise<{pass:boolean, reason?:string}>} 永不抛出
 */
async function checkText(content) {
  const text = String(content === undefined || content === null ? '' : content);

  // ① 基础校验：空 / 超长
  if (!text.trim() || text.length > MAX_LEN) {
    return { pass: false, reason: '内容为空或过长' };
  }

  // ② 本地词表前置拦截（命中即拒绝，不调接口）
  for (let i = 0; i < SENSITIVE_WORDS.length; i += 1) {
    if (text.indexOf(SENSITIVE_WORDS[i]) >= 0) {
      return { pass: false, reason: '内容包含敏感词：' + SENSITIVE_WORDS[i] };
    }
  }

  // ③ 开发期开关：只用本地词表
  if (DEV_TOOLS) {
    return { pass: true, reason: '' };
  }

  // ④ 真实检测：微信 security.msgSecCheck v2（云调用）
  let openid = '';
  try {
    openid = cloud.getWXContext().OPENID || '';
  } catch (err) {
    openid = '';
  }
  // [需核实] 取不到 openid 时传空串（v2 接口要求 openid；正常情况下云函数上下文一定有）
  try {
    const res = await cloud.openapi.security.msgSecCheck({
      content: text,
      version: 2,
      scene: 2,
      openid: openid
    });
    const errCode = res && typeof res.errCode === 'number' ? res.errCode : (res && res.errcode);
    if (errCode === 87014) {
      return { pass: false, reason: '内容含有违规信息' };
    }
    if (errCode !== 0 && errCode !== undefined) {
      // 非 0 错误码（含权限/网络错误）：fail-closed
      console.warn('[content_check] msgSecCheck 返回非 0：', errCode, (res && res.errMsg) || '');
      return { pass: false, reason: '服务暂不可用' };
    }
    const result = (res && res.result) || {};
    const suggest = result.suggest || '';
    if (!suggest) {
      return { pass: false, reason: '服务暂不可用' };
    }
    if (suggest === 'pass') {
      return { pass: true, reason: '' };
    }
    return {
      pass: false,
      reason: suggest === 'risky' ? '内容含有违规信息' : '内容正在审核中，请修改后再提交'
    };
  } catch (err) {
    // 接口异常/超时：fail-closed，不抛错
    console.warn('[content_check] msgSecCheck 调用失败：', (err && (err.errMsg || err.message)) || err);
    return { pass: false, reason: '服务暂不可用' };
  }
}

module.exports = { checkText: checkText };
