import { ReactNode, useState, useEffect, useRef, useMemo } from 'react';
import { NavLink, useLocation, useNavigate, Link } from 'react-router-dom';
import {
  LayoutDashboard,
  Radio,
  Tickets,
  ClipboardCheck,
  CalendarDays,
  Server,
  Users,
  ScrollText,
  ChartNoAxesCombined,
  ChevronRight,
  Bell,
  Menu,
  FlaskConical,
  Sun,
  Moon,
  ArrowUpRight,
  X,
  Search,
  Activity,
  Power,
  CheckCircle2,
  RotateCcw,
  MapPin,
  UserCog,
  type LucideIcon,
} from 'lucide-react';
import { Button, Logo, Modal } from './shared';
import { UserProfileModal } from './UserProfileModal';
import { useAuth } from '../context';
import { api, roleLabel } from '../lib/api';
import { Overview, Shift } from '../lib/types';
import logoNewApu from '../assets/logo_new_apu.jpg';
import { isMonitoringSimActive, setMonitoringSimActive, getSharedFleetAps } from '../lib/workflow';
import { shiftWhen } from '../lib/flow';

const QUICK_JUMP_ITEMS = [
  {
    label: 'AP-CL-B-03 · Computing Lab B (10.20.2.13)',
    type: 'Access Point',
    to: '/monitoring?ap=ap-07',
    roles: ['admin', 'engineer'],
  },
  {
    label: 'AP-CL-A-01 · Computing Lab A (10.20.1.11)',
    type: 'Access Point',
    to: '/monitoring?ap=ap-01',
    roles: ['admin', 'engineer'],
  },
  {
    label: 'AP-IL-C-01 · Innovation Lab (10.20.3.11)',
    type: 'Access Point',
    to: '/monitoring?ap=ap-09',
    roles: ['admin', 'engineer'],
  },
  {
    label: 'Equipment Checklist · PC Inspections',
    type: 'Operations',
    to: '/checklists',
    roles: ['admin', 'assistant'],
  },
  { label: 'Incident Tickets', type: 'Operations', to: '/tickets', roles: ['admin', 'engineer'] },
  { label: 'New fault reports to assign', type: 'Operations', to: '/tickets?tab=new', roles: ['admin'] },
  { label: 'Fixes to verify', type: 'Operations', to: '/tickets?tab=resolved', roles: ['admin'] },
  { label: 'Campus Locations & Room Codes', type: 'Administration', to: '/locations', roles: ['admin'] },
  { label: 'Shift Schedule', type: 'Operations', to: '/shifts', roles: ['admin', 'assistant'] },
  { label: 'Operational SLA Reports & CSV Export', type: 'Administration', to: '/reports', roles: ['admin'] },
];

type NavItem = [path: string, label: string, icon: LucideIcon];
type NavGroup = { label: string; items: NavItem[] };

const getNavigation = (role: string): NavGroup[] => {
  if (role === 'assistant') {
    return [
      {
        label: 'OPERATIONS',
        items: [
          ['/shifts', 'My Shifts', CalendarDays],
          ['/checklists', 'Equipment Checklist', ClipboardCheck],
          ['/', 'My Activity', ScrollText],
        ],
      },
    ];
  }
  if (role === 'engineer') {
    return [
      {
        label: 'OPERATIONS',
        items: [
          ['/', 'Dashboard', LayoutDashboard],
          ['/tickets', 'My Tickets', Tickets],
          ['/monitoring', 'Network Monitoring', Radio],
        ],
      },
    ];
  }
  return [
    {
      label: 'OPERATIONS',
      items: [
        ['/', 'Dashboard', LayoutDashboard],
        ['/shifts', 'Shift Schedule', CalendarDays],
        ['/checklists', 'Equipment Checklist', ClipboardCheck],
        ['/tickets', 'Incident Tickets', Tickets],
        ['/monitoring', 'Network Monitoring', Radio],
      ],
    },
    {
      label: 'ADMINISTRATION',
      items: [
        ['/assets', 'Hardware Inventory', Server],
        ['/locations', 'Campus Locations', MapPin],
        ['/users', 'Team & Access', Users],
        ['/reports', 'Operational Reports', ChartNoAxesCombined],
        ['/audit', 'Activity Log', ScrollText],
      ],
    },
  ];
};

