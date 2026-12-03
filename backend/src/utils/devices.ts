import '../setup-playwright-env';
import { devices, type BrowserContextOptions } from 'playwright';
import desktopViewport from '../../../shared/desktop-viewport.json';

const DESKTOP_1080P = 'Desktop Chrome 1080p';
const desktop1080p = { viewport: desktopViewport, deviceScaleFactor: 1 };

export const POPULAR_DEVICES = [
  { label: 'iPhone 15', value: 'iPhone 15' },
  { label: 'iPhone 15 Pro', value: 'iPhone 15 Pro' },
  { label: 'iPhone 15 Pro Max', value: 'iPhone 15 Pro Max' },
  { label: 'iPhone SE', value: 'iPhone SE' },
  { label: 'iPad Pro 11', value: 'iPad Pro 11' },
  { label: 'iPad Mini', value: 'iPad (gen 6)' },
  { label: 'Pixel 7', value: 'Pixel 7' },
  { label: 'Pixel 5', value: 'Pixel 5' },
  { label: 'Samsung Galaxy S23', value: 'Galaxy S9+' },
  { label: 'Samsung Galaxy Tab S4', value: 'Galaxy Tab S4' },
  { label: `Desktop ${desktopViewport.width} × ${desktopViewport.height} (1080p)`, value: DESKTOP_1080P },
  { label: 'Desktop 1280px', value: 'Desktop Chrome' },
  { label: 'Desktop 1920px (HiDPI)', value: 'Desktop Chrome HiDPI' }
] as const;

const CUSTOM_DEVICE_PRESETS: Record<string, BrowserContextOptions> = {
  [DESKTOP_1080P]: desktop1080p,
  'Desktop Chrome': devices['Desktop Chrome'],
  'Desktop Chrome HiDPI': {
    ...devices['Desktop Chrome HiDPI'],
    viewport: desktopViewport,
    screen: desktopViewport
  }
};

export function isCustomDesktopDevice(device: string) {
  return Object.hasOwn(CUSTOM_DEVICE_PRESETS, device);
}

export function isKnownDevice(device: string) {
  return isCustomDesktopDevice(device) || Object.hasOwn(devices, device);
}

export function getAvailableDevices() {
  return POPULAR_DEVICES.filter((device) => isKnownDevice(device.value));
}

export function resolveDeviceConfig(device?: string | null): BrowserContextOptions {
  if (device && isCustomDesktopDevice(device)) {
    return CUSTOM_DEVICE_PRESETS[device];
  }
  if (device && Object.hasOwn(devices, device)) {
    return devices[device];
  }
  return desktop1080p;
}
