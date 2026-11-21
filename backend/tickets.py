"""Lab inspections (checklists) and the incident tickets that failed checks and fault reports open."""

import hashlib
import json
from typing import Literal
from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError
from core import db, uid, stamp, audit, authorize, lease, Document, Input, duty_state
from auth import current
from inventory import get_asset

router = APIRouter(prefix='/api')


class ChecklistInput(Input):
    request_id: str = Field(min_length=8, max_length=100)
    asset_id: str
    checks: dict[str, Literal['pass', 'fail']]
    notes: str = Field(default='', max_length=2000)


class IncidentInput(Input):
    asset_id: str
    category: Literal['power', 'display', 'peripherals', 'network', 'software', 'other']
    title: str = Field(min_length=4, max_length=150)
    description: str = Field(min_length=4, max_length=3000)
    priority: Literal['low', 'medium', 'high'] = 'medium'


class TicketPatch(Input):
    status: Literal['in_progress', 'resolved']
    resolution_notes: str = Field(default='', max_length=3000)


class TicketCommentInput(Input):
    comment: str = Field(min_length=2, max_length=2000)


class TicketAssignInput(Input):
    assignee_id: str = Field(min_length=1, max_length=100)
    note: str = Field(default='', max_length=500)


def ticket_scope(user):
    """Who sees which tickets: administrators everything; everyone else their own queue.

    Engineers see tickets assigned to them. Assistants see tickets assigned to them plus the ones they reported,
    so a Tier 2 fault found during an inspection can still be followed (read-only).
    """
    if user.get('role') == 'admin':
        return {}
    if user.get('role') == 'assistant':
        return {'$or': [{'assigned_to': user['id']}, {'reporter_ids': user['id']}, {'created_by': user['id']}]}
    return {'assigned_to': user['id']}


def checklist_scope(user):
    """Administrators audit every inspection; an assistant sees the inspections they made on their own shifts."""
    return {} if user.get('role') == 'admin' else {'created_by': user['id']}


def ticket_role(ticket):
    """Which role works a ticket: network / access-point faults are Tier 2 (engineers), device faults Tier 1."""
    if ticket.get('assigned_role') in ('engineer', 'assistant'):
        return ticket['assigned_role']
    is_net = ticket.get('category') == 'network' or str(ticket.get('asset_tag', '')).startswith('AP-')
    return 'engineer' if is_net else 'assistant'


async def on_duty_shift(assistant_id, lab_id):
    """The assistant's shift for this lab that is currently on duty (core.duty_state), if any."""
    candidates = await db.shifts.find(
        {'assistant_id': assistant_id, 'lab_id': lab_id, 'cancelled': False, 'completed_at': None},
        {'_id': 0},
    ).to_list(50)
    on_duty = sorted((s for s in candidates if duty_state(s) == 'on_duty'), key=lambda s: s['start'])
    return on_duty[0] if on_duty else None


async def route_assignee(role, asset, reporter):
    """Automatic routing.

    Tier 2 → the active Network Engineer with the fewest unresolved tickets (ties by name).
    Tier 1 → the assistant who found it; otherwise whoever is on duty in that lab; otherwise unassigned.
    """
    if role == 'engineer':
        engineers = await db.users.find({'role': 'engineer', 'active': True}, {'_id': 0, 'password_hash': 0}).to_list(
            50
        )
        if not engineers:
            return None, 'no active Network Engineer'
        load = {
            e['id']: await db.tickets.count_documents({'assigned_to': e['id'], 'status': {'$ne': 'resolved'}})
            for e in engineers
        }
        pick = min(engineers, key=lambda e: (load[e['id']], e['name']))
        return pick, f'fewest open tickets ({load[pick["id"]]})'
    if reporter.get('role') == 'assistant':
        return reporter, 'reported during their inspection'
    candidates = await db.shifts.find(
        {'lab_id': asset.get('lab_id'), 'cancelled': False, 'completed_at': None}, {'_id': 0}
    ).to_list(50)
    shift = next((c for c in sorted(candidates, key=lambda c: c['start']) if duty_state(c) == 'on_duty'), None)
    if shift:
        return {'id': shift['assistant_id'], 'name': shift['assistant_name']}, f'on duty in {asset.get("lab_name")}'
    return None, 'no assistant on duty in this lab'


