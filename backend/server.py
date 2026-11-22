import asyncio
import logging
import os
from contextlib import asynccontextmanager
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware
from core import db, client
from seed import seed
from auth import router as auth_router
from inventory import router as inventory_router
from team import router as team_router
from roster import router as roster_router, keep_demo_shifts_current
from tickets import router as tickets_router
from monitoring import router as monitoring_router, generate_sample, sync_alerts, ensure_telemetry_history
from reporting import router as reporting_router

log = logging.getLogger('atlas.maintenance')
errors_log = logging.getLogger('atlas.errors')
TICK_SECONDS = 15
# Gap-filling the 15-minute history scans every stored timestamp, so it runs once per 15 minutes, not every tick.
HISTORY_EVERY_TICKS = 60


async def maintenance_tick(tick):
    """All background writes live here so that GET endpoints stay read-only."""
    if tick % HISTORY_EVERY_TICKS == 0:
        await ensure_telemetry_history()
    await keep_demo_shifts_current()
    await generate_sample(overwrite=True)
    await sync_alerts()


async def maintenance_loop():
    tick = 1
    while True:
        await asyncio.sleep(TICK_SECONDS)
        try:
            await maintenance_tick(tick)
        except Exception:
            log.exception('Maintenance tick %s failed; retrying on the next tick.', tick)
        tick += 1


@asynccontextmanager
async def lifespan(app):
    await seed()
    await maintenance_tick(0)
    task = asyncio.create_task(maintenance_loop())
    try:
        yield
    finally:
        task.cancel()
        client.close()


app = FastAPI(title='Atlas NetCare Academic Demo', lifespan=lifespan)
origins = [
    'https://netcare-lab.vercel.app',
    'http://localhost:3000',
    'http://localhost:5173',
]
for env_origin in [os.environ.get('FRONTEND_URL'), os.environ.get('PREVIEW_PROXY_ORIGIN')]:
    if env_origin and env_origin.rstrip('/') not in origins:
        origins.append(env_origin.rstrip('/'))


async def json_errors(request: Request, call_next):
    """An unexpected error becomes a logged, clean JSON 500 instead of a plain-text page (HTTPException and
    validation errors are already JSON and never reach here)."""
    try:
        return await call_next(request)
    except Exception:
        errors_log.exception('Unhandled error on %s %s', request.method, request.url.path)
        return JSONResponse({'detail': 'Something went wrong on the server. Please try again.'}, status_code=500)


async def guard_origin(request: Request, call_next):
    if request.method in ['POST', 'PATCH', 'PUT', 'DELETE'] and not request.url.path.startswith('/api/cron/'):
        origin = request.headers.get('origin')
        if origin and origin.rstrip('/') not in origins:
            return JSONResponse({'detail': 'Untrusted request origin.'}, status_code=403)
        if (
            origin or request.cookies.get('access_token') or request.cookies.get('refresh_token')
        ) and request.headers.get('X-Atlas-Request') != '1':
            return JSONResponse({'detail': 'Browser request safeguard is required.'}, status_code=403)
        if request.cookies.get('access_token') and not origin and request.headers.get('sec-fetch-site') == 'cross-site':
            return JSONResponse({'detail': 'Origin is required.'}, status_code=403)
    return await call_next(request)


# The last one added runs first. CORS is outermost so that every answer, including the guard's 403 and
# the JSON 500, carries CORS headers and the browser can show its message.
app.add_middleware(BaseHTTPMiddleware, dispatch=json_errors)
app.add_middleware(BaseHTTPMiddleware, dispatch=guard_origin)
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=['*'],
    allow_headers=['*'],
)


for router in [
    auth_router,
    inventory_router,
    team_router,
    roster_router,
    tickets_router,
    monitoring_router,
    reporting_router,
]:
    app.include_router(router)


@app.get('/api/health')
async def health():
    await db.command('ping')
    return {'status': 'ok', 'service': 'Atlas NetCare', 'mode': 'academic-demo'}
