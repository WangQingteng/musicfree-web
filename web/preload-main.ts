// Browser replacement for src/preload/main.ts. The original preload realm is
// emulated by ./preload-electron-shim (aliased as `electron` at build time).
import '@infra/globalContext/preload';
import '@infra/appConfig/preload';
import './app-sync-main';
import './fs-util-web';
import '@infra/i18n/preload';
import '@infra/logger/preload';
import './plugin-manager-preload';
import '@infra/requestForwarder/preload';
import '@infra/shortCut/preload';
import '@infra/systemUtil/preload';
import './theme-preload-main';
import '@infra/playlist/preload';
import '@infra/mediaMeta/preload';
import '@infra/downloadManager/preload';
import '@infra/localMusic/preload';
import '@infra/backup/preload';
