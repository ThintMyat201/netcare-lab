"""Equipment Checklist (PC inspections) and incident tickets.

The workflow, one step per role:
  IT Assistant (on duty) inspects a PC → any failed check reports a fault → ticket  New
  Administrator assigns it to a Network Engineer and sets its priority  →           Assigned
  The engineer starts work →                                                         In Progress
  The engineer fixes it and writes what was done →                                   Resolved
  The administrator verifies the fix → Closed, or reopens it → back to the engineer (Assigned)
"""

import hashlib
import json
from typing import Literal
from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError
from core import (
    db,
    uid,
    stamp,
    audit,
    authorize,
    lease,
    due_at,
    Document,
    Input,
    TICKET_NEXT_STEP,
)
from auth import current
from inventory import get_asset

router = APIRouter(prefix='/api')

# The five checks of every PC inspection, in the order the assistant goes through them.
CHECKS = {
    'power': 'Power & boot',
    'display': 'Monitor & display',
    'peripherals': 'Keyboard & mouse',
    'network': 'Network connection',
    'software': 'Required software',
}
# A fault that fits none of the five checks: optional, reported with the assistant's own description.
CHECK_LABELS = {**CHECKS, 'other': 'Other problem'}
NOTE_MIN = 10  # characters: fault descriptions, fix notes, reasons
STATUS_LABEL = {
    'new': 'New',
    'assigned': 'Assigned',
    'in_progress': 'In Progress',
    'resolved': 'Resolved',
    'closed': 'Closed',
}
SYSTEM = {'id': 'system', 'name': 'Atlas NetCare'}

Priority = Literal['low', 'medium', 'high']


class ChecklistInput(Input):
    request_id: str = Field(min_length=8, max_length=100)
    asset_id: str
    checks: dict[str, Literal['pass', 'fail']]
    notes: str = Field(default='', max_length=2000)


class RestOkInput(Input):
    shift_id: str


class TicketInput(Input):
    """An administrator logs a fault directly (a phone call, an e-mail, a monitoring alert)."""

    asset_id: str
    category: Literal['power', 'display', 'peripherals', 'network', 'software', 'other']
    title: str = Field(min_length=4, max_length=150)
    description: str = Field(min_length=NOTE_MIN, max_length=3000)
    priority: Priority = 'medium'
    assignee_id: str | None = None


class AssignInput(Input):
    assignee_id: str = Field(min_length=1, max_length=100)
    priority: Priority | None = None
    note: str = Field(default='', max_length=500)


class NoteInput(Input):
    notes: str = Field(default='', max_length=3000)


class CommentInput(Input):
    comment: str = Field(min_length=2, max_length=2000)


def ticket_scope(user):
    """Administrators see every ticket; engineers the ones assigned to them; assistants (read-only) the faults
    they reported, so they can follow what happened to them."""
    if user.get('role') == 'admin':
        return {}
    if user.get('role') == 'engineer':
        return {'assigned_to': user['id']}
    return {'reporter_ids': user['id']}


def checklist_scope(user):
    """Administrators audit every inspection; an assistant sees their own."""
    return {} if user.get('role') == 'admin' else {'created_by': user['id']}


def event(user, action, notes=''):
    return {'actor': user['name'], 'actor_id': user['id'], 'action': action, 'notes': notes, 'timestamp': stamp()}


async def on_duty_shift(user, lab_id):
    """The assistant's started, not yet ended shift in this lab: the only time they may inspect its PCs."""
    return await db.shifts.find_one(
        {
            'assistant_id': user['id'],
            'lab_id': lab_id,
            'cancelled': False,
            'started_at': {'$ne': None},
            'completed_at': None,
        },
        {'_id': 0},
    )


async def next_number():
    counter = await db.counters.find_one_and_update(
        {'key': 'ticket'}, {'$inc': {'value': 1}}, upsert=True, return_document=ReturnDocument.AFTER
    )
    return f'INC-{counter["value"]}'


