"""End-to-end API tests: real FastAPI routes, real auth cookies, in-memory MongoDB seeded like a first start.

The workflow under test (docs/ROLE_WORKFLOWS.md):
  Admin assigns a shift → Assistant starts it, inspects PCs, a failed check reports a fault (ticket New)
  → Admin assigns an engineer (Assigned) → Engineer starts (In Progress) and fixes it (Resolved)
  → Admin verifies and closes it (Closed), or reopens it.
"""

import uuid
from datetime import datetime, timedelta

from .conftest import DEMO_PASSWORD, dump, run

from .helpers import (
    ADMIN,
    ENGINEER,
    SOFIA,
    ASSISTANT,
    MIKA,
    NINA,
    MYT,
    ALL_PASS,
    day,
    from_now,
    add_shift,
    start_shift,
    inspect,
    report,
    act,
)

# Sign-in


def test_login_me_and_logout(client, login):
    assert login(ADMIN)["role"] == "admin"
    assert client.get("/api/auth/me").json()["email"] == ADMIN
    assert client.post("/api/auth/logout").status_code == 200
    assert client.get("/api/auth/me").status_code == 401


def test_wrong_password_is_rejected(client):
    response = client.post("/api/auth/login", json={"email": ADMIN, "password": "not-the-password"})
    assert response.status_code == 401


# Role permissions


def test_each_role_can_only_do_its_own_part(client, login):
    ticket = {"asset_id": "pc-05", "category": "power", "title": "No power", "description": "Dead PC, no lights."}
    login(ASSISTANT)
    pc = {"tag": "PC-X-01", "name": "Test PC", "kind": "PC", "lab_id": "lab-1"}
    assert client.post("/api/assets", json=pc).status_code == 403
    assert client.post("/api/simulation", json={"asset_id": "ap-01", "scenario": "outage"}).status_code == 403
    assert client.post("/api/tickets", json=ticket).status_code == 403  # assistants report through inspections
    assert add_shift(client, day(3, 8), day(3, 12)).status_code == 403
    login(ENGINEER)
    assert inspect(client, "pc-05").status_code == 403
    assert client.get("/api/users").status_code == 403
    assert client.post("/api/tickets", json=ticket).status_code == 403  # engineers only fix assigned tickets
    assert add_shift(client, day(3, 8), day(3, 12)).status_code == 403
    login(ADMIN)
    assert client.post("/api/shifts/shift-seed-0/start").status_code == 403  # administrators do no hands-on work
    assert inspect(client, "pc-05").status_code == 403
    assert act(client, "ticket-seed-1", "resolve", notes="Replaced the monitor cable.").status_code == 403


NETWORK_ENDPOINTS = ["/api/monitoring", "/api/monitoring/ap-01/history", "/api/alerts", "/api/assets", "/api/labs"]


def test_assistants_cannot_read_network_data_through_the_api(client, login):
    # The UI hides Monitoring and Inventory from IT Assistants; the API must refuse them too.
    login(ADMIN)
    t = client.post(
        "/api/tickets",
        json={"asset_id": "pc-05", "category": "power", "title": "No power", "description": "Dead PC, no lights."},
    ).json()
    login(ASSISTANT)
    for path in [*NETWORK_ENDPOINTS, "/api/locations"]:
        assert client.get(path).status_code == 403, path
    assert client.post("/api/monitoring/ap-01/diagnose").status_code == 403
    assert client.post(f"/api/tickets/{t['id']}/comment", json={"comment": "Any news?"}).status_code == 403
    assert client.get("/api/shifts").status_code == 200  # their own work is still there
    login(ENGINEER)
    for path in NETWORK_ENDPOINTS:
        assert client.get(path).status_code == 200, path


def test_profile_password_change_needs_the_real_current_password(client, login):
    login(ASSISTANT)
    for guess in ["demo", "Demo1234!", "AtlasOwner2026!"]:  # fallbacks that used to be accepted in the demo
        change = {"current_password": guess, "new_password": "Takeover2026!"}
        assert client.patch("/api/auth/profile", json=change).status_code == 400, guess
    short = {"current_password": DEMO_PASSWORD, "new_password": "short1"}
    assert client.patch("/api/auth/profile", json=short).status_code == 422


def test_owner_sign_in_details_are_changed_only_by_the_owner(client, login):
    login(ADMIN)
    assert client.patch("/api/users/owner", json={"password": "Takeover2026!"}).status_code == 409
    assert client.patch("/api/users/owner", json={"email": "attacker@apu.edu.my"}).status_code == 409
    assert client.patch("/api/users/owner", json={"name": "Campus Owner (IT)"}).status_code == 200
    # An administrator's own password goes through Profile, which checks the current one.
    assert client.patch("/api/users/admin", json={"password": "NoCheck2026!"}).status_code == 409


def test_malformed_requests_are_rejected_cleanly(client, login):
    unknown_field = {"email": ADMIN, "password": DEMO_PASSWORD, "is_admin": True}
    assert client.post("/api/auth/login", json=unknown_field).status_code == 422
    assert client.post("/api/auth/login", json={"email": {"$ne": ""}, "password": "x"}).status_code == 422
    login(ADMIN)
    for days in ["0", "-5", "99999999999"]:
        assert client.get(f"/api/reports?days={days}").status_code == 422, days
    assert client.get("/api/reports?days=7").status_code == 200


