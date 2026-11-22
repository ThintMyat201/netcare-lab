/**
 * Shapes of the data the backend returns (see backend/*.py), plus the optional fields that the
 * client-side simulation layer in workflow.ts adds to the same records.
 */

export type Role = 'admin' | 'engineer' | 'assistant';

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role | string;
  active: boolean;
  scope?: string;
  created_at?: string;
  token?: string;
  access_token?: string;
  refresh_token?: string;
}

export interface Asset {
  id: string;
  tag: string;
  name: string;
  kind: 'AP' | 'PC' | string;
  lab_id: string;
  lab_name: string;
  zone_group?: string;
  ip?: string;
  vlan?: number;
  mac?: string;
  model?: string;
  placement?: string;
  ip_assignment?: string;
  archived?: boolean;
  created_at?: string;
  // Access points only
  scenario?: string;
  scenario_at?: string;
  last_seen?: string;
}

/** An access point with its latest metrics, as GET /api/monitoring and the simulated fleet return it. */
export interface AccessPoint extends Asset {
  status?: string;
  clients?: number | null;
  load?: number | null;
  latency?: number | null;
  throughput?: number | null;
  queue_depth?: number | null;
  synthetic_override?: boolean;
  linked_ticket?: Ticket | null;
  updated_at?: string;
  last_updated?: string;
}

export interface TicketEvent {
  actor: string;
  actor_id?: string;
  action: string;
  notes?: string;
  timestamp: string;
}

/** Each status says whose turn it is (backend/core.py → TICKET_NEXT_STEP). */
export type TicketStatus = 'new' | 'assigned' | 'in_progress' | 'resolved' | 'closed';
export type Priority = 'low' | 'medium' | 'high';

export interface Ticket {
  id: string;
  number: string;
  asset_id: string;
  asset_tag: string;
  asset_kind?: string;
  lab_id?: string;
  lab_name: string;
  category: string;
  /** The inspection checks that failed (empty for tickets an administrator or the monitoring logged). */
  failed_checks?: string[];
  title: string;
  description: string;
  status: TicketStatus;
  priority: Priority;
  /** When the fix is due: report time + the priority's service level. */
  due_at?: string;
  assigned_to?: string | null;
  assigned_name?: string | null;
  assigned_at?: string;
  started_at?: string;
  resolved_at?: string;
  closed_at?: string;
  resolution_notes?: string;
  reporter_ids?: string[];
  report_count?: number;
  created_by?: string;
  created_by_name?: string;
  created_at: string;
  updated_at?: string;
  events?: TicketEvent[];
  synthetic?: boolean;
  scenario?: string;
  /** Only on POST /tickets: false when the report was added to the device's open ticket. */
  created?: boolean;
}

export type CheckResult = 'pass' | 'fail';

/** The short ticket reference an inspection keeps when it reported a fault. */
export interface TicketRef {
  id: string;
  number: string;
  status?: TicketStatus;
  /** True when this inspection opened the ticket, false when it was added to the PC's open one. */
  new?: boolean;
}

export interface Checklist {
  id: string;
  request_id: string;
  asset_id: string;
  asset_tag: string;
  lab_id?: string;
  lab_name: string;
  /** The on-duty shift this inspection was done on. */
  shift_id: string;
  checks: Record<string, CheckResult>;
  failed_checks: string[];
  notes: string;
  result: 'passed' | 'failed';
  ticket: TicketRef | null;
  created_by: string;
  created_by_name?: string;
  created_at: string;
  replayed?: boolean;
}

export type ShiftState = 'scheduled' | 'on_duty' | 'completed' | 'missed' | 'cancelled';

