"""Critical flows, end to end through the real FastAPI app: HTTP → middleware → auth → RBAC → MongoDB.

Run this file on its own (from the project root), one line per test:
    backend/.venv/bin/pytest tests/test_critical_flows.py -v

The database is an in-memory MongoDB (mongomock-motor) seeded exactly like a first start, fresh for every test,
so no running MongoDB is needed and tests cannot affect each other. The seeded data the tests lean on:
  - Jamie Santos (IT Assistant) has shift-seed-0 in Computing Lab A (pc-01 … pc-10), happening now
  - INC-1001 (ticket-seed-0, pc-03) is New, INC-1002 (ticket-seed-1) is In Progress with Daniel Reyes

Sections:
  1. Authentication       sign in, session cookies, refresh, sign out, wrong passwords, rate limiting
  2. Role-based access    assistants and engineers are refused every admin-only endpoint, and it is audited
  3. Shift workflow       admin assigns → assistant sees it → acknowledges by starting it → hands over
  4. Equipment checklist  an inspection is saved, then read back: list, by id, and on the shift board
  5. Incident reporting   a failed check opens a ticket → assigned → in progress → resolved → closed
"""

import pytest

from .conftest import DEMO_PASSWORD
from .helpers import ADMIN, ASSISTANT, ENGINEER, MIKA, NINA, act, add_shift, day, inspect, report, start_shift

# ---- 1. Authentication -----------------------------------------------------------------------------------------


def test_sign_in_returns_the_user_and_sets_httponly_session_cookies(client):
    response = client.post("/api/auth/login", json={"email": ASSISTANT, "password": DEMO_PASSWORD})

    assert response.status_code == 200
    user = response.json()
    assert user["role"] == "assistant" and user["name"] == "Jamie Santos"
    assert "password_hash" not in user  # the hash never leaves the server
    cookies = " ".join(response.headers.get_list("set-cookie"))
    assert "access_token=" in cookies and "refresh_token=" in cookies
    assert cookies.count("HttpOnly") == 2  # page JavaScript cannot read either cookie
    assert client.get("/api/auth/me").json()["email"] == ASSISTANT


def test_wrong_password_and_unknown_email_get_the_same_answer(client):
    wrong = client.post("/api/auth/login", json={"email": ASSISTANT, "password": "not-my-password"})
    unknown = client.post("/api/auth/login", json={"email": "nobody@apu.edu.my", "password": "not-my-password"})

    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json() == unknown.json()  # the reply never reveals which emails have accounts


@pytest.mark.parametrize("path", ["/api/auth/me", "/api/shifts", "/api/tickets", "/api/checklists", "/api/users"])
def test_requests_without_a_session_are_refused(client, path):
    assert client.get(path).status_code == 401


def test_refresh_token_renews_the_session_but_an_access_token_cannot(client, login):
    tokens = login(ASSISTANT)
    client.cookies.clear()  # like a browser that blocks third-party cookies: only the stored tokens are left

    renewed = client.post("/api/auth/refresh", headers={"X-Refresh-Token": tokens["refresh_token"]})
    assert renewed.status_code == 200 and renewed.json()["access_token"]

    client.cookies.clear()
    misused = client.post("/api/auth/refresh", headers={"X-Refresh-Token": tokens["access_token"]})
    assert misused.status_code == 401


def test_sign_out_ends_the_session_on_the_server(client, login):
    tokens = login(ASSISTANT)
    assert client.post("/api/auth/logout").status_code == 200

    assert client.get("/api/auth/me").status_code == 401
    # Even a copied token stops working: the session it points to was deleted.
    client.cookies.clear()
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {tokens['access_token']}"}).status_code == 401


def test_repeated_wrong_passwords_are_rate_limited(client):
    attempt = {"email": MIKA, "password": "guessing-again"}
    for _ in range(10):
        assert client.post("/api/auth/login", json=attempt).status_code == 401

    blocked = client.post("/api/auth/login", json=attempt)
    assert blocked.status_code == 429
    assert "15 minutes" in blocked.json()["detail"]


# ---- 2. Role-based access control ------------------------------------------------------------------------------

# Every endpoint an administrator alone may use, with a valid body so the request reaches the permission check.
ADMIN_ONLY = [
    ("GET", "/api/users", None),
    ("POST", "/api/users", {"name": "New Person", "email": "new.person@apu.edu.my", "role": "assistant"}),
    ("PATCH", "/api/users/engineer", {"name": "Renamed"}),
    ("DELETE", "/api/users/engineer", None),
    ("POST", "/api/assets", {"tag": "PC-X-01", "name": "Test PC", "kind": "PC", "lab_id": "lab-1"}),
    ("DELETE", "/api/assets/pc-01", None),
    ("POST", "/api/locations", {"code": "B-09", "name": "Room 9", "block": "Block B", "level": "Level 1", "room": "9"}),
    ("POST", "/api/shifts", {"assistant_id": "asst-4", "lab_id": "lab-1", "start": day(1, 9), "end": day(1, 13)}),
    ("POST", "/api/shifts/shift-seed-0/cancel", None),
    (
        "POST",
        "/api/tickets",
        {"asset_id": "pc-05", "category": "power", "title": "No power", "description": "Dead PC, no lights at all."},
    ),
    ("POST", "/api/tickets/ticket-seed-0/assign", {"assignee_id": "engineer"}),
    ("POST", "/api/tickets/ticket-seed-0/close", {"notes": "Checked it, nothing wrong."}),
    ("GET", "/api/audit", None),
    ("GET", "/api/reports", None),
]


