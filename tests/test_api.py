"""End-to-end API tests: real FastAPI routes, real auth cookies, in-memory MongoDB seeded like a first start."""

from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from .conftest import DEMO_PASSWORD, dump, run

ADMIN = "admin@apu.edu.my"
ENGINEER = "engineer@apu.edu.my"
SOFIA = "sofia@apu.edu.my"
ASSISTANT = "assistant@apu.edu.my"
MIKA = "mika@apu.edu.my"
NINA = "nina@apu.edu.my"
MYT = ZoneInfo("Asia/Kuala_Lumpur")
ALL_PASS = {"power": "pass", "display": "pass", "peripherals": "pass", "network": "pass", "software": "pass"}


def day(offset_days, hour):
    """A naive campus-local timestamp, the way the roster form sends it."""
    base = datetime.now(MYT).replace(hour=0, minute=0, second=0, microsecond=0, tzinfo=None)
    return (base + timedelta(days=offset_days, hours=hour)).isoformat()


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


def test_role_permissions_are_enforced_by_the_api(client, login):
    login(ASSISTANT)
    assert (
        client.post(
            "/api/assets", json={"tag": "PC-X-01", "name": "Test PC", "kind": "PC", "lab_id": "lab-1"}
        ).status_code
        == 403
    )
    assert client.post("/api/simulation", json={"asset_id": "ap-01", "scenario": "outage"}).status_code == 403
    login(ENGINEER)
    checklist = {"request_id": "req-engineer-1", "asset_id": "pc-05", "checks": ALL_PASS}
    assert client.post("/api/checklists", json=checklist).status_code == 403
    assert client.get("/api/users").status_code == 403


# Checklists


def go_on_duty(client, shift_id="shift-seed-0"):
    """Jamie's seeded shifts: shift-seed-0 is Computing Lab A (pc-01..10), shift-seed-1 Computing Lab B."""
    response = client.post(f"/api/shifts/{shift_id}/acknowledge")
    assert response.status_code == 200, response.text
    return response.json()


def test_failed_checklist_opens_a_ticket_and_replays_safely(client, login):
    login(ASSISTANT)
    go_on_duty(client)
    body = {
        "request_id": "req-0001-abcd",
        "asset_id": "pc-05",
        "checks": {**ALL_PASS, "display": "fail"},
        "notes": "Flicker",
    }
    first = client.post("/api/checklists", json=body).json()
    assert first["result"] == "failed" and first["replayed"] is False
    assert first["shift_id"] == "shift-seed-0"
    assert [t["category"] for t in first["tickets"]] == ["display"]
    # A device fault found during an inspection is a Tier 1 ticket for a Network Engineer, not the assistant.
    ref = first["tickets"][0]
    assert ref["tier"].startswith("Tier 1") and ref["assigned_role"] == "engineer"
    assert ref["assigned_name"] in {"Daniel Reyes", "Sofia Cruz"}

    replay = client.post("/api/checklists", json=body).json()
    assert replay["replayed"] is True and replay["id"] == first["id"]

    changed = {**body, "notes": "Different payload, same key"}
    assert client.post("/api/checklists", json=changed).status_code == 409


def test_inspections_require_an_acknowledged_shift_for_that_lab(client, login):
    login(ASSISTANT)
    body = {"request_id": "req-duty-0001", "asset_id": "pc-05", "checks": ALL_PASS}
    assert client.post("/api/checklists", json=body).status_code == 409  # not acknowledged yet
    go_on_duty(client, "shift-seed-0")
    assert client.post("/api/checklists", json=body).status_code == 200

    login(MIKA)  # on duty in Computing Lab B (shift-seed-1), which does not cover a Lab A workstation
    go_on_duty(client, "shift-seed-1")
    other_lab = {"request_id": "req-duty-0002", "asset_id": "pc-05", "checks": ALL_PASS}
    assert client.post("/api/checklists", json=other_lab).status_code == 409


def test_checklist_needs_all_five_checks_and_a_workstation(client, login):
    login(ASSISTANT)
    go_on_duty(client)
    partial = {"request_id": "req-0002-abcd", "asset_id": "pc-05", "checks": {"power": "pass"}}
    assert client.post("/api/checklists", json=partial).status_code == 422
    on_ap = {"request_id": "req-0003-abcd", "asset_id": "ap-01", "checks": ALL_PASS}
    assert client.post("/api/checklists", json=on_ap).status_code == 422


# Tickets


