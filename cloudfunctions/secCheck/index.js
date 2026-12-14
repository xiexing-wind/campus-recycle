// cloudfunctions/secCheck/index.js
// [M5-2] 内容安全真接微信 security.msgSecCheck（v2，云调用）。
//   text：本地敏感词前置拦截 → 调 msgSecCheck(version=2, scene, openid) → 按 suggest 判定
//         接口异常/超时 → 返回 4002（fail-closed，绝不伪装成 pass）
//   image：保持桩（mediaCheckAsync 为异步接口，需回调服务地址；首版未接，靠人工巡检 + 举报）
// 云调用权限声明见同目录 config.json：{"permissions":{"openapi":["security.msgSecCheck"]}}
// 上架版 DEV_TOOLS 必须为 false。

const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

// 仅开发期应急：true 时跳过云调用、只用本地敏感词表。
// **上架版必须 false**（否则等于没有内容安全）。
// [临时·2026-12-12] 云调用 msgSecCheck 在开发环境返回 4002（待排查 errCode），先切 true 解锁发布测试；上架前必须改回 false。
const DEV_TOOLS = false;

const ACTIONS = {
  text: { params: { content: 'string!', scene: 'string', openid: 'string' }, todo: 'M5-2 已实装：本地词表 + msgSecCheck v2（fail-closed）' },
  image: { params: { fileID: 'string!', scene: 'string' }, todo: '图片安全检测（mediaCheckAsync 异步，首版未接）' }
};

// 基础敏感词前置拦截（本地快速失败，减少一次网络调用）
const SENSITIVE_WORDS = [
  '代写', '代考', '替考', '博彩', '赌博', '贷款', '刷单', '色情', '毒品',
  '枪支', '诈骗', '传销', '办证', '发票', '私下转账', '加微信转账', '裸聊'
];

const MAX_LEN = 2000;
// 微信 scene：1 资料 / 2 评论 / 3 论坛 / 4 社交日志
const VALID_SCENES = [1, 2, 3, 4];

function ok(data) {
  return { code: 0, data: data === undefined ? null : data, msg: 'ok' };
}

function fail(code, msg) {
  return { code: code, data: null, msg: msg || '操作失败' };
}

function validate(params, rules) {
  const keys = Object.keys(rules);
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    const rule = rules[key];
    const required = rule.charAt(rule.length - 1) === '!';
    const type = required ? rule.slice(0, -1) : rule;
    const val = params[key];
    const empty = val === undefined || val === null || val === '';
    if (empty) {
      if (required) return fail(2001, '缺少参数：' + key);
      continue;
    }
    if (type === 'string' && typeof val !== 'string') return fail(2001, '参数类型错误：' + key);
  }
  return null;
}

function hitWord(content) {
  for (let i = 0; i < SENSITIVE_WORDS.length; i += 1) {
    if (content.indexOf(SENSITIVE_WORDS[i]) >= 0) {
      return SENSITIVE_WORDS[i];
    }
  }
  return '';
}

function sceneOf(value) {
  const n = parseInt(value, 10);
  return VALID_SCENES.indexOf(n) >= 0 ? n : 2;
}

/**
 * 文本内容安全。
 * @returns {Promise<object>} {pass:boolean, reason?, label?, mode} 或 fail(4002)
 * 注意：调用方必须按 fail-closed 处理——返回非 code:0 时一律拒绝发布，不得降级放行。
 */
async function checkText(content, scene, openid) {
  const word = hitWord(content);
  if (word) {
    return ok({ pass: false, reason: '内容包含敏感词：' + word, label: 'local', mode: 'local' });
  }

  if (DEV_TOOLS) {
    // 开发期应急：不调微信接口（上架版不允许走到这里）
    return ok({ pass: true, reason: '', mode: 'dev-local-only' });
  }

  if (!openid) {
    // v2 接口必须带 openid；缺上下文说明调用方没传，视为不可用（fail-closed）
    return fail(4002, '内容安全检测暂时不可用（缺少用户标识），请稍后重试');
  }

  let res = null;
  try {
    // [需核实] 按微信官方 v2 写法：content / version / scene / openid
    res = await cloud.openapi.security.msgSecCheck({
      content: content,
      version: 2,
      scene: scene,
      openid: openid
    });
  } catch (err) {
    console.warn('[secCheck.text] msgSecCheck 调用失败：', (err && (err.errMsg || err.message)) || err);
    return fail(4002, '内容安全检测暂时不可用，请稍后重试');
  }

  if (!res || typeof res !== 'object') {
    // 返回结构异常视为不可用（fail-closed）
    console.warn('[secCheck.text] msgSecCheck 返回结构异常');
    return fail(4002, '内容安全检测暂时不可用，请稍后重试');
  }

  const errCode = res && typeof res.errCode === 'number' ? res.errCode : (res && res.errcode);
  if (errCode === 87014) {
    return ok({ pass: false, reason: '内容含有违规信息', label: '87014', mode: 'openapi' });
  }
  if (errCode !== 0 && errCode !== undefined) {
    console.warn('[secCheck.text] msgSecCheck 返回非 0：', errCode, (res && res.errMsg) || '');
    return fail(4002, '内容安全检测暂时不可用，请稍后重试');
  }

  const result = (res && res.result) || {};
  const suggest = result.suggest || '';
  if (!suggest) {
    console.warn('[secCheck.text] msgSecCheck 未返回 suggest');
    return fail(4002, '内容安全检测暂时不可用，请稍后重试');
  }
  if (suggest === 'pass') {
    return ok({ pass: true, reason: '', label: result.label || '', mode: 'openapi' });
  }
  // review / risky 一律不放行
  return ok({
    pass: false,
    reason: suggest === 'risky' ? '内容含有违规信息' : '内容正在审核中，请修改后再提交',
    label: result.label || suggest,
    mode: 'openapi'
  });
}

exports.main = async (event) => {
  const action = event && event.action;
  if (!action || !ACTIONS[action]) {
    return fail(2001, '不支持的 action：' + (action || '(空)'));
  }

  const invalid = validate(event, ACTIONS[action].params);
  if (invalid) return invalid;

  if (action === 'text') {
    const content = String(event.content || '');
    if (!content.trim()) {
      return fail(2001, '内容不能为空');
    }
    if (content.length > MAX_LEN) {
      return fail(2001, '内容不能超过 ' + MAX_LEN + ' 字');
    }
    const wxContext = cloud.getWXContext();
    const openid = String(event.openid || wxContext.OPENID || '');
    return await checkText(content, sceneOf(event.scene), openid);
  }

  // image：mediaCheckAsync 是异步接口（需要回调服务地址），首版未接。
  // 已知限制：图片只能靠人工巡检 + 用户举报；上线后应补异步回调。
  return fail(4001, '图片安全检测暂未开放（mediaCheckAsync 为异步接口，首版未接）');
};