def test_equipment_with_open_work_cannot_be_deleted(client, login):
    login(ADMIN)
    fault = {"asset_id": "pc-05", "category": "power", "title": "No power", "description": "Dead PC, no lights."}
    number = client.post("/api/tickets", json=fault).json()["number"]
    blocked = client.delete("/api/assets/pc-05")
    assert blocked.status_code == 409 and number in blocked.json()["detail"]


# Shift Schedule


def test_admin_assigns_shifts_and_the_roster_rules_hold(client, login):
    login(ADMIN)
    for i, lab in enumerate(["lab-1", "lab-2", "lab-3"]):
        for start, end in [(8, 12), (12, 16), (16, 20)]:
            response = add_shift(client, day(10 + i, start), day(10 + i, end), "asst-5", lab)
            assert response.status_code == 200, (lab, start, response.text)
            assert response.json()["state"] == "scheduled" and response.json()["workstations"] == 10
    library = add_shift(client, day(30, 8), day(30, 12), "asst-5", "zone-library")
    assert library.status_code == 422 and "no PCs" in library.json()["detail"]
    assert add_shift(client, day(20, 8), day(20, 12), assistant_id="engineer").status_code == 422
    assert add_shift(client, day(20, 8), day(20, 12), assistant_id="nobody").status_code == 422
    assert add_shift(client, day(4, 10), day(4, 9)).status_code == 422  # ends before it starts
    assert add_shift(client, day(4, 6), day(4, 19)).status_code == 422  # longer than 12 hours
    assert add_shift(client, day(-1, 8), day(-1, 12)).status_code == 422  # already over
    # Overlaps are refused, including across midnight.
    assert add_shift(client, day(2, 22), day(3, 2)).status_code == 200
    assert add_shift(client, day(3, 1), day(3, 3)).status_code == 409
    assert add_shift(client, day(3, 2), day(3, 6)).status_code == 200


def test_shift_state_is_one_rule_for_both_modules():
    from core import can_start, shift_state

    at = datetime(2026, 11, 21, 10, 0, tzinfo=MYT)

    def shift(start_h, end_h, **extra):
        base = datetime(2026, 11, 21, tzinfo=MYT)
        return {
            "start": (base + timedelta(hours=start_h)).isoformat(),
            "end": (base + timedelta(hours=end_h)).isoformat(),
            **extra,
        }

    assert shift_state(shift(8, 12), at) == "scheduled" and can_start(shift(8, 12), at)
    assert can_start(shift(10.5, 14), at)  # up to 30 minutes early
    assert shift_state(shift(11, 14), at) == "scheduled" and not can_start(shift(11, 14), at)
    assert shift_state(shift(8, 12, started_at="x"), at) == "on_duty"
    assert shift_state(shift(6, 9, started_at="x"), at) == "on_duty"  # overdue until it is ended
    assert shift_state(shift(6, 9), at) == "missed"
    assert shift_state(shift(8, 12, started_at="x", completed_at="y"), at) == "completed"
    assert shift_state(shift(8, 12, cancelled=True), at) == "cancelled"


def test_assistant_starts_inspects_and_ends_a_shift(client, login):
    login(ASSISTANT)
    mine = {s["id"]: s for s in client.get("/api/shifts").json()}
    assert set(mine) == {"shift-seed-0", "shift-seed-2"}  # only their own shifts
    assert mine["shift-seed-0"]["state"] == "scheduled" and mine["shift-seed-0"]["can_start"] is True
    assert mine["shift-seed-2"]["can_start"] is False  # tomorrow
    assert inspect(client, "pc-01").status_code == 409  # not on duty yet

    shift = start_shift(client)
    assert shift["state"] == "on_duty" and shift["started_at"]
    assert client.post("/api/shifts/shift-seed-2/start").status_code == 409
    assert inspect(client, "pc-01").json()["result"] == "passed"
    failed = inspect(client, "pc-02", ["display"], "No signal on the monitor.").json()
    assert failed["result"] == "failed" and failed["ticket"]["new"] is True

    board = client.get("/api/shifts/shift-seed-0/board").json()
    pcs = {p["id"]: p for p in board["pcs"]}
    assert len(pcs) == 10 and board["shift"]["inspected"] == 2 and board["shift"]["faults"] == 1
    assert pcs["pc-01"]["inspection"]["result"] == "passed"
    assert pcs["pc-02"]["inspection"]["ticket"]["number"] == failed["ticket"]["number"]
    assert pcs["pc-03"]["open_ticket"] is None
    assert pcs["pc-04"]["inspection"] is None

    url = "/api/shifts/shift-seed-0/end"
    assert client.post(url, json={"handover_notes": ""}).status_code == 422  # 8 PCs not inspected: say why
    done = client.post(url, json={"handover_notes": "Lab booked for an exam from 11:00."}).json()
    assert done["state"] == "completed"
    assert done["handover_summary"] == "2/10 PCs inspected · 1 with a fault reported."
    assert client.post(url, json={"handover_notes": "again"}).json()["completed_at"] == done["completed_at"]
    assert inspect(client, "pc-03").status_code == 409  # off duty again


