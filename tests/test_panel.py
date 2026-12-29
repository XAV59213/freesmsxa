import re
"""Sidebar panel « Free Mobile SMS »: registration, option, reload/unload safety."""
import json
from pathlib import Path
from types import SimpleNamespace as NS
from unittest.mock import AsyncMock, Mock, patch

import pytest
from homeassistant.config_entries import ConfigEntryState
from homeassistant.helpers import entity_registry as er

from custom_components import freesmsxa as integration
from custom_components.freesmsxa import config_flow
from custom_components.freesmsxa import frontend as front
from custom_components.freesmsxa.const import (
    CONF_PANEL_ADMIN_ONLY,
    CONF_PANEL_ENABLED,
    CONF_PANEL_TITLE,
    DOMAIN,
    PANEL_URL_PATH,
    URL_BASE,
)
from test_round2 import add_entry
from test_round6 import prepare_native_entry

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "custom_components/freesmsxa"


def panels(hass):
    return hass.data.get("frontend_panels", {})


async def setup_line(hass, entry):
    client = Mock()
    client.send_sms.side_effect = AssertionError("no SMS expected")
    with patch.object(integration, "FreeClient", return_value=client), patch.object(
        integration.JSModuleRegistration, "async_register", new=AsyncMock()
    ):
        assert await hass.config_entries.async_setup(entry.entry_id)
        await hass.async_block_till_done()
    assert entry.state is ConfigEntryState.LOADED
    client.send_sms.assert_not_called()
    return client


def add_second_line(hass):
    from test_round2 import add_entry as _add
    entry = _add(hass, unique_id="87654321")
    return entry


@pytest.mark.asyncio
async def test_real_setup_registers_panel_and_last_unload_removes_it(native_hass):
    """Regression (chauffage 3.3.2): the entry being set up is not yet 'loaded'."""
    hass = native_hass
    entry = await prepare_native_entry(hass)
    hass.http.async_register_static_paths = AsyncMock()
    await setup_line(hass, entry)
    assert PANEL_URL_PATH in panels(hass)
    panel = panels(hass)[PANEL_URL_PATH]
    assert panel.sidebar_title == "Free Mobile SMS"
    assert panel.config["_panel_custom"]["name"] == "freesmsxa-panel"
    assert panel.config["_panel_custom"]["module_url"].startswith(f"{URL_BASE}/freesmsxa-panel.js?v=")
    assert not panel.require_admin

    # Reload: unload then setup, no duplicate registration error, panel still there.
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert entry.state is ConfigEntryState.LOADED
    assert PANEL_URL_PATH in panels(hass)

    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()
    assert PANEL_URL_PATH not in panels(hass)

    # Setup again after unload re-registers without error.
    await setup_line(hass, entry)
    assert PANEL_URL_PATH in panels(hass)


@pytest.mark.asyncio
async def test_panel_disabled_by_option(native_hass):
    hass = native_hass
    entry = await prepare_native_entry(hass)
    hass.http.async_register_static_paths = AsyncMock()
    hass.config_entries.async_update_entry(entry, options={**entry.options, CONF_PANEL_ENABLED: False})
    await setup_line(hass, entry)
    assert PANEL_URL_PATH not in panels(hass)

    # Enabling it through the options reloads the entry and shows the panel.
    hass.config_entries.async_update_entry(
        entry, options={**entry.options, CONF_PANEL_ENABLED: True, CONF_PANEL_TITLE: "SMS maison", CONF_PANEL_ADMIN_ONLY: True}
    )
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert PANEL_URL_PATH in panels(hass)
    assert panels(hass)[PANEL_URL_PATH].sidebar_title == "SMS maison"
    assert panels(hass)[PANEL_URL_PATH].require_admin

    # Disabling again removes it on reload.
    hass.config_entries.async_update_entry(entry, options={**entry.options, CONF_PANEL_ENABLED: False})
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert PANEL_URL_PATH not in panels(hass)


