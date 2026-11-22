"""Operational flows over HTTP: sessions, tickets, monitoring tools, cron, startup."""

import os
import sys

import pytest

from .conftest import DEMO_PASSWORD, run
from .helpers import ADMIN, ASSISTANT, ENGINEER

# Sessions and profile


def test_refresh_issues_new_tokens_for_a_live_session(client, login):
    login(ASSISTANT)
    assert client.post("/api/auth/refresh").json()["email"] == ASSISTANT
    client.post("/api/auth/logout")
    assert client.post("/api/auth/refresh").status_code == 401


def test_role_buttons_sign_in_as_that_role(client):
    assert client.post("/api/auth/demo", json={"role": "engineer"}).json()["role"] == "engineer"
    assert client.post("/api/auth/demo", json={"role": "nobody"}).status_code == 404


def test_password_recovery_is_simulated(client):
    message = client.post("/api/auth/forgot-password", json={"email": ASSISTANT}).json()["message"]
    assert message.startswith("SIMULATED")


def test_profile_rename_follows_to_the_roster(client, login):
    login(ASSISTANT)
    assert client.patch("/api/auth/profile", json={"name": "Jamie S."}).json()["name"] == "Jamie S."
    seeded = next(s for s in client.get("/api/shifts").json() if s["assistant_id"] == "assistant")
    assert seeded["assistant_name"] == "Jamie S."
    assert client.patch("/api/auth/profile", json={"email": "mika@apu.edu.my"}).status_code == 409


def test_profile_password_change(client, login):
    login(ASSISTANT)
    change = {"current_password": DEMO_PASSWORD, "new_password": "NewSecret2026"}
    assert client.patch("/api/auth/profile", json=change).status_code == 200
    assert client.patch("/api/auth/profile", json={"new_password": "Another2026"}).status_code == 422
    client.post("/api/auth/logout")
    assert client.post("/api/auth/login", json={"email": ASSISTANT, "password": "NewSecret2026"}).status_code == 200


# Inspections and tickets


def test_ticket_detail_and_troubleshooting_notes(client, login):
    login(ASSISTANT)
    client.post("/api/shifts/shift-seed-0/start")
    created = client.post(
        "/api/checklists",
        json={
            "request_id": "req-ops-ticket-1",
            "asset_id": "pc-03",
            "checks": {k: "fail" if k == "network" else "pass" for k in ("power", "display", "peripherals", "network", "software")},
            "notes": "No network after login: the port light is off.",
        },
    ).json()["ticket"]
    tid = created["id"]

    login(ENGINEER)
    # INC-1001 is New (unassigned): not in Daniel's queue until an administrator assigns it.
    assert client.get(f"/api/tickets/{tid}").status_code == 404
    assert client.post(f"/api/tickets/{tid}/comment", json={"comment": "Peeking"}).status_code == 404
    login(ADMIN)
    assert client.post(f"/api/tickets/{tid}/assign", json={"assignee_id": "engineer"}).status_code == 200
    login(ENGINEER)
    assert client.get(f"/api/tickets/{tid}").json()["number"] == "INC-1001"
    assert client.get("/api/tickets/missing").status_code == 404
    noted = client.post(f"/api/tickets/{tid}/comment", json={"comment": "Reseated the cable"}).json()
    assert noted["events"][-1]["action"] == "Note added"


# Monitoring tools


def test_diagnose_and_remediate_an_access_point(client, login):
    login(ENGINEER)
    client.post("/api/simulation", json={"asset_id": "ap-03", "scenario": "outage"})
    diagnosis = client.post("/api/monitoring/ap-03/diagnose").json()
    assert diagnosis["status"] == "offline" and diagnosis["packet_loss_pct"] == 100
    fixed = client.post("/api/monitoring/ap-03/remediate", json={"action": "reboot_poe"}).json()
    assert fixed["status"] == "online" and fixed["asset"]["status"] == "online"
    assert client.post("/api/monitoring/sample").status_code == 200


def test_history_for_an_unknown_access_point_is_404(client, login):
    login(ENGINEER)
    assert client.get("/api/monitoring/pc-01/history").status_code == 404


# Scheduler endpoint


def cron(client, run_id="run-1", secret=None, body=None):
    headers = {"Authorization": f"Bearer {secret or os.environ['WEBHOOK_CRON_SECRET']}", "X-Webhook-Id": run_id}
    return client.post("/api/cron/maintain", headers=headers, json=body or {"event": "schedule.triggered"})


