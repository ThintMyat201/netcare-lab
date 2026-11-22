"""Shift Schedule: administrators assign lab shifts; IT Assistants start them, inspect the lab's PCs, and end them
with a handover. The shift's state (core.shift_state) is also what unlocks the Equipment Checklist."""

from datetime import datetime, timedelta
from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field
from core import (
    db,
    uid,
    stamp,
    now,
    audit,
    authorize,
    lease,
    campus_time,
    shift_state,
    can_start,
    Document,
    Input,
    DEMO,
    EARLY_START,
    MAX_SHIFT_HOURS,
    OPEN_STATUSES,
)
from auth import current
from inventory import get_lab

router = APIRouter(prefix='/api')
HANDOVER_MIN = 10  # characters needed to explain PCs left uninspected


class ShiftInput(Input):
    assistant_id: str = Field(max_length=100)
    lab_id: str = Field(max_length=100)
    start: datetime
    end: datetime


class ShiftEndInput(Input):
    handover_notes: str = Field(default='', max_length=2000)


def _this_shift(s):
    """Inspections that belong to this shift (a demo shift is reused day after day, so count from its start)."""
    query = {'shift_id': s['id']}
    if s.get('started_at'):
        query['created_at'] = {'$gte': s['started_at']}
    return query


async def _known_faults_unchecked(s):
    """PCs not inspected on this shift that already have a fault waiting to be fixed: nothing to explain."""
    pcs = await db.assets.distinct('id', {'kind': 'PC', 'lab_id': s['lab_id'], 'archived': False})
    done = await db.checklists.distinct('asset_id', _this_shift(s))
    faulty = await db.tickets.distinct(
        'asset_id', {'asset_id': {'$in': pcs}, 'status': {'$in': ['new', 'assigned', 'in_progress']}}
    )
    return len(set(faulty) - set(done))


async def shift_progress(s):
    """PCs in the shift's lab, how many were inspected on this shift, and how many of those had a fault."""
    pcs = await db.assets.count_documents({'kind': 'PC', 'lab_id': s['lab_id'], 'archived': False})
    checks = await db.checklists.find(_this_shift(s), {'_id': 0, 'asset_id': 1, 'result': 1}).to_list(2000)
    return {
        'workstations': pcs,
        'inspected': len({c['asset_id'] for c in checks}),
        'faults': len({c['asset_id'] for c in checks if c['result'] == 'failed'}),
    }


def present(s, progress):
    state = shift_state(s)
    return {
        **s,
        'state': state,
        'can_start': can_start(s),
        'overdue': state == 'on_duty' and campus_time(s['end']) <= now(),
        **progress,
    }


def shift_scope(user):
    """Administrators see the whole roster; everyone else sees only their own shifts."""
    return {} if user['role'] == 'admin' else {'assistant_id': user['id']}


@router.get('/shifts', response_model=list[Document])
async def shifts(user=Depends(current)):
    await authorize(user, 'view')
    rows = await db.shifts.find(shift_scope(user), {'_id': 0}).sort('start', 1).to_list(2000)
    return [present(s, await shift_progress(s)) for s in rows]


async def find_shift(id, user):
    row = await db.shifts.find_one({'id': id, **shift_scope(user)}, {'_id': 0})
    if not row:
        raise HTTPException(404, 'Shift not found.')
    return row


async def own_shift(id, user):
    row = await db.shifts.find_one({'id': id}, {'_id': 0})
    if not row:
        raise HTTPException(404, 'Shift not found.')
    if row['assistant_id'] != user['id']:
        await audit(user, 'Access denied', f'Shift {id} belongs to {row["assistant_name"]}')
        raise HTTPException(403, 'Only the assistant on this shift can start or end it.')
    return row