export interface Shift {
  id: string;
  assistant_id: string;
  assistant_name: string;
  lab_id: string;
  lab_name: string;
  start: string;
  end: string;
  started_at: string | null;
  completed_at: string | null;
  handover_summary?: string;
  handover_notes?: string;
  cancelled: boolean;
  created_at?: string;
  created_by?: string;
  /** Server-computed (backend/core.py → shift_state, can_start). */
  state: ShiftState;
  can_start: boolean;
  /** On duty past the planned end time: the assistant still has to end it. */
  overdue: boolean;
  /** PCs in the lab, how many were inspected on this shift, how many of those had a fault. */
  workstations: number;
  inspected: number;
  faults: number;
}

/** GET /shifts/{id}/board: the shift's inspection worklist. */
export interface BoardPc {
  id: string;
  tag: string;
  name: string;
  model?: string;
  ip?: string;
  placement?: string;
  lab_id: string;
  lab_name: string;
  inspection: Pick<Checklist, 'id' | 'result' | 'failed_checks' | 'checks' | 'notes' | 'created_at' | 'ticket'> | null;
  open_ticket: Pick<Ticket, 'id' | 'number' | 'status' | 'priority' | 'title' | 'assigned_name'> | null;
}

export interface ShiftBoard {
  shift: Shift;
  pcs: BoardPc[];
}

export interface Alert {
  id: string;
  asset_id: string;
  asset_tag: string;
  lab_id: string;
  lab_name: string;
  status: string;
  severity: 'high' | 'medium' | string;
  title: string;
  detail: string;
  active: boolean;
  created_at: string;
  resolved_at?: string;
  synthetic?: boolean;
}

export interface TrafficPoint {
  timestamp: string;
  clients: number;
  throughput: number;
  load: number | null;
  latency: number | null;
  queue_depth: number | null;
}

export interface FleetStats {
  total: number;
  online: number;
  congested: number;
  offline: number;
  stale: number;
  clients: number;
}

export interface MonitoringSnapshot {
  aps: AccessPoint[];
  history: TrafficPoint[];
  alerts: Alert[];
  synthetic: boolean;
  last_updated: string | null;
  server_time: string;
  stats: FleetStats;
}

export interface AuditEntry {
  id: string;
  actor_id: string;
  actor: string;
  action: string;
  detail: string;
  resource_id?: string | null;
  timestamp: string;
}

export type TicketCounts = Record<TicketStatus, number> & { overdue: number };

export interface Overview {
  tickets: TicketCounts;
  recent_tickets: Ticket[];
  shifts_today: Shift[];
  on_duty: number;
  activity: AuditEntry[];
}

export interface ReportLab {
  id: string;
  name: string;
  pcs: number;
  inspections: number;
  failed: number;
  open_tickets: number;
}

export interface ReportEngineer {
  id: string;
  name: string;
  active: boolean;
  to_do: number;
  resolved: number;
  minutes_to_fix: number | null;
}

export interface Report {
  generated_at: string;
  days: number | null;
  tickets: TicketCounts & { total: number; by_category: Record<string, number>; by_priority: Record<string, number> };
  timing: {
    minutes_to_assign: number | null;
    minutes_to_fix: number | null;
    minutes_to_close: number | null;
    fixed_within_due: number;
    fixed: number;
  };
  inspections: { total: number; passed: number; failed: number };
  shifts: Record<ShiftState, number> & { total: number };
  labs: ReportLab[];
  engineers: ReportEngineer[];
}

export interface Diagnosis {
  asset_id: string;
  asset_tag: string;
  tag: string;
  ip: string;
  status: string;
  packets_sent: number;
  packets_received: number;
  packet_loss_pct: number;
  rtt_min_ms: number | null;
  rtt_avg_ms: number | null;
  rtt_max_ms: number | null;
  poe_draw_watts: number;
  poe_status: string;
  radio_channel: string;
  channel_5ghz: string;
  snr_db: number;
  switch_port: string;
  gateway_hop: string;
  summary: string;
  timestamp: string;
}

/** FastAPI error body: a message, or a list of validation errors. */
export interface ApiErrorBody {
  detail?: string | { msg: string; loc?: (string | number)[] }[];
}