def test_assistant_reports_only_faults_then_marks_the_rest_ok(client, login):
    login(ADMIN)
    client.post(
        "/api/tickets",
        json={"asset_id": "pc-03", "category": "network", "title": "No network", "description": "Port light is off."},
    )
    login(ASSISTANT)
    rest_ok = {"shift_id": "shift-seed-0"}
    assert client.post("/api/checklists/rest-ok", json=rest_ok).status_code == 409  # not on duty yet
    start_shift(client)
    report(client, pc="pc-02", fail=("display",), notes="No signal on the monitor.")

    marked = client.post("/api/checklists/rest-ok", json=rest_ok).json()
    # pc-02 was just reported, pc-03 has a fault still waiting for an engineer: neither is marked OK.
    assert marked == {"marked": 8, "skipped_open_fault": ["PC-CL-A-03"]}
    assert client.post("/api/checklists/rest-ok", json=rest_ok).json()["marked"] == 0  # safe to repeat

    pcs = {p["id"]: p for p in client.get("/api/shifts/shift-seed-0/board").json()["pcs"]}
    assert pcs["pc-01"]["inspection"]["result"] == "passed"
    assert pcs["pc-02"]["inspection"]["result"] == "failed"
    assert pcs["pc-03"]["inspection"] is None

    # The only unchecked PC already has its fault reported, so no handover reason is needed.
    done = client.post("/api/shifts/shift-seed-0/end", json={"handover_notes": ""}).json()
    assert done["state"] == "completed"
    assert done["handover_summary"] == "9/10 PCs inspected · 1 with a fault reported."

    login(ENGINEER)
    assert client.post("/api/checklists/rest-ok", json=rest_ok).status_code == 403


def test_a_problem_outside_the_five_checks_is_reported_as_other(client, login):
    login(ASSISTANT)
    start_shift(client)
    body = {"request_id": f"req-{uuid.uuid4()}", "asset_id": "pc-04", "checks": {**ALL_PASS, "other": "fail"}}
    assert client.post("/api/checklists", json={**body, "notes": "Broken"}).status_code == 422  # say what it is
    saved = client.post("/api/checklists", json={**body, "notes": "The chair at this desk is broken."}).json()
    assert saved["result"] == "failed" and saved["failed_checks"] == ["other"]
    ticket = client.get(f"/api/tickets/{saved['ticket']['id']}").json()
    assert ticket["category"] == "other" and ticket["title"] == "The chair at this desk is broken."

    both = client.post(
        "/api/checklists",
        json={
            "request_id": f"req-{uuid.uuid4()}",
            "asset_id": "pc-05",
            "checks": {**ALL_PASS, "display": "fail", "other": "fail"},
            "notes": "Flickers, and the desk lamp is out.",
        },
    ).json()
    title = client.get(f"/api/tickets/{both['ticket']['id']}").json()["title"]
    assert title == "Monitor & display failed + other problem"

    assert inspect(client, "pc-06").json()["result"] == "passed"  # "other" stays optional


def test_admin_deletes_only_finished_shifts(client, login):
    login(ASSISTANT)
    start_shift(client)
    assert inspect(client, "pc-01").json()["result"] == "passed"

    login(ADMIN)
    assert client.delete("/api/shifts/shift-seed-0").status_code == 409  # on duty: not finished yet

    login(ASSISTANT)
    client.post("/api/shifts/shift-seed-0/end", json={"handover_notes": "Lab closed early for an event."})
    assert client.delete("/api/shifts/shift-seed-0").status_code == 403  # assistants cannot

    login(ADMIN)
    assert client.delete("/api/shifts/shift-seed-0").status_code == 200
    assert "shift-seed-0" not in {s["id"] for s in client.get("/api/shifts").json()}
    assert any(c["asset_id"] == "pc-01" for c in client.get("/api/checklists").json())  # inspections stay


def test_only_the_assigned_assistant_works_a_shift(client, login):
    login(ADMIN)
    shift = add_shift(client, from_now(-60), from_now(120)).json()  # Nina's, under way
    login(MIKA)
    assert client.post(f"/api/shifts/{shift['id']}/start").status_code == 403
    assert client.get(f"/api/shifts/{shift['id']}/board").status_code == 404  # not their shift
    login(NINA)
    assert client.post(f"/api/shifts/{shift['id']}/end", json={"handover_notes": "Early"}).status_code == 409
    assert start_shift(client, shift["id"])["state"] == "on_duty"
    assert start_shift(client, shift["id"])["started_at"]  # pressing Start twice is harmless


def test_start_opens_30_minutes_early_and_never_after_the_shift(client, login, mock_db):
    login(ADMIN)
    soon = add_shift(client, from_now(20), from_now(240)).json()
    later = add_shift(client, from_now(300), from_now(420)).json()
    run(
        mock_db.shifts.insert_one(
            {
                **{k: soon[k] for k in ("assistant_id", "assistant_name", "lab_id", "lab_name")},
                "id": "shift-past",
                "start": from_now(-300),
                "end": from_now(-60),
                "started_at": None,
                "completed_at": None,
                "cancelled": False,
            }
        )
    )
    login(NINA)
    states = {s["id"]: s["state"] for s in client.get("/api/shifts").json()}
    assert states["shift-past"] == "missed"
    assert client.post("/api/shifts/shift-past/start").status_code == 409
    assert client.post(f"/api/shifts/{later['id']}/start").status_code == 409
    assert start_shift(client, soon["id"])["state"] == "on_duty"


