import type { Entity } from '../types';

const BASE = '/icons/machines';

function propValue(entity: Entity, label: string): string {
  const value = entity.props.find((prop) => prop.label === label)?.value ?? '';
  return value === '—' ? '' : value;
}

const ICONS: [string, string][] = [
  ['linux device', 'linux-device.png'],
  ['windows', 'windows.png'],
  ['mac', 'mac.png'],
  ['android', 'android.png'],
  ['ios device', 'ios-device.png'],
  ['iphone', 'iphone.png'],
  ['ipad', 'ipad.png'],
  ['ubuntu', 'ubuntu.png'],
  ['debian', 'debian.png'],
  ['fedora', 'fedora.png'],
  ['centos', 'centos.png'],
  ['arch', 'arch.png'],
  ['kali', 'kali.png'],
  ['freebsd', 'freebsd.png'],
  ['router', 'router.png'],
  ['printer', 'printer.png'],
  ['camera', 'camera.png'],
];

export function machineIcon(entity: Entity): string {
  const device = propValue(entity, 'Device').toLowerCase();
  const os = propValue(entity, 'OS').toLowerCase();
  const kind =
    device && device !== 'device unknown' && device !== 'unknown' ? device : os;

  if (!kind || kind === 'device unknown' || kind === 'unknown') {
    return `${BASE}/question.png`;
  }
  if (kind === 'gateway') {
    return `${BASE}/router.png`;
  }
  if (kind.includes('android probable')) {
    return `${BASE}/android2.png`;
  }
  for (const [needle, file] of ICONS) {
    if (kind.includes(needle) || needle.includes(kind)) {
      return `${BASE}/${file}`;
    }
  }
  return `${BASE}/question.png`;
}
