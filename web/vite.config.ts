import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// Opens the connection to the API server while the page is still loading, so the first data request
// does not also wait for DNS, TCP and TLS set-up.
function preconnectToApi(apiUrl: string | undefined): Plugin {
  return {
    name: 'preconnect-to-api',
    transformIndexHtml() {
      let origin = '';
      try { origin = apiUrl ? new URL(apiUrl).origin : ''; } catch { origin = ''; }
      return origin ? [{ tag: 'link', attrs: { rel: 'preconnect', href: origin, crossorigin: '' }, injectTo: 'head-prepend' }] : [];
    }
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), preconnectToApi(loadEnv(mode, process.cwd(), 'VITE_').VITE_API_URL)],
  server: { host: '0.0.0.0', port: 5173 }
}));