@pytest.mark.parametrize("email", [ASSISTANT, ENGINEER], ids=["assistant", "engineer"])
@pytest.mark.parametrize("method,path,body", ADMIN_ONLY, ids=[f"{m} {p}" for m, p, _ in ADMIN_ONLY])
def test_admin_only_endpoints_refuse_other_roles(client, login, email, method, path, body):
    """The frontend hides these screens, but the API is the real gate: calling it directly must fail too."""
    login(email)
    response = client.request(method, path, json=body)

    assert response.status_code == 403, response.text
    assert response.json() == {"detail": "Your role cannot perform this action."}


@pytest.mark.parametrize("path", ["/api/users", "/api/audit", "/api/reports"])
def test_the_same_endpoints_work_for_an_administrator(client, login, path):
    login(ADMIN)  # the positive control: the 403s above come from the role, not from a broken endpoint
    assert client.get(path).status_code == 200


def test_every_refusal_is_recorded_in_the_audit_log(client, login):
    login(ASSISTANT)
    client.get("/api/users")

    login(ADMIN)
    denied = [a for a in client.get("/api/audit").json() if a["action"] == "Access denied"]
    assert denied and denied[0]["actor"] == "Jamie Santos" and denied[0]["detail"] == "users"


def test_assistants_only_see_their_own_records(client, login):
    login(ASSISTANT)
    start_shift(client, "shift-seed-0")
    t_jamie = report(client, pc="pc-03", fail=("network",), notes="No network after login.")
    login(MIKA)
    start_shift(client, "shift-seed-1")
    t_mika = report(client, pc="pc-14", fail=("display",), notes="The monitor flickers every few seconds.")
    assert {s["assistant_id"] for s in client.get("/api/shifts").json()} == {"asst-2"}
    # Mika reported her own ticket; Jamie's ticket is invisible to Mika, even by id.
    assert {t["number"] for t in client.get("/api/tickets").json()} == {t_mika["number"]}
    assert client.get(f"/api/tickets/{t_jamie['id']}").status_code == 404


# ---- 3. Shift assignment and acknowledgement -------------------------------------------------------------------


def test_admin_assigns_a_shift_and_the_assistant_sees_it(client, login):
    login(ADMIN)
    created = add_shift(client, day(1, 9), day(1, 13), assistant_id="asst-4", lab_id="lab-1")
    assert created.status_code == 200
    shift = created.json()
    assert shift["state"] == "scheduled" and shift["assistant_name"] == "Nina Ramos"
    assert shift["workstations"] == 10  # the PCs Nina will inspect in Computing Lab A

    login(NINA)
    mine = client.get("/api/shifts").json()
    assert [s["id"] for s in mine] == [shift["id"]]
    assert mine[0]["can_start"] is False  # tomorrow's shift cannot be started yet
    assert client.post(f"/api/shifts/{shift['id']}/start").status_code == 409


def test_overlapping_shifts_for_one_assistant_are_refused(client, login):
    login(ADMIN)
    assert add_shift(client, day(1, 9), day(1, 13), assistant_id="asst-4").status_code == 200

    overlap = add_shift(client, day(1, 11), day(1, 15), assistant_id="asst-4", lab_id="lab-2")
    assert overlap.status_code == 409 and "overlaps" in overlap.json()["detail"]


def test_assistant_acknowledges_by_starting_and_hands_over_at_the_end(client, login):
    login(ASSISTANT)
    started = start_shift(client, "shift-seed-0")
    assert started["state"] == "on_duty" and started["started_at"]

    # Nothing inspected yet, so ending needs a handover note saying why.
    silent = client.post("/api/shifts/shift-seed-0/end", json={"handover_notes": ""})
    assert silent.status_code == 422 and "were not inspected" in silent.json()["detail"]

    note = {"handover_notes": "Lab closed early for an exam; PCs not inspected."}
    ended = client.post("/api/shifts/shift-seed-0/end", json=note).json()
    assert ended["state"] == "completed" and ended["handover_notes"] == note["handover_notes"]

    login(ADMIN)  # the administrator sees the handover on the roster
    roster = {s["id"]: s for s in client.get("/api/shifts").json()}
    assert roster["shift-seed-0"]["state"] == "completed"