async def open_ticket(asset, category, title, description, user, priority='medium'):
    key = f'{asset["id"]}:{category}'
    is_net = category == 'network' or asset.get('kind') == 'AP'
    tier = 'Tier 2 · Network / Connectivity' if is_net else 'Tier 1 · Hardware / Peripheral'
    assigned_role = 'engineer' if is_net else 'assistant'
    assignee, reason = await route_assignee(assigned_role, asset, user)
    queue = 'Network Engineer (Tier 2)' if is_net else 'IT Assistant (Tier 1)'
    events = [
        {'actor': user['name'], 'action': 'Ticket opened', 'timestamp': stamp()},
        {
            'actor': 'Atlas Routing Engine',
            'action': f'Auto-assigned to {assignee["name"]} · {queue}' if assignee else f'Queued for {queue}',
            'notes': reason if assignee else f'{reason}; waiting for an administrator to assign.',
            'timestamp': stamp(),
        },
    ]
    counter = await db.counters.find_one_and_update(
        {'key': 'ticket'}, {'$inc': {'value': 1}}, upsert=True, return_document=ReturnDocument.AFTER
    )
    row = {
        'id': uid(),
        'number': f'INC-{counter["value"]}',
        'asset_id': asset['id'],
        'asset_tag': asset['tag'],
        'lab_name': asset['lab_name'],
        'category': category,
        'tier': tier,
        'assigned_role': assigned_role,
        'assigned_to': assignee['id'] if assignee else None,
        'assigned_name': assignee['name'] if assignee else None,
        'title': title,
        'description': description,
        'status': 'open',
        'priority': 'high' if is_net and priority == 'medium' else priority,
        'active_key': key,
        'created_by': user['id'],
        'created_at': stamp(),
        'updated_at': stamp(),
        'resolution_notes': '',
        'events': events,
    }
    try:
        ticket = await db.tickets.find_one_and_update(
            {'active_key': key},
            {'$setOnInsert': row, '$addToSet': {'reporter_ids': user['id']}},
            upsert=True,
            return_document=ReturnDocument.AFTER,
            projection={'_id': 0},
        )
    except DuplicateKeyError:
        ticket = await db.tickets.find_one_and_update(
            {'active_key': key},
            {'$addToSet': {'reporter_ids': user['id']}},
            return_document=ReturnDocument.AFTER,
            projection={'_id': 0},
        )
        if not ticket:
            return await open_ticket(asset, category, title, description, user, priority)
    return ticket


@router.post('/checklists', response_model=Document)
async def submit_checklist(body: ChecklistInput, user=Depends(current)):
    await authorize(user, 'checklist')
    if set(body.checks) != {'power', 'display', 'peripherals', 'network', 'software'}:
        raise HTTPException(422, 'Complete all five required checks.')
    fingerprint = hashlib.sha256(json.dumps(body.model_dump(), sort_keys=True).encode()).hexdigest()
    async with lease(f'checklist:{user["id"]}:{body.request_id}'):
        query = {'created_by': user['id'], 'request_id': body.request_id}
        existing = await db.checklists.find_one(query, {'_id': 0})
        if existing:
            if existing['fingerprint'] != fingerprint:
                raise HTTPException(409, 'This submission key belongs to a different checklist.')
            return {**existing, 'replayed': True}
        asset = await get_asset(body.asset_id)
        if asset['kind'] != 'PC':
            raise HTTPException(422, 'Checklists are only available for workstations.')
        shift = await on_duty_shift(user['id'], asset.get('lab_id'))
        if not shift:
            raise HTTPException(
                409,
                f'Acknowledge your shift for {asset.get("lab_name", "this lab")} before inspecting its workstations.',
            )
        tickets = []
        for category, result in body.checks.items():
            if result == 'fail':
                t = await open_ticket(
                    asset,
                    category,
                    f'{category.title()} check failed',
                    body.notes or 'Failed during equipment inspection.',
                    user,
                )
                tickets.append(
                    {
                        'id': t['id'],
                        'number': t['number'],
                        'category': category,
                        'tier': t.get('tier'),
                        'assigned_role': t.get('assigned_role'),
                        'assigned_name': t.get('assigned_name'),
                    }
                )
        row = {
            'id': uid(),
            **body.model_dump(),
            'fingerprint': fingerprint,
            'asset_tag': asset['tag'],
            'lab_id': asset.get('lab_id'),
            'lab_name': asset['lab_name'],
            'shift_id': shift['id'],
            'created_by': user['id'],
            'created_by_name': user['name'],
            'created_at': stamp(),
            'tickets': tickets,
            'result': 'failed' if tickets else 'passed',
        }
        await db.checklists.insert_one(row.copy())
        await audit(
            user, 'Checklist submitted', f'{asset["tag"]} · {row["result"]} · {len(tickets)} ticket(s)', row['id']
        )
        return {**row, 'replayed': False}