def test_one_shift_on_duty_at_a_time(client, login, mock_db):
    run(
        mock_db.shifts.insert_one(
            {
                "id": "shift-forgotten",
                "assistant_id": "assistant",
                "assistant_name": "Jamie Santos",
                "lab_id": "lab-2",
                "lab_name": "Computing Lab B",
                "start": from_now(-600),
                "end": from_now(-400),
                "started_at": from_now(-600),
                "completed_at": None,
                "cancelled": False,
            }
        )
    )
    login(ASSISTANT)
    forgotten = next(s for s in client.get("/api/shifts").json() if s["id"] == "shift-forgotten")
    assert forgotten["state"] == "on_duty" and forgotten["overdue"] is True
    refused = client.post("/api/shifts/shift-seed-0/start")
    assert refused.status_code == 409 and "Computing Lab B" in refused.json()["detail"]
    note = {"handover_notes": "Forgot to end this shift yesterday."}
    assert client.post("/api/shifts/shift-forgotten/end", json=note).status_code == 200
    assert start_shift(client)["state"] == "on_duty"


def test_admin_cancels_only_shifts_that_have_not_started(client, login, mock_db):
    login(ADMIN)
    shift = add_shift(client, day(2, 13), day(2, 17)).json()
    assert client.post(f"/api/shifts/{shift['id']}/cancel").status_code == 200
    assert client.post(f"/api/shifts/{shift['id']}/cancel").status_code == 200
    assert run(mock_db.audit.count_documents({"action": "Shift cancelled", "resource_id": shift["id"]})) == 1
    assert client.delete(f"/api/shifts/{shift['id']}").status_code == 200  # cancelled shifts can be deleted
    assert shift["id"] not in {s["id"] for s in client.get("/api/shifts").json()}
    login(ASSISTANT)
    start_shift(client)
    login(ADMIN)
    assert client.post("/api/shifts/shift-seed-0/cancel").status_code == 409


def test_new_assistant_can_start_and_inspect_right_away(client, login):
    login(ADMIN)
    password = "NeymarDemo2026!"
    new = client.post(
        "/api/users",
        json={"name": "Neymar Junior", "email": "neymar@apu.edu.my", "role": "assistant", "password": password},
    ).json()
    assert add_shift(client, from_now(-5), from_now(60), assistant_id=new["id"]).status_code == 200
    response = client.post("/api/auth/login", json={"email": "neymar@apu.edu.my", "password": password})
    assert response.status_code == 200, response.text
    [shift] = client.get("/api/shifts").json()
    assert start_shift(client, shift["id"])["workstations"] == 10
    assert inspect(client, "pc-01").status_code == 200


# Equipment Checklist


def test_a_failed_inspection_reports_one_ticket_and_replays_safely(client, login):
    login(ASSISTANT)
    start_shift(client)
    body = {
        "request_id": "req-0001-abcd",
        "asset_id": "pc-05",
        "checks": {**ALL_PASS, "display": "fail", "peripherals": "fail"},
        "notes": "Flickering screen and a dead mouse.",
    }
    first = client.post("/api/checklists", json=body).json()
    assert first["result"] == "failed" and first["replayed"] is False and first["shift_id"] == "shift-seed-0"
    assert first["failed_checks"] == ["display", "peripherals"]

    login(ADMIN)
    ticket = client.get(f"/api/tickets/{first['ticket']['id']}").json()
    # Nobody is auto-assigned: the fault waits in the administrator's New queue.
    assert ticket["status"] == "new" and ticket["assigned_to"] is None
    assert ticket["failed_checks"] == ["display", "peripherals"] and ticket["priority"] == "medium"
    assert ticket["description"] == "Flickering screen and a dead mouse." and ticket["due_at"]

    login(ASSISTANT)
    replay = client.post("/api/checklists", json=body).json()
    assert replay["replayed"] is True and replay["id"] == first["id"]
    assert client.post("/api/checklists", json={**body, "notes": "Different payload, same key"}).status_code == 409
    network = report(client, "pc-06", ["network"], "No IP address after login.")
    login(ADMIN)
    assert client.get(f"/api/tickets/{network['id']}").json()["priority"] == "high"  # suggested for network faults


def test_an_inspection_needs_five_checks_a_pc_and_a_fault_description(client, login):
    login(ASSISTANT)
    start_shift(client)
    partial = {"request_id": "req-0002-abcd", "asset_id": "pc-05", "checks": {"power": "pass"}}
    assert client.post("/api/checklists", json=partial).status_code == 422
    assert inspect(client, "ap-01").status_code == 422
    # The engineer needs the details: every fault needs a description.
    assert inspect(client, "pc-05", ["power"], "").status_code == 422
    assert inspect(client, "pc-05", ["power"], "Dead.").status_code == 422


def test_inspections_need_an_on_duty_shift_in_that_lab(client, login):
    login(ASSISTANT)
    assert inspect(client, "pc-05").status_code == 409
    start_shift(client)
    assert inspect(client, "pc-05").status_code == 200
    assert inspect(client, "pc-12").status_code == 409  # Computing Lab B is not Jamie's lab
    login(MIKA)
    start_shift(client, "shift-seed-1")
    assert inspect(client, "pc-12").status_code == 200


