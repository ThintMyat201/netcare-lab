import os
import uuid
import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo
from dotenv import load_dotenv
from motor.motor_asyncio import AsyncIOMotorClient
from fastapi import HTTPException
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError
from pydantic import BaseModel, ConfigDict

load_dotenv(Path(__file__).parent / '.env')
CAMPUS_TIMEZONE = os.environ.get('CAMPUS_TIMEZONE', 'Asia/Kuala_Lumpur')
CAMPUS_TZ = ZoneInfo(CAMPUS_TIMEZONE)
client = AsyncIOMotorClient(os.environ['MONGO_URL'], serverSelectionTimeoutMS=4000, tz_aware=True, tzinfo=CAMPUS_TZ)
# Demo data never shares operational collections with a non-demo installation.
DEMO = os.environ['DEMO_MODE'] == 'true'
db = client[os.environ['DB_NAME'] + ('_atlas_demo' if DEMO else '_atlas')]


def now():
    return datetime.now(CAMPUS_TZ)


def stamp():
    return now().isoformat()


DUTY_STATES = ('upcoming', 'awaiting_ack', 'missed', 'accepted', 'on_duty', 'handover_due', 'completed', 'cancelled')


def duty_state(shift, at=None):
    """Where a shift stands for its assistant: the one rule both modules use.

    on_duty       acknowledged, not handed over, and the shift falls on today's campus day → may inspect
    accepted      acknowledged ahead of a future day
    handover_due  acknowledged on an earlier day but never handed over → may only hand over
    awaiting_ack  started (or starts today) without acknowledgement
    upcoming      a later day, not yet acknowledged
    missed        ended without ever being acknowledged
    completed / cancelled
    """
    at = at or now()
    if shift.get('cancelled'):
        return 'cancelled'
    if shift.get('completed_at'):
        return 'completed'
    start = datetime.fromisoformat(shift['start'])
    end = datetime.fromisoformat(shift['end'])
    if start.tzinfo is None:
        start = start.replace(tzinfo=CAMPUS_TZ)
    if end.tzinfo is None:
        end = end.replace(tzinfo=CAMPUS_TZ)
    start = start.astimezone(CAMPUS_TZ)
    end = end.astimezone(CAMPUS_TZ)
    day_start = at.astimezone(CAMPUS_TZ).replace(hour=0, minute=0, second=0, microsecond=0)
    day_end = day_start + timedelta(days=1)
    today = start < day_end and end > day_start
    if shift.get('acknowledged_at') or shift.get('status') == 'acknowledged':
        return 'on_duty' if today else ('handover_due' if end <= day_start else 'accepted')
    if end <= at:
        return 'missed'
    return 'awaiting_ack' if today else 'upcoming'


def uid():
    return str(uuid.uuid4())


class Document(BaseModel):
    model_config = ConfigDict(extra='allow')
    id: str


class Message(BaseModel):
    message: str


class Input(BaseModel):
    """Base for request bodies: unknown fields are rejected and strings are trimmed."""

    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)


async def audit(user, action, detail, resource_id=None):
    await db.audit.insert_one(
        {
            'id': uid(),
            'actor_id': user['id'],
            'actor': user['name'],
            'action': action,
            'detail': detail,
            'resource_id': resource_id,
            'timestamp': stamp(),
        }
    )


# Operational scope: where a team member works (home lab for IT Assistants).
USER_SCOPES = [
    'All Campus Systems',
    'Campus Core Network',
    'Core & AP Telemetry',
    'Computing Lab A',
    'Computing Lab B',
    'Computing Lab C',
    'Innovation Lab',
]


SEED_USER_SCOPES = {
    'owner': 'All Campus Systems',
    'admin': 'All Campus Systems',
    'engineer': 'Campus Core Network',
    'eng-2': 'Core & AP Telemetry',
    'assistant': 'Computing Lab A',
    'asst-2': 'Computing Lab B',
    'asst-3': 'Innovation Lab',
    'asst-4': 'Computing Lab A',
    'asst-5': 'Computing Lab B',
}


