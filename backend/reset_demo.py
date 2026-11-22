"""Explicit, repeatable, demo-only reset. Never called by a web endpoint."""

import argparse
import asyncio
from core import db, DEMO, client
from seed import seed


async def run():
    parser = argparse.ArgumentParser(description='Reset only the isolated Atlas academic demo database.')
    parser.add_argument('--confirm', required=True, choices=['RESET-ATLAS-DEMO'])
    parser.parse_args()
    if not DEMO or not db.name.endswith('_atlas_demo'):
        raise SystemExit('REFUSED: reset is restricted to the isolated demo database.')
    await client.drop_database(db.name)
    await seed()
    # Counted from what was just seeded, so the summary always matches the data.
    locations = await db.labs.count_documents({})
    aps = await db.assets.count_documents({'kind': 'AP'})
    pcs = await db.assets.count_documents({'kind': 'PC'})
    accounts = await db.users.count_documents({})
    print(
        f'Atlas academic demo reset ({db.name}): {locations} locations, {aps} access points, {pcs} PCs, '
        f'{accounts} accounts. Everyone must sign in again.'
    )
    client.close()


if __name__ == '__main__':
    asyncio.run(run())