def test_repeat_reports_join_the_one_open_ticket_per_pc(client, login):
    login(ASSISTANT)
    start_shift(client)
    first = report(client, "pc-05", ["power"], "Will not power on.")
    again = report(client, "pc-05", ["network"], "Now no network either.")
    assert again["id"] == first["id"] and again["new"] is False
    login(ADMIN)
    ticket = client.get(f"/api/tickets/{first['id']}").json()
    assert ticket["report_count"] == 2 and set(ticket["failed_checks"]) == {"power", "network"}
    direct = {"asset_id": "pc-05", "category": "power", "title": "Phone report", "description": "Lecturer phoned in."}
    merged = client.post("/api/tickets", json=direct).json()
    assert merged["id"] == first["id"] and merged["created"] is False


def test_assistants_see_only_their_own_inspections_and_reports(client, login):
    login(ASSISTANT)
    start_shift(client)
    saved = inspect(client, "pc-05", ["power"], "Will not power on.").json()
    assert saved["id"] in {c["id"] for c in client.get("/api/checklists").json()}
    assert saved["ticket"]["id"] in {t["id"] for t in client.get("/api/tickets").json()}
    login(MIKA)
    assert saved["id"] not in {c["id"] for c in client.get("/api/checklists").json()}
    assert client.get(f"/api/checklists/{saved['id']}").status_code == 404
    assert client.get(f"/api/tickets/{saved['ticket']['id']}").status_code == 404
    login(ENGINEER)
    assert client.get("/api/checklists").json() == []
    login(ADMIN)
    assert saved["id"] in {c["id"] for c in client.get("/api/checklists").json()}


# Incident tickets


def test_full_ticket_lifecycle_from_report_to_verified_fix(client, login, mock_db):
    login(ASSISTANT)
    start_shift(client)
    ref = report(client)
    tid = ref["id"]

    login(ENGINEER)  # not assigned to anyone yet: engineers cannot see or take it
    assert client.get(f"/api/tickets/{tid}").status_code == 404
    assert act(client, tid, "start").status_code == 403

    login(ADMIN)
    assert act(client, tid, "assign", assignee_id="assistant").status_code == 422  # assistants never fix
    assert act(client, tid, "assign", assignee_id="nobody").status_code == 422
    assigned = act(client, tid, "assign", assignee_id="eng-2", priority="high", note="Lecture at 2pm").json()
    assert assigned["status"] == "assigned" and assigned["assigned_name"] == "Sofia Cruz"
    assert assigned["priority"] == "high" and assigned["assigned_at"]
    assert [e["action"] for e in assigned["events"]][-2:] == ["Assigned to Sofia Cruz", "Priority set to High"]

    login(ENGINEER)
    assert act(client, tid, "start").status_code == 403  # Sofia's ticket
    login(SOFIA)
    assert act(client, tid, "resolve", notes="Replaced the monitor.").status_code == 409  # not started
    assert act(client, tid, "start").json()["status"] == "in_progress"
    assert act(client, tid, "start").status_code == 200  # harmless repeat
    assert act(client, tid, "resolve", notes="short").status_code == 422
    resolved = act(client, tid, "resolve", notes="Replaced the HDMI cable and tested.").json()
    assert resolved["status"] == "resolved" and resolved["resolved_at"]

    login(ADMIN)
    assert act(client, tid, "assign", assignee_id="engineer").status_code == 409  # verify it instead
    assert act(client, tid, "reopen", notes="short").status_code == 422
    reopened = act(client, tid, "reopen", notes="Screen still flickers at boot.").json()
    assert reopened["status"] == "assigned" and reopened["assigned_to"] == "eng-2"
    assert "resolved_at" not in reopened and reopened.get("resolution_notes") is None

    login(SOFIA)
    act(client, tid, "start")
    act(client, tid, "resolve", notes="Replaced the whole monitor this time.")
    login(ADMIN)
    closed = act(client, tid, "close").json()
    assert closed["status"] == "closed" and closed["closed_at"] and "active_key" not in closed
    assert closed["events"][-1]["action"] == "Closed: fix verified"
    assert act(client, tid, "comment", comment="Too late").status_code == 409
    assert run(mock_db.audit.count_documents({"resource_id": tid, "action": "Ticket closed"})) == 1

    login(ASSISTANT)  # the device is fine again: a new fault later is a new ticket
    assert report(client)["id"] != tid


def test_admin_closes_a_report_that_needs_no_repair(client, login):
    login(ASSISTANT)
    start_shift(client)
    t0 = report(client, "pc-03", ["network"], "No network after login.")["id"]
    t1 = report(client, "pc-04", ["display"], "The monitor flickers every few seconds.")["id"]
    login(ADMIN)
    act(client, t1, "assign", assignee_id="engineer")
    login(ENGINEER)
    act(client, t1, "start")
    login(ADMIN)
    assert act(client, t0, "close").status_code == 422  # a New report needs the reason
    closed = act(client, t0, "close", notes="Duplicate of a call already handled.").json()
    assert closed["status"] == "closed" and closed["events"][-1]["action"] == "Closed without repair"
    assert act(client, t1, "close").status_code == 409  # Daniel is still fixing this one


