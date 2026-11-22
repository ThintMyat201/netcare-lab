import hmac
import os
from collections import Counter
from datetime import datetime, timedelta
from fastapi import APIRouter, Depends, Request, HTTPException, BackgroundTasks, Query
from pymongo.errors import DuplicateKeyError
from core import (
    db,
    now,
    stamp,
    authorize,
    campus_time,
    shift_state,
    Document,
    CAMPUS_TZ,
    TICKET_STATUSES,
    WORK_STATUSES,
)
from auth import current
from roster import present, shift_progress, shift_scope
from tickets import ticket_scope
from monitoring import generate_sample, sync_alerts

router = APIRouter(prefix='/api')


def is_overdue(ticket, at=None):
    """Not fixed yet and past the time its priority allows (core.SLA_HOURS)."""
    at = at or now()
    return ticket['status'] in WORK_STATUSES and bool(ticket.get('due_at')) and campus_time(ticket['due_at']) < at


def ticket_counts(tickets):
    counts = Counter(t['status'] for t in tickets)
    return {**{s: counts.get(s, 0) for s in TICKET_STATUSES}, 'overdue': sum(is_overdue(t) for t in tickets)}


@router.get('/overview')
async def overview(user=Depends(current)):
    """The dashboard: how many tickets sit at each step (of the ones this user can see), today's shifts, activity."""
    await authorize(user, 'view')
    tickets = await db.tickets.find(ticket_scope(user), {'_id': 0, 'events': 0}).sort('created_at', -1).to_list(2000)
    day_start = now().replace(hour=0, minute=0, second=0, microsecond=0)
    day_end = day_start + timedelta(days=1)
    rows = await db.shifts.find(shift_scope(user), {'_id': 0}).sort('start', 1).to_list(2000)
    today = [
        s
        for s in rows
        if shift_state(s) == 'on_duty' or (campus_time(s['start']) < day_end and campus_time(s['end']) > day_start)
    ]
    activity = (
        await db.audit.find({} if user['role'] == 'admin' else {'actor_id': user['id']}, {'_id': 0})
        .sort('timestamp', -1)
        .limit(6)
        .to_list(6)
    )
    return {
        'tickets': ticket_counts(tickets),
        'recent_tickets': [t for t in tickets if t['status'] != 'closed'][:5],
        'shifts_today': [present(s, await shift_progress(s)) for s in today],
        'on_duty': sum(shift_state(s) == 'on_duty' for s in rows),
        'activity': activity,
    }


AUDIT_LIMIT = 5000


def _campus_iso(value: datetime) -> str:
    # Audit timestamps are stored as campus-time ISO strings, so bounds must use the same offset to compare.
    aware = value.replace(tzinfo=CAMPUS_TZ) if value.tzinfo is None else value
    return aware.astimezone(CAMPUS_TZ).isoformat()


@router.get('/audit', response_model=list[Document])
async def audits(start: datetime | None = None, end: datetime | None = None, user=Depends(current)):
    """Newest-first audit trail. Optional `start` (inclusive) and `end` (exclusive) bound the range."""
    await authorize(user, 'audit')
    if start and end and end <= start:
        raise HTTPException(422, 'The end of the date range must be after its start.')
    query: dict = {}
    if start or end:
        query['timestamp'] = {
            **({'$gte': _campus_iso(start)} if start else {}),
            **({'$lt': _campus_iso(end)} if end else {}),
        }
    return await db.audit.find(query, {'_id': 0}).sort('timestamp', -1).to_list(AUDIT_LIMIT)


MY_ACTIVITY_LIMIT = 500


@router.get('/audit/mine', response_model=list[Document])
async def my_audit(start: datetime | None = None, end: datetime | None = None, user=Depends(current)):
    """The signed-in user's own audit entries, newest first: a personal activity log for any role."""
    await authorize(user, 'view')
    if start and end and end <= start:
        raise HTTPException(422, 'The end of the date range must be after its start.')
    query: dict = {'actor_id': user['id']}
    if start or end:
        query['timestamp'] = {
            **({'$gte': _campus_iso(start)} if start else {}),
            **({'$lt': _campus_iso(end)} if end else {}),
        }
    return await db.audit.find(query, {'_id': 0}).sort('timestamp', -1).to_list(MY_ACTIVITY_LIMIT)


def _minutes_between(rows, start_field, end_field):
    """Average minutes from one recorded moment to another; None when nothing has reached that step yet,
    so a report never shows an invented number."""
    spans = [
        (campus_time(r[end_field]) - campus_time(r[start_field])).total_seconds() / 60
        for r in rows
        if r.get(start_field) and r.get(end_field)
    ]
    return round(sum(spans) / len(spans), 1) if spans else None


