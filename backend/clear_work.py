"""Demo-only: empty Incident Tickets, Shift Schedule and Equipment Checklist so the workflow can be practised from
scratch. Users, labs, PCs, access points and the activity log stay. Never called by a web endpoint.

    python clear_work.py --confirm CLEAR-WORK

The seeded demo shifts stop coming back; `python reset_demo.py --confirm RESET-ATLAS-DEMO` restores all demo data.
"""

import argparse
import asyncio
from core import db, DEMO, client, stamp


async def run():
    parser = argparse.ArgumentParser(description='Empty tickets, shifts and inspections in the Atlas demo database.')
    parser.add_argument('--confirm', required=True, choices=['CLEAR-WORK'])
    parser.parse_args()
    if not DEMO or not db.name.endswith('_atlas_demo'):
        raise SystemExit('REFUSED: clearing is restricted to the isolated demo database.')
    await db.meta.update_one({'key': 'demo_roster_off'}, {'$set': {'value': True, 'created_at': stamp()}}, upsert=True)
    removed = {name: (await db[name].delete_many({})).deleted_count for name in ('tickets', 'checklists', 'shifts')}
    await db.counters.update_one({'key': 'ticket'}, {'$set': {'value': 1000}}, upsert=True)  # next is INC-1001
    print(
        f'Cleared {removed["tickets"]} tickets, {removed["shifts"]} shifts and {removed["checklists"]} inspections. '
        'The next ticket is INC-1001.'
    )
    client.close()


if __name__ == '__main__':
    asyncio.run(run())