async def report_fault(asset, user, *, category, title, description, failed_checks=(), priority=None):
    """Open a New ticket for this device, or add the report to the ticket already open for it.

    Returns (ticket, created). There is one open ticket per device, so a fault seen twice is one job.
    A report on a ticket the engineer marked Resolved means the fix did not hold: it goes back to them."""
    existing = await db.tickets.find_one({'active_key': asset['id']}, {'_id': 0})
    if not existing:
        at = stamp()
        priority = priority or ('high' if category == 'network' else 'medium')
        row = {
            'id': uid(),
            'number': await next_number(),
            'asset_id': asset['id'],
            'asset_tag': asset['tag'],
            'asset_kind': asset.get('kind'),
            'lab_id': asset.get('lab_id'),
            'lab_name': asset.get('lab_name'),
            'category': category,
            'failed_checks': list(failed_checks),
            'title': title,
            'description': description,
            'status': 'new',
            'priority': priority,
            'due_at': due_at(at, priority),
            'assigned_to': None,
            'assigned_name': None,
            'resolution_notes': '',
            'active_key': asset['id'],
            'reporter_ids': [user['id']],
            'report_count': 1,
            'created_by': user['id'],
            'created_by_name': user['name'],
            'created_at': at,
            'updated_at': at,
            'events': [event(user, 'Fault reported', description)],
        }
        try:
            await db.tickets.insert_one(row.copy())
            return row, True
        except DuplicateKeyError:  # someone reported the same device at the same moment
            existing = await db.tickets.find_one({'active_key': asset['id']}, {'_id': 0})
            if not existing:
                raise HTTPException(409, 'Another report for this device is being saved. Please retry.')
    labels = ', '.join(CHECK_LABELS.get(c, c) for c in failed_checks) or title
    events = [event(user, 'Reported again', f'{labels}: {description}')]
    change = {'updated_at': stamp()}
    reopen = existing['status'] == 'resolved'
    if reopen:
        change['status'] = 'assigned'
        events.append(
            event(SYSTEM, 'Reopened', 'The fault was found again after the fix, so it went back to the engineer.')
        )
    update = {
        '$set': change,
        '$addToSet': {'reporter_ids': user['id'], 'failed_checks': {'$each': list(failed_checks)}},
        '$push': {'events': {'$each': events}},
        '$inc': {'report_count': 1},
    }
    if reopen:
        update['$unset'] = {'resolved_at': '', 'resolution_notes': ''}
    ticket = await db.tickets.find_one_and_update(
        {'id': existing['id']}, update, projection={'_id': 0}, return_document=ReturnDocument.AFTER
    )
    return ticket, False


async def confirm_fix(asset, user):
    """A PC that passes its inspection while its ticket waits for verification: evidence for the administrator."""
    await db.tickets.update_one(
        {'active_key': asset['id'], 'status': 'resolved'},
        {'$push': {'events': event(user, 'Passed inspection', 'All five checks passed after the fix.')}},
    )


# ---- Equipment Checklist ----------------------------------------------------------------------------------------


@router.post('/checklists', response_model=Document)
async def submit_checklist(body: ChecklistInput, user=Depends(current)):
    await authorize(user, 'inspect')
    if set(body.checks) - {'other'} != set(CHECKS):
        raise HTTPException(422, 'Complete all five checks.')
    failed = [c for c in CHECK_LABELS if body.checks.get(c) == 'fail']
    # The engineer needs the details, so every fault comes with the assistant's description.
    if failed and len(body.notes) < NOTE_MIN:
        raise HTTPException(422, f'Describe what is wrong (at least {NOTE_MIN} characters).')
    # Each submission carries a request_id: a retry after a dropped connection replays, it never duplicates.
    fingerprint = hashlib.sha256(json.dumps(body.model_dump(), sort_keys=True).encode()).hexdigest()
    async with lease(f'checklist:{user["id"]}:{body.request_id}'):
        existing = await db.checklists.find_one({'created_by': user['id'], 'request_id': body.request_id}, {'_id': 0})
        if existing:
            if existing['fingerprint'] != fingerprint:
                raise HTTPException(409, 'This submission key belongs to a different inspection.')
            return {**existing, 'replayed': True}
        asset = await get_asset(body.asset_id)
        if asset['kind'] != 'PC':
            raise HTTPException(422, 'Only PCs are inspected with the equipment checklist.')
        shift = await on_duty_shift(user, asset.get('lab_id'))
        if not shift:
            raise HTTPException(
                409, f'Start your shift in {asset.get("lab_name", "this lab")} before inspecting its PCs.'
            )
        ticket_ref = None
        if failed:
            listed = [CHECKS[c] for c in failed if c in CHECKS]
            if listed:
                title = f'{", ".join(listed)} failed' + (' + other problem' if 'other' in failed else '')
            else:  # only "Other problem": the assistant's description is the best title
                first = body.notes.splitlines()[0].strip()
                title = first if len(first) <= 80 else first[:77].rstrip() + '...'
            ticket, created = await report_fault(
                asset,
                user,
                category='network' if 'network' in failed else failed[0],
                failed_checks=failed,
                title=title,
                description=body.notes,
            )
            ticket_ref = {'id': ticket['id'], 'number': ticket['number'], 'status': ticket['status'], 'new': created}
        else:
            await confirm_fix(asset, user)
        row = {
            'id': uid(),
            **body.model_dump(),
            'fingerprint': fingerprint,
            'asset_tag': asset['tag'],
            'lab_id': asset.get('lab_id'),
            'lab_name': asset.get('lab_name'),
            'shift_id': shift['id'],
            'result': 'failed' if failed else 'passed',
            'failed_checks': failed,
            'ticket': ticket_ref,
            'created_by': user['id'],
            'created_by_name': user['name'],
            'created_at': stamp(),
        }
        await db.checklists.insert_one(row.copy())
        if failed:
            outcome = f'fault: {", ".join(CHECK_LABELS[c] for c in failed)} · {ticket_ref["number"]}'
        else:
            outcome = 'all checks passed'
        await audit(user, 'PC inspected', f'{asset["tag"]} · {outcome}', row['id'])
        return {**row, 'replayed': False}