def incident(asset_id="pc-06", category="power", priority="medium"):
    return {
        "asset_id": asset_id,
        "category": category,
        "title": "No power",
        "description": "Dead PC",
        "priority": priority,
    }


def test_repeat_fault_reports_link_to_one_open_ticket(client, login):
    login(ASSISTANT)
    first = client.post("/api/incidents", json=incident(priority="low")).json()
    assert first["status"] == "open" and first["priority"] == "low"
    login(MIKA)
    second = client.post("/api/incidents", json=incident()).json()
    assert second["id"] == first["id"]
    assert set(second["reporter_ids"]) == {"assistant", "asst-2"}


def test_ticket_lifecycle_rules(client, login):
    login(ASSISTANT)
    ticket = client.post("/api/incidents", json=incident()).json()
    url = f"/api/tickets/{ticket['id']}"
    # A Tier 1 PC fault is routed to an engineer; the reporting assistant cannot work it.
    assert ticket["tier"].startswith("Tier 1") and ticket["assigned_role"] == "engineer"
    assert client.patch(url, json={"status": "in_progress"}).status_code == 403

    owner = ENGINEER if ticket["assigned_to"] == "engineer" else SOFIA
    other = SOFIA if owner == ENGINEER else ENGINEER
    login(other)
    assert client.patch(url, json={"status": "in_progress"}).status_code == 403  # not their ticket

    login(owner)
    long_notes = "Replaced the power supply unit."
    assert client.patch(url, json={"status": "resolved", "resolution_notes": long_notes}).status_code == 409
    started = client.patch(url, json={"status": "in_progress"})
    assert started.status_code == 200, started.text
    assert client.patch(url, json={"status": "resolved", "resolution_notes": "short"}).status_code == 422
    assert client.patch(url, json={"status": "resolved", "resolution_notes": long_notes}).json()["status"] == "resolved"
    assert client.patch(url, json={"status": "in_progress"}).status_code == 409

    recurrence = client.post("/api/incidents", json=incident()).json()
    assert recurrence["id"] != ticket["id"]


def test_network_faults_route_to_tier_2_with_high_priority(client, login):
    login(ASSISTANT)
    ticket = client.post("/api/incidents", json=incident(category="network")).json()
    assert ticket["tier"].startswith("Tier 2") and ticket["assigned_role"] == "engineer"
    assert ticket["priority"] == "high"
    # Load-balanced: the engineer with the fewest unresolved tickets gets it.
    assert ticket["assigned_to"] in {"engineer", "eng-2"}
    other = client.post("/api/incidents", json=incident(asset_id="pc-07", category="network")).json()
    assert other["assigned_to"] in {"engineer", "eng-2"} and other["assigned_to"] != ticket["assigned_to"]


def test_each_role_sees_only_its_own_queue(client, login):
    login(ASSISTANT)
    tier1 = client.post("/api/incidents", json=incident()).json()
    tier2 = client.post("/api/incidents", json=incident(asset_id="pc-07", category="network")).json()
    # Both tiers go to engineers, load-balanced: one each.
    assert {tier1["assigned_to"], tier2["assigned_to"]} == {"engineer", "eng-2"}
    # The reporting assistant can follow both (read-only); another assistant sees neither.
    assert {tier1["id"], tier2["id"]} <= {t["id"] for t in client.get("/api/tickets").json()}
    login(MIKA)
    assert tier1["id"] not in {t["id"] for t in client.get("/api/tickets").json()}
    assert client.get(f"/api/tickets/{tier1['id']}").status_code == 404

    for email, eid in [(ENGINEER, "engineer"), (SOFIA, "eng-2")]:
        login(email)
        visible = {t["id"] for t in client.get("/api/tickets").json()}
        assert visible >= {t["id"] for t in (tier1, tier2) if t["assigned_to"] == eid}
        assert not visible & {t["id"] for t in (tier1, tier2) if t["assigned_to"] != eid}

    login(ADMIN)
    assert {tier1["id"], tier2["id"]} <= {t["id"] for t in client.get("/api/tickets").json()}


# Reports


