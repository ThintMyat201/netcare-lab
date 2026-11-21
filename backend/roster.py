"""The IT assistant duty roster: shifts, reminders, acknowledgement and handover."""

import os
from datetime import datetime
from zoneinfo import ZoneInfo
from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field
from core import db, uid, stamp, now, audit, authorize, lease, Document, Input, DEMO, duty_state
from auth import current
from inventory import get_lab

router = APIRouter(prefix='/api')


class ShiftInput(Input):
    assistant_id: str
    lab_id: str
    start: datetime
    end: datetime


class ShiftCompleteInput(Input):
    handover_notes: str = Field(default='', max_length=2000)


async def make_reminders():
    for s in await db.shifts.find({'cancelled': False}, {'_id': 0}).to_list(5000):
        await db.reminders.update_one(
            {'shift_id': s['id']},
            {
                '$setOnInsert': {
                    'id': uid(),
                    'shift_id': s['id'],
                    'assistant_id': s['assistant_id'],
                    'title': f'{s["lab_name"]} shift',
                    'created_at': stamp(),
                    'simulated': True,
                    'acknowledged_at': s.get('acknowledged_at'),
                }
            },
            upsert=True,
        )


def shift_status(s):
    if s.get('cancelled'):
        return 'cancelled'
    if s.get('completed_at'):
        return 'completed'
    if s.get('acknowledged_at'):
        return 'acknowledged'
    start = datetime.fromisoformat(s['start'])
    if start <= now():
        return 'missed'
    if (start - now()).total_seconds() <= 900:
        return 'pending'
    return 'upcoming'


async def normalize_campus_shifts():
    """Move the three seeded demo shifts onto today's campus day. Runs at startup and from the maintenance loop."""
    if not DEMO:
        return
    day_base = now().replace(hour=0, minute=0, second=0, microsecond=0)
    windows = [
        ('shift-seed-0', 'lab-1', 'Computing Lab A', 'assistant', 'Jamie Santos', 8, 12, 'Morning Shift'),
        ('shift-seed-1', 'lab-2', 'Computing Lab B', 'assistant', 'Jamie Santos', 12, 16, 'Afternoon Shift'),
        ('shift-seed-2', 'lab-3', 'Innovation Lab', 'asst-2', 'Mika Flores', 16, 20, 'Evening Shift'),
    ]
    for sid, lid, lname, aid, aname, sh, eh, label in windows:
        s_dt = day_base.replace(hour=sh).isoformat()
        e_dt = day_base.replace(hour=eh).isoformat()
        # A new campus day starts the seeded shift fresh instead of carrying yesterday's ack / handover.
        await db.shifts.update_one(
            {'id': sid, 'start': {'$ne': s_dt}},
            {'$set': {'acknowledged_at': None, 'completed_at': None, 'handover_notes': '', 'cancelled': False}},
        )
        await db.shifts.update_one(
            {'id': sid},
            {
                '$set': {
                    'lab_id': lid,
                    'lab_name': lname,
                    'assistant_id': aid,
                    'assistant_name': aname,
                    'start': s_dt,
                    'end': e_dt,
                    'shift_window': label,
                },
                '$setOnInsert': {
                    'id': sid,
                    'acknowledged_at': None,
                    'completed_at': None,
                    'handover_notes': '',
                    'created_at': stamp(),
                    'created_by': 'admin',
                    'cancelled': False,
                },
            },
            upsert=True,
        )


async def shift_progress(s):
    """Workstations in the shift's lab inspected during this shift, and the faults those inspections logged."""
    total = await db.assets.count_documents({'kind': 'PC', 'lab_id': s['lab_id'], 'archived': False})
    checks = await db.checklists.find({'shift_id': s['id']}, {'_id': 0, 'asset_id': 1, 'tickets': 1}).to_list(500)
    return {
        'workstations': total,
        'inspected': len({c['asset_id'] for c in checks}),
        'faults_logged': sum(len(c.get('tickets') or []) for c in checks),
    }


def _with_status(s, progress):
    state = duty_state(s)
    return {**s, 'status': shift_status(s), 'duty_state': state, 'on_duty': state == 'on_duty', **progress}


@router.get('/shifts', response_model=list[Document])
async def shifts(user=Depends(current)):
    await authorize(user, 'view')
    rows = await db.shifts.find({}, {'_id': 0}).sort('start', 1).to_list(500)
    return [_with_status(s, await shift_progress(s)) for s in rows]


async def own_shift(id, user):
    row = await db.shifts.find_one({'id': id, 'cancelled': False}, {'_id': 0})
    if not row:
        raise HTTPException(404, 'Shift not found.')
    if row['assistant_id'] != user['id']:
        await audit(user, 'Access denied', f'Shift {id} belongs to {row["assistant_name"]}')
        raise HTTPException(403, 'Only the assigned assistant can acknowledge or hand over this shift.')
    return row


