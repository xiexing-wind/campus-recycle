// cloudfunctions/profile/index.js
// [M1] 用户资料：get 返回本人资料（剔除敏感字段），update 只允许白名单字段。
//
// 安全红线：以下字段**禁止前端修改**，只能由云函数内部写：
//   creditScore / status / role / greenStar / campusVerified / verifyType / verifyToken /
//   userType / realNameVerified / _openid / verifyStatus / level
// 任何白名单外的业务字段一律返回 code 1002 并回传被拒字段名。

const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();

const ACTIONS = {
  get: { params: {}, todo: 'M1：返回本人 user（剔除 verifyToken）' },
  update: { params: { nickName: 'string', avatarUrl: 'string' }, todo: 'M1：仅白名单字段更新' }
};

// 恰好两个字段：check_m1.py 会校验此数组
const UPDATE_WHITELIST = ['nickName', 'avatarUrl'];

const SENSITIVE_FIELDS = [
  'creditScore', 'status', 'role', 'greenStar', 'campusVerified', 'verifyType',
  'verifyToken', 'userType', 'realNameVerified', '_openid', 'verifyStatus', 'level'
];

function ok(data) {
  return { code: 0, data: data === undefined ? null : data, msg: 'ok' };
}

function fail(code, msg, extra) {
  const out = { code: code, data: extra === undefined ? null : extra, msg: msg || '操作失败' };
  return out;
}

function safeUser(user) {
  const out = Object.assign({}, user);
  delete out.verifyToken;
  delete out._openid;
  return out;
}

async function getMe(openid) {
  const res = await db.collection('users').where({ _openid: openid }).limit(1).get();
  return res.data && res.data.length ? res.data[0] : null;
}

exports.main = async (event) => {
  const action = event && event.action;
  if (!action || !ACTIONS[action]) {
    return fail(2001, '不支持的 action：' + (action || '(空)'));
  }

  const openid = cloud.getWXContext().OPENID;
  if (!openid) {
    return fail(1001, '请先登录');
  }

  try {
    const user = await getMe(openid);
    if (!user) {
      return fail(2002, '用户不存在，请重新进入小程序');
    }

    if (action === 'get') {
      return ok({ user: safeUser(user) });
    }

    // update：先找出所有非白名单字段，一次全部拒绝
    const keys = Object.keys(event).filter((k) => k !== 'action');
    const rejected = keys.filter((k) => UPDATE_WHITELIST.indexOf(k) < 0);
    if (rejected.length > 0) {
      return fail(1002, '不允许修改字段：' + rejected.join('、'), { rejected: rejected });
    }
    if (keys.length === 0) {
      return fail(2001, '没有需要更新的字段');
    }

    const patch = {};
    if (typeof event.nickName === 'string') {
      const nick = event.nickName.trim();
      if (nick.length < 1 || nick.length > 20) {
        return fail(2001, '昵称需为 1~20 个字符');
      }
      patch.nickName = nick;
    }
    if (typeof event.avatarUrl === 'string') {
      patch.avatarUrl = event.avatarUrl;
    }
    if (Object.keys(patch).length === 0) {
      return fail(2001, '没有可更新的有效字段');
    }

    patch.updatedAt = db.serverDate();
    await db.collection('users').doc(user._id).update({ data: patch });

    const latest = await getMe(openid);
    return ok({ user: safeUser(latest || user) });
  } catch (err) {
    console.warn('[profile] 操作失败：', (err && err.errMsg) || err);
    return fail(4001, '操作失败，请稍后重试');
  }
};
