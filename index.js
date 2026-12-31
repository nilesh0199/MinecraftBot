// CraftBot 24/7 Entrypoint
// Default to Port 3001 on Windows / Android (Termux non-root cannot bind port 80),
// and Port 80 for legacy Linux web service routing when PORT is unset.
const isTermuxOrAndroid =
  process.platform === 'android' ||
  Boolean(process.env.TERMUX_VERSION) ||
  Boolean(process.env.ANDROID_ROOT) ||
  Boolean(process.env.PREFIX && process.env.PREFIX.includes('com.termux'));

if (!process.env.PORT) {
  process.env.PORT = (process.platform === 'win32' || isTermuxOrAndroid) ? '3001' : '80';
}

require('./server/dist/index.js');
