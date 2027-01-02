"""Regression tests for Home Assistant device metadata and entity renaming."""
import json
from pathlib import Path
from unittest.mock import AsyncMock, Mock, patch

import pytest
from homeassistant.helpers import device_registry as dr, entity_registry as er

from custom_components.freesmsxa.const import DOMAIN
from test_panel import setup_line
from test_round6 import prepare_native_entry

ROOT = Path(__file__).resolve().parents[1]


def test_minimum_home_assistant_version():
    assert json.loads((ROOT / "hacs.json").read_text())["homeassistant"] == "2026.12.2"


@pytest.mark.asyncio
async def test_device_metadata_and_rename_without_deprecation(native_hass, caplog):
    hass = native_hass
    entry = await prepare_native_entry(hass)
    hass.http.async_register_static_paths = AsyncMock()
    forbidden = Mock(side_effect=AssertionError("deprecated DeviceInfo mapping access"))
    patches = []
    if not issubclass(dr.DeviceInfo, dict):
        base = next(c for c in dr.DeviceInfo.__mro__ if "__getitem__" in c.__dict__)
        patches = [patch.object(base, name, forbidden) for name in ("__getitem__", "get", "keys", "items")]
    for p in patches:
        p.start()
    try:
        client = await setup_line(hass, entry)
        devices = dr.async_entries_for_config_entry(dr.async_get(hass), entry.entry_id)
        assert len(devices) == 1
        from custom_components.freesmsxa.const import MANUFACTURER
        assert devices[0].manufacturer == MANUFACTURER
        assert (DOMAIN, f"freesmsxa_{entry.data['username']}") in devices[0].identifiers

        registries = er.async_get(hass)
        status = registries.async_get_entity_id("sensor", DOMAIN, f"freesmsxa_{entry.entry_id}_status")
        assert status is not None
        entity = entry.runtime_data.sensor
        entity.notify_sent("example")
        before = hass.states.get(status)
        assert before is not None

        registries.async_update_entity(status, new_entity_id="sensor.renamed_sms_status")
        await hass.async_block_till_done()

        assert hass.states.get(status) is None
        after = hass.states.get("sensor.renamed_sms_status")
        assert after is not None
        assert after.state == before.state
        assert after.attributes["sms_count"] == 1
        assert after.attributes["sms_log"] == before.attributes["sms_log"]
        from homeassistant.helpers import entity as entity_helper
        requires_readd = getattr(entity_helper, "_entity_class_requires_readd", None)
        if requires_readd is not None:
            assert requires_readd(type(entity)) is False

        entity.notify_sent("second example")
        assert hass.states.get("sensor.renamed_sms_status").attributes["sms_count"] == 2
        assert not forbidden.called
        assert "deprecated" not in caplog.text.lower()
        client.send_sms.assert_not_called()
        assert await hass.config_entries.async_unload(entry.entry_id)
    finally:
        for p in reversed(patches):
            p.stop()
