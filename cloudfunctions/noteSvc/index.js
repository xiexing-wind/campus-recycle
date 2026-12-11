// cloudfunctions/noteSvc/index.js
// [M3-1] 物品笔记：save / publish / detail / list / like / relay 已实装；comment 仍为桩。
// 字段严格照 6.2 notes（note_pages / note_relays 为内嵌数组，不建集合）。
// 新增字段 [假设·A 裁定]：likeUsers[]（点赞幂等）、comments[]（占位，本步不写）。
// 接力（F6-05）：只追加长卷、不转移归属；调用者必须是该笔记关联物品已完成订单的买家。

const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const _ = db.command;

const ACTIONS = {
  save: { params: { noteId: 'string', cover: 'object!', text: 'string', images: 'array', itemId: 'string', visibility: 'string' }, todo: 'M3-1 已实装：草稿' },
  publish: { params: { noteId: 'string', cover: 'object!', text: 'string', images: 'array', itemId: 'string', visibility: 'string' }, todo: 'M3-1 已实装：发布（先过 secCheck）' },
  detail: { params: { noteId: 'string!' }, todo: 'M3-1 已实装：详情 + liked + 卖家短名 + canRelay' },
  list: { params: { scope: 'string!', sortType: 'string', campusId: 'string', page: 'number', pageSize: 'number' }, todo: 'M3-1 已实装：广场 / 我的笔记' },
  like: { params: { noteId: 'string!' }, todo: 'M3-1 已实装：点赞幂等' },
  comment: { params: { noteId: 'string!', content: 'string!' }, todo: 'M3-2 留言 UI 与落库' },
  relay: { params: { noteId: 'string!', text: 'string!' }, todo: 'M3-1 已实装：接力长卷（不转移归属）' }
};

const VISIBILITIES = ['private', 'public', 'after_deal'];
const MAX_TEXT = 2000;

const NOTE_DETAIL_FIELDS = [
  '_id', 'ownerId', 'itemId', 'cover', 'pages', 'visibility', 'likeCount',
  'relayCount', 'commentCount', 'relayUsers', 'status', 'createdAt', 'updatedAt'
];

const CARD_FIELDS = ['_id', 'cover', 'likeCount', 'relayCount', 'ownerId', 'createdAt', 'visibility', 'status'];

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
    if (type === 'array' && !Array.isArray(val)) return fail(2001, '参数类型错误：' + key);
    if (type === 'object' && (typeof val !== 'object' || Array.isArray(val))) return fail(2001, '参数类型错误：' + key);
    if (type === 'string' && typeof val !== 'string') return fail(2001, '参数类型错误：' + key);
    if (type === 'number' && typeof val !== 'number') return fail(2001, '参数类型错误：' + key);
  }
  return null;
}