export const Layout = ({ children }: { children: ReactNode }) => {
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [mobile, setMobile] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState('');
  const [light, setLight] = useState(false);
  const [simAnomalyActive, setSimAnomalyActive] = useState(() => isMonitoringSimActive());
  const [bellOpen, setBellOpen] = useState(false);
  const [version, setVersion] = useState(0);
  const bellRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onWorkflowUpdate = () => setVersion(v => v + 1);
    window.addEventListener('atlas-workflow-updated', onWorkflowUpdate);
    return () => window.removeEventListener('atlas-workflow-updated', onWorkflowUpdate);
  }, []);

  const isAssistant = user?.role === 'assistant';
  const isAdmin = user?.role === 'admin';
  // The bell follows the real workflow: refreshed whenever a workflow action happens, and once a minute.
  const [myShifts, setMyShifts] = useState<Shift[] | null>(null);
  const [queue, setQueue] = useState<Overview['tickets'] | null>(null);
  useEffect(() => {
    let live = true;
    const load = () =>
      isAssistant
        ? api
            .get<Shift[]>('/shifts')
            .then(r => live && setMyShifts(r.data))
            .catch(() => undefined)
        : api
            .get<Overview>('/overview')
            .then(r => live && setQueue(r.data.tickets))
            .catch(() => undefined);
    load();
    const timer = window.setInterval(load, 60000);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [isAssistant, version]);

  // Assistants: a shift that is ready to start, or one still running past its end time.
  const shiftAlerts = useMemo(
    () => (myShifts || []).filter(s => s.can_start || (s.state === 'on_duty' && s.overdue)),
    [myShifts],
  );
  // Administrators: reports to assign and fixes to verify. Engineers: tickets assigned to them, not started.
  const todo = queue
    ? isAdmin
      ? [
          { count: queue.new, label: 'new fault report(s) to assign', to: '/tickets?tab=new' },
          { count: queue.resolved, label: 'fix(es) to verify', to: '/tickets?tab=resolved' },
          { count: queue.overdue, label: 'ticket(s) past their due time', to: '/tickets?tab=open' },
        ]
      : [
          { count: queue.assigned, label: 'ticket(s) assigned to you to start', to: '/tickets?tab=todo' },
          { count: queue.overdue, label: 'ticket(s) past their due time', to: '/tickets?tab=todo' },
        ]
    : [];
  const todoCount = todo.reduce((n, t) => n + (t.label.includes('due time') ? 0 : t.count), 0);

  const liveFleetAps = useMemo(() => {
    return getSharedFleetAps();
  }, [version, simAnomalyActive]); // eslint-disable-line react-hooks/exhaustive-deps

  const activeApAnomalies = useMemo(() => {
    return liveFleetAps.filter(a => a.status !== 'online');
  }, [liveFleetAps]);

  const hasAlertActive = isAssistant ? shiftAlerts.length > 0 : todoCount > 0 || activeApAnomalies.length > 0;
  const shouldShake = !isAssistant && activeApAnomalies.length > 0;

  useEffect(() => {
    if (!bellOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (bellRef.current && !bellRef.current.contains(e.target as Node)) {
        setBellOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setBellOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [bellOpen]);

  useEffect(() => {
    const onSimState = (event: Event) => {
      const e = event as CustomEvent<{ active?: boolean }>;
      if (typeof e?.detail?.active === 'boolean') {
        setSimAnomalyActive(e.detail.active);
      } else {
        setSimAnomalyActive(isMonitoringSimActive());
      }
    };
    window.addEventListener('atlas-sim-state', onSimState);
    return () => window.removeEventListener('atlas-sim-state', onSimState);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen(v => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const links = getNavigation(user.role);
  const activeGroup = links.find(g => g.items.some(x => x[0] === location.pathname));
  const sectionLabel =
    activeGroup?.label === 'ADMINISTRATION' ||
    ['/assets', '/inventory', '/locations', '/users', '/reports', '/audit'].includes(location.pathname)
      ? 'Administration'
      : 'Operations';
  const current = String(
    links.flatMap(g => g.items).find(x => x[0] === location.pathname)?.[1] ||
      (location.pathname === '/alerts' ? 'System Alerts' : 'Dashboard'),
  );

  const quickItems = QUICK_JUMP_ITEMS.filter(
    item =>
      item.roles.includes(user.role) && (item.label + ' ' + item.type).toLowerCase().includes(cmdQuery.toLowerCase()),
  );

  useEffect(() => {
    document.documentElement.classList.toggle('dark', !light);
    document.documentElement.classList.toggle('light-theme', light);
  }, [light]);

  return (
    <div className={`app-shell ${light ? 'light-theme' : 'dark'}`}>
      <aside className={`sidebar ${mobile ? 'is-open' : ''} h-screen h-[100dvh] flex flex-col`}>
        <div className="sidebar-header shrink-0">
          <Link to="/" data-testid="brand-home">
            <Logo />
          </Link>
          <button className="mobile-close icon-button" data-testid="close-navigation" onClick={() => setMobile(false)}>
            <X size={18} />
          </button>
          <div className="workspace-switch flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-lg overflow-hidden bg-white dark:bg-slate-800 flex items-center justify-center border border-slate-200 dark:border-slate-700/80 p-1 shrink-0">
              <img src={logoNewApu} alt="APU University Logo" className="w-full h-full object-contain" />
            </div>
            <div className="min-w-0 flex-1">
              <strong className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate block leading-tight">
                APU University
              </strong>
              <span className="text-xs text-slate-500 dark:text-slate-400 font-medium truncate block mt-0.5 leading-tight">
                Main Campus
              </span>
            </div>
            <span className="campus-dot shrink-0" />
          </div>
        </div>
        <nav className="sidebar-nav flex-1 min-h-0 overflow-y-auto">
          {links.map(
            group =>
              group.items.length > 0 && (
                <div className="nav-group" key={group.label}>
                  <p>{group.label}</p>
                  {group.items.map(([path, label, Icon]) => (
                    <NavLink
                      end={path === '/'}
                      to={path}
                      key={path}
                      data-testid={`nav-${path === '/' ? 'overview' : path.slice(1)}`}
                      onClick={() => setMobile(false)}
                      className={({ isActive }) => (isActive ? 'nav-item active' : 'nav-item')}
                    >
                      <Icon size={18} />
                      <span>{label}</span>
                      {path === '/monitoring' && <span className="nav-live" data-testid="nav-monitoring-live-dot" />}
                    </NavLink>
                  ))}
                </div>
              ),
          )}
        </nav>
        <div className="sidebar-bottom shrink-0 mt-auto pb-safe">
          <div className="environment" data-testid="sidebar-heartbeat-badge">
            <FlaskConical size={18} />
            <div>
              <strong>Live Heartbeat Active</strong>
              <span>Auto-Telemetry & SLA Loop</span>
            </div>
            <span className="environment-dot" data-testid="sidebar-heartbeat-dot" />
          </div>
          <button
            className="user-profile"
            data-testid="open-account"
            type="button"
            onClick={() => setProfileModalOpen(true)}
          >
            <span className="avatar">
              {user.name
                .split(' ')
                .map((s: string) => s[0])
                .slice(0, 2)
                .join('')}
            </span>
            <span>
              <strong>{user.name}</strong>
              <small>{roleLabel(user.role)}</small>
            </span>
            <UserCog size={15} />
          </button>
        </div>
      </aside>
      {mobile && <div className="nav-scrim" onClick={() => setMobile(false)} data-testid="navigation-overlay" />}
      <div className="main-shell">
        <header className="topbar flex items-center justify-between h-14 px-4 sm:px-6">
          <div className="breadcrumb flex items-center gap-2 min-w-0">
            <button
              className="mobile-menu icon-button shrink-0"
              data-testid="open-navigation"
              onClick={() => setMobile(true)}
            >
              <Menu size={20} />
            </button>
            <span
              data-testid="breadcrumb-section"
              className="hidden sm:inline whitespace-nowrap text-slate-500 dark:text-slate-400"
            >
              {sectionLabel}
            </span>
            <ChevronRight size={14} className="hidden sm:inline shrink-0 text-slate-400 dark:text-slate-500" />
            <strong
              data-testid="breadcrumb-current"
              className="whitespace-nowrap truncate font-semibold text-slate-900 dark:text-slate-100"
            >
              {current}
            </strong>
          </div>
          <div className="topbar-right flex items-center gap-2 shrink-0">
            <span className="timezone hidden md:inline-flex items-center">
              Asia/Kuala Lumpur <span>MYT</span>
            </span>
            <button
              className="icon-button"
              title="Toggle dark / light theme"
              aria-label="Toggle dark / light theme"
              data-testid="theme-toggle"
              onClick={() => setLight(!light)}
            >
              {light ? <Moon size={17} /> : <Sun size={17} />}
            </button>

            {/* Notification Bell with Role-Isolated Alerts */}
            <div className="notification-bell-wrap" ref={bellRef}>
              <button
                type="button"
                className={`icon-button notification-button ${hasAlertActive ? 'bell-alert-active' : ''}`}
                data-testid="notification-bell"
                title={
                  isAssistant
                    ? shiftAlerts.length
                      ? 'Your shift needs you (click to view)'
                      : 'Shift reminders'
                    : todoCount
                      ? `${todoCount} item(s) waiting for you (click to view)`
                      : 'Notifications'
                }
                aria-label={
                  isAssistant
                    ? `${shiftAlerts.length} shift reminders`
                    : `${todoCount} items waiting, ${activeApAnomalies.length} network alerts`
                }
                aria-expanded={bellOpen}
                onClick={() => setBellOpen(v => !v)}
              >
                <Bell size={18} className={shouldShake ? 'bell-icon-shake' : ''} />
                {hasAlertActive ? (
                  <span
                    className={`bell-badge-pill ${shouldShake ? 'animate-pulse' : 'assistant-shift-badge'}`}
                    data-testid="notification-badge-count"
                  >
                    <span className="bell-badge-dot" />
                    <span className="bell-badge-text">
                      {isAssistant
                        ? `${shiftAlerts.length} SHIFT${shiftAlerts.length > 1 ? 'S' : ''}`
                        : todoCount
                          ? `${todoCount} TO DO`
                          : `${activeApAnomalies.length} FAULTS`}
                    </span>
                  </span>
                ) : (
                  <i className="normal-bell-dot" />
                )}
              </button>

              {/* Notification Dropdown Panel */}
              {bellOpen && (
                <div
                  className="notification-dropdown"
                  data-testid="notification-dropdown"
                  role="region"
                  aria-label={isAssistant ? 'Shift Schedule Reminders' : 'Active Fleet Alerts & Anomalies'}
                >
                  {isAssistant ? (
                    <>
                      <div className="notification-header">
                        <div className="notification-header-title">
                          <Bell size={15} />
                          <strong>Shift Reminders</strong>
                        </div>
                        <span className={`notification-status-badge ${shiftAlerts.length ? 'alert' : 'nominal'}`}>
                          {shiftAlerts.length ? 'Action needed' : 'Nothing due'}
                        </span>
                      </div>

                      {shiftAlerts.length ? (
                        <>
                          <div className="notification-items-list">
                            {shiftAlerts.map(s => (
                              <div className="notification-item congested" key={s.id}>
                                <div className="notif-item-head">
                                  <span className="notif-tag">{s.lab_name}</span>
                                  <span className="notif-badge congested">
                                    {s.state === 'on_duty' ? 'Past end time' : 'Ready to start'}
                                  </span>
                                </div>
                                <div className="notif-item-body">
                                  <span>{shiftWhen(s)}</span>
                                  <Link to="/shifts" onClick={() => setBellOpen(false)} className="notif-link">
                                    {s.state === 'on_duty' ? 'End Shift' : 'Start Shift'} <ArrowUpRight size={12} />
                                  </Link>
                                </div>
                              </div>
                            ))}
                          </div>
                          <div className="notification-footer">
                            <Link to="/shifts" className="notif-footer-link" onClick={() => setBellOpen(false)}>
                              Open My Shifts <ArrowUpRight size={13} />
                            </Link>
                          </div>
                        </>
                      ) : (
                        <div className="notification-empty">
                          <CheckCircle2 size={26} className="text-green" />
                          <strong>Nothing due right now</strong>
                          <p>When a shift of yours is ready to start, it appears here.</p>
                          <Link to="/shifts" className="notif-link-center" onClick={() => setBellOpen(false)}>
                            Open My Shifts <ArrowUpRight size={13} />
                          </Link>
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <div className="notification-header">
                        <div className="notification-header-title">
                          <Bell size={15} />
                          <strong>Waiting for you</strong>
                        </div>
                        <span className={`notification-status-badge ${todoCount ? 'alert' : 'nominal'}`}>
                          {todoCount ? `${todoCount} to do` : 'All clear'}
                        </span>
                      </div>
                      <div className="notification-items-list" data-testid="bell-todo">
                        {todo.filter(t => t.count > 0).length ? (
                          todo
                            .filter(t => t.count > 0)
                            .map(t => (
                              <Link
                                key={t.label}
                                to={t.to}
                                onClick={() => setBellOpen(false)}
                                className="notification-item congested notif-link"
                              >
                                <strong>{t.count}</strong>&nbsp;{t.label} <ArrowUpRight size={12} />
                              </Link>
                            ))
                        ) : (
                          <p className="px-3 py-2 text-xs text-slate-500">
                            {isAdmin
                              ? 'No reports to assign and no fixes to verify.'
                              : 'No new tickets assigned to you.'}
                          </p>
                        )}
                      </div>
                      <div className="notification-header">
                        <div className="notification-header-title">
                          <Radio size={15} />
                          <strong>Fleet Alerts &amp; Telemetry</strong>
                        </div>
                        {activeApAnomalies.length > 0 ? (
                          <span className="notification-status-badge alert">
                            {activeApAnomalies.length} Anomalies Active
                          </span>
                        ) : (
                          <span className="notification-status-badge nominal">All Systems Nominal</span>
                        )}
                      </div>

                      {activeApAnomalies.length > 0 ? (
                        <>
                          <div className="notification-summary-chips">
                            <span className="chip congested">
                              <Activity size={12} /> {liveFleetAps.filter(a => a.status === 'congested').length}{' '}
                              Congested
                            </span>
                            <span className="chip offline">
                              <Power size={12} /> {liveFleetAps.filter(a => a.status === 'offline').length} Offline
                            </span>
                            <span className="chip stale">
                              <Radio size={12} /> {liveFleetAps.filter(a => a.status === 'stale').length} Interrupted
                            </span>
                          </div>

                          <div className="notification-items-list">
                            {activeApAnomalies.map(ap => {
                              const isCongested = ap.status === 'congested';
                              const isOffline = ap.status === 'offline';
                              const badgeClass = isCongested ? 'congested' : isOffline ? 'offline' : 'stale';
                              const badgeText = isCongested
                                ? `${ap.load}% Load`
                                : isOffline
                                  ? 'Offline'
                                  : 'Feed Interrupted';

                              return (
                                <div key={ap.id} className={`notification-item ${badgeClass}`}>
                                  <div className="notif-item-head">
                                    <span className="notif-tag">{ap.tag}</span>
                                    <span className="notif-lab">{ap.lab_name}</span>
                                    <span className={`notif-badge ${badgeClass}`}>{badgeText}</span>
                                  </div>
                                  <div className="notif-item-body">
                                    <span>
                                      {isCongested
                                        ? `Airtime load (${ap.load}%) · ${ap.clients} clients`
                                        : isOffline
                                          ? 'Hardware / PoE link outage detected'
                                          : 'Telemetry daemon timeout / interrupted'}
                                    </span>
                                    <Link
                                      to={`/monitoring?ap=${ap.id}`}
                                      onClick={() => setBellOpen(false)}
                                      className="notif-link"
                                    >
                                      Investigate <ArrowUpRight size={12} />
                                    </Link>
                                  </div>
                                </div>
                              );
                            })}
                          </div>

                          <div className="notification-footer">
                            <button
                              type="button"
                              className="notif-reset-btn"
                              onClick={() => {
                                setMonitoringSimActive(false);
                                setSimAnomalyActive(false);
                                setVersion(v => v + 1);
                                setBellOpen(false);
                              }}
                            >
                              <RotateCcw size={13} /> Reset Fleet to Healthy
                            </button>
                            <Link to="/monitoring" className="notif-footer-link" onClick={() => setBellOpen(false)}>
                              Network Monitoring <ArrowUpRight size={13} />
                            </Link>
                          </div>
                        </>
                      ) : (
                        <div className="notification-empty">
                          <CheckCircle2 size={26} className="text-green" />
                          <strong>All Systems Nominal</strong>
                          <p>All campus Access Points reporting healthy telemetry. Zero active fleet anomalies.</p>
                          <Link to="/monitoring" className="notif-link-center" onClick={() => setBellOpen(false)}>
                            Open Network Monitoring <ArrowUpRight size={13} />
                          </Link>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </header>
        <main className="main-content" key={location.pathname}>
          {children}
        </main>
        <footer className="app-footer">
          <span>
            <span className="tiny-dot" /> Campus Network Operations Portal
          </span>
          <span>
            Atlas NetCare <span className="footer-version">v1.0</span> <span className="footer-sep">/</span> Timezone:
            Asia/Kuala Lumpur (MYT)
          </span>
        </footer>
      </div>

      <Modal open={cmdOpen} onClose={setCmdOpen} title="Quick Jump & Asset Search" id="command-palette-dialog">
        <div className="search-field" style={{ marginBottom: 12 }}>
          <Search size={16} />
          <input
            autoFocus
            data-testid="command-palette-input"
            placeholder="Type an AP tag (e.g. AP-CL-B-03), lab name, or page…"
            value={cmdQuery}
            onChange={e => setCmdQuery(e.target.value)}
          />
        </div>
        <div className="cmd-palette-list">
          {quickItems.map((item, idx) => (
            <button
              key={idx}
              type="button"
              className="cmd-palette-item"
              data-testid={`cmd-item-${idx}`}
              onClick={() => {
                setCmdOpen(false);
                navigate(item.to);
              }}
            >
              <div>
                <strong>{item.label}</strong>
                <span>{item.type}</span>
              </div>
              <ArrowUpRight size={15} />
            </button>
          ))}
        </div>
        <div className="flex items-center justify-end gap-2.5 pt-3 mt-2 border-t border-slate-200 dark:border-slate-800">
          <Button type="button" variant="outline" id="close-command-palette" onClick={() => setCmdOpen(false)}>
            Close
          </Button>
        </div>
      </Modal>

      <UserProfileModal open={profileModalOpen} onClose={() => setProfileModalOpen(false)} />
    </div>
  );
};