@router.get('/checklists', response_model=list[Document])
async def checklists(user=Depends(current)):
    await authorize(user, 'view')
    return (
        await db.checklists.find(checklist_scope(user), {'_id': 0, 'fingerprint': 0})
        .sort('created_at', -1)
        .to_list(500)
    )


@router.get('/checklists/{id}', response_model=Document)
async def checklist(id: str, user=Depends(current)):
    await authorize(user, 'view')
    row = await db.checklists.find_one({'id': id, **checklist_scope(user)}, {'_id': 0, 'fingerprint': 0})
    if not row:
        raise HTTPException(404, 'Checklist not found.')
    return row


@router.post('/incidents', response_model=Document)
async def incident(body: IncidentInput, user=Depends(current)):
    await authorize(user, 'incident')
    asset = await get_asset(body.asset_id)
    t = await open_ticket(asset, body.category, body.title, body.description, user, body.priority)
    await audit(user, 'Incident reported', f'{asset["tag"]} · linked to {t["number"]}', t['id'])
    return t


@router.get('/tickets', response_model=list[Document])
async def tickets(user=Depends(current)):
    await authorize(user, 'view')
    return await db.tickets.find(ticket_scope(user), {'_id': 0}).sort('created_at', -1).to_list(500)


@router.get('/tickets/{id}', response_model=Document)
async def ticket(id: str, user=Depends(current)):
    await authorize(user, 'view')
    row = await db.tickets.find_one({'id': id, **ticket_scope(user)}, {'_id': 0})
    if not row:
        raise HTTPException(404, 'Ticket not found.')
    return row


@router.patch('/tickets/{id}', response_model=Document)
async def progress(id: str, body: TicketPatch, user=Depends(current)):
    await authorize(user, 'tickets')
    row = await db.tickets.find_one({'id': id}, {'_id': 0})
    if not row:
        raise HTTPException(404, 'Ticket not found.')
    role = ticket_role(row)
    if user['role'] != role:
        await audit(user, 'Access denied', f'{row["number"]} belongs to the {role} queue')
        queue = 'Network Engineers (Tier 2)' if role == 'engineer' else 'IT Assistants (Tier 1)'
        raise HTTPException(403, f'This ticket is handled by {queue}.')
    if row.get('assigned_to') and row['assigned_to'] != user['id']:
        raise HTTPException(
            403,
            f'This ticket is assigned to {row.get("assigned_name") or "someone else"}. '
            'Ask an administrator to reassign it.',
        )
    if row['status'] == 'resolved':
        raise HTTPException(409, 'Resolved tickets are read-only. Report a new incident if the fault returns.')
    if row['status'] == body.status:
        return row
    if body.status == 'resolved' and row['status'] != 'in_progress':
        raise HTTPException(409, 'Start the investigation before resolving this ticket.')
    if body.status == 'resolved' and len(body.resolution_notes.strip()) < 10:
        raise HTTPException(422, 'Resolution notes must contain at least 10 characters.')
    change = {
        'status': body.status,
        'updated_at': stamp(),
        'assigned_role': role,
        'assigned_to': user['id'],
        'assigned_name': user['name'],
    }
    update = {
        '$set': change,
        '$push': {
            'events': {
                'actor': user['name'],
                'action': 'Resolved' if body.status == 'resolved' else 'Investigation started',
                'notes': body.resolution_notes,
                'timestamp': stamp(),
            }
        },
    }
    if body.status == 'resolved':
        change.update(resolution_notes=body.resolution_notes, resolved_at=stamp())
        update['$unset'] = {'active_key': ''}
    result = await db.tickets.find_one_and_update(
        {'id': id, 'status': row['status'], 'assigned_to': row.get('assigned_to')},
        update,
        projection={'_id': 0},
        return_document=ReturnDocument.AFTER,
    )
    if not result:
        raise HTTPException(409, 'This ticket changed. Refresh and try again.')
    await audit(user, 'Ticket ' + body.status.replace('_', ' '), f'{row["number"]} · {row["asset_tag"]}', id)
    return result