def test_only_the_assigned_assistant_can_start_a_shift(client, login):
    login(MIKA)
    response = client.post("/api/shifts/shift-seed-0/start")  # Jamie's shift
    assert response.status_code == 403


# ---- 4. Equipment checklist retrieval --------------------------------------------------------------------------


def test_a_saved_inspection_can_be_read_back_three_ways(client, login):
    login(ASSISTANT)
    start_shift(client)
    saved = inspect(client, "pc-01")
    assert saved.status_code == 200
    inspection_id = saved.json()["id"]

    # 1. In the assistant's list of inspections
    assert inspection_id in [c["id"] for c in client.get("/api/checklists").json()]
    # 2. By id, with all five checks and the shift it belongs to
    one = client.get(f"/api/checklists/{inspection_id}").json()
    assert one["result"] == "passed" and one["asset_tag"] == "PC-CL-A-01"
    assert set(one["checks"]) == {"power", "display", "peripherals", "network", "software"}
    assert one["shift_id"] == "shift-seed-0" and "fingerprint" not in one  # internal fields stay internal
    # 3. On the shift board, next to every other PC in the lab
    board = client.get("/api/shifts/shift-seed-0/board").json()
    pc = next(p for p in board["pcs"] if p["id"] == "pc-01")
    assert pc["inspection"]["id"] == inspection_id
    assert board["shift"]["inspected"] == 1 and board["shift"]["workstations"] == 10


def test_inspections_are_private_to_the_assistant_and_visible_to_admins(client, login):
    login(ASSISTANT)
    start_shift(client)
    inspection_id = inspect(client, "pc-02").json()["id"]

    login(MIKA)
    assert client.get(f"/api/checklists/{inspection_id}").status_code == 404
    login(ADMIN)
    assert client.get(f"/api/checklists/{inspection_id}").json()["created_by_name"] == "Jamie Santos"


def test_an_inspection_needs_an_on_duty_shift_and_all_five_checks(client, login):
    login(ASSISTANT)
    not_on_duty = inspect(client, "pc-01")
    assert not_on_duty.status_code == 409 and "Start your shift" in not_on_duty.json()["detail"]

    start_shift(client)
    partial = client.post(
        "/api/checklists",
        json={"request_id": "req-partial-1", "asset_id": "pc-01", "checks": {"power": "pass"}, "notes": ""},
    )
    assert partial.status_code == 422


# ---- 5. Incident reporting -------------------------------------------------------------------------------------


def test_a_failed_check_opens_a_ticket_in_the_admin_queue(client, login):
    login(ASSISTANT)
    start_shift(client)
    ticket = report(client, pc="pc-05", fail=("display",), notes="Screen stays black after boot.")
    assert ticket["status"] == "new" and ticket["new"] is True

    login(ADMIN)
    queued = client.get(f"/api/tickets/{ticket['id']}").json()
    assert queued["asset_tag"] == "PC-CL-A-05" and queued["failed_checks"] == ["display"]
    assert queued["created_by_name"] == "Jamie Santos" and queued["assigned_to"] is None
    assert queued["priority"] == "medium" and queued["due_at"]  # medium: due 24 hours after the report


def test_a_ticket_moves_through_every_step_to_a_verified_fix(client, login):
    login(ASSISTANT)
    start_shift(client)
    ticket_id = report(client)["id"]

    login(ADMIN)
    assert act(client, ticket_id, "assign", assignee_id="engineer", priority="high").json()["status"] == "assigned"
    login(ENGINEER)
    assert act(client, ticket_id, "start").json()["status"] == "in_progress"
    resolved = act(client, ticket_id, "resolve", notes="Replaced the faulty HDMI cable.")
    assert resolved.json()["status"] == "resolved"
    login(ADMIN)
    closed = act(client, ticket_id, "close").json()
    assert closed["status"] == "closed"

    steps = [e["action"] for e in closed["events"]]
    assert steps == ["Fault reported", "Assigned to Daniel Reyes", "Priority set to High", "Work started"] + [
        "Resolved",
        "Closed: fix verified",
    ]


def test_a_second_report_on_the_same_pc_joins_its_open_ticket(client, login):
    login(ASSISTANT)
    start_shift(client)
    first = report(client, pc="pc-06", fail=("power",), notes="Does not power on at all.")
    second = report(client, pc="pc-06", fail=("display",), notes="Still dead, and no picture either.")

    assert second["id"] == first["id"] and second["new"] is False  # one open ticket per device, no duplicates


def test_a_fault_must_be_described_and_steps_cannot_be_skipped(client, login):
    login(ASSISTANT)
    start_shift(client)
    undescribed = inspect(client, "pc-07", fail=("network",), notes="")
    assert undescribed.status_code == 422 and "Describe what is wrong" in undescribed.json()["detail"]
    unassigned = report(client, pc="pc-03", fail=("network",), notes="No network after login.")

    login(ENGINEER)
    # The ticket is still New: an engineer cannot start it before an administrator assigns it.
    assert act(client, unassigned["id"], "start").status_code == 403
