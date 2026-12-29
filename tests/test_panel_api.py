"""Panel WebSocket data, confirmed test SMS and saved quick messages."""
import asyncio
import json
from types import SimpleNamespace as NS
from unittest.mock import AsyncMock, Mock, patch

import pytest
import pytest_asyncio
from homeassistant.helpers import entity_registry as er

from custom_components import freesmsxa as integration
from custom_components.freesmsxa import config_flow, panel_api
from test_round2 import add_entry
from test_round6 import prepare_native_entry


def connection(*, admin=True, active=True, control=True, read=True, anonymous=False):
    user = None if anonymous else NS(
        is_admin=admin,
        is_active=active,
        permissions=NS(check_entity=Mock(side_effect=lambda eid, policy: control if policy == "control" else read)),
    )
    return NS(user=user, send_result=Mock(), send_error=Mock())


@pytest_asyncio.fixture
async def loaded_line(native_hass):
    hass = native_hass
    entry = await prepare_native_entry(hass)
    hass.http.async_register_static_paths = AsyncMock()
    hass.config_entries.async_update_entry(
        entry,
        options={
            **entry.options,
            "test_message": "Configured test",
            "quick_messages": "Hello there\nCall me",
        },
    )
    client = Mock()
    client.send_sms.side_effect = lambda *args, **kwargs: NS(status_code=200)
    with patch.object(integration, "FreeClient", return_value=client), patch.object(
        integration.JSModuleRegistration, "async_register", new=AsyncMock()
    ):
        assert await hass.config_entries.async_setup(entry.entry_id)
        await hass.async_block_till_done()
        client.send_sms.assert_not_called()
        yield NS(hass=hass, entry=entry, client=client)
        await hass.config_entries.async_unload(entry.entry_id)


def dispatch(hass, conn, name, **fields):
    handler, schema = hass.data["websocket_api"]["freesmsxa/" + name]
    msg = {"id": 1, "type": "freesmsxa/" + name, **fields}
    handler(hass, conn, msg if schema is False else schema(msg))


def request(line, **changes):
    return {
        "id": 1,
        "type": "freesmsxa/send_test",
        "config_entry_id": line.entry.entry_id,
        "confirmed": True,
        "message": "Configured test",
        **changes,
    }


@pytest.mark.asyncio
async def test_panel_data_and_confirmed_test_with_disabled_button(loaded_line):
    line = loaded_line
    hass, entry = line.hass, line.entry
    buttons = [
        e for e in er.async_get(hass).entities.values()
        if e.config_entry_id == entry.entry_id and e.domain == "button"
    ]
    assert len(buttons) == 1 and buttons[0].disabled_by is not None
    assert hass.states.get(buttons[0].entity_id) is None

    conn = connection()
    dispatch(hass, conn, "panel_data")
    data = conn.send_result.call_args.args[1]
    assert len(data["lines"]) == 1
    item = data["lines"][0]
    assert item["entry_id"] == entry.entry_id
    assert item["device_ids"]
    assert item["quick_messages"] == ["Hello there", "Call me"]
    assert item["can_send_test"] is True
    assert item["test_message"] == "Configured test"
    assert "OLD_TOKEN" not in json.dumps(data)
    assert "0612345678" not in json.dumps(data)
    assert "12345678" not in json.dumps(data)

    conn = connection()
    dispatch(hass, conn, "send_test", config_entry_id=entry.entry_id, confirmed=True, message="Configured test")
    # Home Assistant runs WebSocket commands as background tasks.
    for _ in range(100):
        if conn.send_result.called or conn.send_error.called:
            break
        await asyncio.sleep(0.01)
    conn.send_error.assert_not_called()
    conn.send_result.assert_called_once_with(1, {"sent": True})
    assert line.client.send_sms.call_count == 1
    assert line.client.send_sms.call_args.args[0] == "Configured test"
    assert entry.runtime_data.sensor.sms_count == 1

    # The registered button entity remains disabled and unchanged.
    assert er.async_get(hass).async_get(buttons[0].entity_id).disabled_by is not None

    # Existing button entity still works when enabled.
    er.async_get(hass).async_update_entity(buttons[0].entity_id, disabled_by=None)
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    await hass.services.async_call("button", "press", {"entity_id": buttons[0].entity_id}, blocking=True)
    assert line.client.send_sms.call_count == 2


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "changes,code",
    [
        ({"confirmed": False}, "invalid_format"),
        ({"confirmed": "true"}, "invalid_format"),
        ({"config_entry_id": "missing"}, "not_found"),
        ({"message": "Different message"}, "test_message_changed"),
        ({"extra": "value"}, "invalid_format"),
    ],
)
async def test_test_sms_rejects_unconfirmed_or_invalid_requests(loaded_line, changes, code):
    conn = connection()
    await panel_api.websocket_send_test(loaded_line.hass, conn, request(loaded_line, **changes))
    assert conn.send_error.call_args.args[1] == code
    loaded_line.client.send_sms.assert_not_called()