@router.post('/checklists/rest-ok')
async def mark_rest_ok(body: RestOkInput, user=Depends(current)):
    """The assistant reports only the faulty PCs; this records every PC not yet inspected on the shift as passed.
    PCs with a fault still waiting to be fixed are left alone. Safe to repeat: it only touches unchecked PCs."""
    await authorize(user, 'inspect')
    shift = await db.shifts.find_one(
        {'id': body.shift_id, 'assistant_id': user['id'], 'cancelled': False, 'completed_at': None},
        {'_id': 0},
    )
    if not shift or not shift.get('started_at'):
        raise HTTPException(409, 'Start your shift before marking PCs as OK.')
    async with lease(f'rest-ok:{shift["id"]}'):
        pcs = await db.assets.find({'kind': 'PC', 'lab_id': shift['lab_id'], 'archived': False}, {'_id': 0}).to_list(
            500
        )
        done = await db.checklists.distinct(
            'asset_id', {'shift_id': shift['id'], 'created_at': {'$gte': shift['started_at']}}
        )
        faulty = await db.tickets.distinct(
            'asset_id',
            {'asset_id': {'$in': [p['id'] for p in pcs]}, 'status': {'$in': ['new', 'assigned', 'in_progress']}},
        )
        todo = [p for p in pcs if p['id'] not in done and p['id'] not in faulty]
        checks = {c: 'pass' for c in CHECKS}
        for asset in todo:
            row = {
                'id': uid(),
                'request_id': uid(),
                'asset_id': asset['id'],
                'checks': checks,
                'notes': 'Marked OK with the rest of the lab (no fault found).',
                'fingerprint': '',
                'asset_tag': asset['tag'],
                'lab_id': asset.get('lab_id'),
                'lab_name': asset.get('lab_name'),
                'shift_id': shift['id'],
                'result': 'passed',
                'failed_checks': [],
                'ticket': None,
                'created_by': user['id'],
                'created_by_name': user['name'],
                'created_at': stamp(),
            }
            await db.checklists.insert_one(row)
            await confirm_fix(asset, user)
        if todo:
            await audit(user, 'PCs marked OK', f'{shift["lab_name"]} · {len(todo)} PC(s): no fault found', shift['id'])
    skipped = [p['tag'] for p in pcs if p['id'] in faulty and p['id'] not in done]
    return {'marked': len(todo), 'skipped_open_fault': skipped}


@router.get('/checklists', response_model=list[Document])
async def checklists(user=Depends(current)):
    await authorize(user, 'view')
    return (
        await db.checklists.find(checklist_scope(user), {'_id': 0, 'fingerprint': 0})
        .sort('created_at', -1)
        .to_list(2000)
    )


@router.get('/checklists/{id}', response_model=Document)
async def checklist(id: str, user=Depends(current)):
    await authorize(user, 'view')
    row = await db.checklists.find_one({'id': id, **checklist_scope(user)}, {'_id': 0, 'fingerprint': 0})
    if not row:
        raise HTTPException(404, 'Inspection not found.')
    return row


# ---- Incident tickets -------------------------------------------------------------------------------------------


@router.get('/tickets', response_model=list[Document])
async def tickets(user=Depends(current)):
    await authorize(user, 'view')
    return await db.tickets.find(ticket_scope(user), {'_id': 0}).sort('created_at', -1).to_list(2000)


