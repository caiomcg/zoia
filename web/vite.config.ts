import { createReadStream, readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { sealBundle } from './build/integrity.ts';

/**
 * The web client is the desktop app's renderer in a browser (ADR 0061): it is
 * built from `desktop/src` where it lives, not from a copy, and the desktop
 * app is not touched by it.
 */
const desktop = fileURLToPath(new URL('../desktop/src', import.meta.url));
const { version } = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8'),
) as { version: string };

const devServer = (
  process.env.ZOIA_DEV_SERVER ??
  process.env.ZOIA_SERVER_URL ??
  'http://127.0.0.1:3000'
).replace(/\/+$/, '');

/**
 * The renderer loads a chat's photos and videos from `zoia-media://`, a scheme
 * only the desktop's main process answers (ADR 0036). A browser loads them from
 * the API itself, on its own origin, with the session cookie, Range requests
 * included. The one function that builds that address is rewritten as the
 * renderer is bundled, and the build stops if it has changed shape, so this
 * can never quietly stop applying.
 */
function chatMediaOverWeb(): Plugin {
  const from = '`${CHAT_MEDIA_SCHEME}://file/${chatId}/${mediaId}`';
  return {
    name: 'zoia-chat-media-over-web',
    enforce: 'pre',
    transform(code, id) {
      if (!id.replace(/\\/g, '/').endsWith('/shared/ipc.ts')) return null;
      if (!code.includes(from)) {
        this.error('chatMediaUrl in desktop/src/shared/ipc.ts no longer has the shape web expects');
      }
      return code.replace(from, '`/api/chats/${chatId}/media/${mediaId}`');
    },
  };
}

/**
 * MediaPipe's runtime for the camera's background effects, served beside the
 * page at mediapipe/wasm/ rather than fetched from a CDN, so nothing is loaded
 * from elsewhere (ADR 0062). The desktop does the same (electron.vite.config.ts)
 * but ships only the SIMD build, since Electron's Chromium always has it; a
 * browser may not, so both go, and MediaPipe asks for the one it can run. The
 * model itself is in the renderer's public folder. Copied at build time, not
 * committed: the .wasm is ~9 MB each and must match the installed version.
 */
function mediapipeWasm(): Plugin {
  const dir = fileURLToPath(
    new URL('./node_modules/@mediapipe/tasks-vision/wasm', import.meta.url),
  );
  const files = [
    'vision_wasm_internal.js',
    'vision_wasm_internal.wasm',
    'vision_wasm_nosimd_internal.js',
    'vision_wasm_nosimd_internal.wasm',
  ];
  return {
    name: 'zoia-mediapipe-wasm',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = (req.url?.split('?')[0] ?? '').replace(/^\/app\//, '/');
        const name = path.startsWith('/mediapipe/wasm/')
          ? path.slice('/mediapipe/wasm/'.length)
          : '';
        if (!files.includes(name)) return next();
        res.setHeader(
          'Content-Type',
          name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript',
        );
        createReadStream(join(dir, name)).pipe(res);
      });
    },
    generateBundle() {
      for (const name of files) {
        this.emitFile({
          type: 'asset',
          fileName: `mediapipe/wasm/${name}`,
          source: readFileSync(join(dir, name)),
        });
      }
    },
  };
}

/**
 * What makes the page installable (ADR 0061): the manifest and its icons, in
 * web/pwa/, emitted beside the page. No service worker, on purpose: one would
 * cache the code the page runs, and ADR 0062 wants every load to be the
 * published bytes.
 */
function pwaAssets(): Plugin {
  const dir = fileURLToPath(new URL('./pwa', import.meta.url));
  const files = readdirSync(dir);
  const types: Record<string, string> = {
    '.png': 'image/png',
    '.webmanifest': 'application/manifest+json',
  };
  return {
    name: 'zoia-pwa-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const name = (req.url?.split('?')[0] ?? '').replace(/^\/app\//, '');
        if (!files.includes(name)) return next();
        res.setHeader('Content-Type', types[extname(name)] ?? 'application/octet-stream');
        createReadStream(join(dir, name)).pipe(res);
      });
    },
    generateBundle() {
      for (const name of files) {
        this.emitFile({ type: 'asset', fileName: name, source: readFileSync(join(dir, name)) });
      }
    },
  };
}

/**
 * The last step of a build (ADR 0062): SRI into index.html. After everything
 * else has been written, so what is hashed is what is served.
 */
function sealed(): Plugin {
  let outDir = 'dist';
  return {
    name: 'zoia-seal-bundle',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      outDir = join(config.root, config.build.outDir);
    },
    closeBundle: {
      order: 'post',
      handler() {
        sealBundle(outDir, '/app/');
      },
    },
  };
}

export default defineConfig({
  // Served by the server under /app/ (ADR 0061), on the API's own origin.
  base: '/app/',
  // The renderer's own static files (logo, PCM worklet, the segmentation
  // model), at the same relative URLs the renderer already asks for.
  publicDir: `${desktop}/renderer/public`,
  plugins: [chatMediaOverWeb(), mediapipeWasm(), pwaAssets(), react(), sealed()],
  resolve: {
    alias: { '@desktop': desktop },
    // The renderer's files sit outside this folder, where Vite would look for
    // `react` in desktop/node_modules and find a second copy (or none). Resolving
    // these from here keeps one copy of each, which hooks and LiveKit need.
    dedupe: [
      'react',
      'react-dom',
      'livekit-client',
      '@livekit/track-processors',
      '@sapphi-red/web-noise-suppressor',
    ],
  },
  define: {
    // The page is on the API's own origin, so it has no server address to start
    // with; and index.html must not carry one (ADR 0062).
    __ZOIA_SERVER_URL__: JSON.stringify(''),
    // What Settings › About shows. Not in index.html, which stays identical on every server.
    __WEB_VERSION__: JSON.stringify(version),
  },
  build: {
    outDir: 'dist',
    // Source maps would hand the original source to anyone (ADR 0062).
    sourcemap: false,
  },
  server: {
    host: '127.0.0.1',
    port: 5175,
    strictPort: true,
    // In production the page and the API share an origin, which is what lets the
    // session cookie work with no CORS (ADR 0061). The dev server keeps that:
    // it forwards /api to a Zoia server, so the browser sees one origin.
    // Like the desktop app, it points at the server named by ZOIA_SERVER_URL
    // (production); ZOIA_DEV_SERVER overrides it, e.g. a local server (which
    // needs SECURE_COOKIES=false, since the dev page is plain http).
    proxy: {
      '/api': {
        target: devServer,
        // Caddy serves only its own hostnames (ADR 0035): the Host header must be the server's.
        changeOrigin: true,
      },
    },
  },
});