def test_cron_needs_the_secret_and_a_valid_envelope(client):
    assert client.post("/api/cron/maintain", json={"event": "schedule.triggered"}).status_code == 401
    assert cron(client, secret="wrong").status_code == 401
    assert cron(client, body={"event": "something.else"}).status_code == 400


def test_cron_runs_once_per_run_id(client, mock_db):
    first = cron(client)
    assert first.status_code == 202 and first.json() == {"accepted": True}
    assert cron(client).json() == {"accepted": True, "duplicate": True}
    assert run(mock_db.cron_runs.find_one({"run_id": "run-1"}))["status"] == "complete"


# Startup and the reset script


def test_startup_seeds_runs_a_tick_and_answers_health(mock_db):
    from fastapi.testclient import TestClient

    from server import app

    run(mock_db.users.update_one({"id": "asst-5"}, {"$set": {"email": "kai@atlas.demo"}}))
    with TestClient(app, base_url="https://testserver") as client:
        assert client.get("/api/health").json()["status"] == "ok"
    # The seed migrates old demo addresses, and the startup tick keeps the demo shifts in place.
    assert run(mock_db.users.find_one({"id": "asst-5"}))["email"] == "kai@apu.edu.my"
    assert run(mock_db.shifts.count_documents({"id": {"$in": ["shift-seed-0", "shift-seed-1", "shift-seed-2"]}})) == 3


def test_older_demo_databases_move_to_the_new_workflow(mock_db):
    import seed

    run(mock_db.meta.delete_one({"key": "workflow_v2"}))
    run(mock_db.shifts.update_one({"id": "shift-seed-0"}, {"$set": {"acknowledged_at": "2026-11-20T08:01:00+08:00"}}))
    old = {"asset_tag": "PC-X", "lab_name": "Computing Lab A", "category": "power", "priority": "medium"}
    run(
        mock_db.tickets.insert_many(
            [
                {**old, "id": "old-open", "asset_id": "pc-30", "status": "open", "assigned_to": None},
                {**old, "id": "old-taken", "asset_id": "pc-29", "status": "open", "assigned_to": "eng-2"},
                {**old, "id": "old-done", "asset_id": "pc-28", "status": "resolved", "assigned_to": "eng-2"},
            ]
        )
    )
    for t in ("old-open", "old-taken", "old-done"):
        run(mock_db.tickets.update_one({"id": t}, {"$set": {"created_at": "2026-11-20T09:00:00+08:00"}}))
    run(mock_db.reminders.insert_one({"shift_id": "shift-seed-0"}))
    run(seed._migrate_workflow_v2())

    statuses = {t["id"]: t["status"] for t in run(mock_db.tickets.find({"id": {"$regex": "^old-"}}).to_list(None))}
    assert statuses == {"old-open": "new", "old-taken": "assigned", "old-done": "closed"}
    shift = run(mock_db.shifts.find_one({"id": "shift-seed-0"}))
    assert shift["started_at"] == "2026-11-20T08:01:00+08:00" and "acknowledged_at" not in shift
    assert run(mock_db.reminders.count_documents({})) == 0
    assert run(mock_db.tickets.find_one({"id": "old-open"}))["active_key"] == "pc-30"


def test_reset_refuses_a_database_without_the_demo_suffix(mock_db, monkeypatch):
    import reset_demo

    monkeypatch.setattr(reset_demo, "db", mock_db)
    monkeypatch.setattr(sys, "argv", ["reset_demo.py", "--confirm", "RESET-ATLAS-DEMO"])
    with pytest.raises(SystemExit, match="REFUSED"):
        run(reset_demo.run())
    assert run(mock_db.users.count_documents({})) == 9


def test_unexpected_errors_are_clean_json_the_browser_can_read(client, login, monkeypatch):
    import reporting

    def broken(tickets):
        raise RuntimeError("database hiccup")

    monkeypatch.setattr(reporting, "ticket_counts", broken)
    login(ADMIN)
    response = client.get("/api/overview", headers={"Origin": "http://localhost:3000"})
    assert response.status_code == 500
    assert response.json() == {"detail": "Something went wrong on the server. Please try again."}
    assert response.headers["access-control-allow-origin"] == "http://localhost:3000"