def test_admin_deletes_only_closed_tickets(client, login):
    login(ASSISTANT)
    start_shift(client)
    ticket = report(client, pc="pc-06", fail=("display",), notes="No picture at all on this monitor.")

    login(ENGINEER)
    assert client.delete(f"/api/tickets/{ticket['id']}").status_code == 403

    login(ADMIN)
    assert client.delete(f"/api/tickets/{ticket['id']}").status_code == 409  # still open: someone's work
    act(client, ticket["id"], "close", notes="Monitor replaced from spares on the spot.")
    assert client.delete(f"/api/tickets/{ticket['id']}").status_code == 200
    assert client.get(f"/api/tickets/{ticket['id']}").status_code == 404
    inspection = next(c for c in client.get("/api/checklists").json() if c["asset_id"] == "pc-06")
    assert inspection["result"] == "failed" and inspection["ticket"] is None  # the record stays, the link goes


def test_inspections_after_a_fix_confirm_it_or_send_it_back(client, login):
    login(ASSISTANT)
    start_shift(client)
    tid = report(client, "pc-06", ["power"], "Will not power on.")["id"]
    login(ADMIN)
    act(client, tid, "assign", assignee_id="eng-2")
    login(SOFIA)
    act(client, tid, "start")
    act(client, tid, "resolve", notes="Replaced the power supply.")
    login(ASSISTANT)
    assert inspect(client, "pc-06").status_code == 200  # passes: evidence for the administrator
    again = report(client, "pc-06", ["power"], "Dead again after an hour.")
    login(ADMIN)
    ticket = client.get(f"/api/tickets/{again['id']}").json()
    assert again["id"] == tid and ticket["status"] == "assigned" and ticket["assigned_to"] == "eng-2"
    actions = [e["action"] for e in ticket["events"]]
    assert actions[-3:] == ["Passed inspection", "Reported again", "Reopened"]


def test_reassigning_hands_the_ticket_to_the_new_engineer(client, login):
    login(ASSISTANT)
    start_shift(client)
    tid = report(client, "pc-03", ["display"], "The monitor flickers every few seconds.")["id"]
    login(ADMIN)
    act(client, tid, "assign", assignee_id="engineer")
    login(ENGINEER)
    act(client, tid, "start")
    login(ADMIN)
    moved = act(client, tid, "assign", assignee_id="eng-2", note="Daniel is off sick").json()
    assert moved["status"] == "assigned" and moved["assigned_name"] == "Sofia Cruz"  # Sofia starts it herself
    assert moved["events"][-1]["action"] == "Reassigned to Sofia Cruz"
    same = act(client, tid, "assign", assignee_id="eng-2").json()
    assert len(same["events"]) == len(moved["events"])  # nothing changed, nothing recorded
    login(ENGINEER)
    assert act(client, tid, "resolve", notes="Replaced the monitor cable.").status_code == 403
    assert tid not in {t["id"] for t in client.get("/api/tickets").json()}
    login(SOFIA)
    assert act(client, tid, "start").json()["status"] == "in_progress"


def test_each_role_sees_only_its_own_queue(client, login):
    login(ASSISTANT)
    start_shift(client)
    t0 = report(client, "pc-03", ["network"], "No network after login.")["id"]
    t2 = report(client, "pc-04", ["peripherals"], "Several keys on the keyboard do not respond.")["id"]
    login(MIKA)
    start_shift(client, "shift-seed-1")
    t1 = report(client, "pc-14", ["display"], "The monitor flickers every few seconds.")["id"]
    login(ADMIN)
    act(client, t1, "assign", assignee_id="engineer")
    act(client, t2, "assign", assignee_id="eng-2")
    assert {t0, t1, t2} <= {t["id"] for t in client.get("/api/tickets").json()}
    login(ENGINEER)
    assert {t["id"] for t in client.get("/api/tickets").json()} == {t1}
    login(SOFIA)
    assert {t["id"] for t in client.get("/api/tickets").json()} == {t2}
    login(ASSISTANT)
    assert {t["id"] for t in client.get("/api/tickets").json()} == {t0, t2}
    login(NINA)
    assert client.get("/api/tickets").json() == []


def test_admin_logs_a_ticket_directly_and_can_assign_it_at_once(client, login):
    login(ADMIN)
    body = {"asset_id": "ap-03", "category": "network", "title": "Wi-Fi down", "description": "Lecturer phoned in."}
    queued = client.post("/api/tickets", json=body).json()
    assert queued["status"] == "new" and queued["created"] is True and queued["created_by_name"] == "Alex Morgan"
    body = {**body, "asset_id": "pc-07", "category": "software", "priority": "low", "assignee_id": "engineer"}
    dispatched = client.post("/api/tickets", json=body).json()
    assert dispatched["status"] == "assigned" and dispatched["assigned_name"] == "Daniel Reyes"
    login(ENGINEER)
    assert dispatched["id"] in {t["id"] for t in client.get("/api/tickets").json()}


def test_ticket_notes_are_for_admins_and_the_assigned_engineer(client, login):
    login(ASSISTANT)
    start_shift(client)
    t0 = report(client, "pc-03", ["network"], "No network after login.")["id"]
    t1 = report(client, "pc-04", ["display"], "The monitor flickers every few seconds.")["id"]
    t2 = report(client, "pc-05", ["peripherals"], "Several keys on the keyboard do not respond.")["id"]
    login(ADMIN)
    act(client, t1, "assign", assignee_id="engineer")
    act(client, t2, "assign", assignee_id="eng-2")
    login(ENGINEER)
    noted = act(client, t1, "comment", comment="Ordered a replacement monitor.").json()
    assert noted["events"][-1]["action"] == "Note added"
    assert act(client, t2, "comment", comment="Peeking").status_code == 404  # Sofia's ticket
    login(ASSISTANT)
    assert act(client, t0, "comment", comment="Still broken").status_code == 403
    login(ADMIN)
    extra = {"comment": "Still down", "assigned_name": "Someone Else"}
    assert act(client, t0, "comment", **extra).status_code == 422  # notes cannot reassign


