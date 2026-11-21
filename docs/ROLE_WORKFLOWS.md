# Workflow: Shift Schedule → Equipment Checklist → Incident Tickets

**Admin plans → Assistant inspects and reports → Admin assigns → Engineer fixes → Admin verifies.**

Each role does one part of the job, and the API enforces it: a screen only shows the buttons that belong to the signed-in role at the current step.

| Role | Does | Never does |
| --- | --- | --- |
| **Administrator** | Assigns lab shifts to IT Assistants. Assigns each fault to a Network Engineer and sets its priority. Verifies every fix, then closes it or sends it back. Can also log a fault directly (phone call, e-mail, monitoring alert). | Inspects PCs or repairs anything. |
| **IT Assistant** | Starts their shift, checks every PC in their lab, reports faults, ends the shift with a handover. Can follow what happens to the faults they reported. | Fixes faults or sees other people's work. |
| **Network Engineer** | Fixes the tickets an administrator assigned to them: Start Work → Mark Resolved. Uses the network tools in Network Monitoring. | Picks up unassigned tickets, creates tickets, or closes them. |

```
 ADMIN                     ASSISTANT                         ADMIN                 ENGINEER                 ADMIN
 Assign Shift ──► Start Shift ──► Inspect PC ──fail──► ticket NEW ──► Assign ──► ASSIGNED ──► Start Work ──► IN PROGRESS
                       │             │ pass                          (engineer +                                  │
                       │             ▼                                priority)                      Mark Resolved (fix notes)
                       │          PC is OK                                                                         ▼
                       └──► End Shift (handover)                     CLOSED ◄── Confirm Fix & Close ◄────────── RESOLVED
                                                                                 Reopen (reason) ──► back to ASSIGNED
```

---

## 1. Shift Schedule

### Shift states

The server works out a shift's state (`shift_state()` in `backend/core.py`). The Shift Schedule, the Equipment Checklist, the dashboard and the notification bell all read that same value.

| State | Meaning | What happens next |
| --- | --- | --- |
| **Scheduled** | Assigned, not started yet | The assistant presses **Start Shift**, from 30 minutes before the start time until the end time |
| **On Duty** | Started, not ended yet | The assistant inspects the lab's PCs, then presses **End Shift**. Past the end time it is flagged *overdue* until ended |
| **Completed** | Ended with a handover | Nothing. The handover summary and note are kept |
| **Missed** | The end time passed without the shift being started | Nothing. The administrator can assign a new shift |
| **Cancelled** | Cancelled by an administrator before it started | Nothing. The record is kept |

### Administrator
- **Assign Shift**: assistant, lab, date, start and end time. Quick presets: Morning 08–12, Afternoon 12–16, Evening 16–20, or *Starting now* (4 hours).
- The API refuses:
  - a lab with no PCs registered;
  - a shift that has already ended;
  - a shift longer than 12 hours;
  - an overlap with another shift for the same assistant, including across midnight.
- **Cancel** a shift that hasn't started. Once the assistant starts it, it can't be cancelled.
- Tabs: **Today / Upcoming / History / All**. Each row shows live progress ("7/10 PCs · 1 fault"); open a row to see every PC's result and the handover.

### IT Assistant
1. **Start Shift**. The shift card at the top of *My Activity*, *My Shifts* and the *Equipment Checklist* always shows the one button that moves it forward. Nothing navigates by itself.
2. Inspect the PCs (section 2).
3. **End Shift**. The system writes the summary itself ("8/10 PCs inspected · 1 with a fault reported"). If any PC was not inspected, a reason is required (at least 10 characters), e.g. *"Lab booked for an exam from 11:00"*.
- Only one shift can be on duty at a time; end the current one before starting the next.

### Network Engineer
No part in shifts.

---

## 2. Equipment Checklist

