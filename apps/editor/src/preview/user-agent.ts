/**
 * A short device name from a browser's user agent, for the device list of "Preview on device"
 * (08 § 8.4: "name from user agent"), e.g. "Chrome on Android (Pixel 8)", "Safari on iPhone",
 * "Chromium on Linux".
 */

function browserOf(ua: string): string {
  if (/\bEdg(?:e|A|iOS)?\//.test(ua)) return 'Edge';
  if (/\bOPR\//.test(ua)) return 'Opera';
  if (/\bSamsungBrowser\//.test(ua)) return 'Samsung Internet';
  if (/\b(?:Firefox|FxiOS)\//.test(ua)) return 'Firefox';
  if (/\bCriOS\//.test(ua)) return 'Chrome';
  if (/\bChromium\//.test(ua)) return 'Chromium';
  if (/\bHeadlessChrome\//.test(ua)) return 'Headless Chrome';
  if (/\bChrome\//.test(ua)) return 'Chrome';
  if (/\bWPE\b|WPEWebKit/i.test(ua)) return 'WPE WebKit';
  if (/\bVersion\/[\d.]+.*Safari\//.test(ua)) return 'Safari';
  if (/AppleWebKit/.test(ua)) return 'WebKit';
  return 'Browser';
}

function platformOf(ua: string): { os: string; model?: string } {
  const android = /\bAndroid [\d.]+;\s*([^;)]+?)(?:\s+Build\/[^;)]*)?\)/.exec(ua);
  if (/\bAndroid\b/.test(ua)) {
    const model = android?.[1]?.trim();
    return model && !/^(K|wv|Linux|U)$/.test(model) ? { os: 'Android', model } : { os: 'Android' };
  }
  if (/\biPhone\b/.test(ua)) return { os: 'iPhone' };
  if (/\biPad\b/.test(ua)) return { os: 'iPad' };
  if (/\bCrOS\b/.test(ua)) return { os: 'ChromeOS' };
  if (/\bWindows\b/.test(ua)) return { os: 'Windows' };
  if (/\bMac OS X\b|\bMacintosh\b/.test(ua)) return { os: 'macOS' };
  if (/\b(?:aarch64|armv\d+l?)\b/.test(ua) && /\bLinux\b/.test(ua)) return { os: 'Linux (ARM)' };
  if (/\bLinux\b|\bX11\b/.test(ua)) return { os: 'Linux' };
  return { os: '' };
}

export function deviceName(userAgent: string): string {
  const ua = userAgent.trim();
  if (ua === '') return 'Unknown device';
  const browser = browserOf(ua);
  const { os, model } = platformOf(ua);
  const name = os ? `${browser} on ${os}` : browser;
  return model ? `${name} (${model})` : name;
}
