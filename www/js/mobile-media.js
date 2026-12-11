// www/js/mobile-media.js — Клиентское сжатие фотографий перед отправкой с телефона

(function() {
  'use strict';

  var DEFAULT_MAX_SIDE = 1600;
  var DEFAULT_MIN_BYTES = 300 * 1024; // 300 КБ — мелкие картинки не пережимаем
  var DEFAULT_QUALITY = 0.82;

  function shouldCompressImage(file, minBytes) {
    if (!file) return false;
    var limit = (typeof minBytes === 'number' && minBytes >= 0) ? minBytes : DEFAULT_MIN_BYTES;
    var mime = String(file.type || '').toLowerCase();
    var name = String(file.name || '').toLowerCase();
    var isImgMime = mime.indexOf('image/') === 0 && mime !== 'image/svg+xml' && mime !== 'image/gif';
    var isImgExt = /\.(jpe?g|png|webp|heic|heif)$/i.test(name);
    if (!isImgMime && !isImgExt) return false;
    var size = Number(file.size) || 0;
    return size > limit;
  }

  function calcTargetDimensions(width, height, maxSide) {
    var w = Number(width) || 0;
    var h = Number(height) || 0;
    var limit = (typeof maxSide === 'number' && maxSide > 0) ? maxSide : DEFAULT_MAX_SIDE;
    if (w <= 0 || h <= 0) return { width: 0, height: 0, scaled: false };
    var longest = Math.max(w, h);
    if (longest <= limit) return { width: w, height: h, scaled: false };
    var ratio = limit / longest;
    return {
      width: Math.max(1, Math.round(w * ratio)),
      height: Math.max(1, Math.round(h * ratio)),
      scaled: true
    };
  }

  function renameAsJpeg(name) {
    var base = String(name || 'photo.jpg').replace(/\.[^.]+$/, '');
    return (base || 'photo') + '.jpg';
  }

  function compressImageFile(file, opts) {
    opts = opts || {};
    var maxSide = opts.maxSide || DEFAULT_MAX_SIDE;
    var quality = (typeof opts.quality === 'number') ? opts.quality : DEFAULT_QUALITY;
    var minBytes = (typeof opts.minBytes === 'number') ? opts.minBytes : DEFAULT_MIN_BYTES;

    if (!shouldCompressImage(file, minBytes)) {
      return Promise.resolve(file);
    }
    if (typeof document === 'undefined' || typeof Image === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      return Promise.resolve(file);
    }

    return new Promise(function(resolve) {
      var objUrl = null;
      try {
        objUrl = URL.createObjectURL(file);
      } catch (e) {
        return resolve(file);
      }

      var img = new Image();
      img.onload = function() {
        try {
          URL.revokeObjectURL(objUrl);
          var dims = calcTargetDimensions(img.naturalWidth || img.width, img.naturalHeight || img.height, maxSide);
          if (!dims.width || !dims.height) return resolve(file);

          var canvas = document.createElement('canvas');
          canvas.width = dims.width;
          canvas.height = dims.height;
          var ctx = canvas.getContext('2d');
          if (!ctx || typeof canvas.toBlob !== 'function') return resolve(file);

          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, dims.width, dims.height);
          ctx.drawImage(img, 0, 0, dims.width, dims.height);

          canvas.toBlob(function(blob) {
            if (!blob || (file.size && blob.size >= file.size)) {
              return resolve(file);
            }
            var outName = renameAsJpeg(file.name);
            try {
              var compressed = new File([blob], outName, {
                type: 'image/jpeg',
                lastModified: file.lastModified || Date.now()
              });
              resolve(compressed);
            } catch (errFile) {
              blob.name = outName;
              resolve(blob);
            }
          }, 'image/jpeg', quality);
        } catch (errCanvas) {
          resolve(file);
        }
      };
      img.onerror = function() {
        try { URL.revokeObjectURL(objUrl); } catch (e) {}
        resolve(file);
      };
      img.src = objUrl;
    });
  }

  function compressImageFiles(files, opts) {
    var list = files ? Array.prototype.slice.call(files) : [];
    if (!list.length) return Promise.resolve([]);
    return Promise.all(list.map(function(f) {
      return compressImageFile(f, opts);
    }));
  }

  window.StockeasyMedia = {
    shouldCompressImage: shouldCompressImage,
    calcTargetDimensions: calcTargetDimensions,
    compressImageFile: compressImageFile,
    compressImageFiles: compressImageFiles
  };
})();