@router.get('/reports')
async def reports(days: int | None = Query(default=None, ge=1, le=3650), user=Depends(current)):
    """Operational report built only from stored records. `days` limits it to the last N days (default: all)."""
    await authorize(user, 'reports')
    since = (now() - timedelta(days=days)).isoformat() if days else None
    created = {'created_at': {'$gte': since}} if since else {}
    tickets = await db.tickets.find(created, {'_id': 0, 'events': 0}).to_list(5000)
    checklists = await db.checklists.find(created, {'_id': 0, 'fingerprint': 0}).to_list(5000)
    shifts = await db.shifts.find({'start': {'$gte': since}} if since else {}, {'_id': 0}).to_list(5000)
    labs = {lab['id']: lab['name'] for lab in await db.labs.find({}, {'_id': 0}).to_list(200)}
    pcs = Counter(
        a['lab_id'] for a in await db.assets.find({'kind': 'PC', 'archived': False}, {'_id': 0}).to_list(5000)
    )
    engineers = await db.users.find({'role': 'engineer'}, {'_id': 0, 'password_hash': 0}).to_list(100)
    shift_states = Counter(shift_state(s) for s in shifts)

    def lab_row(lab_id):
        lab_checks = [c for c in checklists if c.get('lab_id') == lab_id]
        return {
            'id': lab_id,
            'name': labs.get(lab_id, lab_id),
            'pcs': pcs[lab_id],
            'inspections': len(lab_checks),
            'failed': sum(c['result'] == 'failed' for c in lab_checks),
            'open_tickets': sum(t.get('lab_id') == lab_id and t['status'] != 'closed' for t in tickets),
        }

    def engineer_row(e):
        mine = [t for t in tickets if t.get('assigned_to') == e['id']]
        return {
            'id': e['id'],
            'name': e['name'],
            'active': e.get('active', True),
            'to_do': sum(t['status'] in ('assigned', 'in_progress') for t in mine),
            'resolved': sum(t['status'] in ('resolved', 'closed') and bool(t.get('resolved_at')) for t in mine),
            'minutes_to_fix': _minutes_between(mine, 'created_at', 'resolved_at'),
        }

    fixed = [t for t in tickets if t.get('resolved_at')]
    return {
        'generated_at': stamp(),
        'days': days,
        'tickets': {
            'total': len(tickets),
            **ticket_counts(tickets),
            'by_category': dict(Counter(t.get('category', 'other') for t in tickets)),
            'by_priority': dict(Counter(t.get('priority', 'medium') for t in tickets)),
        },
        'timing': {
            'minutes_to_assign': _minutes_between(tickets, 'created_at', 'assigned_at'),
            'minutes_to_fix': _minutes_between(fixed, 'created_at', 'resolved_at'),
            'minutes_to_close': _minutes_between(tickets, 'created_at', 'closed_at'),
            'fixed_within_due': sum(
                bool(t.get('due_at')) and campus_time(t['resolved_at']) <= campus_time(t['due_at']) for t in fixed
            ),
            'fixed': len(fixed),
        },
        'inspections': {
            'total': len(checklists),
            'passed': sum(c['result'] == 'passed' for c in checklists),
            'failed': sum(c['result'] == 'failed' for c in checklists),
        },
        'shifts': {
            'total': len(shifts),
            **{s: shift_states.get(s, 0) for s in ('scheduled', 'on_duty', 'completed', 'missed', 'cancelled')},
        },
        'labs': [lab_row(lab_id) for lab_id in sorted(pcs, key=lambda i: labs.get(i, i))],
        'engineers': [engineer_row(e) for e in sorted(engineers, key=lambda e: e['name'])],
    }


async def maintenance(run_id):
    principal = {'id': 'scheduler', 'name': 'Atlas scheduler', 'role': 'scheduler'}
    try:
        await authorize(principal, 'maintain')
        await generate_sample()
        await sync_alerts()
        await db.cron_runs.update_one({'run_id': run_id}, {'$set': {'status': 'complete', 'finished_at': stamp()}})
    except Exception:
        await db.cron_runs.update_one({'run_id': run_id}, {'$set': {'status': 'failed', 'finished_at': stamp()}})
        raise


@router.post('/cron/maintain', status_code=202)
async def cron(request: Request, background: BackgroundTasks):
    # Cron endpoints must ack 2xx immediately; enqueue/background the actual work.
    auth = request.headers.get('Authorization', '')
    if not auth.startswith('Bearer ') or not hmac.compare_digest(auth[7:], os.environ['WEBHOOK_CRON_SECRET']):
        raise HTTPException(401, 'Invalid scheduler credentials.')
    try:
        body = await request.json()
        run_id = request.headers.get('X-Webhook-Id') or body['run_id']
        if (
            not isinstance(body, dict)
            or body.get('event') != 'schedule.triggered'
            or not isinstance(run_id, str)
            or not run_id
        ):
            raise ValueError()
    except Exception:
        raise HTTPException(400, 'Invalid scheduler envelope.')
    try:
        await db.cron_runs.insert_one({'run_id': run_id, 'status': 'queued', 'created_at': stamp()})
    except DuplicateKeyError:
        return {'accepted': True, 'duplicate': True}
    background.add_task(maintenance, run_id)
    return {'accepted': True}