def test_mean_resolution_time_is_measured_not_invented(client, login):
    login(ADMIN)
    assert client.get("/api/reports").json()["mean_resolution_minutes"] is None

    login(ASSISTANT)
    ticket = client.post("/api/incidents", json=incident()).json()
    login(ENGINEER if ticket["assigned_to"] == "engineer" else SOFIA)
    client.patch(f"/api/tickets/{ticket['id']}", json={"status": "in_progress"})
    client.patch(
        f"/api/tickets/{ticket['id']}", json={"status": "resolved", "resolution_notes": "Fixed within the test."}
    )

    login(ADMIN)
    report = client.get("/api/reports").json()
    assert report["resolved"] == 1
    # Resolved seconds after opening; the old code replaced anything under 5 minutes with a made-up 48+ minutes.
    assert report["mean_resolution_minutes"] < 1
    lab_a = next(lab for lab in report["labs"] if lab["id"] == "lab-1")
    assert lab_a["assets"] > 0


# Shifts


def add_shift(client, start, end, assistant_id="asst-4"):
    return client.post(
        "/api/shifts", json={"assistant_id": assistant_id, "lab_id": "lab-1", "start": start, "end": end}
    )


def test_only_administrators_assign_shifts_in_any_lab_and_window(client, login):
    login(ADMIN)
    windows = [(8, 12), (12, 16), (16, 20)]
    for i, lab in enumerate(["lab-1", "lab-2", "lab-3"]):
        for j, (start, end) in enumerate(windows):
            response = client.post(
                "/api/shifts",
                json={"assistant_id": "asst-5", "lab_id": lab, "start": day(10 + i, start), "end": day(10 + i, end)},
            )
            assert response.status_code == 200, (lab, start, response.text)
            assert response.json()["assistant_id"] == "asst-5" and response.json()["lab_id"] == lab
    # Computing Lab C (lab-4) has access points but no workstations: nothing to inspect, so no shift.
    empty_lab = {"assistant_id": "asst-5", "lab_id": "lab-4", "start": day(30, 8), "end": day(30, 12)}
    refused = client.post("/api/shifts", json=empty_lab)
    assert refused.status_code == 422 and "no workstations" in refused.json()["detail"]
    # Only active IT Assistants can be given a shift.
    assert add_shift(client, day(20, 8), day(20, 12), assistant_id="engineer").status_code == 422
    assert add_shift(client, day(20, 8), day(20, 12), assistant_id="nobody").status_code == 422

    for email in (ENGINEER, ASSISTANT):
        login(email)
        assert add_shift(client, day(21, 8), day(21, 12)).status_code == 403


def test_new_assistant_can_inspect_right_after_acknowledging(client, login):
    login(ADMIN)
    password = "NeymarDemo2026!"
    new = client.post(
        "/api/users",
        json={"name": "Neymar Junior", "email": "neymar@apu.edu.my", "role": "assistant", "password": password},
    ).json()
    now_myt = datetime.now(MYT)
    start = now_myt.replace(minute=0, second=0, microsecond=0)
    shift = client.post(
        "/api/shifts",
        json={
            "assistant_id": new["id"],
            "lab_id": "lab-1",
            "start": start.isoformat(),
            "end": (start + timedelta(hours=1)).isoformat(),
        },
    )
    assert shift.status_code == 200, shift.text

    response = client.post("/api/auth/login", json={"email": "neymar@apu.edu.my", "password": password})
    assert response.status_code == 200, response.text
    mine = [s for s in client.get("/api/shifts").json() if s["assistant_id"] == new["id"]]
    assert [s["duty_state"] for s in mine] == ["awaiting_ack"]
    ack = client.post(f"/api/shifts/{mine[0]['id']}/acknowledge").json()
    assert ack["duty_state"] == "on_duty" and ack["workstations"] == 10
    lab_pcs = [a for a in client.get("/api/assets").json() if a["kind"] == "PC" and a["lab_id"] == "lab-1"]
    assert len(lab_pcs) == 10
    body = {"request_id": "req-neymar-0001", "asset_id": lab_pcs[0]["id"], "checks": ALL_PASS}
    assert client.post("/api/checklists", json=body).status_code == 200


def test_roster_rejects_overlaps_including_across_midnight(client, login):
    login(ADMIN)
    assert add_shift(client, day(2, 22), day(3, 2)).status_code == 200
    assert add_shift(client, day(3, 1), day(3, 3)).status_code == 409
    assert add_shift(client, day(3, 2), day(3, 6)).status_code == 200
    assert add_shift(client, day(4, 10), day(4, 9)).status_code == 422
    assert add_shift(client, day(4, 0), day(5, 1)).status_code == 422