### IT Assistant
- **Only while on duty.** The page shows the PCs of the lab you're on duty in, as a grid. Off duty, the page says why and offers your shift's Start button. The API refuses any other inspection (`409`).
- **Choose a PC**, then go through five checks, each **Pass** or **Fail**:

  | Check | What to look at |
  | --- | --- |
  | Power & boot | Turns on and reaches the login screen |
  | Monitor & display | Clear picture, no flicker or dead pixels |
  | Keyboard & mouse | Every key, button and the scroll wheel respond |
  | Network connection | Gets an IP address and opens a campus web page |
  | Required software | The lab applications open and run |

- **All pass**: *Save: All OK*. The tile turns green.
- **Any fail**: describe what you saw (at least 10 characters), then *Send Fault Report*. This creates **one ticket for the PC**, listing every failed check, in the administrator's **New** queue. The tile turns red with the ticket number.
- **Next PC** jumps straight to the next PC that hasn't been checked yet.
- A PC that already has an open ticket shows it on its tile (e.g. *INC-1001 · Assigned*). A new fault on it is added to that ticket, never duplicated.
- **My fault reports** (bottom of the page): every fault you reported, with its status, its engineer and the next step.
- **Safe retries:** each inspection carries a unique key. If the connection drops, pressing the button again sends the identical record, and the server confirms it instead of saving it twice.

### Administrator
A read-only record of every inspection: time, PC, lab, assistant, result, failed checks and ticket link. Filters: today, last 7 days or all time; lab; result; search.

### Network Engineer
No access. The page redirects to *My Tickets*.

---

## 3. Incident Tickets

### Statuses: each one says whose turn it is

| Status | Whose turn | The button that moves it on |
| --- | --- | --- |
| **New** | Administrator | **Assign** to an engineer, with a priority. Or *Close without repair* with a reason (duplicate, not a real fault) |
| **Assigned** | Engineer | **Start Work** |
| **In Progress** | Engineer | **Mark Resolved**, describing the fix (at least 10 characters). *Add Note* saves progress without resolving |
| **Resolved** | Administrator | **Confirm Fix & Close**, or **Reopen** with what is still wrong, which sends it back to the same engineer |
| **Closed** | Nobody | Read-only |

Every step is written to the ticket's **History** with who did it and when, e.g. *Fault reported → Assigned to Daniel Reyes → Priority set to High → Work started → Resolved → Passed inspection → Closed: fix verified*.

### Priority and due time
The administrator sets the priority when assigning. The fix is due a fixed time after the **fault was reported**:

| Priority | Due within | Suggested for |
| --- | --- | --- |
| High | 4 hours | Network faults |
| Medium | 24 hours | Everything else |
| Low | 72 hours | Cosmetic faults |

Lists show *Due in 3h*, *Overdue 20m*, or, once fixed, *Fixed in 2h 5m* (marked *late* if it missed its due time). The dashboard and bell count overdue tickets.

### Rules the API enforces
- **One open ticket per device.** A second report on the same PC (or access point) is added to its open ticket, and the report count goes up.
- **The fix must hold.** If an assistant finds the fault again on a *Resolved* ticket, it goes back to *Assigned* for the same engineer automatically. If the PC passes an inspection instead, the history records *Passed inspection*: evidence the administrator sees when verifying.
- **Engineers work only on their own tickets.** Starting or resolving anything not assigned to them returns `403`. Engineers can't see unassigned tickets at all.
- **Reassigning** a ticket (even one in progress) hands it to the new engineer as *Assigned*; the previous engineer can no longer act on it.
- **Removing an engineer** from the team returns their unfinished tickets to the *New* queue.
- **Monitoring alerts report themselves.** A simulated access-point fault opens a *New* ticket (reported by *Network Monitoring*) for the administrator to assign. Restoring normal operation closes it.
- Two people acting on the same ticket at once: the second gets *"Someone else just changed this ticket"* instead of overwriting it.

### Who sees what

| | Administrator | Network Engineer | IT Assistant |
| --- | --- | --- | --- |
| Tickets | All (Incident Tickets) | Assigned to them (My Tickets) | The ones they reported, read-only (Equipment Checklist) |
| Create | ✅ New Ticket, or from Network Monitoring | — | ✅ by failing a check |
| Assign, reassign, set priority | ✅ | — | — |
| Start Work, Mark Resolved | — | ✅ their own | — |
| Close, Reopen | ✅ | — | — |
| Add a note | ✅ | ✅ their own | — |

