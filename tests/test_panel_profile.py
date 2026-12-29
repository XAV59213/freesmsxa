"""Optional person link and custom display name for each panel recipient."""
import json
import shutil
import subprocess
from pathlib import Path
from unittest.mock import AsyncMock, Mock, patch

import pytest
from homeassistant.helpers import entity_registry as er

from custom_components import freesmsxa as integration
from custom_components.freesmsxa import config_flow, sensor
from test_round2 import add_entry
from test_round6 import prepare_native_entry

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "custom_components/freesmsxa"


def options_flow(hass, entry):
    flow = config_flow.FreeSMSConfigFlow.async_get_options_flow(entry)
    flow.hass = hass
    flow.handler = entry.entry_id
    flow.context = {"source": "init"}
    return flow


@pytest.mark.asyncio
async def test_profile_options_are_optional_and_restrict_selection_to_people(native_hass):
    entry = add_entry(native_hass)
    flow = options_flow(native_hass, entry)
    form = await flow.async_step_init()
    schema = form["data_schema"]
    fields = {str(marker): (marker, validator) for marker, validator in schema.schema.items()}
    person_marker, person_selector = fields["person_entity"]
    name_marker, _ = fields["display_name"]
    assert not person_marker.description["suggested_value"]
    assert not name_marker.description["suggested_value"]
    assert person_selector.selector_type == "entity"
    assert person_selector.config["domain"] == ["person"]

    base = {"test_message": "Test body", "debug": False}
    assert schema(dict(base)) == base
    assert sensor.FreeSMSSensor(entry).extra_state_attributes.keys().isdisjoint(
        {"person_entity", "display_name"}
    )
    values = schema({**base, "person_entity": "person.alex", "display_name": "  Camille  "})
    result = await flow.async_step_init(values)
    assert result["data"]["person_entity"] == "person.alex"
    assert result["data"]["display_name"] == "Camille"

    with pytest.raises(Exception) as err:
        schema({**base, "person_entity": "light.demo"})
    assert "person" in str(err.value)

    invalid = await flow.async_step_init({**base, "person_entity": "light.demo"})
    assert invalid["type"] == "form"
    assert invalid["errors"] == {"person_entity": "invalid_person"}


@pytest.mark.asyncio
async def test_profile_options_reload_publish_and_clear_without_sending(native_hass):
    hass = native_hass
    entry = await prepare_native_entry(hass)
    hass.http.async_register_static_paths = AsyncMock()
    client = Mock()
    client.send_sms.side_effect = AssertionError("no SMS expected")

    def attributes():
        registry = er.async_get(hass)
        states = {
            e.entity_id: hass.states.get(e.entity_id)
            for e in registry.entities.values()
            if e.config_entry_id == entry.entry_id
        }
        return {key: value for key, value in states.items() if value is not None}

    with patch.object(integration, "FreeClient", return_value=client), patch.object(
        integration.JSModuleRegistration, "async_register", new=AsyncMock()
    ):
        assert await hass.config_entries.async_setup(entry.entry_id)
        await hass.async_block_till_done()

        flow = options_flow(hass, entry)
        with patch.object(hass.config_entries, "async_schedule_reload") as reload:
            result = await flow.async_step_init({
                "test_message": "Keep Body",
                "debug": False,
                "panel_enabled": True,
                "person_entity": "person.alex",
                "display_name": "Camille",
            })
            await hass.config_entries.options.async_finish_flow(flow, result)
            reload.assert_called_once_with(entry.entry_id)
        assert await hass.config_entries.async_reload(entry.entry_id)
        await hass.async_block_till_done()

        published = attributes()
        assert len(published) == 4  # three sensors and the notify entity
        for state in published.values():
            assert state.attributes["person_entity"] == "person.alex"
            assert state.attributes["display_name"] == "Camille"

        form = await flow.async_step_init()
        suggested = {
            str(marker): (marker.description or {}).get("suggested_value")
            for marker in form["data_schema"].schema
        }
        assert suggested["person_entity"] == "person.alex"
        assert suggested["display_name"] == "Camille"

        # The status sensor drops attributes on a connection failure; siblings keep them.
        entry.runtime_data.record_api_reachability(False)
        entry.runtime_data.sensor.async_write_ha_state()
        published = attributes()
        notify_states = [s for key, s in published.items() if key.startswith("notify.")]
        assert notify_states[0].attributes["person_entity"] == "person.alex"
        assert any(s.state == "unavailable" for s in published.values())

        flow = options_flow(hass, entry)
        with patch.object(hass.config_entries, "async_schedule_reload"):
            result = await flow.async_step_init({
                "test_message": "Keep Body", "debug": False, "display_name": "   ",
            })
            await hass.config_entries.options.async_finish_flow(flow, result)
        assert "person_entity" not in entry.options
        assert "display_name" not in entry.options
        assert entry.options["panel_enabled"] is True
        assert await hass.config_entries.async_reload(entry.entry_id)
        await hass.async_block_till_done()
        for state in attributes().values():
            assert "person_entity" not in state.attributes
            assert "display_name" not in state.attributes
        client.send_sms.assert_not_called()
        assert await hass.config_entries.async_unload(entry.entry_id)


@pytest.mark.asyncio
async def test_profile_attributes_ignore_invalid_stored_values(native_hass):
    entry = add_entry(native_hass)
    native_hass.config_entries.async_update_entry(
        entry, options={"person_entity": "light.demo", "display_name": 42}
    )
    attrs = sensor.FreeSMSSensor(entry).extra_state_attributes
    assert "person_entity" not in attrs and "display_name" not in attrs


def test_profile_options_translated():
    for filename in ("strings.json", "translations/en.json", "translations/fr.json"):
        data = json.loads((SOURCE / filename).read_text())
        step = data["options"]["step"]["init"]
        for key in ("person_entity", "display_name"):
            assert step["data"][key]
            assert step["data_description"][key]
        assert data["options"]["error"]["invalid_person"]


@pytest.mark.skipif(shutil.which("node") is None, reason="Node.js is not installed")
def test_panel_profile_rendering():
    result = subprocess.run(
        ["node", str(ROOT / "tests/check_panel.cjs")],
        capture_output=True, text=True, timeout=30, check=False,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert "panel probes passed" in result.stdout
