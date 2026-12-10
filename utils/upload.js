/**
 * 图片选择 + 压缩 + 上传（M2-2）
 * 发布页 / 归还验货共用，避免复制三份上传逻辑。
 * 路径约定：{pathPrefix}/{selfOpenid}/{timestamp}_{index}.jpg
 * 注意：selfOpenid 仅用于路径命名，鉴权仍由云函数从 OPENID 取。
 */

const MAX_SIZE = 5 * 1024 * 1024;

function getSelfOpenid() {
  const app = getApp();
  const cached = app && app.globalData ? app.globalData.selfOpenid : '';
  if (cached) {
    return cached;
  }
  try {
    return wx.getStorageSync('selfOpenid') || '';
  } catch (e) {
    return '';
  }
}

function toast(title) {
  wx.showToast({ title: title, icon: 'none' });
}

/** 选图：单张 >5MB 直接跳过并提示 */
function chooseImages(count) {
  return new Promise(function (resolve, reject) {
    if (!count || count <= 0) {
      resolve([]);
      return;
    }
    wx.chooseMedia({
      count: count,
      mediaType: ['image'],
      sizeType: ['original'],
      success: function (res) {
        const files = res.tempFiles || [];
        const picked = [];
        for (let i = 0; i < files.length; i += 1) {
          if ((files[i].size || 0) > MAX_SIZE) {
            toast('单张请小于 5MB');
            continue;
          }
          picked.push(files[i]);
        }
        resolve(picked);
      },
      fail: function (err) {
        reject(err || { msg: '取消选择' });
      }
    });
  });
}

/** 压缩：[需核实] 低版本无 compressImage，用 canIUse 兜底为原图 */
function compressImage(src) {
  return new Promise(function (resolve) {
    if (!wx.canIUse || !wx.canIUse('compressImage')) {
      resolve(src);
      return;
    }
    wx.compressImage({
      src: src,
      quality: 80,
      success: function (res) {
        resolve(res.tempFilePath || src);
      },
      fail: function () {
        resolve(src);
      }
    });
  });
}

/**
 * 上传单张
 * @param {object} options { filePath, pathPrefix, index, onProgress }
 * @returns {Promise<{fileID: string, tempFilePath: string}>}
 */
function uploadOne(options) {
  const opt = options || {};
  const pathPrefix = opt.pathPrefix || 'items';
  const index = opt.index || 1;
  const openid = getSelfOpenid();

  return new Promise(function (resolve, reject) {
    if (!openid) {
      reject({ msg: '请先登录后再上传图片' });
      return;
    }
    if (!opt.filePath) {
      reject({ msg: '图片路径为空' });
      return;
    }
    compressImage(opt.filePath).then(function (filePath) {
      const cloudPath = pathPrefix + '/' + openid + '/' + Date.now() + '_' + index + '.jpg';
      const task = wx.cloud.uploadFile({
        cloudPath: cloudPath,
        filePath: filePath
      });
      // [需核实] onProgressUpdate 在低版本基础库可能不存在
      if (task && task.onProgressUpdate && wx.canIUse && wx.canIUse('cloud.uploadFile')) {
        task.onProgressUpdate(function (res) {
          if (typeof opt.onProgress === 'function') {
            opt.onProgress(res.progress || 0);
          }
        });
      }
      task.then(function (res) {
        resolve({ fileID: res.fileID, tempFilePath: opt.filePath });
      }).catch(function (err) {
        reject({ msg: '上传失败，可重试', err: err });
      });
    }).catch(function (err) {
      reject({ msg: '图片压缩失败', err: err });
    });
  });
}

/**
 * 选图 + 逐张上传（单张失败不整批失败）
 * @param {object} options { count, pathPrefix, onProgress(index, percent, status) }
 * @returns {Promise<{ ok: Array, failed: Array }>}
 */
function chooseAndUpload(options) {
  const opt = options || {};
  return chooseImages(opt.count).then(function (files) {
    const results = { ok: [], failed: [] };
    let chain = Promise.resolve();
    files.forEach(function (file, i) {
      chain = chain.then(function () {
        if (typeof opt.onProgress === 'function') {
          opt.onProgress(i, 0, 'uploading');
        }
        return uploadOne({
          filePath: file.tempFilePath,
          pathPrefix: opt.pathPrefix,
          index: i + 1,
          onProgress: function (percent) {
            if (typeof opt.onProgress === 'function') {
              opt.onProgress(i, percent, 'uploading');
            }
          }
        }).then(function (res) {
          results.ok.push(res);
          if (typeof opt.onProgress === 'function') {
            opt.onProgress(i, 100, 'done');
          }
        }).catch(function (err) {
          results.failed.push({ tempFilePath: file.tempFilePath, error: err });
          if (typeof opt.onProgress === 'function') {
            opt.onProgress(i, 0, 'fail');
          }
        });
      });
    });
    return chain.then(function () {
      return results;
    });
  });
}

module.exports = {
  getSelfOpenid: getSelfOpenid,
  chooseImages: chooseImages,
  uploadOne: uploadOne,
  chooseAndUpload: chooseAndUpload
};
