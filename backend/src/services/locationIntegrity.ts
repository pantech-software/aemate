import { haversineDistanceMeters } from './geolocation.js';

// Signs that a punch's location may be faked. A web app cannot prove where a phone is: the position comes from
// the device. So these checks catch the common ways of faking it and either refuse the punch (when the phone
// itself says the position is fake) or mark it for an admin to review (when the sign is strong but not proof).
//
//  MOCK_LOCATION       The Android app read the position natively and Android reported it comes from a mock
//                      location provider (a "fake GPS" app). Proof: the punch is refused.
//  REUSED_COORDINATES  Exactly the same latitude and longitude as an earlier reading by this employee, from more
//                      than 30 minutes before. Real GPS readings jitter in the last digits every time; an
//                      identical point is what a fake-location app replays. Flagged for review.
//  IMPOSSIBLE_TRAVEL   Further from this employee's previous reading than anyone could travel in the time
//                      between them (over 250 km/h and over 2 km). Flagged for review.
//  OFF_OFFICE_NETWORK  The office has its internet address(es) set and the punch came from another one (for
//                      example mobile data). Flagged for review; only when the admin has set the addresses.

export type IntegrityFlag = 'MOCK_LOCATION' | 'REUSED_COORDINATES' | 'IMPOSSIBLE_TRAVEL' | 'OFF_OFFICE_NETWORK';
export type PreviousReading = { latitude?: number | null; longitude?: number | null; timestamp: Date | string };

const REUSE_MIN_AGE_MS = 30 * 60_000; // the phone may hand back the same cached fix for a few seconds
const TRAVEL_WINDOW_MS = 3 * 60 * 60_000;
const MAX_SPEED_KMH = 250;
const MIN_JUMP_METERS = 2_000; // GPS jumps of a few hundred metres happen; ignore those

/** Normalises an IP address so IPv4-mapped IPv6 (::ffff:1.2.3.4) matches 1.2.3.4. */
export const normalizeIp = (ip: string | undefined | null) => String(ip ?? '').trim().toLowerCase().replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/, '');

/** The first 64 bits of an IPv6 address (its network), or null when it is not IPv6. */
function ipv6Network(ip: string): string | null {
  if (!ip.includes(':')) return null;
  const [head, tail = ''] = ip.split('::');
  if (ip.split('::').length > 2) return null;
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = ip.includes('::') ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
  if (groups.length !== 8 || groups.some(group => !/^[0-9a-f]{1,4}$/.test(group))) return null;
  return groups.slice(0, 4).map(group => parseInt(group, 16).toString(16)).join(':');
}

/**
 * Whether a request address belongs to one of the office's addresses. IPv4: the same address (the office
 * router's public address). IPv6: the same /64 network, because each device on the office Wi-Fi gets its own
 * IPv6 address inside the office's network, and the part after the network changes regularly.
 */
export function onOfficeNetwork(ip: string | undefined | null, officeIps: string[]) {
  const address = normalizeIp(ip);
  if (!address) return false;
  const network = ipv6Network(address);
  return officeIps.map(normalizeIp).some(allowed => allowed === address || (network !== null && ipv6Network(allowed) === network));
}

export function assessLocation(input: {
  point: { latitude: number; longitude: number; mocked?: boolean };
  now: Date;
  previous: PreviousReading[];
  ip?: string | null;
  officeIps?: string[] | null;
}): IntegrityFlag[] {
  const flags: IntegrityFlag[] = [];
  const { point, now, previous } = input;
  if (point.mocked === true) flags.push('MOCK_LOCATION');

  const nowMs = now.getTime();
  const readings = previous
    .map(reading => ({ latitude: Number(reading.latitude), longitude: Number(reading.longitude), at: new Date(reading.timestamp).getTime() }))
    .filter(reading => Number.isFinite(reading.latitude) && Number.isFinite(reading.longitude) && Number.isFinite(reading.at) && reading.at <= nowMs);

  if (readings.some(reading => nowMs - reading.at >= REUSE_MIN_AGE_MS && reading.latitude === point.latitude && reading.longitude === point.longitude)) flags.push('REUSED_COORDINATES');

  const latest = readings.filter(reading => nowMs - reading.at <= TRAVEL_WINDOW_MS).sort((a, b) => b.at - a.at)[0];
  if (latest) {
    const meters = haversineDistanceMeters(latest, point);
    const hours = Math.max(nowMs - latest.at, 1000) / 3_600_000;
    if (meters > MIN_JUMP_METERS && meters / 1000 / hours > MAX_SPEED_KMH) flags.push('IMPOSSIBLE_TRAVEL');
  }

  const allowed = (input.officeIps ?? []).map(normalizeIp).filter(Boolean);
  if (allowed.length && !onOfficeNetwork(input.ip, allowed)) flags.push('OFF_OFFICE_NETWORK');
  return flags;
}
