// cloudfunctions/userLogin/index.js
// [M1] 静默登录：按 OPENID 查 users，无则建档；有则更新 lastLoginAt。
// 安全：身份只认 cloud.getWXContext().OPENID，禁止前端传 userId。
// 幂等：同一 openid 只应有一条 users 记录（先查后建）；并发建号需 M1 在 users._openid 建唯一索引（[需核实]）。

const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();

const ACTIONS = {
  login: { params: {}, todo: 'M1：按 OPENID 查/建 users 并更新 lastLoginAt' }
};

// [假设] F1-06 初始信用分：绿星更高；本步未认证统一 80
const INITIAL_CREDIT_SCORE = 80;

function ok(data) {
  return { code: 0, data: data === undefined ? null : data, msg: 'ok' };
}

function fail(code, msg) {
  return { code: code, data: null, msg: msg || '操作失败' };
}

/** 返回给前端前剔除敏感字段 */
function safeUser(user) {
  const out = Object.assign({}, user);
  delete out.verifyToken;
  delete out._openid;
  return out;
}

exports.main = async (event) => {
  const action = event && event.action;
  if (!action || !ACTIONS[action]) {
    return fail(2001, '不支持的 action：' + (action || '(空)'));
  }

  const wxContext = cloud.getWXContext();
  const openid = wxContext.OPENID;
  if (!openid) {
    return fail(1001, '未获取到微信身份，请重新进入小程序');
  }

  try {
    const coll = db.collection('users');
    const found = await coll.where({ _openid: openid }).limit(1).get();
    const now = db.serverDate();

    if (found.data && found.data.length > 0) {
      const user = found.data[0];
      await coll.doc(user._id).update({ data: { lastLoginAt: now, updatedAt: now } });
      return ok({ user: safeUser(user), isNew: false, isVerified: !!user.campusVerified, selfOpenid: openid });
    }

    const doc = {
      _openid: openid,
      nickName: '微信用户',
      avatarUrl: '',
      phone: '',
      userType: 'student',
      campusId: '',
      campusVerified: false,
      verifyType: 'none',
      verifyToken: '',
      realNameVerified: false,
      greenStar: false,
      creditScore: INITIAL_CREDIT_SCORE,
      status: 'active',
      role: 'user',
      verifyStatus: 'none',
      verifySubmittedAt: null,
      lastLoginAt: now,
      createdAt: now,
      updatedAt: now,
      deleted: false
    };

    const added = await coll.add({ data: doc });
    const user = Object.assign({ _id: added._id }, doc);
    // selfOpenid 只返回给调用者本人，仅用于云存储上传路径命名；
    // 不参与任何鉴权判断（鉴权一律取 getWXContext().OPENID），仍删除 user._openid 原字段。
    return ok({ user: safeUser(user), isNew: true, isVerified: false, selfOpenid: openid });
  } catch (err) {
    console.warn('[userLogin] 登录失败：', (err && err.errMsg) || err);
    return fail(4001, '登录失败，请稍后重试');
  }
};