def test_removing_an_engineer_returns_their_tickets_to_the_new_queue(client, login):
    login(ASSISTANT)
    start_shift(client)
    t1 = report(client, "pc-03", ["display"], "The monitor flickers every few seconds.")["id"]
    login(ADMIN)
    act(client, t1, "assign", assignee_id="engineer")
    assert client.delete("/api/users/engineer").status_code == 200
    ticket = client.get(f"/api/tickets/{t1}").json()
    assert ticket["status"] == "new" and ticket["assigned_to"] is None


# Dashboard and reports


def test_overview_counts_each_step_for_the_signed_in_role(client, login):
    login(ASSISTANT)
    start_shift(client)
    t0 = report(client, "pc-03", ["network"], "No network after login.")["id"]
    t1 = report(client, "pc-04", ["display"], "The monitor flickers every few seconds.")["id"]
    t2 = report(client, "pc-05", ["peripherals"], "Several keys on the keyboard do not respond.")["id"]
    login(ADMIN)
    act(client, t1, "assign", assignee_id="engineer")
    act(client, t2, "assign", assignee_id="eng-2")
    login(ENGINEER)
    act(client, t1, "start")
    login(SOFIA)
    act(client, t2, "start")
    act(client, t2, "resolve", notes="Replaced the keyboard with a spare.")
    login(ADMIN)
    counts = client.get("/api/overview").json()["tickets"]
    assert (counts["new"], counts["in_progress"], counts["resolved"]) == (1, 1, 1)
    login(ENGINEER)
    assert client.get("/api/overview").json()["tickets"]["in_progress"] == 1
    login(ASSISTANT)
    overview = client.get("/api/overview").json()
    assert [s["id"] for s in overview["shifts_today"]] == ["shift-seed-0"] and overview["on_duty"] == 1


def test_reports_are_measured_not_invented(client, login):
    login(ADMIN)
    before = client.get("/api/reports").json()
    assert before["timing"]["minutes_to_fix"] is None and before["timing"]["minutes_to_close"] is None

    login(ASSISTANT)
    start_shift(client)
    tid = report(client)["id"]
    login(ADMIN)
    act(client, tid, "assign", assignee_id="engineer")
    login(ENGINEER)
    act(client, tid, "start")
    act(client, tid, "resolve", notes="Fixed within the test.")
    login(ADMIN)
    act(client, tid, "close")

    after = client.get("/api/reports").json()
    assert after["tickets"]["total"] == before["tickets"]["total"] + 1 and after["tickets"]["closed"] == 1
    assert after["inspections"] == {"total": 1, "passed": 0, "failed": 1}
    assert after["timing"]["minutes_to_fix"] is not None and after["timing"]["minutes_to_fix"] < 1
    assert after["timing"]["minutes_to_close"] < 1 and after["shifts"]["on_duty"] == 1
    lab_a = next(lab for lab in after["labs"] if lab["id"] == "lab-1")
    assert (lab_a["pcs"], lab_a["inspections"], lab_a["failed"]) == (10, 1, 1)
    daniel = next(e for e in after["engineers"] if e["id"] == "engineer")
    assert daniel["resolved"] == 1 and daniel["to_do"] == 0


# Activity log


def test_my_activity_shows_only_my_own_actions(client, login):
    login(ASSISTANT)
    start_shift(client)
    report(client, "pc-05", ["power"], "Will not power on.")
    login(MIKA)
    start_shift(client, "shift-seed-1")

    login(ASSISTANT)
    assert client.get("/api/audit").status_code == 403  # the full log stays admin-only
    mine = client.get("/api/audit/mine").json()
    assert {a["actor_id"] for a in mine} == {"assistant"}
    actions = [a["action"] for a in mine]
    assert "PC inspected" in actions and "Shift started" in actions
    today = datetime.now(MYT).date().isoformat()
    tomorrow = (datetime.now(MYT).date() + timedelta(days=1)).isoformat()
    window = {"start": f"{today}T00:00:00+08:00", "end": f"{tomorrow}T00:00:00+08:00"}
    assert len(client.get("/api/audit/mine", params=window).json()) == len(mine)
    assert client.get("/api/audit/mine", params={"start": f"{tomorrow}T00:00:00+08:00"}).json() == []


def test_audit_date_range_filters_in_campus_time(client, login, mock_db):
    login(ADMIN)
    for i, ts in enumerate(["2026-03-31T23:59:00+08:00", "2026-04-01T00:00:00+08:00", "2026-04-30T23:59:59+08:00"]):
        run(
            mock_db.audit.insert_one(
                {
                    "id": f"range-{i}",
                    "actor_id": "admin",
                    "actor": "Range Test",
                    "action": "Range probe",
                    "detail": ts,
                    "timestamp": ts,
                }
            )
        )

    def ids(params):
        response = client.get("/api/audit", params=params)
        assert response.status_code == 200, response.text
        return {a["id"] for a in response.json() if a["action"] == "Range probe"}

    # start is inclusive, end exclusive, both read as campus time when no offset is given
    assert ids({"start": "2026-04-01T00:00:00", "end": "2026-05-01T00:00:00"}) == {"range-1", "range-2"}
    # an explicit UTC bound is converted: 2026-03-31T16:00Z == 2026-04-01T00:00 MYT
    assert ids({"start": "2026-03-31T16:00:00Z", "end": "2026-04-01T00:00:01+08:00"}) == {"range-1"}
    assert ids({}) == {"range-0", "range-1", "range-2"}
    assert (
        client.get("/api/audit", params={"start": "2026-05-01T00:00:00", "end": "2026-04-01T00:00:00"}).status_code
        == 422
    )


