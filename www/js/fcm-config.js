// www/js/fcm-config.js — Автоматически переключается в true в GitHub Actions при наличии ANDROID_GOOGLE_SERVICES_JSON
if (typeof window.STOCKEASY_FCM_ENABLED === 'undefined') {
  window.STOCKEASY_FCM_ENABLED = false;
}
