// cloudfunctions/secCheck/index.js
// [M3-1] 内容安全：text 实装本地基础校验 + 敏感词表；image 保持桩。
// [需核实] 正式接入微信 msgSecCheck（cloud.openapi.security.msgSecCheck）需云调用权限；
// 本步只留调用口注释，不真调外部 API，命中敏感词直接返回 pass:false。

const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const ACTIONS = {
  text: { params: { content: 'string!', scene: 'string' }, todo: 'M3-1 已实装：本地敏感词校验 + msgSecCheck 调用口' },
  image: { params: { fileID: 'string!', scene: 'string' }, todo: 'M3-2 接入图片安全检测' }
};

// 基础敏感词（[假设·A 裁定] 先覆盖明显违规；正式风控接 msgSecCheck）
const SENSITIVE_WORDS = [
  '代写', '代考', '替考', '博彩', '赌博', '贷款', '刷单', '色情', '毒品',
  '枪支', '诈骗', '传销', '办证', '发票', '私下转账', '加微信转账', '裸聊'
];

const MAX_LEN = 2000;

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

    // [需核实] 正式接入：
    // const res = await cloud.openapi.security.msgSecCheck({ content: content });
    // 现在只做本地敏感词校验，不调用外部 API
    const word = hitWord(content);
    if (word) {
      return ok({ pass: false, reason: '内容包含敏感词：' + word, mode: 'local' });
    }
    return ok({ pass: true, reason: '', mode: 'local' });
  }

  // image：M3-2 接入图片安全检测
  return fail(4001, '[M3 骨架] secCheck.image 未实装（M3-2）');
};
