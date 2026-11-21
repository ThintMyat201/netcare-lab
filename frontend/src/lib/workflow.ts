import { AccessPoint, Asset } from './types';

/** The parts of an asset that say where it is. */
type Placed = Pick<Asset, 'zone_group' | 'lab_id' | 'lab_name'> | null | undefined;

const SIM_STATE_KEY = 'atlas_monitoring_sim_active_v1';
const AP_OVERRIDES_KEY = 'atlas_ap_overrides_v1';

export function isMonitoringSimActive(): boolean {
  try {
    const raw = sessionStorage.getItem(SIM_STATE_KEY);
    if (raw === null) return true;
    return raw === 'true';
  } catch {
    return true;
  }
}

export function getApOverrides(): Record<string, Partial<AccessPoint>> {
  try {
    const raw = sessionStorage.getItem(AP_OVERRIDES_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function saveApOverride(assetIdOrTag: string, override: Partial<AccessPoint>) {
  try {
    const current = getApOverrides();
    const idKey = String(assetIdOrTag).toLowerCase();
    const upperKey = String(assetIdOrTag).toUpperCase();
    current[idKey] = { ...(current[idKey] || {}), ...override };
    current[upperKey] = { ...(current[upperKey] || {}), ...override };
    sessionStorage.setItem(AP_OVERRIDES_KEY, JSON.stringify(current));
  } catch {
    // ignore
  }
}

export function clearApOverrides() {
  try {
    sessionStorage.removeItem(AP_OVERRIDES_KEY);
  } catch {
    // ignore
  }
}

export function setMonitoringSimActive(active: boolean) {
  try {
    sessionStorage.setItem(SIM_STATE_KEY, String(active));
    clearApOverrides();
    window.dispatchEvent(new CustomEvent('atlas-sim-state', { detail: { active } }));
    window.dispatchEvent(new Event('atlas-workflow-updated'));
  } catch {
    // ignore storage errors
  }
}

export type ZoneGroup = 'labs' | 'academic' | 'common' | 'outdoor';

export const ZONE_GROUP_LABELS: Record<ZoneGroup, string> = {
  labs: 'Computing Labs',
  academic: 'Classrooms & Library',
  common: 'Canteen & Common Areas',
  outdoor: 'Outdoor / Bus Stop',
};

/** Quick zone filter pills used by Hardware Inventory and Device Monitoring. */
export const ZONE_FILTERS: [string, string][] = [
  ['all', 'All Locations'],
  ['labs', 'Computing Labs'],
  ['academic', 'Classrooms & Library'],
  ['common', 'Canteen & Common Areas'],
  ['outdoor', 'Outdoor / Bus Stop'],
];

export interface CampusLocation {
  id: string;
  code: string;
  name: string;
  block: string;
  level: string;
  /** Older names for block and level that GET /api/locations still returns. */
  building?: string;
  floor?: string;
  room: string;
  category: string;
  zone_group?: ZoneGroup;
  vlan_octet?: number;
  short?: string;
  placeholder?: string;
  workstation_count?: number;
  ap_count?: number;
  equipment_count?: number;
}

/** Campus locations (mirrors backend/campus.py). vlan_octet = third octet of the zone's DHCP scope. */
export const CAMPUS_LOCATIONS: CampusLocation[] = [
  {
    id: 'lab-1',
    code: 'B-04-03',
    name: 'Computing Lab A',
    block: 'Block B',
    level: 'Level 4',
    room: 'Room 03',
    category: 'Computing Lab',
    zone_group: 'labs',
    vlan_octet: 1,
    short: 'Lab A',
    placeholder: 'e.g. Lab A · Row 2, Desk 4',
  },
  {
    id: 'lab-2',
    code: 'B-04-04',
    name: 'Computing Lab B',
    block: 'Block B',
    level: 'Level 4',
    room: 'Room 04',
    category: 'Computing Lab',
    zone_group: 'labs',
    vlan_octet: 2,
    short: 'Lab B',
    placeholder: 'e.g. Lab B · Row 1, Desk 3',
  },
  {
    id: 'lab-4',
    code: 'B-04-05',
    name: 'Computing Lab C',
    block: 'Block B',
    level: 'Level 4',
    room: 'Room 05',
    category: 'Computing Lab',
    zone_group: 'labs',
    vlan_octet: 4,
    short: 'Lab C',
    placeholder: 'e.g. Lab C · Row 3, Desk 2',
  },
  {
    id: 'lab-3',
    code: 'Tech Lab 5-02',
    name: 'Cisco & Network Lab (Innovation Lab)',
    block: 'Block E / Tech',
    level: 'Level 5',
    room: 'Room 02',
    category: 'Computing Lab',
    zone_group: 'labs',
    vlan_octet: 3,
    short: 'Innovation Lab',
    placeholder: 'e.g. Innovation Lab · Maker Bench 2',
  },
  {
    id: 'zone-robotic',
    code: 'B-03-Robotic',
    name: 'Robotic & CADCAM Lab',
    block: 'Block B',
    level: 'Level 3',
    room: 'Room 01',
    category: 'Specialty Lab',
    zone_group: 'labs',
    vlan_octet: 5,
    short: 'Robotic Lab',
    placeholder: 'e.g. CADCAM Station 01',
  },
  {
    id: 'zone-classroom-a',
    code: 'A-04-05',
    name: 'Lecture Classroom A-04-05',
    block: 'Block A',
    level: 'Level 4',
    room: 'Room 05',
    category: 'Classroom',
    zone_group: 'academic',
    vlan_octet: 11,
    short: 'Classroom A-04-05',
    placeholder: 'e.g. Classroom A-04-05 · Front Wall Mount',
  },
  {
    id: 'zone-lt1',
    code: 'A-03-AUD7',
    name: 'Auditorium 7 @ Block A Level 3',
    block: 'Block A',
    level: 'Level 3',
    room: 'Room 07',
    category: 'Auditorium',
    zone_group: 'academic',
    vlan_octet: 12,
    short: 'Auditorium 7',
    placeholder: 'e.g. Auditorium 7 · Rear Projection Booth',
  },
  {
    id: 'zone-library',
    code: 'A-01-LIB',
    name: 'Campus Library (L1)',
    block: 'Block A',
    level: 'Level 1',
    room: 'Room 01',
    category: 'Classroom',
    zone_group: 'academic',
    vlan_octet: 13,
    short: 'Library L1',
    placeholder: 'e.g. Library L1 · Quiet Study Zone Ceiling Grid D5',
  },
  {
    id: 'zone-canteen',
    code: 'C-01-CANTEEN',
    name: 'Main Campus Canteen / Atrium',
    block: 'Block C',
    level: 'Level 1',
    room: 'Atrium',
    category: 'Common Area',
    zone_group: 'common',
    vlan_octet: 21,
    short: 'Main Canteen',
    placeholder: 'e.g. Main Canteen · Ceiling Pillar C3 near Cashier',
  },
  {
    id: 'zone-lounge',
    code: 'C-02-LOUNGE',
    name: 'Student Lounge & Atrium',
    block: 'Block C',
    level: 'Level 2',
    room: 'Atrium',
    category: 'Common Area',
    zone_group: 'common',
    vlan_octet: 22,
    short: 'Student Lounge',
    placeholder: 'e.g. Student Lounge · Atrium Mezzanine Railing',
  },
  {
    id: 'zone-busstop',
    code: 'G-01-BUS',
    name: 'Campus Transit & Bus Stop',
    block: 'Outdoor Gate 1',
    level: 'Ground Level',
    room: 'Bay 01',
    category: 'Outdoor / Transit',
    zone_group: 'outdoor',
    vlan_octet: 31,
    short: 'Bus Stop',
    placeholder: 'e.g. Bus Stop · Covered Waiting Bay North',
  },
];

/** Grouped options for the Access Point location selector. */
export const AP_LOCATION_GROUPS: { label: string; zones: ZoneGroup[] }[] = [
  { label: 'Computing Labs & Specialty Labs', zones: ['labs'] },
  { label: 'Academic & Classrooms', zones: ['academic'] },
  { label: 'Campus Common & Outdoor Areas', zones: ['common', 'outdoor'] },
];

export function findLocation(labIdOrName?: string) {
  if (!labIdOrName) return undefined;
  const target = String(labIdOrName).trim();
  if (target === 'zone-classroom-b' || target === 'Classroom Block B (L2)') {
    return CAMPUS_LOCATIONS.find(l => l.id === 'zone-classroom-a') || CAMPUS_LOCATIONS[5];
  }
  return (
    CAMPUS_LOCATIONS.find(
      l =>
        l.id === target ||
        l.name === target ||
        l.code === target ||
        l.short === target ||
        target.includes(l.code) ||
        target.includes(l.name),
    ) || CAMPUS_LOCATIONS.find(l => target.toLowerCase().includes(l.short.toLowerCase()))
  );
}

export function formatLocationWithCode(labIdOrName?: string): string {
  if (!labIdOrName) return '';
  const loc = findLocation(labIdOrName);
  if (!loc) return labIdOrName;
  if (loc.code && labIdOrName.includes(loc.code)) return labIdOrName;
  return `${loc.name} (${loc.code || ''})`;
}

export function formatLocationBadge(labIdOrName?: string): { code: string; name: string; summary: string } {
  const loc = findLocation(labIdOrName);
  if (!loc) return { code: '', name: labIdOrName || 'Campus', summary: '' };
  const summary = [loc.block, loc.level, loc.room].filter(Boolean).join(' · ');
  return { code: loc.code, name: loc.name, summary };
}

export function computeNextDevice(
  kind: 'PC' | 'AP' | string,
  labId: string,
  existingAssets: Pick<Asset, 'tag'>[] = [],
): { tag: string; name: string; model: string; placement: string } {
  const loc = findLocation(labId);
  const locId = loc?.id || labId;
  const locShort = loc?.short || loc?.name || 'Lab';

  let prefix = '';
  if (locId === 'lab-1') {
    prefix = kind === 'PC' ? 'PC-CL-A-' : 'AP-CL-A-';
  } else if (locId === 'lab-2') {
    prefix = kind === 'PC' ? 'PC-CL-B-' : 'AP-CL-B-';
  } else if (locId === 'lab-4') {
    prefix = kind === 'PC' ? 'PC-CL-C-' : 'AP-CL-C-';
  } else if (locId === 'lab-3') {
    prefix = kind === 'PC' ? 'PC-IL-' : 'AP-IL-';
  } else if (locId === 'zone-canteen') {
    prefix = kind === 'PC' ? 'PC-CANTEEN-' : 'AP-CANTEEN-';
  } else if (locId === 'zone-busstop') {
    prefix = kind === 'PC' ? 'PC-BUS-' : 'AP-BUS-';
  } else if (locId === 'zone-classroom-a') {
    prefix = kind === 'PC' ? 'PC-CLASS-A-' : 'AP-CLASS-A04-';
  } else if (locId === 'zone-lt1') {
    prefix = kind === 'PC' ? 'PC-AUD7-' : 'AP-AUD7-';
  } else if (locId === 'zone-library') {
    prefix = kind === 'PC' ? 'PC-LIB-' : 'AP-LIB-';
  } else if (locId === 'zone-robotic') {
    prefix = kind === 'PC' ? 'PC-ROBOTIC-' : 'AP-ROBOTIC-';
  } else if (locId === 'zone-lounge') {
    prefix = kind === 'PC' ? 'PC-LOUNGE-' : 'AP-LOUNGE-';
  } else {
    const cleanCode = (loc?.code || 'RM').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    prefix = `${kind}-${cleanCode}-`;
  }

  const matching = existingAssets.filter(a => (a.tag || '').toUpperCase().startsWith(prefix.toUpperCase()));
  let maxNum = 0;
  matching.forEach(a => {
    const numPart = (a.tag || '').slice(prefix.length);
    const n = parseInt(numPart, 10);
    if (!isNaN(n) && n > maxNum) maxNum = n;
  });

  const nextNum = maxNum + 1;
  const padded = nextNum < 10 ? `0${nextNum}` : String(nextNum);
  const tag = `${prefix}${padded}`;

  const name = kind === 'PC' ? `Workstation ${padded}` : `${loc?.short || loc?.name || 'Campus'} · AP ${padded}`;

  const model =
    kind === 'PC'
      ? 'Dell OptiPlex 7090'
      : loc?.zone_group === 'outdoor'
        ? 'Aruba AP-575 (Outdoor IP67)'
        : 'Aruba AP-515';

  let placement = '';
  if (kind === 'PC') {
    const row = Math.floor((nextNum - 1) / 5) + 1;
    const desk = ((nextNum - 1) % 5) + 1;
    placement = `${locShort} · Row ${row}, Desk ${desk}`;
  } else {
    placement = `${locShort} · Ceiling Mount Grid ${nextNum}`;
  }

  return { tag, name, model, placement };
}

export function computeAutoRoomCode(block: string, level: string, room: string): string {
  const roomClean = room.trim().toUpperCase();
  if (!roomClean) return '';

  let blockPrefix = 'B';
  if (block.includes('Block A')) blockPrefix = 'A';
  else if (block.includes('Block B')) blockPrefix = 'B';
  else if (block.includes('Block C')) blockPrefix = 'C';
  else if (block.includes('Block D')) blockPrefix = 'D';
  else if (block.includes('Block S')) blockPrefix = 'S';
  else if (block.includes('Tech')) blockPrefix = 'Tech Lab';
  else if (block.includes('Outdoor') || block.includes('Gate')) blockPrefix = 'G';

  let levelNum = '01';
  const digitMatch = level.match(/\d+/);
  if (digitMatch) {
    const d = parseInt(digitMatch[0], 10);
    levelNum = d < 10 ? `0${d}` : String(d);
  } else if (level.toLowerCase().includes('ground')) {
    levelNum = '01';
  } else if (level.toLowerCase().includes('rooftop')) {
    levelNum = 'RF';
  }

  if (blockPrefix === 'Tech Lab') {
    const numOnly = parseInt(levelNum, 10) || 5;
    const roomPad = roomClean.length === 1 ? `0${roomClean}` : roomClean;
    return `Tech Lab ${numOnly}-${roomPad}`;
  }

  const roomPadded = /^\d$/.test(roomClean) ? `0${roomClean}` : roomClean;
  return `${blockPrefix}-${levelNum}-${roomPadded}`;
}

export function zoneGroupOf(asset: Placed): ZoneGroup {
  return (
    (asset?.zone_group as ZoneGroup) ||
    findLocation(asset?.lab_id)?.zone_group ||
    findLocation(asset?.lab_name)?.zone_group ||
    'labs'
  );
}

export function matchesZone(asset: Placed, zone: string): boolean {
  return zone === 'all' || zoneGroupOf(asset) === zone;
}

/** VLAN 10 = lab workstations, VLAN 20 = wireless access points. Addresses are DHCP leases. */
export function vlanFor(kind: string): number {
  return kind === 'PC' ? 10 : 20;
}

export function dhcpScopePreview(kind: string, labId: string): string {
  const vlan = vlanFor(kind);
  const octet = findLocation(labId)?.vlan_octet ?? 1;
  return `VLAN ${vlan} · 10.${vlan}.${octet}.x (DHCP)`;
}

export function networkLabel(asset: Pick<Asset, 'vlan' | 'kind' | 'ip'> | null | undefined): {
  vlan: number;
  ip: string;
} {
  return { vlan: asset?.vlan || vlanFor(asset?.kind), ip: asset?.ip || 'Lease pending' };
}

export const SIMULATION_FLEET_APS: AccessPoint[] = [
  // Computing Lab A (6 APs: 3 Online, 1 Congested, 1 Offline, 1 Feed Interrupted)
  {
    id: 'ap-01',
    tag: 'AP-CL-A-01',
    name: 'Computing Lab A · AP 01',
    kind: 'AP',
    lab_id: 'lab-1',
    lab_name: 'Computing Lab A',
    zone_group: 'labs',
    placement: 'Lab A · Ceiling Mount Grid 1',
    ip: '10.20.1.11',
    model: 'Aruba AP-515',
    status: 'online',
    scenario: 'normal',
    clients: 28,
    load: 38,
    latency: 12,
    throughput: 31.4,
  },
  {
    id: 'ap-02',
    tag: 'AP-CL-A-02',
    name: 'Computing Lab A · AP 02',
    kind: 'AP',
    lab_id: 'lab-1',
    lab_name: 'Computing Lab A',
    zone_group: 'labs',
    placement: 'Lab A · Ceiling Mount Grid 2',
    ip: '10.20.1.12',
    model: 'Aruba AP-515',
    status: 'online',
    scenario: 'normal',
    clients: 32,
    load: 44,
    latency: 11,
    throughput: 34.8,
  },
  {
    id: 'ap-03',
    tag: 'AP-CL-A-03',
    name: 'Computing Lab A · AP 03',
    kind: 'AP',
    lab_id: 'lab-1',
    lab_name: 'Computing Lab A',
    zone_group: 'labs',
    placement: 'Lab A · Ceiling Mount Grid 3',
    ip: '10.20.1.13',
    model: 'Aruba AP-515',
    status: 'congested',
    scenario: 'congestion',
    clients: 71,
    load: 87,
    latency: 119,
    throughput: 66.8,
  },
  {
    id: 'ap-04',
    tag: 'AP-CL-A-04',
    name: 'Computing Lab A · AP 04',
    kind: 'AP',
    lab_id: 'lab-1',
    lab_name: 'Computing Lab A',
    zone_group: 'labs',
    placement: 'Lab A · Ceiling Mount Grid 4',
    ip: '10.20.1.14',
    model: 'Aruba AP-515',
    status: 'offline',
    scenario: 'outage',
    clients: 0,
    load: 0,
    latency: null,
    throughput: 0,
  },
  {
    id: 'ap-13',
    tag: 'AP-CL-A-05',
    name: 'Computing Lab A · AP 05',
    kind: 'AP',
    lab_id: 'lab-1',
    lab_name: 'Computing Lab A',
    zone_group: 'labs',
    placement: 'Lab A · Rear Ceiling Grid R2',
    ip: '10.20.1.15',
    model: 'Aruba AP-515',
    status: 'online',
    scenario: 'normal',
    clients: 25,
    load: 35,
    latency: 9,
    throughput: 27.6,
  },
  {
    id: 'ap-14',
    tag: 'AP-CL-A-06',
    name: 'Computing Lab A · AP 06',
    kind: 'AP',
    lab_id: 'lab-1',
    lab_name: 'Computing Lab A',
    zone_group: 'labs',
    placement: 'Lab A · Instructor Podium Ceiling',
    ip: '10.20.1.16',
    model: 'Aruba AP-515',
    status: 'stale',
    scenario: 'feed',
    clients: null,
    load: null,
    latency: null,
    throughput: null,
  },

  // Computing Lab B (5 APs: 2 Online, 1 Congested, 1 Offline, 1 Feed Interrupted)
  {
    id: 'ap-05',
    tag: 'AP-CL-B-01',
    name: 'Computing Lab B · AP 01',
    kind: 'AP',
    lab_id: 'lab-2',
    lab_name: 'Computing Lab B',
    zone_group: 'labs',
    placement: 'Lab B · Ceiling Mount Grid 1',
    ip: '10.20.2.11',
    model: 'Aruba AP-515',
    status: 'online',
    scenario: 'normal',
    clients: 29,
    load: 41,
    latency: 12,
    throughput: 29.5,
  },
  {
    id: 'ap-06',
    tag: 'AP-CL-B-02',
    name: 'Computing Lab B · AP 02',
    kind: 'AP',
    lab_id: 'lab-2',
    lab_name: 'Computing Lab B',
    zone_group: 'labs',
    placement: 'Lab B · Ceiling Mount Grid 2',
    ip: '10.20.2.12',
    model: 'Aruba AP-515',
    status: 'online',
    scenario: 'normal',
    clients: 34,
    load: 48,
    latency: 14,
    throughput: 35.2,
  },
  {
    id: 'ap-07',
    tag: 'AP-CL-B-03',
    name: 'Computing Lab B · AP 03',
    kind: 'AP',
    lab_id: 'lab-2',
    lab_name: 'Computing Lab B',
    zone_group: 'labs',
    placement: 'Lab B · Ceiling Mount Grid 3',
    ip: '10.20.2.13',
    model: 'Aruba AP-515',
    status: 'congested',
    scenario: 'congestion',
    clients: 84,
    load: 92,
    latency: 142,
    throughput: 79.4,
  },
  {
    id: 'ap-08',
    tag: 'AP-CL-B-04',
    name: 'Computing Lab B · AP 04',
    kind: 'AP',
    lab_id: 'lab-2',
    lab_name: 'Computing Lab B',
    zone_group: 'labs',
    placement: 'Lab B · Ceiling Mount Grid 4',
    ip: '10.20.2.14',
    model: 'Aruba AP-515',
    status: 'offline',
    scenario: 'outage',
    clients: 0,
    load: 0,
    latency: null,
    throughput: 0,
  },
  {
    id: 'ap-15',
    tag: 'AP-CL-B-05',
    name: 'Computing Lab B · AP 05',
    kind: 'AP',
    lab_id: 'lab-2',
    lab_name: 'Computing Lab B',
    zone_group: 'labs',
    placement: 'Lab B · Server Rack Corner Wall Mount',
    ip: '10.20.2.15',
    model: 'Aruba AP-515',
    status: 'stale',
    scenario: 'feed',
    clients: null,
    load: null,
    latency: null,
    throughput: null,
  },

  // Computing Lab C (5 APs: 2 Online, 1 Congested, 1 Offline, 1 Feed Interrupted)
  {
    id: 'ap-16',
    tag: 'AP-CL-C-01',
    name: 'Computing Lab C · AP 01',
    kind: 'AP',
    lab_id: 'lab-4',
    lab_name: 'Computing Lab C',
    zone_group: 'labs',
    placement: 'Lab C · Entrance Ceiling Grid A1',
    ip: '10.20.4.11',
    model: 'Aruba AP-515',
    status: 'online',
    scenario: 'normal',
    clients: 26,
    load: 36,
    latency: 10,
    throughput: 28.4,
  },
  {
    id: 'ap-17',
    tag: 'AP-CL-C-02',
    name: 'Computing Lab C · AP 02',
    kind: 'AP',
    lab_id: 'lab-4',
    lab_name: 'Computing Lab C',
    zone_group: 'labs',
    placement: 'Lab C · Centre Ceiling Grid B3',
    ip: '10.20.4.12',
    model: 'Aruba AP-515',
    status: 'online',
    scenario: 'normal',
    clients: 38,
    load: 52,
    latency: 13,
    throughput: 41.0,
  },
  {
    id: 'ap-18',
    tag: 'AP-CL-C-03',
    name: 'Computing Lab C · AP 03',
    kind: 'AP',
    lab_id: 'lab-4',
    lab_name: 'Computing Lab C',
    zone_group: 'labs',
    placement: 'Lab C · Window Side Ceiling Grid C2',
    ip: '10.20.4.13',
    model: 'Aruba AP-515',
    status: 'congested',
    scenario: 'congestion',
    clients: 88,
    load: 94,
    latency: 156,
    throughput: 82.5,
  },
  {
    id: 'ap-19',
    tag: 'AP-CL-C-04',
    name: 'Computing Lab C · AP 04',
    kind: 'AP',
    lab_id: 'lab-4',
    lab_name: 'Computing Lab C',
    zone_group: 'labs',
    placement: 'Lab C · Rear Ceiling Grid D4',
    ip: '10.20.4.14',
    model: 'Aruba AP-515',
    status: 'offline',
    scenario: 'outage',
    clients: 0,
    load: 0,
    latency: null,
    throughput: 0,
  },
  {
    id: 'ap-20',
    tag: 'AP-CL-C-05',
    name: 'Computing Lab C · AP 05',
    kind: 'AP',
    lab_id: 'lab-4',
    lab_name: 'Computing Lab C',
    zone_group: 'labs',
    placement: 'Lab C · Project Room Wall Mount',
    ip: '10.20.4.15',
    model: 'Aruba AP-515',
    status: 'stale',
    scenario: 'feed',
    clients: null,
    load: null,
    latency: null,
    throughput: null,
  },

  // Innovation Lab (5 APs: 2 Online, 2 Congested, 1 Offline)
  {
    id: 'ap-09',
    tag: 'AP-IL-01',
    name: 'Innovation Lab · AP 01',
    kind: 'AP',
    lab_id: 'lab-3',
    lab_name: 'Innovation Lab',
    zone_group: 'labs',
    placement: 'Innovation Lab · Ceiling Mount Grid 1',
    ip: '10.20.3.11',
    model: 'Aruba AP-515',
    status: 'online',
    scenario: 'normal',
    clients: 44,
    load: 56,
    latency: 12,
    throughput: 51.8,
  },
  {
    id: 'ap-10',
    tag: 'AP-IL-02',
    name: 'Innovation Lab · AP 02',
    kind: 'AP',
    lab_id: 'lab-3',
    lab_name: 'Innovation Lab',
    zone_group: 'labs',
    placement: 'Innovation Lab · Ceiling Mount Grid 2',
    ip: '10.20.3.12',
    model: 'Aruba AP-515',
    status: 'congested',
    scenario: 'congestion',
    clients: 76,
    load: 89,
    latency: 128,
    throughput: 71.2,
  },
  {
    id: 'ap-11',
    tag: 'AP-IL-03',
    name: 'Innovation Lab · AP 03',
    kind: 'AP',
    lab_id: 'lab-3',
    lab_name: 'Innovation Lab',
    zone_group: 'labs',
    placement: 'Innovation Lab · Ceiling Mount Grid 3',
    ip: '10.20.3.13',
    model: 'Aruba AP-515',
    status: 'online',
    scenario: 'normal',
    clients: 39,
    load: 49,
    latency: 11,
    throughput: 45.6,
  },
  {
    id: 'ap-12',
    tag: 'AP-IL-04',
    name: 'Innovation Lab · AP 04',
    kind: 'AP',
    lab_id: 'lab-3',
    lab_name: 'Innovation Lab',
    zone_group: 'labs',
    placement: 'Innovation Lab · Ceiling Mount Grid 4',
    ip: '10.20.3.14',
    model: 'Aruba AP-515',
    status: 'congested',
    scenario: 'congestion',
    clients: 69,
    load: 86,
    latency: 115,
    throughput: 64.9,
  },
  {
    id: 'ap-21',
    tag: 'AP-IL-05',
    name: 'Innovation Lab · AP 05',
    kind: 'AP',
    lab_id: 'lab-3',
    lab_name: 'Innovation Lab',
    zone_group: 'labs',
    placement: 'Innovation Lab · Maker Bench Ceiling',
    ip: '10.20.3.15',
    model: 'Aruba AP-515',
    status: 'offline',
    scenario: 'outage',
    clients: 0,
    load: 0,
    latency: null,
    throughput: 0,
  },

  // Campus-wide coverage beyond the labs (7 APs · healthy in every demo state)
  {
    id: 'ap-22',
    tag: 'AP-CLASS-B2',
    name: 'Classroom Block B · AP B2',
    kind: 'AP',
    lab_id: 'zone-classroom-a',
    lab_name: 'Lecture Classroom A-04-05',
    zone_group: 'academic',
    placement: 'Classroom A-04-05 · Front Wall Mount above Whiteboard',
    ip: '10.20.11.11',
    model: 'Aruba AP-515',
    status: 'online',
    scenario: 'normal',
    clients: 36,
    load: 41,
    latency: 11,
    throughput: 29.8,
  },
  {
    id: 'ap-23',
    tag: 'AP-LT1-01',
    name: 'Auditorium 7 @ Block A · AP 01',
    kind: 'AP',
    lab_id: 'zone-lt1',
    lab_name: 'Auditorium 7 @ Block A Level 3',
    zone_group: 'academic',
    placement: 'Auditorium 7 · Rear Projection Booth',
    ip: '10.20.12.11',
    model: 'Aruba AP-535',
    status: 'online',
    scenario: 'normal',
    clients: 54,
    load: 52,
    latency: 13,
    throughput: 38.6,
  },
  {
    id: 'ap-24',
    tag: 'AP-LIB-01',
    name: 'Campus Library L1 · AP 01',
    kind: 'AP',
    lab_id: 'zone-library',
    lab_name: 'Campus Library (L1)',
    zone_group: 'academic',
    placement: 'Library L1 · Quiet Study Zone Ceiling Grid D5',
    ip: '10.20.13.11',
    model: 'Aruba AP-515',
    status: 'online',
    scenario: 'normal',
    clients: 40,
    load: 39,
    latency: 10,
    throughput: 35.1,
  },
  {
    id: 'ap-25',
    tag: 'AP-CANTEEN-01',
    name: 'Campus Canteen · AP 01',
    kind: 'AP',
    lab_id: 'zone-canteen',
    lab_name: 'Main Campus Canteen / Atrium',
    zone_group: 'common',
    placement: 'Main Canteen · Ceiling Pillar C3 near Cashier',
    ip: '10.20.21.11',
    model: 'Aruba AP-535',
    status: 'online',
    scenario: 'normal',
    clients: 52,
    load: 57,
    latency: 14,
    throughput: 31.2,
  },
  {
    id: 'ap-26',
    tag: 'AP-CANTEEN-02',
    name: 'Campus Canteen · AP 02',
    kind: 'AP',
    lab_id: 'zone-canteen',
    lab_name: 'Main Campus Canteen / Atrium',
    zone_group: 'common',
    placement: 'Food Court Seating · East Wall near Drinks Stall',
    ip: '10.20.21.12',
    model: 'Aruba AP-535',
    status: 'online',
    scenario: 'normal',
    clients: 47,
    load: 53,
    latency: 13,
    throughput: 28.4,
  },
  {
    id: 'ap-27',
    tag: 'AP-LOUNGE-01',
    name: 'Student Lounge & Atrium · AP 01',
    kind: 'AP',
    lab_id: 'zone-lounge',
    lab_name: 'Student Lounge & Atrium',
    zone_group: 'common',
    placement: 'Student Lounge · Atrium Mezzanine Railing',
    ip: '10.20.22.11',
    model: 'Aruba AP-515',
    status: 'online',
    scenario: 'normal',
    clients: 30,
    load: 34,
    latency: 11,
    throughput: 22.5,
  },
  {
    id: 'ap-28',
    tag: 'AP-BUS-01',
    name: 'School Bus Stop · Outdoor AP 01',
    kind: 'AP',
    lab_id: 'zone-busstop',
    lab_name: 'Campus Transit & Bus Stop',
    zone_group: 'outdoor',
    placement: 'Bus Stop · Covered Waiting Bay North (Pole Mount)',
    ip: '10.20.31.11',
    model: 'Aruba AP-575 (Outdoor IP67)',
    status: 'online',
    scenario: 'normal',
    clients: 16,
    load: 24,
    latency: 15,
    throughput: 8.8,
  },
];

export function getSharedFleetAps(): AccessPoint[] {
  const isSim = isMonitoringSimActive();
  const overrides = getApOverrides();
  const nowIso = new Date().toISOString();

  if (!isSim) {
    // Healthy baseline: all 28 APs online
    return SIMULATION_FLEET_APS.map(ap => {
      const idKey = String(ap.id).toLowerCase();
      const tagKey = String(ap.tag).toUpperCase();
      const override = overrides[idKey] || overrides[tagKey] || {};
      return {
        ...ap,
        last_seen: ap.last_seen || override.last_seen || nowIso,
        status: 'online',
        scenario: 'normal',
        clients: 28 + ((parseInt(ap.id.replace(/\D/g, '') || '1', 10) * 3) % 15),
        load: 34 + ((parseInt(ap.id.replace(/\D/g, '') || '1', 10) * 5) % 20),
        latency: 11 + (parseInt(ap.id.replace(/\D/g, '') || '1', 10) % 4),
        throughput: 32.5,
        ...override,
      };
    }).sort((a, b) => (a.tag || '').localeCompare(b.tag || ''));
  }

  return SIMULATION_FLEET_APS.map(ap => {
    const idKey = String(ap.id).toLowerCase();
    const tagKey = String(ap.tag).toUpperCase();
    const override = overrides[idKey] || overrides[tagKey];
    if (override) {
      return {
        ...ap,
        last_seen: ap.last_seen || override.last_seen || nowIso,
        ...override,
      };
    }
    return {
      ...ap,
      last_seen: ap.last_seen || nowIso,
    };
  }).sort((a, b) => (a.tag || '').localeCompare(b.tag || ''));
}

export function restoreDevice(assetIdOrTag: string) {
  if (!assetIdOrTag) return;
  const raw = String(assetIdOrTag).trim();
  const lower = raw.toLowerCase();
  const upper = raw.toUpperCase();

  // 1. If it's an Access Point (AP-*)
  if (lower.startsWith('ap-') || lower.startsWith('ap_') || upper.startsWith('AP-') || lower.includes('ap')) {
    saveApOverride(raw, {
      status: 'online',
      scenario: 'normal',
      load: 36,
      clients: 26,
      latency: 11,
      throughput: 30.5,
    });
  }

  // Notify all components of state changes
  window.dispatchEvent(new CustomEvent('atlas-sim-state', { detail: { active: isMonitoringSimActive() } }));
  window.dispatchEvent(new Event('atlas-workflow-updated'));
}