def test_acknowledge_complete_and_cancel_are_safe_to_repeat(client, login):
    login(ADMIN)
    shift = add_shift(client, day(2, 8), day(2, 12)).json()
    login(NINA)
    first_ack = client.post(f"/api/shifts/{shift['id']}/acknowledge").json()
    assert first_ack["status"] == "acknowledged"
    assert (
        client.post(f"/api/shifts/{shift['id']}/acknowledge").json()["acknowledged_at"] == first_ack["acknowledged_at"]
    )

    note = "Lab closed for an exam, no inspections."
    done = client.post(f"/api/shifts/{shift['id']}/complete", json={"handover_notes": note}).json()
    again = client.post(f"/api/shifts/{shift['id']}/complete", json={"handover_notes": "Second try"}).json()
    assert again["completed_at"] == done["completed_at"] and done["handover_notes"].endswith(note)

    login(ADMIN)
    assert client.post(f"/api/shifts/{shift['id']}/cancel").status_code == 409


def test_only_the_assigned_assistant_works_a_shift(client, login):
    login(ADMIN)
    shift = add_shift(client, day(2, 8), day(2, 12)).json()  # Nina's shift
    url = f"/api/shifts/{shift['id']}"
    assert client.post(f"{url}/acknowledge").status_code == 403  # admins plan, they don't work shifts
    login(MIKA)
    assert client.post(f"{url}/acknowledge").status_code == 403
    login(NINA)
    assert client.post(f"{url}/complete", json={"handover_notes": "Nothing to report today"}).status_code == 409
    ack = client.post(f"{url}/acknowledge").json()
    assert ack["inspected"] == 0 and ack["workstations"] == 10
    # Uninspected workstations need an explanation before handover.
    assert client.post(f"{url}/complete", json={"handover_notes": ""}).status_code == 422
    done = client.post(f"{url}/complete", json={"handover_notes": "Lab booked for exams all morning."})
    assert done.status_code == 200 and done.json()["handover_notes"].startswith("0/10 workstations inspected")


def test_handover_summary_counts_this_shifts_inspections(client, login):
    login(ASSISTANT)
    go_on_duty(client)
    for i, pc in enumerate(["pc-01", "pc-02"]):
        checks = {**ALL_PASS, "power": "fail"} if i else ALL_PASS
        body = {"request_id": f"req-handover-{i}", "asset_id": pc, "checks": checks, "notes": "Seen on duty"}
        assert client.post("/api/checklists", json=body).status_code == 200
    shift = next(s for s in client.get("/api/shifts").json() if s["id"] == "shift-seed-0")
    assert (shift["inspected"], shift["workstations"], shift["faults_logged"]) == (2, 10, 1)


def test_duty_state_is_the_single_rule_for_both_modules():
    from core import duty_state

    at = datetime(2026, 11, 21, 10, 0, tzinfo=MYT)

    def shift(start_h, end_h, day=0, **extra):
        base = datetime(2026, 11, 21, tzinfo=MYT) + timedelta(days=day)
        return {
            "start": (base + timedelta(hours=start_h)).isoformat(),
            "end": (base + timedelta(hours=end_h)).isoformat(),
            **extra,
        }

    ack = {"acknowledged_at": "2026-11-21T07:55:00+08:00"}
    assert duty_state(shift(8, 12, **ack), at) == "on_duty"
    assert duty_state(shift(16, 20, **ack), at) == "on_duty"  # acknowledged for later today
    assert duty_state(shift(8, 12, day=1, **ack), at) == "accepted"  # tomorrow: not on duty yet
    assert duty_state(shift(8, 12, day=-1, **ack), at) == "handover_due"  # yesterday, never handed over
    assert duty_state(shift(8, 12), at) == "awaiting_ack"
    assert duty_state(shift(16, 20), at) == "awaiting_ack"
    assert duty_state(shift(8, 9), at) == "missed"
    assert duty_state(shift(8, 12, day=2), at) == "upcoming"
    assert duty_state(shift(8, 12, completed_at="x", **ack), at) == "completed"
    assert duty_state(shift(8, 12, cancelled=True), at) == "cancelled"


def test_shift_list_reports_duty_state_and_inspections_follow_it(client, login):
    login(ASSISTANT)
    seeded = next(s for s in client.get("/api/shifts").json() if s["id"] == "shift-seed-0")
    assert seeded["duty_state"] == "awaiting_ack" and seeded["on_duty"] is False
    body = {"request_id": "req-follow-0001", "asset_id": "pc-05", "checks": ALL_PASS}
    assert client.post("/api/checklists", json=body).status_code == 409
    assert go_on_duty(client)["on_duty"] is True
    assert client.post("/api/checklists", json=body).status_code == 200