@router.get('/tickets/{id}', response_model=Document)
async def ticket(id: str, user=Depends(current)):
    await authorize(user, 'view')
    row = await db.tickets.find_one({'id': id, **ticket_scope(user)}, {'_id': 0})
    if not row:
        raise HTTPException(404, 'Ticket not found.')
    return row


async def load_ticket(id):
    row = await db.tickets.find_one({'id': id}, {'_id': 0})
    if not row:
        raise HTTPException(404, 'Ticket not found.')
    return row


async def my_ticket(id, user):
    """A ticket the signed-in engineer may work on: only one an administrator assigned to them."""
    row = await load_ticket(id)
    if row.get('assigned_to') != user['id']:
        await audit(user, 'Access denied', f'{row["number"]} is not assigned to them')
        raise HTTPException(403, 'This ticket is not assigned to you. An administrator assigns tickets.')
    return row


def wrong_status(row, allowed):
    current_label = STATUS_LABEL[row['status']]
    return HTTPException(
        409, f'This ticket is {current_label} (next step: {TICKET_NEXT_STEP[row["status"]].lower()}); {allowed}.'
    )


async def transition(row, change, events, unset=None):
    """Save a step only if nobody changed the ticket in the meantime (optimistic concurrency)."""
    update = {'$set': {**change, 'updated_at': stamp()}, '$push': {'events': {'$each': events}}}
    if unset:
        update['$unset'] = unset
    result = await db.tickets.find_one_and_update(
        {'id': row['id'], 'status': row['status'], 'assigned_to': row.get('assigned_to')},
        update,
        projection={'_id': 0},
        return_document=ReturnDocument.AFTER,
    )
    if not result:
        raise HTTPException(409, 'Someone else just changed this ticket. Refresh and try again.')
    return result


async def assign(row, user, assignee_id, priority=None, note=''):
    if row['status'] in ('resolved', 'closed'):
        raise wrong_status(row, 'only New, Assigned or In Progress tickets can be (re)assigned')
    engineer = await db.users.find_one(
        {'id': assignee_id, 'role': 'engineer', 'active': True}, {'_id': 0, 'password_hash': 0}
    )
    if not engineer:
        raise HTTPException(422, 'Choose an active Network Engineer.')
    priority = priority or row['priority']
    change, events = {}, []
    if row.get('assigned_to') != engineer['id']:
        verb = 'Reassigned' if row.get('assigned_to') else 'Assigned'
        events.append(event(user, f'{verb} to {engineer["name"]}', note))
        change.update(status='assigned', assigned_to=engineer['id'], assigned_name=engineer['name'])
        change['assigned_at'] = row.get('assigned_at') or stamp()
    elif note:
        events.append(event(user, 'Note for the engineer', note))
    if priority != row['priority']:
        due = due_at(row['created_at'], priority)
        events.append(event(user, f'Priority set to {priority.title()}', f'Due {due[:16].replace("T", " ")}'))
        change.update(priority=priority, due_at=due)
    if not events:
        return row
    result = await transition(row, change, events)
    detail = f'{row["number"]} · {row["asset_tag"]} → {engineer["name"]} · {priority} priority'
    await audit(user, 'Ticket assigned', detail, row['id'])
    return result


@router.post('/tickets', response_model=Document)
async def create_ticket(body: TicketInput, user=Depends(current)):
    await authorize(user, 'report')
    asset = await get_asset(body.asset_id)
    row, created = await report_fault(
        asset, user, category=body.category, title=body.title, description=body.description, priority=body.priority
    )
    await audit(
        user, 'Ticket created' if created else 'Fault reported again', f'{asset["tag"]} · {row["number"]}', row['id']
    )
    if body.assignee_id and row['status'] == 'new':
        row = await assign(row, user, body.assignee_id, body.priority)
    return {**row, 'created': created}


@router.post('/tickets/{id}/assign', response_model=Document)
async def assign_ticket(id: str, body: AssignInput, user=Depends(current)):
    """Administrators give a ticket to a Network Engineer, and set how urgent it is."""
    await authorize(user, 'dispatch')
    return await assign(await load_ticket(id), user, body.assignee_id, body.priority, body.note.strip())


@router.post('/tickets/{id}/start', response_model=Document)
async def start_work(id: str, user=Depends(current)):
    await authorize(user, 'fix')
    row = await my_ticket(id, user)
    if row['status'] == 'in_progress':
        return row
    if row['status'] != 'assigned':
        raise wrong_status(row, 'only an Assigned ticket can be started')
    result = await transition(row, {'status': 'in_progress', 'started_at': stamp()}, [event(user, 'Work started')])
    await audit(user, 'Work started', f'{row["number"]} · {row["asset_tag"]}', id)
    return result


