// cloudfunctions/secCheck/index.js
// [M0 骨架] 依据 TSK-M0-02@v1 与 docs/云函数契约.md 生成：只做 action 路由 + 参数校验 + 统一响应。
// 鉴权：登录
// 幂等：幂等：同内容重复检测结果一致
// 说明：6.5 只写「文本 / 图片内容安全」，两个 action 名为补全；具体接口 [需核实]。
// 禁止：不连数据库、不写业务逻辑、不输出 error 级日志。

const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

// action → { 参数规则, M1 实装点 }
// 参数规则：'type' 可选，'type!' 必填；类型仅 string / number / integer / boolean / array / object
const ACTIONS = {
  text: {
    params: { content: 'string!', scene: 'string' },
    todo: 'M1 实装 secCheck.text：content / scene；访问 无'
  },
  image: {
    params: { fileID: 'string!', scene: 'string' },
    todo: 'M1 实装 secCheck.image：fileID / scene；访问 无'
  }
};

// 统一响应（≤12 行）
function ok(data) {
  return { code: 0, data: data === undefined ? null : data, msg: 'ok' };
}

function fail(code, msg) {
  return { code: code, data: null, msg: msg || '操作失败' };
}

// 最小参数校验：类型 + 必填，不判业务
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
    if (type === 'array' && !Array.isArray(val)) return fail(2001, '参数类型错误：' + key);
    if (type === 'object' && (typeof val !== 'object' || Array.isArray(val))) return fail(2001, '参数类型错误：' + key);
    if (type === 'string' && typeof val !== 'string') return fail(2001, '参数类型错误：' + key);
    if (type === 'number' && typeof val !== 'number') return fail(2001, '参数类型错误：' + key);
    if (type === 'integer' && (!Number.isInteger(val) || val < 0)) return fail(2001, '参数类型错误：' + key);
    if (type === 'boolean' && typeof val !== 'boolean') return fail(2001, '参数类型错误：' + key);
  }
  return null;
}

exports.main = async (event) => {
  const action = event && event.action;
  if (!action || !ACTIONS[action]) {
    return fail(2001, '不支持的 action：' + (action || '(空)'));
  }

  // 鉴权占位：TODO M1 按契约校验 OPENID 与资源归属（本步只取不判）
  const wxContext = cloud.getWXContext();
  const openid = wxContext.OPENID;

  const invalid = validate(event, ACTIONS[action].params);
  if (invalid) return invalid;

  // TODO M1：secCheck.{action} —— 见 ACTIONS[action].todo
  return fail(4001, '[M0 骨架] secCheck.' + action + ' 未实装');
};
