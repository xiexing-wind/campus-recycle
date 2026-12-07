// cloudfunctions/authCampus/index.js
// [M1] 本校认证：submit 提交校区 + 凭证（仅存脱敏 token），getStatus 查询认证状态。
// 状态机：none → pending → approved / rejected
//
// 本步实现：提交后直接置 approved（不阻塞 M1 联调），但保留 verifyStatus='pending' 的完整字段与
// TODO(M1.5)：接入人工审核，pending → approved/rejected 由后台/管理员操作，禁止前端直接改 verifyStatus。
// 契约增量 [假设·A 裁定] M1 增量：users.verifyStatus / verifySubmittedAt / lastLoginAt

const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();

const ACTIONS = {
  submit: { params: { campusId: 'string!', verifyType: 'string!', proof: 'string!' }, todo: 'M1：写认证状态 + audit_logs' },
  getStatus: { params: {}, todo: 'M1：返回本人认证状态' }
};

const VERIFY_TYPES = ['student_id', 'employee_id', 'campus_email'];

function ok(data) {
  return { code: 0, data: data === undefined ? null : data, msg: 'ok' };
}

function fail(code, msg) {
  return { code: code, data: null, msg: msg || '操作失败' };
}

function safeUser(user) {
  const out = Object.assign({}, user);
  delete out.verifyToken;
  delete out._openid;
  return out;
}

/** 明文学号/工号永不落库，只保留后 4 位 */
function maskProof(proof) {
  const text = String(proof || '');
  if (text.length <= 4) {
    return '****';
  }
  return '****' + text.slice(-4);
}

async function getMe(openid) {
  const res = await db.collection('users').where({ _openid: openid }).limit(1).get();
  return res.data && res.data.length ? res.data[0] : null;
}

function statusOf(user) {
  return {
    verifyStatus: user.verifyStatus || 'none',
    campusId: user.campusId || '',
    verifyType: user.verifyType || 'none',
    campusVerified: !!user.campusVerified,
    greenStar: !!user.greenStar,
    verifySubmittedAt: user.verifySubmittedAt || null
  };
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

    if (action === 'getStatus') {
      const data = statusOf(user);
      data.user = safeUser(user);
      return ok(data);
    }

    // submit
    const campusId = typeof event.campusId === 'string' ? event.campusId.trim() : '';
    const verifyType = typeof event.verifyType === 'string' ? event.verifyType : '';
    const proof = typeof event.proof === 'string' ? event.proof.trim() : '';

    if (!campusId) {
      return fail(2001, '请选择校区');
    }
    if (VERIFY_TYPES.indexOf(verifyType) < 0) {
      return fail(2001, '凭证类型不支持');
    }
    if (proof.length < 4 || proof.length > 64) {
      return fail(2001, '凭证长度需为 4~64 位');
    }

    const now = db.serverDate();
    const beforeStatus = user.verifyStatus || 'none';

    // 本步直接通过；TODO(M1.5) 改为 pending，由管理员审核后置 approved/rejected
    const patch = {
      campusId: campusId,
      verifyType: verifyType,
      verifyToken: maskProof(proof), // 只存后 4 位，不存明文
      verifyStatus: 'approved',
      verifySubmittedAt: now,
      campusVerified: true,
      greenStar: true,
      updatedAt: now
    };
    await db.collection('users').doc(user._id).update({ data: patch });

    // 审计留痕：认证必须可追溯（失败不阻断认证结果，M1.5 改为事务）
    let auditLogged = true;
    try {
      await db.collection('audit_logs').add({
        data: {
          actorId: openid,
          action: 'authCampus.submit',
          targetType: 'user',
          targetId: user._id,
          before: { verifyStatus: beforeStatus },
          after: { verifyStatus: 'approved', verifyType: verifyType, campusId: campusId },
          result: 'success',
          createdAt: now,
          updatedAt: now,
          deleted: false
        }
      });
    } catch (logErr) {
      auditLogged = false;
      console.warn('[authCampus] audit_logs 写入失败：', (logErr && logErr.errMsg) || logErr);
    }

    const latest = await getMe(openid);
    const data = statusOf(latest || Object.assign({}, user, patch));
    data.auditLogged = auditLogged;
    data.user = safeUser(latest || user);
    return ok(data);
  } catch (err) {
    console.warn('[authCampus] 操作失败：', (err && err.errMsg) || err);
    return fail(4001, '认证失败，请稍后重试');
  }
};
