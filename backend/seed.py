import os
from datetime import datetime, timedelta
from core import db, uid, stamp, now, due_at, DEMO, indexes, CAMPUS_TZ
from auth import hash_password


def _to_myt(val):
    if not isinstance(val, str) or not (val.endswith('+00:00') or val.endswith('Z')):
        return val
    try:
        return datetime.fromisoformat(val).astimezone(CAMPUS_TZ).isoformat()
    except ValueError:
        return val


async def _normalize_demo_timestamps():
    for col_name, fields in [
        ('assets', ['scenario_at', 'last_seen', 'created_at']),
        ('tickets', ['created_at', 'updated_at', 'resolved_at', 'closed_at']),
        ('shifts', ['start', 'end', 'started_at', 'completed_at', 'created_at']),
        ('audit', ['timestamp']),
        ('alerts', ['created_at', 'resolved_at']),
        ('checklists', ['created_at']),
    ]:
        col = db[col_name]
        for doc in await col.find({}, {'_id': 0}).to_list(2000):
            updates = {}
            for f in fields:
                if doc.get(f) and (str(doc[f]).endswith('+00:00') or str(doc[f]).endswith('Z')):
                    updates[f] = _to_myt(doc[f])
            if col_name == 'tickets' and isinstance(doc.get('events'), list):
                new_events = [{**ev, 'timestamp': _to_myt(ev.get('timestamp'))} for ev in doc['events']]
                if new_events != doc['events']:
                    updates['events'] = new_events
            if updates and doc.get('id'):
                await col.update_one({'id': doc['id']}, {'$set': updates})


async def _migrate_workflow_v2():
    """Databases seeded before the Start/End-shift and New→Closed ticket workflow: convert them in place."""
    if await db.meta.find_one({'key': 'workflow_v2'}):
        return
    for s in await db.shifts.find({}, {'_id': 0}).to_list(5000):
        change = {'started_at': s.get('started_at') or s.get('acknowledged_at')}
        change.setdefault('handover_summary', s.get('handover_summary', ''))
        await db.shifts.update_one({'id': s['id']}, {'$set': change, '$unset': {'acknowledged_at': ''}})
    await db.tickets.update_many({}, {'$unset': {'active_key': '', 'tier': '', 'assigned_role': ''}})
    keyed = set()
    for t in await db.tickets.find({}, {'_id': 0}).sort('created_at', 1).to_list(5000):
        status = {'open': 'assigned' if t.get('assigned_to') else 'new', 'resolved': 'closed'}.get(
            t['status'], t['status']
        )
        if status == 'in_progress' and not t.get('assigned_to'):
            status = 'new'
        priority = t.get('priority') if t.get('priority') in ('low', 'medium', 'high') else 'medium'
        change = {
            'status': status,
            'priority': priority,
            'due_at': t.get('due_at') or due_at(t['created_at'], priority),
        }
        change.setdefault('failed_checks', t.get('failed_checks') or [])
        if status == 'closed':
            change['closed_at'] = t.get('closed_at') or t.get('resolved_at') or t.get('updated_at')
        elif t['asset_id'] not in keyed:  # one open ticket per device; older duplicates simply stay unkeyed
            change['active_key'] = t['asset_id']
            keyed.add(t['asset_id'])
        await db.tickets.update_one({'id': t['id']}, {'$set': change})
    for c in await db.checklists.find({'tickets': {'$exists': True}}, {'_id': 0}).to_list(5000):
        ref = (c.get('tickets') or [None])[0]
        failed = [k for k, v in (c.get('checks') or {}).items() if v == 'fail']
        ticket = {k: ref.get(k) for k in ('id', 'number')} if ref else None
        await db.checklists.update_one(
            {'id': c['id']}, {'$set': {'ticket': ticket, 'failed_checks': failed}, '$unset': {'tickets': ''}}
        )
    await db.reminders.drop()
    await db.meta.update_one({'key': 'workflow_v2'}, {'$set': {'value': True, 'created_at': stamp()}}, upsert=True)