@pytest.mark.asyncio
async def test_test_sms_permissions(loaded_line):
    line = loaded_line
    for conn in (
        connection(anonymous=True),
        connection(admin=False, active=False),
        connection(admin=False, control=False),
    ):
        await panel_api.websocket_send_test(line.hass, conn, request(line))
        assert conn.send_error.call_args.args[1] == "unauthorized"
    line.client.send_sms.assert_not_called()

    denied = connection(admin=False, read=False)
    panel_api.websocket_panel_data(line.hass, denied, {"id": 1})
    assert denied.send_result.call_args.args[1] == {"lines": []}

    read_only = connection(admin=False, control=False)
    panel_api.websocket_panel_data(line.hass, read_only, {"id": 1})
    item = read_only.send_result.call_args.args[1]["lines"][0]
    assert item["can_send_test"] is False
    assert "test_message" not in item

    allowed = connection(admin=False)
    await panel_api.websocket_send_test(line.hass, allowed, request(line))
    allowed.send_error.assert_not_called()
    assert line.client.send_sms.call_count == 1

    panel = line.hass.data["frontend_panels"]["free-mobile-sms"]
    line.hass.data["frontend_panels"]["free-mobile-sms"] = NS(require_admin=True)
    denied = connection(admin=False)
    await panel_api.websocket_send_test(line.hass, denied, request(line))
    assert denied.send_error.call_args.args[1] == "unauthorized"
    line.hass.data["frontend_panels"]["free-mobile-sms"] = panel
    assert line.client.send_sms.call_count == 1


@pytest.mark.asyncio
async def test_test_sms_failures_duplicates_and_unloaded_line(loaded_line):
    line = loaded_line
    started = asyncio.Event()
    release = asyncio.Event()

    async def blocked(*args, **kwargs):
        started.set()
        await release.wait()

    first = connection()
    with patch.object(panel_api, "async_send_and_record", side_effect=blocked):
        task = asyncio.create_task(panel_api.websocket_send_test(line.hass, first, request(line)))
        await started.wait()
        second = connection()
        await panel_api.websocket_send_test(line.hass, second, request(line))
        assert second.send_error.call_args.args[1] == "busy"
        release.set()
        await task

    line.client.send_sms.side_effect = OSError("PRIVATE_TRANSPORT_DETAILS")
    with patch.object(line.entry, "async_start_reauth"):
        failed = connection()
        await panel_api.websocket_send_test(line.hass, failed, request(line))
    assert failed.send_error.call_args.args[1] == "send_failed"
    assert "PRIVATE_TRANSPORT_DETAILS" not in str(failed.send_error.call_args)

    # History remains available to the panel although the status sensor is unavailable.
    conn = connection()
    panel_api.websocket_panel_data(line.hass, conn, {"id": 1})
    item = conn.send_result.call_args.args[1]["lines"][0]
    assert item["status"] == "Error"
    assert item["sms_log"][0]["status"] == "failed"

    assert await line.hass.config_entries.async_unload(line.entry.entry_id)
    unloaded = connection()
    await panel_api.websocket_send_test(line.hass, unloaded, request(line))
    assert unloaded.send_error.call_args.args[1] == "not_found"


@pytest.mark.asyncio
async def test_foreign_config_entry_cannot_receive_test(loaded_line):
    from homeassistant.config_entries import ConfigEntryState
    line = loaded_line
    foreign = NS(domain="other", state=ConfigEntryState.LOADED)
    with patch.object(line.hass.config_entries, "async_get_entry", return_value=foreign):
        conn = connection()
        await panel_api.websocket_send_test(line.hass, conn, request(line))
    assert conn.send_error.call_args.args[1] == "not_found"
    line.client.send_sms.assert_not_called()


@pytest.mark.asyncio
async def test_quick_messages_option_save_validate_and_clear(native_hass):
    entry = add_entry(native_hass)
    flow = config_flow.FreeSMSConfigFlow.async_get_options_flow(entry)
    flow.hass = native_hass
    flow.handler = entry.entry_id
    flow.context = {"source": "init"}
    form = await flow.async_step_init()
    markers = {str(m): m for m in form["data_schema"].schema}
    assert markers["quick_messages"].description["suggested_value"] == ""

    base = {"test_message": "Body", "debug": False}
    values = form["data_schema"]({**base, "quick_messages": "  Hello \r\n\r\nCall me\nHello  "})
    result = await flow.async_step_init(values)
    assert result["data"]["quick_messages"] == "Hello\nCall me"

    with patch.object(native_hass.config_entries, "async_schedule_reload"):
        await native_hass.config_entries.options.async_finish_flow(flow, result)
    assert entry.options["quick_messages"] == "Hello\nCall me"

    invalid = await flow.async_step_init({**base, "quick_messages": "x" * 1001})
    assert invalid["type"] == "form"
    assert invalid["errors"] == {"quick_messages": "invalid_quick_messages"}

    cleared = await flow.async_step_init(dict(base))
    assert "quick_messages" not in cleared["data"]


def test_quick_message_translations():
    from test_panel import SOURCE
    for filename in ("strings.json", "translations/en.json", "translations/fr.json"):
        data = json.loads((SOURCE / filename).read_text())
        step = data["options"]["step"]["init"]
        assert step["data"]["quick_messages"]
        assert step["data_description"]["quick_messages"]
        assert data["options"]["error"]["invalid_quick_messages"]
