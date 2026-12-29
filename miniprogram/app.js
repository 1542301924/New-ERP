try {
  require('@tencent-ai/workbuddy-analytics').init({ applicationId: '__WORKBUDDY_APPLICATION_ID__' });
} catch (_) {}

const store = require('./utils/store');
const theme = require('./utils/theme');

App({
    globalData: {
        appName: '佳顺进销存小程序',
    },
    onLaunch() {
        store.init();
        theme.setTheme(theme.getTheme());
    },
});