def test_signed_in_user_carries_their_operational_scope(client, login):
    # Seeded accounts are stored without a scope; sign-in and /me must still report the effective one.
    assert login(ASSISTANT)["scope"] == "Computing Lab A"
    assert client.get("/api/auth/me").json()["scope"] == "Computing Lab A"
    assert "password_hash" not in client.get("/api/auth/me").json()
    assert login(MIKA)["scope"] == "Computing Lab B"


# Inventory and team


def test_asset_tags_stay_unique(client, login):
    login(ADMIN)
    duplicate = {"tag": "PC-CL-A-01", "name": "Duplicate", "kind": "PC", "lab_id": "lab-1"}
    assert client.post("/api/assets", json=duplicate).status_code == 409
    assert client.patch("/api/assets/pc-02", json={"tag": "PC-CL-A-01"}).status_code == 409


def test_removed_team_member_can_no_longer_sign_in(client, login):
    login(ADMIN)
    assert client.delete("/api/users/asst-5").status_code == 200
    assert client.delete("/api/users/owner").status_code == 409
    response = client.post("/api/auth/login", json={"email": "kai@apu.edu.my", "password": DEMO_PASSWORD})
    assert response.status_code == 401


def test_browser_may_send_delete_requests(client):
    preflight = client.options(
        "/api/assets/pc-01",
        headers={"Origin": "http://localhost:3000", "Access-Control-Request-Method": "DELETE"},
    )
    assert preflight.status_code == 200
    assert "DELETE" in preflight.headers["access-control-allow-methods"]


# Monitoring


def test_simulated_outage_reports_itself_and_recovers(client, login):
    login(ENGINEER)
    assert client.post("/api/simulation", json={"asset_id": "ap-01", "scenario": "outage"}).json()["affected"] == 1
    snapshot = client.get("/api/monitoring").json()
    assert next(ap for ap in snapshot["aps"] if ap["id"] == "ap-01")["status"] == "offline"
    assert any(alert["asset_id"] == "ap-01" for alert in snapshot["alerts"])
    login(ADMIN)
    [alarm] = [t for t in client.get("/api/tickets").json() if t["asset_id"] == "ap-01"]
    assert alarm["status"] == "new" and alarm["created_by_name"] == "Network Monitoring"

    client.post("/api/simulation", json={"asset_id": "ap-01", "scenario": "normal"})
    snapshot = client.get("/api/monitoring").json()
    assert next(ap for ap in snapshot["aps"] if ap["id"] == "ap-01")["status"] == "online"
    assert not any(alert["asset_id"] == "ap-01" for alert in snapshot["alerts"])
    assert client.get(f"/api/tickets/{alarm['id']}").json()["status"] == "closed"


# Background work


READ_ENDPOINTS = [
    "/api/auth/me",
    "/api/labs",
    "/api/assets",
    "/api/locations",
    "/api/users",
    "/api/shifts",
    "/api/shifts/shift-seed-0/board",
    "/api/checklists",
    "/api/tickets",
    "/api/monitoring",
    "/api/monitoring/ap-01/history",
    "/api/alerts",
    "/api/overview",
    "/api/audit",
    "/api/reports",
]


def test_get_endpoints_do_not_write(client, login, mock_db):
    login(ADMIN)
    before = run(dump(mock_db))
    for path in READ_ENDPOINTS:
        assert client.get(path).status_code == 200, path
    assert run(dump(mock_db)) == before


def test_demo_shifts_follow_the_clock_until_someone_works_them(mock_db):
    import server

    now = datetime.now(MYT)
    run(mock_db.shifts.update_one({"id": "shift-seed-0"}, {"$set": {"start": from_now(-600), "end": from_now(-360)}}))
    run(server.maintenance_tick(0))
    shifts = {s["id"]: s for s in run(mock_db.shifts.find({}).to_list(None))}
    current = shifts["shift-seed-0"]
    assert datetime.fromisoformat(current["start"]) <= now < datetime.fromisoformat(current["end"])
    tomorrow = datetime.fromisoformat(shifts["shift-seed-2"]["start"])
    assert tomorrow.date() == (now + timedelta(days=1)).date() and tomorrow.hour == 8

    # A shift someone started stays where it is, even though the clock has moved on.
    worked = {"start": from_now(-170), "end": from_now(70), "started_at": from_now(-160)}
    run(mock_db.shifts.update_one({"id": "shift-seed-1"}, {"$set": worked}))
    run(server.maintenance_tick(1))
    assert run(mock_db.shifts.find_one({"id": "shift-seed-1"}))["started_at"] == worked["started_at"]

    alerts = run(mock_db.alerts.find({"active": True}).to_list(None))
    assert {"ap-07", "ap-11"} <= {a["asset_id"] for a in alerts}