function toIso(value) {
  if (!value) {
    return null;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  return value;
}

async function getNote(noteId) {
  const res = await db.collection('notes').where({ _id: String(noteId) }).limit(1).get();
  return res.data && res.data[0] ? res.data[0] : null;
}

async function getItem(itemId) {
  const res = await db.collection('items').where({ _id: String(itemId) }).limit(1).get();
  return res.data && res.data[0] ? res.data[0] : null;
}

async function getUser(openid) {
  if (!openid) {
    return null;
  }
  const res = await db.collection('users').where({ _openid: String(openid) }).limit(1).get();
  return res.data && res.data[0] ? res.data[0] : null;
}

function shortNameOf(user) {
  if (!user) {
    return '友';
  }
  return String(user.nickName || '微').charAt(0);
}

function isValidImage(value, openid) {
  if (typeof value !== 'string' || !value) {
    return false;
  }
  if (value.indexOf('https://') === 0) {
    return value.length <= 512;
  }
  if (value.indexOf('cloud://') !== 0) {
    return false;
  }
  return !!openid && value.indexOf('/' + openid + '/') >= 0;
}

/** 发布/草稿共用校验与写入；status 由调用方决定 */
async function saveNote(event, openid, status) {
  const cover = event.cover || {};
  const itemName = String(cover.itemName || '').trim();
  if (!itemName || itemName.length > 40) {
    return fail(2001, '物品名需为 1~40 字');
  }
  const oneLiner = String(cover.oneLiner || '').trim();
  if (oneLiner.length > 60) {
    return fail(2001, '一句话不能超过 60 字');
  }
  const startDate = String(cover.startDate || '').trim();
  const endDate = String(cover.endDate || '').trim();

  const text = String(event.text || '').trim();
  if (text.length > MAX_TEXT) {
    return fail(2001, '正文不能超过 ' + MAX_TEXT + ' 字');
  }

  const visibility = String(event.visibility || 'private');
  if (VISIBILITIES.indexOf(visibility) < 0) {
    return fail(2001, '可见范围不合法');
  }

  const images = Array.isArray(event.images) ? event.images : [];
  if (images.length > 9) {
    return fail(2001, '最多 9 张图片');
  }
  const rejected = [];
  for (let i = 0; i < images.length; i += 1) {
    if (!isValidImage(images[i], openid)) {
      rejected.push(images[i]);
    }
  }
  if (rejected.length > 0) {
    return fail(1002, '图片路径不合法或不属于当前用户', { rejected: rejected });
  }

  let itemId = String(event.itemId || '');
  if (itemId) {
    const item = await getItem(itemId);
    if (!item || item.deleted === true) {
      return fail(2002, '绑定的物品不存在');
    }
    if (item.sellerId !== openid) {
      return fail(5001, '只能绑定自己的物品');
    }
  }

  const now = db.serverDate();
  const pages = [
    {
      type: 'cover',
      itemName: itemName,
      oneLiner: oneLiner,
      startDate: startDate,
      endDate: endDate,
      text: '',
      images: [],
      stickers: [],
      dateStamp: startDate || ''
    },
    {
      type: 'meet',
      text: text,
      images: images.slice(0, 9),
      stickers: [],
      dateStamp: ''
    }
  ];

  try {
    if (event.noteId) {
      const exist = await getNote(event.noteId);
      if (!exist || exist.deleted === true) {
        return fail(2002, '笔记不存在');
      }
      if (exist.ownerId !== openid) {
        return fail(1002, '只能编辑自己的笔记');
      }
      await db.collection('notes').doc(event.noteId).update({
        data: {
          cover: { itemName: itemName, oneLiner: oneLiner, startDate: startDate, endDate: endDate },
          pages: pages,
          visibility: visibility,
          itemId: itemId,
          status: status,
          updatedAt: now
        }
      });
      return ok({ noteId: event.noteId, status: status });
    }

    const added = await db.collection('notes').add({
      data: {
        ownerId: openid,
        itemId: itemId,
        cover: { itemName: itemName, oneLiner: oneLiner, startDate: startDate, endDate: endDate },
        pages: pages,
        visibility: visibility,
        relayUsers: [],
        likeCount: 0,
        likeUsers: [],
        commentCount: 0,
        comments: [],
        status: status,
        createdAt: now,
        updatedAt: now,
        deleted: false
      }
    });
    return ok({ noteId: added._id, status: status });
  } catch (err) {
    console.warn('[noteSvc.' + (status === 'draft' ? 'save' : 'publish') + '] 失败：', (err && err.errMsg) || err);
    return fail(4001, '保存失败，请稍后重试');
  }
}

/** 发布前内容安全：云函数调用 secCheck.text；异常降级为本地基础校验 */
async function runSecCheck(text) {
  if (!text) {
    return { pass: true };
  }
  try {
    const res = await cloud.callFunction({
      name: 'secCheck',
      data: { action: 'text', content: text, scene: 'note' }
    });
    const body = (res && res.result) || {};
    if (body.code === 0 && body.data) {
      return body.data;
    }
    return { pass: true, reason: '', mode: 'degraded' };
  } catch (err) {
    // [需核实] secCheck 异常时降级为本地基础校验，不阻断发布
    console.warn('[noteSvc.publish] secCheck 调用失败，降级本地校验：', (err && err.errMsg) || err);
    return { pass: text.length <= MAX_TEXT, reason: '', mode: 'local-fallback' };
  }
}

function cardOf(note, owner) {
  const out = {};
  for (let i = 0; i < CARD_FIELDS.length; i += 1) {
    out[CARD_FIELDS[i]] = note[CARD_FIELDS[i]];
  }
  out.createdAt = toIso(note.createdAt);
  out.relayCount = Array.isArray(note.relayUsers) ? note.relayUsers.length : 0;
  out.firstPage = Array.isArray(note.pages) && note.pages.length > 0 ? note.pages[0] : null;
  out.owner = { shortName: shortNameOf(owner) };
  return out;
}

async function listNotes(event, openid) {
  const scope = event.scope === 'mine' ? 'mine' : 'square';
  const page = Math.max(1, parseInt(event.page, 10) || 1);
  const pageSize = Math.min(20, Math.max(1, parseInt(event.pageSize, 10) || 20));
  const sortType = event.sortType === 'like' ? 'like' : 'latest';

  const where = { deleted: _.neq(true) };
  if (scope === 'mine') {
    if (!openid) {
      return fail(1001, '请先登录');
    }
    where.ownerId = openid;
  } else {
    where.status = 'published';
    where.visibility = _.in(['public', 'after_deal']);
  }

  // notes 无 campusId 字段：按作者校区过滤（[假设·A 裁定]）
  if (event.campusId) {
    const usersRes = await db.collection('users').where({ campusId: String(event.campusId) }).limit(100).get();
    const ids = (usersRes.data || []).map(function (u) { return u._openid; });
    if (ids.length === 0) {
      return { items: [], total: 0, hasMore: false, page: page, pageSize: pageSize };
    }
    where.ownerId = _.in(ids);
  }

  const coll = db.collection('notes');
  let query = coll.where(where);
  query = sortType === 'like' ? query.orderBy('likeCount', 'desc') : query.orderBy('createdAt', 'desc');

  const results = await Promise.all([
    coll.where(where).count(),
    query.skip((page - 1) * pageSize).limit(pageSize).get()
  ]);
  const total = results[0].total;
  const notes = results[1].data || [];

  const ownerIds = [];
  notes.forEach(function (n) {
    if (ownerIds.indexOf(n.ownerId) < 0) {
      ownerIds.push(n.ownerId);
    }
  });
  let userMap = {};
  if (ownerIds.length > 0) {
    const usersRes = await db.collection('users').where({ _openid: _.in(ownerIds) }).limit(100).get();
    (usersRes.data || []).forEach(function (u) {
      userMap[u._openid] = u;
    });
  }

  const items = notes.map(function (n) {
    return cardOf(n, userMap[n.ownerId]);
  });
  return { items: items, total: total, hasMore: page * pageSize < total, page: page, pageSize: pageSize };
}

async function detailNote(event, openid) {
  const note = await getNote(event.noteId);
  if (!note || note.deleted === true) {
    return fail(2002, '笔记不存在');
  }
  if (note.visibility === 'private' && note.ownerId !== openid) {
    return fail(1002, '无权查看该笔记');
  }
  const owner = await getUser(note.ownerId);
  const likeUsers = Array.isArray(note.likeUsers) ? note.likeUsers : [];

  let canRelay = false;
  if (note.itemId && openid) {
    try {
      const orderRes = await db.collection('orders').where({
        itemId: note.itemId,
        buyerId: openid,
        status: 'completed'
      }).limit(1).get();
      canRelay = !!(orderRes.data && orderRes.data.length > 0);
    } catch (err) {
      canRelay = false;
    }
  }

  const data = {};
  for (let i = 0; i < NOTE_DETAIL_FIELDS.length; i += 1) {
    data[NOTE_DETAIL_FIELDS[i]] = note[NOTE_DETAIL_FIELDS[i]];
  }
  data.createdAt = toIso(note.createdAt);
  data.updatedAt = toIso(note.updatedAt);
  data.relayCount = Array.isArray(note.relayUsers) ? note.relayUsers.length : 0;
  data.liked = likeUsers.indexOf(openid) >= 0;
  data.isOwner = note.ownerId === openid;
  data.canRelay = canRelay;
  data.owner = {
    shortName: shortNameOf(owner),
    greenStar: !!(owner && owner.campusVerified)
  };
  return ok(data);
}

async function likeNote(event, openid) {
  const note = await getNote(event.noteId);
  if (!note || note.deleted === true) {
    return fail(2002, '笔记不存在');
  }
  const users = Array.isArray(note.likeUsers) ? note.likeUsers.slice() : [];
  const idx = users.indexOf(openid);
  let liked = false;
  if (idx >= 0) {
    users.splice(idx, 1);
  } else {
    users.push(openid);
    liked = true;
  }
  try {
    await db.collection('notes').doc(note._id).update({
      data: { likeUsers: users, likeCount: users.length, updatedAt: db.serverDate() }
    });
  } catch (err) {
    console.warn('[noteSvc.like] 更新失败：', (err && err.errMsg) || err);
    return fail(4001, '点赞失败，请稍后重试');
  }
  return ok({ liked: liked, likeCount: users.length });
}

async function relayNote(event, openid) {
  const note = await getNote(event.noteId);
  if (!note || note.deleted === true) {
    return fail(2002, '笔记不存在');
  }
  if (!note.itemId) {
    return fail(5001, '该笔记未绑定物品，不能接力');
  }
  const orderRes = await db.collection('orders').where({
    itemId: note.itemId,
    buyerId: openid,
    status: 'completed'
  }).limit(1).get();
  if (!orderRes.data || orderRes.data.length === 0) {
    return fail(5001, '只有该物品已完成订单的买家可以接力');
  }
  const text = String(event.text || '').trim();
  if (!text || text.length > 200) {
    return fail(2001, '接力内容需为 1~200 字');
  }

  const pages = Array.isArray(note.pages) ? note.pages.slice() : [];
  pages.push({
    type: 'relay',
    ownerId: openid,
    text: text,
    images: [],
    stickers: [],
    dateStamp: new Date().toISOString()
  });
  const relayUsers = Array.isArray(note.relayUsers) ? note.relayUsers.slice() : [];
  if (relayUsers.indexOf(openid) < 0) {
    relayUsers.push(openid);
  }

  try {
    // 只追加长卷，不修改 ownerId（F6-05 [假设·A 裁定]）
    await db.collection('notes').doc(note._id).update({
      data: { pages: pages, relayUsers: relayUsers, updatedAt: db.serverDate() }
    });
    await db.collection('items').doc(note.itemId).update({
      data: { relayCount: _.inc(1), updatedAt: db.serverDate() }
    });
  } catch (err) {
    console.warn('[noteSvc.relay] 写入失败：', (err && err.errMsg) || err);
    return fail(4001, '接力失败，请稍后重试');
  }
  return ok({ relayCount: relayUsers.length, totalPages: pages.length });
}

exports.main = async (event) => {
  const action = event && event.action;
  if (!action || !ACTIONS[action]) {
    return fail(2001, '不支持的 action：' + (action || '(空)'));
  }

  const invalid = validate(event, ACTIONS[action].params);
  if (invalid) return invalid;

  const openid = cloud.getWXContext().OPENID || '';

  try {
    if (action === 'list') {
      return ok(await listNotes(event, openid));
    }
    if (action === 'detail') {
      return await detailNote(event, openid);
    }
    if (!openid) {
      return fail(1001, '请先登录');
    }
    if (action === 'save') {
      return await saveNote(event, openid, 'draft');
    }
    if (action === 'publish') {
      const check = await runSecCheck(String(event.text || '') + ' ' + String((event.cover || {}).itemName || ''));
      if (check && check.pass === false) {
        return fail(3001, (check && check.reason) || '内容未通过安全检测');
      }
      return await saveNote(event, openid, 'published');
    }
    if (action === 'like') {
      return await likeNote(event, openid);
    }
    if (action === 'relay') {
      return await relayNote(event, openid);
    }
  } catch (err) {
    console.warn('[noteSvc.' + action + '] 失败：', (err && err.errMsg) || err);
    return fail(4001, '操作失败，请稍后重试');
  }

  // comment：M3-2 留言
  return fail(4001, '[M3 骨架] noteSvc.' + action + ' 未实装（M3-2）');
};