@router.get('/shifts/{id}/board')
async def shift_board(id: str, user=Depends(current)):
    """The shift's worklist: every PC in its lab, what this shift found on it, and any ticket already open for it."""
    await authorize(user, 'view')
    s = await find_shift(id, user)
    pcs = (
        await db.assets.find({'kind': 'PC', 'lab_id': s['lab_id'], 'archived': False}, {'_id': 0})
        .sort('tag', 1)
        .to_list(500)
    )
    checks = await db.checklists.find(_this_shift(s), {'_id': 0, 'fingerprint': 0}).sort('created_at', -1).to_list(2000)
    latest = {}
    for c in checks:  # newest first, so the first one seen per PC is its latest inspection
        latest.setdefault(c['asset_id'], c)
    open_tickets = {
        t['asset_id']: t
        for t in await db.tickets.find(
            {'asset_id': {'$in': [p['id'] for p in pcs]}, 'status': {'$in': list(OPEN_STATUSES)}},
            {'_id': 0, 'events': 0},
        ).to_list(500)
    }

    def inspection(c):
        if not c:
            return None
        keys = ('id', 'result', 'failed_checks', 'checks', 'notes', 'created_at', 'ticket')
        return {k: c.get(k) for k in keys}

    def ticket(t):
        if not t:
            return None
        return {k: t.get(k) for k in ('id', 'number', 'status', 'priority', 'title', 'assigned_name')}

    return {
        'shift': present(s, await shift_progress(s)),
        'pcs': [
            {
                **{k: p.get(k) for k in ('id', 'tag', 'name', 'model', 'ip', 'placement', 'lab_id', 'lab_name')},
                'inspection': inspection(latest.get(p['id'])),
                'open_ticket': ticket(open_tickets.get(p['id'])),
            }
            for p in pcs
        ],
    }


@router.post('/shifts', response_model=Document)
async def add_shift(body: ShiftInput, user=Depends(current)):
    await authorize(user, 'shifts')
    lab = await get_lab(body.lab_id)
    # A shift is lab inspection duty: a lab with no PCs would give the assistant nothing to do.
    if not await db.assets.count_documents({'kind': 'PC', 'lab_id': lab['id'], 'archived': False}):
        raise HTTPException(
            422, f'{lab["name"]} has no PCs registered. Add them in Hardware Inventory before assigning a shift.'
        )
    assistant = await db.users.find_one(
        {'id': body.assistant_id, 'role': 'assistant', 'active': True}, {'_id': 0, 'password_hash': 0}
    )
    if not assistant:
        raise HTTPException(422, 'Choose an active IT Assistant.')
    start, end = campus_time(body.start), campus_time(body.end)
    if end <= start or end - start > timedelta(hours=MAX_SHIFT_HOURS):
        raise HTTPException(422, f'A shift must end after it starts and last at most {MAX_SHIFT_HOURS} hours.')
    if end <= now():
        raise HTTPException(422, 'That time has already passed. Choose a shift that ends in the future.')
    async with lease('roster:' + body.assistant_id):
        overlap = await db.shifts.find_one(
            {
                'assistant_id': body.assistant_id,
                'cancelled': False,
                'start': {'$lt': end.isoformat()},
                'end': {'$gt': start.isoformat()},
            },
            {'_id': 0},
        )
        if overlap:
            raise HTTPException(
                409, f'{assistant["name"]} already has a shift in {overlap["lab_name"]} that overlaps this time.'
            )
        row = {
            'id': uid(),
            'assistant_id': assistant['id'],
            'assistant_name': assistant['name'],
            'lab_id': lab['id'],
            'lab_name': lab['name'],
            'start': start.isoformat(),
            'end': end.isoformat(),
            'started_at': None,
            'completed_at': None,
            'handover_summary': '',
            'handover_notes': '',
            'cancelled': False,
            'created_at': stamp(),
            'created_by': user['id'],
        }
        await db.shifts.insert_one(row.copy())
    when = f'{start:%d %b} {start:%H:%M}–{end:%H:%M}'
    await audit(user, 'Shift assigned', f'{assistant["name"]} → {lab["name"]} · {when}', row['id'])
    return present(row, await shift_progress(row))


