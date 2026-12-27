/**
 * What a browser is called in the list of someone's machines (Settings ›
 * Devices), such as "Safari on iPad". Made from the user agent and nothing
 * else: no address, no version and no identifier, only enough to tell one
 * browser from another when revoking. The server keeps at most 64 characters.
 */
export function deviceNameOf(userAgent: string, maxTouchPoints = 0): string {
  const ua = userAgent;
  // iPadOS Safari reports itself as a Mac; a Mac with a touch screen is an iPad.
  const os = /iPhone|iPod/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1)
      ? 'iPad'
      : /Android/.test(ua)
        ? 'Android'
        : /CrOS/.test(ua)
          ? 'ChromeOS'
          : /Windows/.test(ua)
            ? 'Windows'
            : /Macintosh|Mac OS X/.test(ua)
              ? 'macOS'
              : /Linux|X11/.test(ua)
                ? 'Linux'
                : null;

  // Order matters: Edge and Opera say "Chrome", and Chrome says "Safari".
  const browser = /Edg(e|A|iOS)?\//.test(ua)
    ? 'Edge'
    : /OPR\/|Opera/.test(ua)
      ? 'Opera'
      : /Firefox\/|FxiOS\//.test(ua)
        ? 'Firefox'
        : /Chrome\/|CriOS\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : 'Browser';

  return (os ? `${browser} on ${os}` : browser).slice(0, 64);
}
