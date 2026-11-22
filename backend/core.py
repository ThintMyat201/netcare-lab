import logging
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
# Every session token is signed with this secret: a short one can be brute-forced and tokens forged.
JWT_SECRET = os.environ.get('JWT_SECRET', '')
if len(JWT_SECRET) < 32:
    if not DEMO:
        raise RuntimeError('JWT_SECRET must be set to a random value of at least 32 characters.')
    logging.getLogger('atlas.security').warning('JWT_SECRET is shorter than 32 characters; set a stronger one.')
db = client[os.environ['DB_NAME'] + ('_atlas_demo' if DEMO else '_atlas')]


def now():
    return datetime.now(CAMPUS_TZ)


def stamp():
    return now().isoformat()


def campus_time(value):
    """A timestamp (ISO string or datetime) as an aware datetime in campus time; naive values are campus time."""
    dt = datetime.fromisoformat(value) if isinstance(value, str) else value
    return (dt if dt.tzinfo else dt.replace(tzinfo=CAMPUS_TZ)).astimezone(CAMPUS_TZ)


# ---- Shift Schedule ---------------------------------------------------------------------------------------------
SHIFT_STATES = ('scheduled', 'on_duty', 'completed', 'missed', 'cancelled')
EARLY_START = timedelta(minutes=30)  # an assistant may start a shift up to 30 minutes before it begins
MAX_SHIFT_HOURS = 12


def shift_state(shift, at=None):
    """Where a shift stands. The Shift Schedule and the Equipment Checklist both follow this one rule.

    scheduled  assigned by an administrator, not started yet
    on_duty    started by its assistant and not ended yet: the assistant may inspect that lab's PCs
    completed  ended with a handover
    missed     its end time passed and it was never started
    cancelled  cancelled by an administrator before it started
    """
    at = at or now()
    if shift.get('cancelled'):
        return 'cancelled'
    if shift.get('completed_at'):
        return 'completed'
    if shift.get('started_at'):
        return 'on_duty'
    if campus_time(shift['end']) <= at:
        return 'missed'
    return 'scheduled'


def can_start(shift, at=None):
    """A scheduled shift can be started from 30 minutes before its start time until its end time."""
    at = at or now()
    return shift_state(shift, at) == 'scheduled' and campus_time(shift['start']) - EARLY_START <= at


# ---- Incident tickets -------------------------------------------------------------------------------------------
# Each status says whose turn it is.
TICKET_STATUSES = ('new', 'assigned', 'in_progress', 'resolved', 'closed')
TICKET_NEXT_STEP = {
    'new': 'Administrator assigns an engineer',
    'assigned': 'Engineer starts work',
    'in_progress': 'Engineer fixes the fault',
    'resolved': 'Administrator verifies the fix',
    'closed': 'Done',
}
OPEN_STATUSES = ('new', 'assigned', 'in_progress', 'resolved')  # still on someone's to-do list
WORK_STATUSES = ('new', 'assigned', 'in_progress')  # not fixed yet: these can be overdue
# Service level by priority: how long a fault may take from report to fix.
SLA_HOURS = {'high': 4, 'medium': 24, 'low': 72}
# One open ticket per device: an open ticket carries active_key = its asset id (a unique index), released on close.


def due_at(created_at, priority):
    """When a ticket of this priority must be fixed, counted from the moment the fault was reported."""
    return (campus_time(created_at) + timedelta(hours=SLA_HOURS[priority])).isoformat()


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
    # view: own shifts, tickets and inspections (each endpoint narrows the rows to the caller's scope).
    # network: campus equipment, AP telemetry and alerts. IT Assistants never need these, so they cannot read them.
    # Administrators plan shifts, dispatch tickets to engineers, verify fixes, and run the system.
    'admin': {
        'view',
        'network',
        'comment',
        'inventory',
        'users',
        'shifts',
        'report',
        'dispatch',
        'verify',
        'simulate',
        'audit',
        'reports',
    },
    # Network Engineers fix the tickets an administrator assigned to them, and use the network tools.
    'engineer': {'view', 'network', 'comment', 'fix', 'simulate', 'remediate'},
    # IT Assistants work their own shifts, inspect PCs and report faults. Nothing else.
    'assistant': {'view', 'duty', 'inspect'},
    'scheduler': {'maintain'},
}


async def resolve_active_alerts(asset_id):
    """Close every open alert for a device (it was archived, removed or repaired)."""
    await db.alerts.update_many(
        {'asset_id': asset_id, 'active': True},
        {'$set': {'active': False, 'resolved_at': stamp()}, '$unset': {'active_key': ''}},
    )


async def authorize(user, action):
    if action not in PERMS.get(user.get('role'), set()):
        await audit(user, 'Access denied', action)
        raise HTTPException(403, 'Your role cannot perform this action.')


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
    await db.telemetry.create_index([('asset_id', 1), ('timestamp', 1)], unique=True)
    await db.telemetry.create_index('expires_at', expireAfterSeconds=0)
    await db.sessions.create_index('expires_at', expireAfterSeconds=0)
    await db.login_attempts.create_index('identifier', unique=True)
    await db.login_attempts.create_index('expires_at', expireAfterSeconds=0)
    await db.cron_runs.create_index('run_id', unique=True)