@pytest.mark.asyncio
async def test_sync_includes_setting_up_entry_and_excludes_unloading_entry(native_hass):
    hass = native_hass
    hass.http = NS(async_register_static_paths=AsyncMock())
    entry = add_entry(hass)
    assert entry.state is not ConfigEntryState.LOADED
    # Without including_entry the not-yet-loaded entry is ignored (the 3.3.2 pitfall).
    await front.async_sync_panel(hass)
    assert PANEL_URL_PATH not in panels(hass)
    await front.async_sync_panel(hass, including_entry=entry)
    assert PANEL_URL_PATH in panels(hass)
    # Repeated sync is idempotent.
    await front.async_sync_panel(hass, including_entry=entry)
    assert PANEL_URL_PATH in panels(hass)
    # Once loaded, a plain sync keeps it; excluding it (unload) removes it.
    entry._async_set_state(hass, ConfigEntryState.LOADED, None)
    await front.async_sync_panel(hass)
    assert PANEL_URL_PATH in panels(hass)
    await front.async_sync_panel(hass, excluding_entry_id=entry.entry_id)
    assert PANEL_URL_PATH not in panels(hass)
    front.async_unregister_panel(hass)
    front.async_unregister_panel(hass)
    assert PANEL_URL_PATH not in panels(hass)


@pytest.mark.asyncio
async def test_register_replaces_stale_panel_and_updates_title(native_hass):
    hass = native_hass
    hass.http = NS(async_register_static_paths=AsyncMock())
    assert await front.async_register_panel(hass, title="Free Mobile SMS")
    # Simulate a stale panel left by a module reload (flag lost, panel still present).
    hass.data[DOMAIN].pop("_panel_registered", None)
    assert await front.async_register_panel(hass, title="Autre titre")
    assert panels(hass)[PANEL_URL_PATH].sidebar_title == "Autre titre"
    assert not await front.async_register_panel(hass, enabled=False)
    assert PANEL_URL_PATH not in panels(hass)
    # Removing when absent is silent.
    front.async_unregister_panel(hass)


@pytest.mark.asyncio
async def test_panel_failure_never_breaks_entry_setup(native_hass):
    hass = native_hass
    entry = add_entry(hass)
    with patch.object(front.panel_custom, "async_register_panel", side_effect=RuntimeError("boom")), patch.object(
        hass.config_entries, "async_forward_entry_setups", new=AsyncMock()
    ), patch.object(integration, "async_get_device_registry", return_value=Mock()), patch.object(
        integration, "async_migrate_notify_name"
    ), patch.object(integration, "FreeClient", return_value=Mock()):
        hass.http = NS(async_register_static_paths=AsyncMock())
        assert await integration.async_setup_entry(hass, entry) is True


@pytest.mark.asyncio
async def test_options_flow_exposes_panel_options_and_keeps_them(native_hass):
    entry = add_entry(native_hass)
    flow = config_flow.FreeSMSConfigFlow.async_get_options_flow(entry)
    flow.hass = native_hass
    flow.handler = entry.entry_id
    flow.context = {"source": "init"}
    result = await flow.async_step_init()
    keys = {str(marker) for marker in result["data_schema"].schema}
    assert {CONF_PANEL_ENABLED, CONF_PANEL_TITLE, CONF_PANEL_ADMIN_ONLY} <= keys

    values = {"test_message": "Body", "debug": False, CONF_PANEL_ENABLED: False, CONF_PANEL_TITLE: "  ", CONF_PANEL_ADMIN_ONLY: True}
    result = await flow.async_step_init(values)
    assert result["data"][CONF_PANEL_ENABLED] is False
    assert result["data"][CONF_PANEL_TITLE] == "Free Mobile SMS"
    assert result["data"][CONF_PANEL_ADMIN_ONLY] is True

    native_hass.config_entries.async_update_entry(entry, options=result["data"])
    # A submission without panel fields keeps the saved panel settings.
    result = await flow.async_step_init({"test_message": "Body 2", "debug": True})
    assert result["data"][CONF_PANEL_ENABLED] is False
    assert result["data"][CONF_PANEL_ADMIN_ONLY] is True


def test_panel_translations_and_manifest():
    manifest = json.loads((SOURCE / "manifest.json").read_text())
    assert "panel_custom" in manifest["dependencies"]
    assert manifest["version"] == "6.12.14"
    for name in ("strings.json", "translations/en.json", "translations/fr.json"):
        data = json.loads((SOURCE / name).read_text())
        step = data["options"]["step"]["init"]
        for key in (CONF_PANEL_ENABLED, CONF_PANEL_TITLE, CONF_PANEL_ADMIN_ONLY):
            assert step["data"][key]
            assert step["data_description"][key]
    assert (SOURCE / "frontend/freesmsxa-panel.js").is_file()


def test_panel_js_discovers_recipients_without_hardcoded_entities():
    js = (SOURCE / "frontend/freesmsxa-panel.js").read_text()
    # Checking the domain prefix is fine; a specific person entity is not.
    assert not re.search(r"person\.[a-z0-9_]", js)
    assert "panel_custom" not in js
    for name in ("Maman", "Papa", "Xavier"):
        assert name not in js