def test_inspections_are_refused_on_a_future_or_past_shift(client, login):
    login(ADMIN)
    future = add_shift(client, day(1, 8), day(1, 12), assistant_id="asst-4").json()
    past = add_shift(client, day(-1, 8), day(-1, 12), assistant_id="asst-4").json()
    login(NINA)
    assert client.post(f"/api/shifts/{future['id']}/acknowledge").json()["duty_state"] == "accepted"
    body = {"request_id": "req-future-0001", "asset_id": "pc-05", "checks": ALL_PASS}
    assert client.post("/api/checklists", json=body).status_code == 409
    # Yesterday's shift was never acknowledged: it is missed and can no longer be acknowledged.
    assert client.post(f"/api/shifts/{past['id']}/acknowledge").status_code == 409


def test_assistants_see_only_their_own_inspections(client, login):
    login(ASSISTANT)
    go_on_duty(client)
    body = {"request_id": "req-scope-0001", "asset_id": "pc-05", "checks": ALL_PASS}
    saved = client.post("/api/checklists", json=body).json()
    assert saved["id"] in {c["id"] for c in client.get("/api/checklists").json()}
    login(MIKA)
    assert saved["id"] not in {c["id"] for c in client.get("/api/checklists").json()}
    assert client.get(f"/api/checklists/{saved['id']}").status_code == 404
    login(ENGINEER)
    assert client.get("/api/checklists").json() == []
    login(ADMIN)
    assert saved["id"] in {c["id"] for c in client.get("/api/checklists").json()}


def test_my_activity_shows_only_my_own_actions(client, login):
    login(ASSISTANT)
    go_on_duty(client)
    body = {
        "request_id": "req-mine-0001",
        "asset_id": "pc-05",
        "checks": {**ALL_PASS, "power": "fail"},
        "notes": "No power",
    }
    assert client.post("/api/checklists", json=body).status_code == 200
    login(MIKA)
    go_on_duty(client, "shift-seed-1")

    login(ASSISTANT)
    assert client.get("/api/audit").status_code == 403  # the full log stays admin-only
    mine = client.get("/api/audit/mine").json()
    assert {a["actor_id"] for a in mine} == {"assistant"}
    actions = [a["action"] for a in mine]
    assert "Checklist submitted" in actions and "Shift acknowledged" in actions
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


def test_admin_assigns_tickets_but_only_engineers_work_them(client, login, mock_db):
    login(ADMIN)
    # Reported by the admin, so nobody is auto-assigned from an inspection; routing load-balances engineers.
    ticket = client.post("/api/incidents", json=incident(category="network")).json()
    url = f"/api/tickets/{ticket['id']}"
    run(mock_db.tickets.update_one({"id": ticket["id"]}, {"$set": {"assigned_to": None, "assigned_name": None}}))

    # Oversight role: no hands-on status changes.
    assert client.patch(url, json={"status": "in_progress"}).status_code == 403
    # A Tier 2 ticket can only go to an active Network Engineer.
    assert client.post(f"{url}/assign", json={"assignee_id": "assistant"}).status_code == 422
    assert client.post(f"{url}/assign", json={"assignee_id": "nobody"}).status_code == 422
    assert client.post("/api/tickets/missing/assign", json={"assignee_id": "eng-2"}).status_code == 404
    assigned = client.post(f"{url}/assign", json={"assignee_id": "eng-2", "note": "Please check the uplink"})
    assert assigned.status_code == 200, assigned.text
    body = assigned.json()
    assert body["assigned_to"] == "eng-2" and body["assigned_name"] == "Sofia Cruz" and body["status"] == "open"
    assert body["events"][-1]["action"] == "Assigned to Sofia Cruz"
    assert body["events"][-1]["notes"] == "Please check the uplink"
    # Same assignee again is a no-op; a different one is recorded as a reassignment.
    assert len(client.post(f"{url}/assign", json={"assignee_id": "eng-2"}).json()["events"]) == len(body["events"])
    again = client.post(f"{url}/assign", json={"assignee_id": "engineer"}).json()
    assert again["assigned_name"] == "Daniel Reyes" and again["events"][-1]["action"] == "Reassigned to Daniel Reyes"
    assert run(mock_db.audit.count_documents({"action": "Ticket assigned", "resource_id": ticket["id"]})) == 2

    login(SOFIA)
    assert client.patch(url, json={"status": "in_progress"}).status_code == 403  # reassigned to Daniel
    login(ENGINEER)
    assert client.post(f"{url}/assign", json={"assignee_id": "eng-2"}).status_code == 403
    assert client.patch(url, json={"status": "in_progress"}).status_code == 200
    resolved = client.patch(url, json={"status": "resolved", "resolution_notes": "Replaced the patch cable."})
    assert resolved.json()["status"] == "resolved"

    login(ADMIN)
    assert client.post(f"{url}/assign", json={"assignee_id": "eng-2"}).status_code == 409


