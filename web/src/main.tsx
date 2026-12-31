import { installWebBridge } from './bridge/index.ts';
import { installResponsiveLayout } from './responsive/controller.ts';
import './responsive/responsive.css';

/**
 * Starts the desktop app's renderer in a browser. It expects `window.zoia`, so
 * the web host's goes in first. `?demo` (dev only) skips it: the renderer's own
 * demo installs fixtures instead, which shows the UI without a server.
 */
const demo = import.meta.env.DEV && new URLSearchParams(location.search).has('demo');
if (!demo) installWebBridge();

installResponsiveLayout();

// The responsive rules are written to win over the renderer's styles by
// specificity, not by coming after them: its CSS is loaded here, last.
await import('@desktop/renderer/main');