@router.post('/tickets/{id}/comment', response_model=Document)
async def add_ticket_comment(id: str, body: TicketCommentInput, user=Depends(current)):
    await authorize(user, 'view')
    row = await db.tickets.find_one({'id': id, **ticket_scope(user)}, {'_id': 0})
    if not row:
        raise HTTPException(404, 'Ticket not found.')
    ev = {'actor': user['name'], 'action': 'Troubleshooting note added', 'notes': body.comment, 'timestamp': stamp()}
    updated = await db.tickets.find_one_and_update(
        {'id': id},
        {'$set': {'updated_at': stamp()}, '$push': {'events': ev}},
        projection={'_id': 0},
        return_document=ReturnDocument.AFTER,
    )
    await audit(user, 'Ticket note added', f'{row["number"]} · {body.comment[:40]}', id)
    return updated


@router.post('/tickets/{id}/assign', response_model=Document)
async def assign_ticket(id: str, body: TicketAssignInput, user=Depends(current)):
    """Administrators hand an incident to an active member of the role that works its tier."""
    await authorize(user, 'assign')
    row = await db.tickets.find_one({'id': id}, {'_id': 0})
    if not row:
        raise HTTPException(404, 'Ticket not found.')
    if row['status'] == 'resolved':
        raise HTTPException(409, 'Resolved tickets are read-only. Report a new incident if the fault returns.')
    role = ticket_role(row)
    assignee = await db.users.find_one(
        {'id': body.assignee_id, 'role': role, 'active': True}, {'_id': 0, 'password_hash': 0}
    )
    if not assignee:
        who = 'Network Engineer (Tier 2)' if role == 'engineer' else 'IT Assistant (Tier 1)'
        raise HTTPException(422, f'Choose an active {who} to assign this ticket to.')
    if row.get('assigned_to') == assignee['id']:
        return row
    previous = row.get('assigned_name') if row.get('assigned_to') else None
    event = {
        'actor': user['name'],
        'action': f'Reassigned to {assignee["name"]}' if previous else f'Assigned to {assignee["name"]}',
        'notes': body.note.strip(),
        'timestamp': stamp(),
    }
    result = await db.tickets.find_one_and_update(
        {'id': id, 'status': row['status'], 'assigned_to': row.get('assigned_to')},
        {
            '$set': {
                'assigned_to': assignee['id'],
                'assigned_name': assignee['name'],
                'assigned_role': role,
                'updated_at': stamp(),
            },
            '$push': {'events': event},
        },
        projection={'_id': 0},
        return_document=ReturnDocument.AFTER,
    )
    if not result:
        raise HTTPException(409, 'This ticket changed. Refresh and try again.')
    await audit(
        user,
        'Ticket assigned',
        f'{row["number"]} · {row["asset_tag"]} → {assignee["name"]}' + (f' (was {previous})' if previous else ''),
        id,
    )
    return result