@router.post('/shifts/{id}/start', response_model=Document)
async def start_shift(id: str, user=Depends(current)):
    await authorize(user, 'duty')
    row = await own_shift(id, user)
    state = shift_state(row)
    if state == 'on_duty':  # pressing Start twice is harmless
        return present(row, await shift_progress(row))
    if state != 'scheduled':
        raise HTTPException(
            409,
            {
                'completed': 'This shift is already completed.',
                'missed': 'This shift ended without being started, so it is recorded as missed.',
                'cancelled': 'This shift was cancelled by an administrator.',
            }[state],
        )
    if not can_start(row):
        opens = campus_time(row['start']) - EARLY_START
        raise HTTPException(409, f'This shift has not begun yet. You can start it from {opens:%d %b, %H:%M}.')
    other = await db.shifts.find_one(
        {
            'assistant_id': user['id'],
            'id': {'$ne': id},
            'cancelled': False,
            'started_at': {'$ne': None},
            'completed_at': None,
        },
        {'_id': 0},
    )
    if other:
        raise HTTPException(409, f'End your shift in {other["lab_name"]} before starting another one.')
    result = await db.shifts.update_one({'id': id, 'started_at': None}, {'$set': {'started_at': stamp()}})
    if result.modified_count:
        await audit(user, 'Shift started', row['lab_name'], id)
    row = await db.shifts.find_one({'id': id}, {'_id': 0})
    return present(row, await shift_progress(row))


@router.post('/shifts/{id}/end', response_model=Document)
async def end_shift(id: str, body: ShiftEndInput, user=Depends(current)):
    await authorize(user, 'duty')
    row = await own_shift(id, user)
    progress = await shift_progress(row)
    state = shift_state(row)
    if state == 'completed':  # pressing End twice is harmless
        return present(row, progress)
    if state != 'on_duty':
        raise HTTPException(409, 'Start the shift before ending it.')
    notes = body.handover_notes.strip()
    remaining = progress['workstations'] - progress['inspected'] - await _known_faults_unchecked(row)
    if remaining > 0 and len(notes) < HANDOVER_MIN:
        raise HTTPException(
            422,
            f'{remaining} PC(s) were not inspected. Explain why in the handover note '
            f'(at least {HANDOVER_MIN} characters).',
        )
    summary = (
        f'{progress["inspected"]}/{progress["workstations"]} PCs inspected · '
        f'{progress["faults"]} with a fault reported.'
    )
    result = await db.shifts.update_one(
        {'id': id, 'completed_at': None},
        {'$set': {'completed_at': stamp(), 'handover_summary': summary, 'handover_notes': notes}},
    )
    if result.modified_count:
        await audit(user, 'Shift completed', f'{row["lab_name"]} · {summary}', id)
    row = await db.shifts.find_one({'id': id}, {'_id': 0})
    return present(row, await shift_progress(row))


@router.delete('/shifts/{id}')
async def delete_shift(id: str, user=Depends(current)):
    """An administrator removes a completed or cancelled shift. Its inspections stay in the records."""
    await authorize(user, 'shifts')
    row = await db.shifts.find_one({'id': id}, {'_id': 0})
    if not row:
        raise HTTPException(404, 'Shift not found.')
    if shift_state(row) not in ('completed', 'cancelled'):
        raise HTTPException(409, 'Only completed or cancelled shifts can be deleted.')
    await db.shifts.delete_one({'id': id, '$or': [{'completed_at': {'$ne': None}}, {'cancelled': True}]})
    await audit(user, 'Shift deleted', f'{row["assistant_name"]} · {row["lab_name"]}', id)
    return {'message': 'Shift deleted.'}


