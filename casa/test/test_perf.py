import asyncio
import os

import pytest

os.environ.setdefault("MOCK_MODE", "1")
os.environ.setdefault("STATE_FILE", "/tmp/casa-test-state.json")

from app import main


@pytest.mark.asyncio
async def test_singleflight_and_etag():
    main.store.mark_dirty()
    changed = await main.store.refresh(force=True)
    assert main.store.body
    assert main.store.body_gz
    assert main.store.etag
    again = await main.store.refresh()
    assert again is False  # fresh cache, no re-render
    assert isinstance(changed, bool)


@pytest.mark.asyncio
async def test_latest_wins_coalesces():
    calls = []

    async def job(value):
        calls.append(value)
        await asyncio.sleep(0.01)
        return value

    latest = main.LatestWins()
    first = asyncio.create_task(latest.run("k", lambda: job(1)))
    await asyncio.sleep(0)
    await latest.run("k", lambda: job(2))
    await latest.run("k", lambda: job(3))
    await first
    assert calls[0] == 1
    assert calls[-1] == 3


def test_hub_slow_client_keeps_newest():
    hub = main.Hub()
    queue = asyncio.Queue(maxsize=1)
    hub.clients.add(queue)
    hub.broadcast(b"old")
    hub.broadcast(b"new")
    assert queue.get_nowait() == b"new"