### Network Monitoring
- **Engineers:** diagnostics and remediation (PoE reboot, 5 GHz rebalance, agent restart). A remediation doesn't resolve the ticket; the engineer still marks it resolved with notes, and the administrator verifies it.
- **Administrators:** telemetry, diagnostics, the fault simulator, and *Log a ticket for this access point*.

---

## 4. Dashboard, bell and reports

- **Dashboard**: what needs you now. For the administrator: *New fault reports*, *Fixes to verify*, *Being fixed*, *Assistants on duty*. For the engineer: *To start*, *In progress*, *Waiting for verification*. Below the cards, the **ticket workflow** strip shows how many tickets sit at each step; click a step to open that list.
- **Bell**: assistants are told when a shift is ready to start, or still running past its end. Administrators see reports to assign, fixes to verify and overdue tickets; engineers see tickets waiting for them to start.
- **Operational Reports**: every number is counted from stored records for the chosen period: tickets by step, share fixed on time, average time to assign and to fix, inspections, shifts completed and missed, per lab and per engineer. A step nothing has reached yet shows "—", never an invented number. Exports to CSV and PDF.

---

## 5. What changed in this redesign, and why

| Before | Now | Why |
| --- | --- | --- |
| 8 shift states (Upcoming, Awaiting Acknowledgement, Acknowledged, On Duty, Handover Due, Missed…) | 5 states, with **Start Shift / End Shift** | Easier to explain, and closer to how staff clock in and out |
| Acknowledging a shift jumped to the checklist and opened a form that couldn't be closed | Nothing navigates by itself; every dialog closes | The user stays in control |
| Tickets were auto-assigned to the engineer with the fewest tickets | The **administrator assigns** each one and sets its priority | Matches a real helpdesk: one person dispatches the work |
| Engineers could take unassigned tickets and create their own | Engineers fix only what is assigned to them | A clear separation of duties |
| Open → In Progress → Resolved, and resolving was final | New → Assigned → In Progress → Resolved → **Closed**, with Reopen | The administrator **verifies** every fix: a closed quality loop |
| One ticket per failed check (2 failures on one PC = 2 tickets) | **One ticket per PC**, listing its failed checks | One job per broken machine |
| Tier 1 / Tier 2 labels | Removed; the problem and the priority say what matters | Both tiers went to the same engineers anyway |
| Invented SLA countdown and hard-coded report numbers | Real due times (priority-based) and reports counted from the database | Everything on screen can be explained and checked |
| Tickets and checklists also kept in the browser, plus fake simulation tickets (INC-1038…) | Only server records | What one user sees is what everyone sees |
| A `reminders` collection | Removed | It was written but never read; the bell reads the shifts directly |

## 6. Where the rules live

| Rule | Code |
| --- | --- |
| Shift states, start window, ticket statuses, due times, permissions per role | `backend/core.py` → `shift_state`, `can_start`, `TICKET_STATUSES`, `SLA_HOURS`, `PERMS` |
| Assign / start / end / cancel a shift, the per-shift PC board, the demo roster | `backend/roster.py` |
| Inspections, one ticket per device, assign / start / resolve / close / reopen | `backend/tickets.py` |
| Simulated access-point faults reporting themselves | `backend/monitoring.py` → `sync_simulation_tickets` |
| Dashboard counts and operational report | `backend/reporting.py` → `overview`, `reports` |
| Tests for every rule above | `tests/test_api.py` (plus `tests/test_api_ops.py` for the migration of older demo databases) |
| The words, steps and colours the screens use | `frontend/src/lib/flow.ts` |

**Demo mode** keeps the seeded shifts lined up with the clock: Jamie (Computing Lab A) and Mika (Computing Lab B) always have a shift covering the current hour, so the demo works at any time of day. A shift someone has started stays where it is until the next day. See [DEMO_SCRIPT.md](DEMO_SCRIPT.md) for a step-by-step walkthrough.
