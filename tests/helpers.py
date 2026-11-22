"""Shared accounts and request helpers for the API tests (seeded data: backend/seed.py, backend/roster.py)."""

import uuid
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

ADMIN = "admin@apu.edu.my"
ENGINEER = "engineer@apu.edu.my"  # Daniel Reyes, id "engineer"
SOFIA = "sofia@apu.edu.my"  # Sofia Cruz, id "eng-2"
ASSISTANT = "assistant@apu.edu.my"  # Jamie Santos: seeded shift-seed-0 in Computing Lab A (pc-01..10), now
MIKA = "mika@apu.edu.my"  # Mika Flores: seeded shift-seed-1 in Computing Lab B (pc-11..20), now
NINA = "nina@apu.edu.my"  # Nina Ramos, id "asst-4": no seeded shifts
MYT = ZoneInfo("Asia/Kuala_Lumpur")
ALL_PASS = {"power": "pass", "display": "pass", "peripherals": "pass", "network": "pass", "software": "pass"}


def day(offset_days, hour):
    """A naive campus-local timestamp, the way the roster form sends it."""
    base = datetime.now(MYT).replace(hour=0, minute=0, second=0, microsecond=0, tzinfo=None)
    return (base + timedelta(days=offset_days, hours=hour)).isoformat()


def from_now(minutes):
    return (datetime.now(MYT) + timedelta(minutes=minutes)).isoformat()


def add_shift(client, start, end, assistant_id="asst-4", lab_id="lab-1"):
    return client.post("/api/shifts", json={"assistant_id": assistant_id, "lab_id": lab_id, "start": start, "end": end})


def start_shift(client, shift_id="shift-seed-0"):
    response = client.post(f"/api/shifts/{shift_id}/start")
    assert response.status_code == 200, response.text
    return response.json()


def inspect(client, pc, fail=(), notes="", key=None):
    body = {
        "request_id": key or f"req-{uuid.uuid4()}",
        "asset_id": pc,
        "checks": {**ALL_PASS, **{check: "fail" for check in fail}},
        "notes": notes,
    }
    return client.post("/api/checklists", json=body)


def report(client, pc="pc-05", fail=("display",), notes="Screen stays black after boot."):
    """An on-duty assistant fails a check: the fault arrives as a ticket in the administrator's New queue."""
    response = inspect(client, pc, fail, notes)
    assert response.status_code == 200, response.text
    return response.json()["ticket"]


def act(client, ticket_id, step, **body):
    return client.post(f"/api/tickets/{ticket_id}/{step}", json=body)