ROLE_DEFAULT_SCOPE = {'admin': 'All Campus Systems', 'engineer': 'Core & AP Telemetry', 'assistant': 'Computing Lab A'}


def with_scope(u):
    """A user's operational scope, falling back to seeded / per-role defaults for accounts stored without one."""
    if u.get('scope'):
        return u
    return {
        **u,
        'scope': SEED_USER_SCOPES.get(u.get('id'), ROLE_DEFAULT_SCOPE.get(u.get('role'), 'All Campus Systems')),
    }


PERMS = {
    # Administrators plan, oversee and assign; they do no hands-on work (no 'ack', 'tickets' or 'remediate').
    'admin': {'view', 'inventory', 'users', 'shifts', 'incident', 'assign', 'simulate', 'audit', 'reports'},
    # Engineers fix every fault (Tier 1 PC/device and Tier 2 network/AP) and use the network tools.
    'engineer': {'view', 'incident', 'tickets', 'simulate', 'remediate'},
    # Assistants work their shifts, inspect workstations and report faults; engineers fix them.
    'assistant': {'view', 'ack', 'checklist', 'incident'},
    'scheduler': {'maintain'},
}


async def authorize(user, action, resource=None):
    if action not in PERMS.get(user.get('role'), set()):
        await audit(user, 'Access denied', action)
        raise HTTPException(403, 'Your role cannot perform this action.')
    if resource and action == 'ack' and resource['assistant_id'] != user['id']:
        await audit(user, 'Access denied', 'Reminder belongs to another assistant')
        raise HTTPException(404, 'Reminder not found.')


@asynccontextmanager
async def lease(key):
    """Cross-worker short lease for mutually exclusive roster/idempotency writes."""
    token = uid()
    for _ in range(100):
        try:
            row = await db.locks.find_one_and_update(
                {'key': key, '$or': [{'expires': {'$lt': now()}}, {'token': token}]},
                {'$set': {'token': token, 'expires': now() + timedelta(seconds=30)}, '$setOnInsert': {'key': key}},
                upsert=True,
                return_document=ReturnDocument.AFTER,
            )
            if row and row['token'] == token:
                break
        except DuplicateKeyError:
            pass
        await asyncio.sleep(0.04)
    else:
        raise HTTPException(409, 'Another request is processing. Please retry.')
    try:
        yield
    finally:
        await db.locks.delete_one({'key': key, 'token': token})


async def indexes():
    for name in ['users', 'assets', 'labs', 'tickets', 'shifts', 'checklists', 'audit', 'alerts', 'sessions']:
        await db[name].create_index('id', unique=True)
    await db.users.create_index('email', unique=True)
    await db.assets.create_index('tag', unique=True)
    await db.locks.create_index('key', unique=True)
    await db.locks.create_index('expires', expireAfterSeconds=0)
    await db.tickets.create_index(
        'active_key', unique=True, partialFilterExpression={'active_key': {'$type': 'string'}}
    )
    await db.checklists.create_index([('created_by', 1), ('request_id', 1)], unique=True)
    await db.alerts.create_index('active_key', unique=True, partialFilterExpression={'active_key': {'$type': 'string'}})
    await db.reminders.create_index('shift_id', unique=True)
    await db.telemetry.create_index([('asset_id', 1), ('timestamp', 1)], unique=True)
    await db.telemetry.create_index('expires_at', expireAfterSeconds=0)
    await db.sessions.create_index('expires_at', expireAfterSeconds=0)
    await db.login_attempts.create_index('identifier', unique=True)
    await db.login_attempts.create_index('expires_at', expireAfterSeconds=0)
    await db.password_reset_tokens.create_index('expires_at', expireAfterSeconds=0)
    await db.cron_runs.create_index('run_id', unique=True)