def test_tier_1_tickets_are_fixed_by_engineers(client, login):
    login(ADMIN)
    ticket = client.post("/api/incidents", json=incident(asset_id="pc-08")).json()
    url = f"/api/tickets/{ticket['id']}"
    assert ticket["tier"].startswith("Tier 1") and ticket["assigned_role"] == "engineer"
    # Assistants report faults; they are never assignees.
    assert client.post(f"{url}/assign", json={"assignee_id": "asst-2"}).status_code == 422
    target = "eng-2" if ticket["assigned_to"] == "engineer" else "engineer"
    assert client.post(f"{url}/assign", json={"assignee_id": target}).status_code == 200
    login(MIKA)
    assert client.patch(url, json={"status": "in_progress"}).status_code == 403
    login(SOFIA if target == "eng-2" else ENGINEER)
    assert client.patch(url, json={"status": "in_progress"}).status_code == 200


def test_ticket_notes_cannot_reassign(client, login):
    login(ASSISTANT)
    ticket = client.post("/api/incidents", json=incident()).json()
    response = client.post(
        f"/api/tickets/{ticket['id']}/comment", json={"comment": "Still down", "assigned_name": "Someone Else"}
    )
    assert response.status_code == 422


def test_signed_in_user_carries_their_operational_scope(client, login):
    # Seeded accounts are stored without a scope; sign-in and /me must still report the effective one.
    assert login(ASSISTANT)["scope"] == "Computing Lab A"
    assert client.get("/api/auth/me").json()["scope"] == "Computing Lab A"
    assert "password_hash" not in client.get("/api/auth/me").json()
    assert login(MIKA)["scope"] == "Computing Lab B"


def test_cancelling_twice_writes_one_audit_entry(client, login, mock_db):
    login(ADMIN)
    shift = add_shift(client, day(2, 13), day(2, 17)).json()
    assert client.post(f"/api/shifts/{shift['id']}/cancel").status_code == 200
    assert client.post(f"/api/shifts/{shift['id']}/cancel").status_code == 200
    assert run(mock_db.audit.count_documents({"action": "Shift cancelled", "resource_id": shift["id"]})) == 1


# Inventory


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


def test_simulated_outage_shows_up_and_recovers(client, login):
    login(ENGINEER)
    assert client.post("/api/simulation", json={"asset_id": "ap-01", "scenario": "outage"}).json()["affected"] == 1
    snapshot = client.get("/api/monitoring").json()
    assert next(ap for ap in snapshot["aps"] if ap["id"] == "ap-01")["status"] == "offline"
    assert any(alert["asset_id"] == "ap-01" for alert in snapshot["alerts"])

    client.post("/api/simulation", json={"asset_id": "ap-01", "scenario": "normal"})
    snapshot = client.get("/api/monitoring").json()
    assert next(ap for ap in snapshot["aps"] if ap["id"] == "ap-01")["status"] == "online"
    assert not any(alert["asset_id"] == "ap-01" for alert in snapshot["alerts"])


# Background work


READ_ENDPOINTS = [
    "/api/auth/me",
    "/api/labs",
    "/api/assets",
    "/api/locations",
    "/api/users",
    "/api/shifts",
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


def test_maintenance_tick_creates_reminders_and_moves_demo_shifts_to_today(mock_db):
    import server

    run(server.maintenance_tick(0))
    shifts = run(mock_db.shifts.find({"cancelled": False}).to_list(None))
    reminders = run(mock_db.reminders.find({}).to_list(None))
    assert {r["shift_id"] for r in reminders} == {s["id"] for s in shifts}

    morning = next(s for s in shifts if s["id"] == "shift-seed-0")
    start = datetime.fromisoformat(morning["start"])
    assert start.date() == datetime.now(MYT).date() and start.hour == 8

    alerts = run(mock_db.alerts.find({"active": True}).to_list(None))
    assert {"ap-07", "ap-11"} <= {a["asset_id"] for a in alerts}
