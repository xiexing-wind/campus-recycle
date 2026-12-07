/**
 * 格式化工具（依据 TSK-M0-01@v1 第 8 条 / v2.0 第 6 章「金额单位分」约定）
 * 说明：所有金额入参为「分」，展示前转元；不处理业务规则。
 */

/** 分 → 元字符串，固定两位小数 */
function fenToYuan(fen) {
  const n = Number(fen);
  if (!isFinite(n)) {
    return '0.00';
  }
  return (n / 100).toFixed(2);
}

/** 元 → 分整数 */
function yuanToFen(yuan) {
  const n = Number(yuan);
  if (!isFinite(n)) {
    return 0;
  }
  return Math.round(n * 100);
}

/** 金额展示：有效正整数金额输出 ¥12.00，其余（空/0/非法）输出「面议」 */
function formatAmount(fen) {
  if (fen === null || fen === undefined || fen === '') {
    return '面议';
  }
  const n = Number(fen);
  if (!isFinite(n) || n <= 0) {
    return '面议';
  }
  return '¥' + (n / 100).toFixed(2);
}

function pad(n) {
  return n < 10 ? '0' + n : '' + n;
}

function toDate(ts) {
  if (ts instanceof Date) {
    return ts;
  }
  if (typeof ts === 'number') {
    return new Date(ts);
  }
  if (typeof ts === 'string') {
    // 兼容 '2026-01-01 08:00:00'（iOS 不识别 '-' 分隔）与 ISO 字符串
    return new Date(ts.replace(/-/g, '/').replace(/\.\d+Z?$/, ''));
  }
  return null;
}

/** 时间格式化，默认 'YYYY-MM-DD HH:mm' */
function formatTime(ts, pattern) {
  const d = toDate(ts);
  if (!d || isNaN(d.getTime())) {
    return '';
  }
  const fmt = pattern || 'YYYY-MM-DD HH:mm';
  return fmt
    .replace('YYYY', '' + d.getFullYear())
    .replace('MM', pad(d.getMonth() + 1))
    .replace('DD', pad(d.getDate()))
    .replace('HH', pad(d.getHours()))
    .replace('mm', pad(d.getMinutes()))
    .replace('ss', pad(d.getSeconds()));
}

/** 相对时间：刚刚 / N 分钟前 / N 小时前 / N 天前 / 日期 */
function formatRelative(ts) {
  const d = toDate(ts);
  if (!d || isNaN(d.getTime())) {
    return '';
  }
  const diff = Date.now() - d.getTime();
  const min = 60 * 1000;
  const hour = 60 * min;
  const day = 24 * hour;

  if (diff < 0) {
    return formatTime(d, 'YYYY-MM-DD HH:mm');
  }
  if (diff < min) {
    return '刚刚';
  }
  if (diff < hour) {
    return Math.floor(diff / min) + ' 分钟前';
  }
  if (diff < day) {
    return Math.floor(diff / hour) + ' 小时前';
  }
  if (diff < 7 * day) {
    return Math.floor(diff / day) + ' 天前';
  }
  return formatTime(d, 'YYYY-MM-DD');
}

module.exports = {
  fenToYuan,
  yuanToFen,
  formatAmount,
  formatTime,
  formatRelative
};
