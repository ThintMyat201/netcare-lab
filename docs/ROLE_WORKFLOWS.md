# Role Workflows: Shifts → Inspections → Tickets

This is how Atlas NetCare's three operational modules work together, and what each role does in them. The API enforces every rule here; the screens only show the actions a role is allowed to take.

| Role | In one line |
| --- | --- |
| **Administrator** | Plans the roster, watches progress, and assigns or reassigns tickets. Does no hands-on work. |
| **IT Assistant** | Works their own shifts, inspects workstations while on duty, and **reports** faults. Fixes nothing. |
| **Network Engineer** | **Fixes every fault**: Tier 1 PC/device and Tier 2 network/AP. Uses the remote network tools. |

```
 Admin assigns shift ──► Assistant acknowledges ──► On duty in that lab
                                                      │
                                     5-point inspection per workstation
                                                      │
                          each failed check opens a ticket
                                                      │
              Tier 2 (network check / AP)   or   Tier 1 (power · display · peripherals · software)
                                                      │
                    auto-assigned to the Network Engineer with the fewest open tickets
                    (no active engineer → waits in the admin's Unassigned tab; admin may reassign)
                                                      │
                Engineer: Begin Investigation ──► Mark as Resolved (notes ≥ 10 chars)

                      Assistant hands over the shift: "x/y inspected · n faults logged"
```

---

## 1. Shift Schedule

### Duty state: the link between shifts and checklists
The server works out each shift's duty state (`duty_state()` in `backend/core.py`) and returns it with every shift. The Shift Schedule, Dashboard, bell reminders and Equipment Checklists all read that value; none of them works it out separately.

| Duty state | Meaning | Inspect | Hand over |
| --- | --- | :---: | :---: |
| Upcoming | A later day, not acknowledged | — | — |
| Awaiting Acknowledgement | Today, not acknowledged yet | — | — |
| Acknowledged | Acknowledged ahead, for a later day | — | — |
| **On Duty** | Acknowledged, today, not handed over | ✅ | ✅ |
| Handover Due | Acknowledged on an earlier day, never handed over | — | ✅ |
| Missed | Ended without acknowledgement; can no longer be acknowledged | — | — |
| Completed / Cancelled | Closed | — | — |

On Equipment Checklists, an assistant sees only labs where they have a shift today, and each lab shows its duty state. With no shift today the page is locked and points to the Shift Schedule. Inspections can start only in an **On Duty** lab, and the API refuses anything else.

### Administrator
- **Assign.** Pick an active IT Assistant, a lab, a date and a window (Morning 08–12, Afternoon 12–16, Evening 16–20, campus time).
- **Conflicts are rejected.** The same assistant can't have overlapping shifts, including shifts that cross midnight. A shift must end after it starts and last at most 24 hours. Concurrent requests are serialised per assistant, so two admins can't double-book the same person.
- **Monitor.** Each shift shows its status (*Upcoming → Pending acknowledgement → On duty → Completed*, or *Missed* if it starts without being acknowledged) and live progress: workstations inspected on that shift out of the lab's total, plus faults logged.
- **Cancel.** Any shift that isn't completed can be cancelled. Its history is kept.
- **Not allowed:** acknowledging or completing a shift for someone else.

### IT Assistant
1. **Acknowledge** their own shift. This puts them on duty for that lab.
2. **Run Lab Inspection** opens Equipment Checklists at the next workstation not yet inspected on this shift.
3. **Complete Handover** is available from the moment the shift is acknowledged:
   - The system writes the summary itself: *"x/y workstations inspected · n fault ticket(s) logged."*
   - If any workstation wasn't inspected, a reason is required (at least 10 characters), for example "Lab booked for an exam".
   - A shift can't be handed over before it's acknowledged, or by anyone other than its assistant.

### Network Engineer
No part in shifts. The roster covers lab duty only.

---

## 2. Equipment Checklists

### IT Assistant
- **What they see:** only labs where they have a **shift today**. With no shift today the page is locked. Workstations in other labs are hidden.
- **When they can inspect:** only while **on duty**, meaning on an acknowledged, unfinished shift today for that workstation's lab. The API refuses other inspections (`409`). There's no separate "start" step: being On Duty is what turns on the *Inspect* button on that lab's workstation rows. Arriving on duty in a single lab opens the page on that lab, and the duty strip shows live progress ("3/10 inspected").
- **The inspection.** Five checks, each marked **Pass** or **Fail**:

  | Check | If it fails |
  | --- | --- |
  | Power & Boot Sequence | Tier 1 device ticket → Network Engineer |
  | Monitor & Display | Tier 1 device ticket → Network Engineer |
  | Keyboard & Mouse | Tier 1 device ticket → Network Engineer |
  | Campus Network & Connectivity | **Tier 2** network ticket → Network Engineer |
  | Required Applications | Tier 1 device ticket → Network Engineer |

  While filling in the form, the assistant sees where each failed check will go. If anything fails, a fault description is required (at least 10 characters), and it becomes the ticket's description.