@router.post('/shifts', response_model=Document)
async def add_shift(body: ShiftInput, user=Depends(current)):
    await authorize(user, 'shifts')
    lab = await get_lab(body.lab_id)
    # A shift is lab inspection duty: a lab with no workstations would give the assistant nothing to inspect.
    if not await db.assets.count_documents({'kind': 'PC', 'lab_id': lab['id'], 'archived': False}):
        raise HTTPException(
            422,
            f'{lab["name"]} has no workstations registered. Add them in Hardware Inventory before assigning a shift.',
        )
    assistant = await db.users.find_one(
        {'id': body.assistant_id, 'role': 'assistant', 'active': True}, {'_id': 0, 'password_hash': 0}
    )
    if not assistant:
        raise HTTPException(422, 'Choose an active IT assistant.')
    zone = ZoneInfo(os.environ.get('CAMPUS_TIMEZONE', 'Asia/Kuala_Lumpur'))
    start = body.start if body.start.tzinfo else body.start.replace(tzinfo=zone)
    end = body.end if body.end.tzinfo else body.end.replace(tzinfo=zone)
    start, end = start.astimezone(zone), end.astimezone(zone)
    if end <= start or (end - start).total_seconds() > 86400:
        raise HTTPException(422, 'Shift end must follow its start, with a duration of at most 24 hours.')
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
            raise HTTPException(409, 'This assistant already has an overlapping shift, including across midnight.')
        row = {
            'id': uid(),
            'assistant_id': body.assistant_id,
            'assistant_name': assistant['name'],
            'lab_id': lab['id'],
            'lab_name': lab['name'],
            'start': start.isoformat(),
            'end': end.isoformat(),
            'acknowledged_at': None,
            'created_at': stamp(),
            'created_by': user['id'],
            'cancelled': False,
        }
        await db.shifts.insert_one(row.copy())
    await make_reminders()
    await audit(user, 'Shift assigned', f'{assistant["name"]} → {lab["name"]}', row['id'])
    return _with_status(row, await shift_progress(row))


@router.post('/shifts/{id}/acknowledge', response_model=Document)
async def ack(id: str, user=Depends(current)):
    await authorize(user, 'ack')
    row = await own_shift(id, user)
    if row.get('completed_at'):
        raise HTTPException(409, 'This shift is already completed.')
    if duty_state(row) == 'missed':
        raise HTTPException(409, 'This shift ended without being acknowledged and is recorded as missed.')
    if not row.get('acknowledged_at'):
        at = stamp()
        result = await db.shifts.update_one({'id': id, 'acknowledged_at': None}, {'$set': {'acknowledged_at': at}})
        await db.reminders.update_one({'shift_id': id}, {'$set': {'acknowledged_at': at}})
        if result.modified_count:
            await audit(user, 'Shift acknowledged', row['lab_name'], id)
    row = await db.shifts.find_one({'id': id}, {'_id': 0})
    return _with_status(row, await shift_progress(row))


@router.post('/shifts/{id}/complete', response_model=Document)
async def complete_shift(id: str, body: ShiftCompleteInput, user=Depends(current)):
    await authorize(user, 'ack')
    row = await own_shift(id, user)
    progress = await shift_progress(row)
    if row.get('completed_at'):
        return _with_status(row, progress)
    if not row.get('acknowledged_at'):
        raise HTTPException(409, 'Acknowledge the shift before handing it over.')
    notes = body.handover_notes.strip()
    remaining = progress['workstations'] - progress['inspected']
    if remaining > 0 and len(notes) < 10:
        raise HTTPException(
            422,
            f'{remaining} workstation(s) were not inspected. '
            'Explain why in the handover note (at least 10 characters).',
        )
    summary = (
        f'{progress["inspected"]}/{progress["workstations"]} workstations inspected · '
        f'{progress["faults_logged"]} fault ticket(s) logged.'
    )
    at = stamp()
    await db.shifts.update_one(
        {'id': id, 'completed_at': None},
        {'$set': {'completed_at': at, 'handover_notes': f'{summary} {notes}'.strip()}},
    )
    await audit(user, 'Shift completed', f'{row["lab_name"]} · {summary}', id)
    row = await db.shifts.find_one({'id': id}, {'_id': 0})
    return _with_status(row, await shift_progress(row))


@router.post('/shifts/{id}/cancel')
async def cancel_shift(id: str, user=Depends(current)):
    await authorize(user, 'shifts')
    row = await db.shifts.find_one({'id': id}, {'_id': 0})
    if not row:
        raise HTTPException(404, 'Shift not found.')
    if row.get('completed_at'):
        raise HTTPException(409, 'Completed shifts cannot be cancelled.')
    result = await db.shifts.update_one({'id': id, 'cancelled': False}, {'$set': {'cancelled': True}})
    if result.modified_count:
        await audit(user, 'Shift cancelled', row['assistant_name'], id)
    return {'message': 'Shift cancelled. History retained.'}