async def seed():
    from campus import ensure_campus_inventory
    from roster import keep_demo_shifts_current

    await indexes()
    if not DEMO:
        await ensure_campus_inventory()
        return
    if await db.meta.find_one({'key': 'seeded'}):
        from monitoring import ensure_telemetry_history, sync_alerts

        async for u in db.users.find({'email': {'$regex': r'@atlas\.demo$'}}):
            new_email = u['email'].replace('@atlas.demo', '@apu.edu.my')
            await db.users.update_one({'_id': u['_id']}, {'$set': {'email': new_email}})
        await db.tickets.delete_many({'id': {'$in': ['ticket-seed-0', 'ticket-seed-1', 'ticket-seed-2']}})
        await _normalize_demo_timestamps()
        await _migrate_workflow_v2()
        await ensure_campus_inventory()
        await ensure_telemetry_history()
        await sync_alerts()
        await keep_demo_shifts_current()
        return
    labs = [
        {
            'id': 'lab-1',
            'name': 'Computing Lab A',
            'building': 'Technology Building',
            'floor': '1st floor',
            'code': 'CL-A',
        },
        {
            'id': 'lab-2',
            'name': 'Computing Lab B',
            'building': 'Technology Building',
            'floor': '2nd floor',
            'code': 'CL-B',
        },
        {
            'id': 'lab-3',
            'name': 'Innovation Lab',
            'building': 'Engineering Building',
            'floor': '1st floor',
            'code': 'IL',
        },
    ]
    for row in labs:
        await db.labs.update_one({'id': row['id']}, {'$setOnInsert': row}, upsert=True)
    people = [
        ('owner', os.environ['ADMIN_EMAIL'], 'Campus Owner', 'admin'),
        ('admin', 'admin@apu.edu.my', 'Alex Morgan', 'admin'),
        ('engineer', 'engineer@apu.edu.my', 'Daniel Reyes', 'engineer'),
        ('eng-2', 'sofia@apu.edu.my', 'Sofia Cruz', 'engineer'),
        ('assistant', 'assistant@apu.edu.my', 'Jamie Santos', 'assistant'),
        ('asst-2', 'mika@apu.edu.my', 'Mika Flores', 'assistant'),
        ('asst-3', 'leo@apu.edu.my', 'Leo Garcia', 'assistant'),
        ('asst-4', 'nina@apu.edu.my', 'Nina Ramos', 'assistant'),
        ('asst-5', 'kai@apu.edu.my', 'Kai Mendoza', 'assistant'),
    ]
    password_hash = hash_password(os.environ['DEMO_PASSWORD'])
    for id, email, name, role in people:
        await db.users.update_one(
            {'id': id},
            {
                '$setOnInsert': {
                    'id': id,
                    'email': email,
                    'name': name,
                    'role': role,
                    'active': True,
                    'password_hash': hash_password(os.environ['ADMIN_PASSWORD']) if id == 'owner' else password_hash,
                    'created_at': stamp(),
                }
            },
            upsert=True,
        )
    for i in range(12):
        lab = labs[i // 4]
        n = i + 1
        state = 'congestion' if n == 7 else 'outage' if n == 11 else 'normal'
        row = {
            'id': f'ap-{n:02}',
            'tag': f'AP-{lab["code"]}-{i % 4 + 1:02}',
            'name': f'{lab["name"]} · AP {i % 4 + 1:02}',
            'kind': 'AP',
            'lab_id': lab['id'],
            'lab_name': lab['name'],
            'ip': f'10.20.{i//4+1}.{n+10}',
            'model': 'Aruba AP-515',
            'archived': False,
            'scenario': state,
            'scenario_at': stamp(),
            'last_seen': stamp(),
            'created_at': stamp(),
        }
        await db.assets.update_one({'id': row['id']}, {'$setOnInsert': row}, upsert=True)
    for i in range(30):
        lab = labs[i // 10]
        row = {
            'id': f'pc-{i+1:02}',
            'tag': f'PC-{lab["code"]}-{i % 10 + 1:02}',
            'name': f'Workstation {i % 10 + 1:02}',
            'kind': 'PC',
            'lab_id': lab['id'],
            'lab_name': lab['name'],
            'ip': f'10.10.{i // 10 + 1}.{i % 10 + 11}',
            'model': 'Dell OptiPlex 7010',
            'archived': False,
            'created_at': stamp(),
        }
        await db.assets.update_one({'id': row['id']}, {'$setOnInsert': row}, upsert=True)
    await db.counters.update_one({'key': 'ticket'}, {'$setOnInsert': {'value': 1000}}, upsert=True)
    await keep_demo_shifts_current()
    from monitoring import generate_sample, sync_alerts

    base = now().replace(minute=(now().minute // 15) * 15, second=0, microsecond=0)
    for step in range(96, -1, -1):
        await generate_sample(base - timedelta(minutes=15 * step), seed_history=True)
    await sync_alerts()
    await ensure_campus_inventory()
    for i, (action, detail, actor_id, actor) in enumerate(
        [
            ('Campus initialized', '4 labs · 6 campus zones · 28 access points · 40 PCs', 'system', 'Atlas Demo'),
            ('Shift assigned', 'Jamie Santos → Computing Lab A', 'admin', 'Alex Morgan'),
        ]
    ):
        await db.audit.insert_one(
            {
                'id': uid(),
                'actor_id': actor_id,
                'actor': actor,
                'action': action,
                'detail': detail,
                'timestamp': (now() - timedelta(minutes=30 - i * 6)).isoformat(),
            }
        )
    await db.meta.update_one({'key': 'seeded'}, {'$set': {'value': True, 'created_at': stamp()}}, upsert=True)
    await db.meta.update_one({'key': 'workflow_v2'}, {'$set': {'value': True, 'created_at': stamp()}}, upsert=True)
