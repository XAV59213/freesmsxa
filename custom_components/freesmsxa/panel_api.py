"""WebSocket API used by the Free Mobile SMS sidebar panel."""

from __future__ import annotations

from typing import Any, cast

from homeassistant.components import websocket_api
from homeassistant.components.websocket_api.connection import ActiveConnection
from homeassistant.components.websocket_api.decorators import async_response, websocket_command
from homeassistant.config_entries import ConfigEntry, ConfigEntryState
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import device_registry as dr, entity_registry as er

from .const import (
    CONF_QUICK_MESSAGES,
    CONF_TEST_MESSAGE,
    DEFAULT_TEST_MESSAGE,
    DOMAIN,
    PANEL_URL_PATH,
    SMS_LOG_MAX,
    SMS_MAX_LENGTH,
)
from .helpers import async_send_and_record, build_device_info, device_info_data
from .schema import Required

_REGISTERED = "_panel_api_registered"
_SENDING = "_panel_tests_sending"


def parse_quick_messages(value: Any, *, strict: bool = False) -> list[str]:
    """One saved message per non-empty line, without duplicates."""
    if not isinstance(value, str):
        if strict and value not in (None, ""):
            raise ValueError("invalid quick messages")
        return []
    result: list[str] = []
    for line in value.splitlines():
        text = line.strip()
        if not text:
            continue
        if len(text) > SMS_MAX_LENGTH:
            if strict:
                raise ValueError("quick message too long")
            continue
        if text not in result:
            result.append(text)
    return result


def configured_test_message(entry: ConfigEntry[Any]) -> str:
    value = entry.options.get(CONF_TEST_MESSAGE, DEFAULT_TEST_MESSAGE)
    return value if isinstance(value, str) else DEFAULT_TEST_MESSAGE


def _entities(hass: HomeAssistant, entry: ConfigEntry[Any]) -> list[er.RegistryEntry]:
    return er.async_entries_for_config_entry(er.async_get(hass), entry.entry_id)


def _allowed(
    hass: HomeAssistant,
    connection: ActiveConnection,
    entry: ConfigEntry[Any],
    *,
    control: bool,
) -> bool:
    user = connection.user
    if user is None or not user.is_active:
        return False
    if user.is_admin:
        return True
    panel = hass.data.get("frontend_panels", {}).get(PANEL_URL_PATH)
    if panel is None or panel.require_admin:
        return False
    entities = _entities(hass, entry)
    if control:
        # Same permission as sending normally through the line's notify entity.
        preferred = [e for e in entities if e.domain == "notify"] or entities
        return bool(preferred) and all(
            user.permissions.check_entity(e.entity_id, "control") for e in preferred
        )
    # Reading the panel data reveals the same metadata as the status sensor.
    status = [
        e for e in entities if e.unique_id == f"freesmsxa_{entry.entry_id}_status"
    ]
    preferred = status or entities
    return bool(preferred) and all(
        user.permissions.check_entity(e.entity_id, "read") for e in preferred
    )


@callback
def websocket_panel_data(
    hass: HomeAssistant,
    connection: ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Return panel metadata and recorded history, without credentials."""
    lines: list[dict[str, Any]] = []
    devices = dr.async_get(hass)
    for entry in hass.config_entries.async_loaded_entries(DOMAIN):
        if not _allowed(hass, connection, entry, control=False):
            continue
        runtime = getattr(entry, "runtime_data", None)
        if runtime is None:
            continue
        sensor = getattr(runtime, "sensor", None)
        data: dict[str, Any] = {
            "entry_id": entry.entry_id,
            "device_ids": [
                d.id for d in dr.async_entries_for_config_entry(devices, entry.entry_id)
            ],
            "entity_ids": [e.entity_id for e in _entities(hass, entry)],
            "device_name": device_info_data(build_device_info(runtime.username, runtime.alias)).get("name"),
            "quick_messages": parse_quick_messages(entry.options.get(CONF_QUICK_MESSAGES)),
            "can_send_test": _allowed(hass, connection, entry, control=True),
            "test_message": configured_test_message(entry),
        }
        if sensor is not None:
            data.update(
                {
                    "status": sensor.native_value,
                    "sms_count": sensor.sms_count,
                    "sms_today": sensor.sms_today,
                    "last_sent": sensor.panel_last_sent,
                    "sms_log": sensor.sms_log[:SMS_LOG_MAX],
                }
            )
        if not data["can_send_test"]:
            data.pop("test_message", None)
        lines.append(data)
    connection.send_result(msg["id"], {"lines": lines})


async def websocket_send_test(
    hass: HomeAssistant,
    connection: ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Send the line's configured test message after an explicit confirmation."""
    entry_id = msg.get("config_entry_id")
    if (
        msg.get("confirmed") is not True
        or not isinstance(entry_id, str)
        or not entry_id
        or set(msg) - {"id", "type", "config_entry_id", "confirmed", "message"}
    ):
        connection.send_error(
            msg["id"], "invalid_format", "An explicit confirmation and a config entry are required."
        )
        return
    entry: ConfigEntry[Any] | None = hass.config_entries.async_get_entry(entry_id)
    if entry is None or entry.domain != DOMAIN or entry.state is not ConfigEntryState.LOADED:
        connection.send_error(msg["id"], "not_found", "This Free Mobile SMS line is not loaded.")
        return
    if not _allowed(hass, connection, entry, control=True):
        connection.send_error(msg["id"], "unauthorized", "Unauthorized.")
        return

    message = configured_test_message(entry)
    # If the options changed after the confirmation was shown, do not send a
    # different text from the one the user approved.
    if msg.get("message") != message:
        connection.send_error(
            msg["id"], "test_message_changed",
            "The test message has changed. Open the confirmation again."
        )
        return

    sending: set[str] = hass.data.setdefault(DOMAIN, {}).setdefault(_SENDING, set())
    if entry_id in sending:
        connection.send_error(msg["id"], "busy", "A test SMS is already being sent.")
        return
    sending.add(entry_id)
    try:
        await async_send_and_record(hass, entry, message, source="button")
    except HomeAssistantError as err:
        connection.send_error(
            msg["id"],
            "send_failed",
            str(err) or "Unable to send the test SMS.",
            translation_key=err.translation_key,
            translation_domain=err.translation_domain,
            translation_placeholders=err.translation_placeholders,
        )
    else:
        connection.send_result(msg["id"], {"sent": True})
    finally:
        sending.discard(entry_id)


@callback
def async_register_panel_api(hass: HomeAssistant) -> None:
    """Register the panel commands once."""
    domain_data = hass.data.setdefault(DOMAIN, {})
    if domain_data.get(_REGISTERED):
        return
    websocket_api.async_register_command(
        hass,
        websocket_command({"type": "freesmsxa/panel_data"})(websocket_panel_data),
    )
    websocket_api.async_register_command(
        hass,
        websocket_command(
            cast(
                Any,
                {
                    "type": "freesmsxa/send_test",
                    Required("config_entry_id"): str,
                    Required("confirmed"): bool,
                    Required("message"): str,
                },
            )
        )(async_response(websocket_send_test)),
    )
    domain_data[_REGISTERED] = True
