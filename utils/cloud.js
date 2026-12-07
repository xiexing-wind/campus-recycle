/**
 * 云函数调用统一封装（依据 TSK-M0-01@v1 第 7 条 / v2.0 第 6.5 节返回契约）
 * 契约：云函数返回 { code, data, msg }，code === 0 视为成功，其余统一 toast 并 reject。
 * 说明：仅封装 wx.cloud.callFunction，不引入任何自造 API。
 */

const DEF_MSG = '网络异常，请稍后重试';

function showLoading(title) {
  if (wx.showLoading) {
    wx.showLoading({ title: title || '加载中', mask: true });
  }
}

function hideLoading() {
  if (wx.hideLoading) {
    wx.hideLoading();
  }
}

function toast(msg) {
  if (wx.showToast) {
    wx.showToast({ title: msg || DEF_MSG, icon: 'none', duration: 2000 });
  }
}

/**
 * @param {string} name    云函数名，如 'itemSvc'
 * @param {string} action  操作名，写入 event.action
 * @param {object} [data]  业务参数，合并进 event
 * @param {object} [options]
 * @param {boolean} [options.loading] 是否显示全局 loading，默认 false
 * @param {boolean} [options.retry]   失败是否自动重试一次，默认 false
 * @returns {Promise<{code:number,data:any,msg:string}>}
 */
function callFunction(name, action, data, options) {
  const opt = options || {};
  const useLoading = !!opt.loading;
  const maxAttempts = opt.retry ? 2 : 1;

  return new Promise((resolve, reject) => {
    if (!wx.cloud || !wx.cloud.callFunction) {
      reject({ code: -1, data: null, msg: '当前基础库不支持云开发' });
      return;
    }
    if (useLoading) {
      showLoading(opt.loadingText);
    }

    const settle = (ok, payload) => {
      if (useLoading) {
        hideLoading();
      }
      if (ok) {
        resolve(payload);
      } else {
        if (!opt.silent) {
          toast(payload.msg);
        }
        reject(payload);
      }
    };

    const attempt = (n) => {
      wx.cloud.callFunction({
        name: name,
        data: Object.assign({ action: action }, data || {})
      }).then((res) => {
        const body = (res && res.result) || {};
        if (typeof body.code !== 'number') {
          settle(false, { code: -2, data: null, msg: '云函数返回格式异常' });
          return;
        }
        if (body.code === 0) {
          settle(true, { code: 0, data: body.data, msg: body.msg || 'ok' });
          return;
        }
        if (n + 1 < maxAttempts) {
          attempt(n + 1);
          return;
        }
        settle(false, { code: body.code, data: null, msg: body.msg || DEF_MSG });
      }).catch((err) => {
        if (n + 1 < maxAttempts) {
          attempt(n + 1);
          return;
        }
        settle(false, {
          code: -1,
          data: null,
          msg: (err && err.errMsg) || DEF_MSG
        });
      });
    };

    attempt(0);
  });
}

module.exports = { callFunction };