- **What saving does.** The server records the inspection against the current shift and opens one ticket per failed check. If an open ticket already exists for the same workstation and fault, the new report is added to it instead of creating a duplicate. The confirmation lists the real ticket numbers and the engineer each one went to. The assistant can follow a fault's status from the workstation row (read-only); they have no ticket queue.
- **Safe retries.** Each submission has a unique key. If the connection drops, the form stays locked; pressing Save again sends the identical record, and the server confirms it rather than duplicating it.

### Administrator
A read-only audit view of every lab's workstations: last inspection, who did it, result, and linked ticket.

### Network Engineer
No access. The page redirects to their tickets.

---

## 3. Incident Tickets

### Automatic routing (at creation)
| Fault | Tier | Assigned to |
| --- | --- | --- |
| Network check failed, any access-point fault, or a Network/Connectivity report | **Tier 2** (high priority by default) | The active Network Engineer with the **fewest unresolved tickets** |
| Power, display, peripherals, software, other | **Tier 1** | The active Network Engineer with the **fewest unresolved tickets** |

The tier classifies the fault and sets its default priority; it doesn't change who fixes it. With no active engineer the ticket waits, unassigned, for the administrator.

Every routing decision is recorded in the ticket's activity timeline, with the reason.

### Status flow
`Open → In Progress (Begin Investigation) → Resolved (resolution notes ≥ 10 characters)`. A resolved ticket is read-only; if the fault returns, it's reported as a new incident.

### Who can do what

| | Administrator | Network Engineer | IT Assistant |
| --- | --- | --- | --- |
| Tickets they see | All (Tickets page) | Assigned to them (Tickets page) | Only faults they reported, read-only, on Equipment Checklists |
| Report a fault | ✅ Report Issue | ✅ Report Issue | ✅ by failing a check during an inspection |
| Begin Investigation / Mark as Resolved | — | ✅ both tiers, assigned to them or unassigned | — |
| Assign / reassign | ✅ to Network Engineers | — | — |

The administrator's ticket list has an **Unassigned** tab: anything waiting there needs an owner.

### Network tools (Monitoring)
- **Engineers:** diagnostics plus remediation (PoE reboot, 5 GHz rebalance, agent restart). A remediation doesn't resolve the linked ticket; the engineer closes it with resolution notes.
- **Administrators:** telemetry and diagnostics only, plus the demo fault simulator.

---

## 4. What was removed, and why

| Removed | Why |
| --- | --- |
| **Batch Pass Lab** (button and API) | Marked up to 4 workstations "passed" without anyone inspecting them. That undermines the audit trail. |
| Inspection form's single *Pass / Fault + tier* toggle | Every failure was recorded as a keyboard/mouse or network fault, so a dead power supply became a "peripherals" ticket. The 5 real checks replace it. |
| *Link Incident Ticket* dropdown and random `INC-xxxx` numbers | The server ignored the choice, and the browser invented ticket numbers. Matching open tickets are now merged on the server. |
| *Inspected By* field | Always the signed-in user, so it added nothing. |
| Browser-only success for acknowledge / cancel / handover / ticket status / remediation | The screen showed "On duty", "Completed" or "Resolved" even when the server refused. Errors are now shown instead. |
| Hard-coded assignees ("Daniel Reyes", "Jamie Santos") | Tickets showed people who weren't responsible for them. Real routing replaces them. |
| Admin *Begin Investigation / Mark as Resolved* and remediation buttons; admin shift acknowledge | Administrators oversee and assign; hands-on work belongs to engineers. |
| Assistant *My Tickets* queue and Tier 1 ticket ownership | Assistants find and report faults; every fault, PC or AP, is fixed by a Network Engineer. |
| "Requires 4 workstations" shift target | The target is now every workstation in the lab, counted for that shift only. |
| README's "2D lab floor readiness map" | It didn't exist in the app. |

## 5. Rules the API enforces

| Rule | Where |
| --- | --- |
| Permissions per role (`ack`, `checklist`, `tickets`, `assign`, `remediate`, …) | `backend/core.py` → `PERMS` |
| Shift ownership, handover rule, per-shift progress | `backend/roster.py` → `own_shift`, `complete_shift`, `shift_progress` |
| On-duty inspections, engineer routing, queue visibility, engineer-only work and assignment | `backend/tickets.py` → `on_duty_shift`, `route_assignee`, `ticket_scope`, `ticket_role`, `progress`, `assign_ticket` |
| Tests for each rule | `tests/test_api.py` |