@router.post('/tickets/{id}/resolve', response_model=Document)
async def resolve(id: str, body: NoteInput, user=Depends(current)):
    await authorize(user, 'fix')
    row = await my_ticket(id, user)
    if row['status'] == 'resolved':
        return row
    if row['status'] != 'in_progress':
        raise wrong_status(row, 'start work before resolving it')
    notes = body.notes.strip()
    if len(notes) < NOTE_MIN:
        raise HTTPException(422, f'Describe what you fixed (at least {NOTE_MIN} characters).')
    result = await transition(
        row,
        {'status': 'resolved', 'resolved_at': stamp(), 'resolution_notes': notes},
        [event(user, 'Resolved', notes)],
    )
    await audit(user, 'Ticket resolved', f'{row["number"]} · {row["asset_tag"]}', id)
    return result


@router.post('/tickets/{id}/close', response_model=Document)
async def close(id: str, body: NoteInput, user=Depends(current)):
    """Verify a fix and close the ticket, or close a New report that needs no repair (with the reason)."""
    await authorize(user, 'verify')
    row = await load_ticket(id)
    notes = body.notes.strip()
    if row['status'] == 'closed':
        return row
    if row['status'] == 'resolved':
        action = 'Closed: fix verified'
    elif row['status'] == 'new':
        if len(notes) < NOTE_MIN:
            raise HTTPException(422, f'Explain why this report needs no repair (at least {NOTE_MIN} characters).')
        action = 'Closed without repair'
    else:
        raise wrong_status(row, 'wait until the engineer resolves it, then verify it')
    result = await transition(
        row, {'status': 'closed', 'closed_at': stamp()}, [event(user, action, notes)], {'active_key': ''}
    )
    await audit(user, 'Ticket closed', f'{row["number"]} · {row["asset_tag"]} · {action}', id)
    return result


@router.delete('/tickets/{id}')
async def delete_ticket(id: str, user=Depends(current)):
    """An administrator removes a closed ticket. Open tickets are still someone's work, so they cannot be deleted."""
    await authorize(user, 'verify')
    row = await load_ticket(id)
    if row['status'] != 'closed':
        raise HTTPException(409, 'Only closed tickets can be deleted.')
    await db.tickets.delete_one({'id': id, 'status': 'closed'})
    # Inspections keep their "fault reported" result; only the link to the removed ticket goes.
    await db.checklists.update_many({'ticket.id': id}, {'$set': {'ticket': None}})
    await audit(user, 'Ticket deleted', f'{row["number"]} · {row.get("asset_tag", "")}', id)
    return {'message': f'{row["number"]} deleted.'}


@router.post('/tickets/{id}/reopen', response_model=Document)
async def reopen(id: str, body: NoteInput, user=Depends(current)):
    """The fix did not hold: send the ticket back to the same engineer, with what is still wrong."""
    await authorize(user, 'verify')
    row = await load_ticket(id)
    if row['status'] != 'resolved':
        raise wrong_status(row, 'only a Resolved ticket can be reopened')
    notes = body.notes.strip()
    if len(notes) < NOTE_MIN:
        raise HTTPException(422, f'Tell the engineer what is still wrong (at least {NOTE_MIN} characters).')
    result = await transition(
        row, {'status': 'assigned'}, [event(user, 'Reopened', notes)], {'resolved_at': '', 'resolution_notes': ''}
    )
    await audit(user, 'Ticket reopened', f'{row["number"]} · {row["asset_tag"]}', id)
    return result


@router.post('/tickets/{id}/comment', response_model=Document)
async def add_ticket_comment(id: str, body: CommentInput, user=Depends(current)):
    await authorize(user, 'view')
    if user['role'] not in ('admin', 'engineer'):
        raise HTTPException(403, 'Only administrators and engineers add notes to tickets.')
    row = await db.tickets.find_one({'id': id, **ticket_scope(user)}, {'_id': 0})
    if not row:
        raise HTTPException(404, 'Ticket not found.')
    if row['status'] == 'closed':
        raise HTTPException(409, 'Closed tickets are read-only.')
    updated = await db.tickets.find_one_and_update(
        {'id': id},
        {'$set': {'updated_at': stamp()}, '$push': {'events': event(user, 'Note added', body.comment)}},
        projection={'_id': 0},
        return_document=ReturnDocument.AFTER,
    )
    await audit(user, 'Ticket note added', f'{row["number"]} · {body.comment[:40]}', id)
    return updated
