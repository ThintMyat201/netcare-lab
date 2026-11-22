# Demo script (about 8 minutes)

One fault, followed from the moment an assistant finds it to the moment the administrator closes it. Every role does exactly one part.

> **Admin plans → Assistant inspects and reports → Admin assigns → Engineer fixes → Admin verifies.**

## Before you start

1. Reset the demo data so every step below matches what you'll see:
   ```bash
   cd backend
   .venv/bin/python reset_demo.py --confirm RESET-ATLAS-DEMO
   ```
   This wipes the **demo** database only (`<DB_NAME>_atlas_demo`) and seeds it again. Anything you added by hand is removed.
2. Open the app twice so you can switch roles without signing out:
   - **Normal window**: sign in as **Administrator**.
   - **Private / incognito window**: sign in as **Assistant**; later sign out and sign in as **Engineer**.

   The login page's *Administrator / Engineer / Assistant* buttons fill in the credentials.

What the demo data contains (it always lines up with the current time):

| | |
| --- | --- |
| Jamie Santos (Assistant) | A shift in **Computing Lab A** covering right now, ready to start |
| Mika Flores (Assistant) | A shift in Computing Lab B covering right now |
| INC-1001 · PC-CL-A-03 | **New**: network fault waiting for the administrator to assign it |
| INC-1002 · PC-CL-B-04 | **In Progress**: Daniel Reyes is fixing a flickering monitor |
| INC-1003 · PC-IL-02 | **Resolved**: Sofia Cruz replaced a keyboard; waiting for verification |

## The walkthrough

### 1. Administrator: what needs me? (30 s)
**Dashboard.** *"The cards tell me what is waiting for me: one new fault report to assign and one fix to verify. The strip below shows where every ticket is in the workflow; each step says whose turn it is."*

### 2. Administrator: plan a shift (1 min)
**Shift Schedule → Assign Shift.** Choose *Nina Ramos*, *Computing Lab C*, press **Starting now (4h)**, then **Assign Shift**.
*"The server refuses a lab with no PCs, a time that has passed, and overlapping shifts for the same person."* Optionally assign Nina a second overlapping shift to show the refusal.

### 3. Assistant: start the shift and inspect (2 min), in the private window as Assistant
- The landing page shows *Your next shift: Computing Lab A · Ready to start* → **Start Shift** → **Open Checklist**.
- *"I can only inspect while I'm on duty, and only my own lab's PCs."* The grid shows all 10 PCs. **PC-CL-A-03** already carries *INC-1001 · New*.
- **PC-CL-A-01**: all five checks pass → **Save: All OK** → **Next: PC-CL-A-02**.
- **PC-CL-A-02**: set *Monitor & display* to **Fail**, type *"No picture on the monitor after boot."* → **Send Fault Report**.
  *"That becomes a fault report, INC-1004, in the administrator's New queue. Nobody is assigned automatically."*
- Scroll down to **My fault reports**: the assistant can follow it, but can't change it.

### 4. Administrator: assign it (1 min), in the normal window
- The **bell** went up to *3 TO DO* (2 new reports, 1 fix to verify). **Incident Tickets → New** tab → **INC-1004**.
- The stepper shows step 1 of 5. Choose **Daniel Reyes**; the list shows each engineer's current workload. Set **High: fix within 4h** and **Assign**.
  *"The due time comes from the priority and is counted from when the fault was reported."*

### 5. Engineer: fix it (1 min), in the private window: sign out, then sign in as Engineer
- The dashboard says *To start: 1*. **My Tickets → INC-1004 → Start Work**.
  *"Engineers only ever see tickets assigned to them, and can't pick up unassigned ones."*
- Type *"Replaced the HDMI cable and tested the display."* → **Mark Resolved**.

### 6. Administrator: verify and close (1 min)
- **Incident Tickets → Resolved** tab → **INC-1004** → **Confirm Fix & Close**.
- Open **History**: *Fault reported → Assigned to Daniel Reyes → Priority set to High → Work started → Resolved → Closed: fix verified*.
- Open **INC-1003** and point at **Reopen**: *"If the fix didn't hold, I send it back to the same engineer with the reason."*

### 7. Assistant: end the shift (30 s)
Sign in as Assistant again → **End Shift**. The summary is written by the system (*"2/10 PCs inspected · 1 with a fault reported"*). Because 8 PCs weren't checked, a reason is required.

### 8. Administrator: reports (30 s)
**Operational Reports**: tickets by step, share fixed on time, average time to assign and to fix, inspections, shifts completed or missed, per lab and per engineer. *"Every number is counted from the database; a step nothing has reached yet shows a dash, never a made-up figure."*

## Questions you may be asked

| Question | Answer |
| --- | --- |
| Two people report the same broken PC? | There is one open ticket per device; the second report is added to it and the report count goes up. |
| The engineer says it's fixed, but it isn't? | The administrator presses **Reopen** with the reason. If an assistant finds the same fault again first, the ticket goes back to the engineer automatically. |
| The engineer is sick or leaves? | The administrator reassigns the ticket. Removing an engineer from the team returns their unfinished tickets to the New queue. |
| Why can't engineers pick their own tickets? | One dispatcher sees every fault, sets priorities and balances the workload. Engineers focus on fixing. |
| How are the rules enforced? | In the API, not just the screens: each role has a permission set (`backend/core.py → PERMS`), and every action checks the ticket's or shift's current state. A wrong action returns 403 or 409. |
| What if two admins click at once? | Status changes are conditional on the state the user saw. The second click gets *"Someone else just changed this ticket"* instead of overwriting it. |
| A dropped connection while saving an inspection? | Each inspection has a unique key; resending it is confirmed, never saved twice. |
| How do you know it works? | 138 automated tests cover every rule (`backend/.venv/bin/pytest`), including the whole lifecycle from report to verified fix; `tests/test_critical_flows.py -v` reads as the spec. `npm run smoke` drives every page in a real browser and fails on any console error. |