@router.post('/shifts/{id}/cancel')
async def cancel_shift(id: str, user=Depends(current)):
    await authorize(user, 'shifts')
    row = await db.shifts.find_one({'id': id}, {'_id': 0})
    if not row:
        raise HTTPException(404, 'Shift not found.')
    state = shift_state(row)
    if state == 'cancelled':
        return {'message': 'Shift cancelled. Its record is kept.'}
    if state != 'scheduled':
        raise HTTPException(409, 'Only a shift that has not started yet can be cancelled.')
    result = await db.shifts.update_one(
        {'id': id, 'cancelled': False, 'started_at': None},
        {'$set': {'cancelled': True, 'cancelled_at': stamp(), 'cancelled_by': user['id']}},
    )
    if not result.modified_count:
        raise HTTPException(409, 'The assistant has just started this shift, so it can no longer be cancelled.')
    await audit(user, 'Shift cancelled', f'{row["assistant_name"]} · {row["lab_name"]}', id)
    return {'message': 'Shift cancelled. Its record is kept.'}


# ---- Demo roster ------------------------------------------------------------------------------------------------

# Demo mode keeps these seeded shifts lined up with the clock, so the demo works at any time of day:
# "now" covers the current hour (start it right away), "tomorrow" is a normal upcoming shift.
DEMO_SHIFTS = [
    ('shift-seed-0', 'assistant', 'Jamie Santos', 'lab-1', 'Computing Lab A', 'now'),
    ('shift-seed-1', 'asst-2', 'Mika Flores', 'lab-2', 'Computing Lab B', 'now'),
    ('shift-seed-2', 'assistant', 'Jamie Santos', 'lab-3', 'Innovation Lab', 'tomorrow'),
]


def _demo_window(when, at):
    if when == 'now':
        start = at.replace(minute=0, second=0, microsecond=0) - timedelta(hours=1)
    else:
        start = (at + timedelta(days=1)).replace(hour=8, minute=0, second=0, microsecond=0)
    return start, start + timedelta(hours=4)


async def keep_demo_shifts_current():
    """Demo mode only. A seeded shift nobody has worked follows the clock (and its seeded assistant and lab);
    one that was started stays where it is until the next campus day, when it starts fresh. It never moves onto
    another shift of the same assistant."""
    if not DEMO or await db.meta.find_one({'key': 'demo_roster_off'}):  # cleared for practice: no seeded shifts
        return
    at = now()
    today = at.replace(hour=0, minute=0, second=0, microsecond=0)
    for sid, assistant_id, assistant_name, lab_id, lab_name, when in DEMO_SHIFTS:
        start, end = _demo_window(when, at)
        window = {'start': start.isoformat(), 'end': end.isoformat()}
        person = await db.users.find_one({'id': assistant_id}, {'_id': 0, 'name': 1})
        owner = {
            'assistant_id': assistant_id,
            'assistant_name': (person or {}).get('name', assistant_name),  # keeps a profile rename
            'lab_id': lab_id,
            'lab_name': lab_name,
        }
        fresh = {
            **owner,
            **window,
            'started_at': None,
            'completed_at': None,
            'handover_summary': '',
            'handover_notes': '',
            'cancelled': False,
        }
        row = await db.shifts.find_one({'id': sid}, {'_id': 0})
        if row is None:
            await db.shifts.insert_one({'id': sid, **fresh, 'created_at': stamp(), 'created_by': 'admin'})
            continue
        worked = row.get('started_at') or row.get('completed_at') or row.get('cancelled')
        if worked:
            if campus_time(row['start']) < today and campus_time(row['end']) <= at:
                await db.shifts.update_one({'id': sid}, {'$set': fresh})  # yesterday's demo work: a new day
            continue
        in_place = all(row.get(k) == v for k, v in owner.items() if k != 'assistant_name')
        if in_place and (row['start'] == window['start'] or (when == 'now' and can_start(row, at))):
            continue  # already where it belongs, or still startable where it is
        clash = await db.shifts.find_one(
            {
                'assistant_id': assistant_id,
                'id': {'$ne': sid},
                'cancelled': False,
                'start': {'$lt': window['end']},
                'end': {'$gt': window['start']},
            },
            {'_id': 0, 'id': 1},
        )
        if not clash:
            await db.shifts.update_one({'id': sid}, {'$set': fresh})
