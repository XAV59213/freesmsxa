"""Register the Lovelace send-SMS card and the optional sidebar panel."""

from __future__ import annotations

import hashlib
import logging
from pathlib import Path
from collections.abc import Mapping
from typing import Any

from aiohttp import web

from homeassistant.components import frontend, panel_custom
from homeassistant.components.frontend import add_extra_js_url
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import EVENT_HOMEASSISTANT_STARTED
from homeassistant.core import Event, HomeAssistant, callback
from homeassistant.helpers.event import async_call_later
from homeassistant.helpers.http import HomeAssistantView

from ..const import (
    CONF_PANEL_ADMIN_ONLY,
    CONF_PANEL_ENABLED,
    CONF_PANEL_TITLE,
    DEFAULT_PANEL_ADMIN_ONLY,
    DEFAULT_PANEL_ENABLED,
    DEFAULT_PANEL_TITLE,
    DOMAIN,
    PANEL_COMPONENT_NAME,
    PANEL_FILENAME,
    PANEL_ICON,
    PANEL_URL_PATH,
    CARD_FILENAME,
    STATIC_CARD_PATH,
    URL_BASE,
    VERSION,
)

_LOGGER = logging.getLogger(__name__)

_MAX_RESOURCE_RETRIES = 12
_RETRY_SECONDS = 5


def _lovelace_data(hass: HomeAssistant) -> Any:
    return hass.data.get("lovelace")


def _resources(lovelace: Any) -> Any:
    if lovelace is None:
        return None
    if isinstance(lovelace, dict):
        return lovelace.get("resources")
    return getattr(lovelace, "resources", None)


def _path_only(url: str) -> str:
    return str(url).split("?", 1)[0]


class FreeSMSXACardView(HomeAssistantView):
    """Always serve the card JS from the integration package."""

    url = STATIC_CARD_PATH
    name = "api:freesmsxa:card"
    requires_auth = False

    async def get(self, request: web.Request) -> web.Response:
        path = Path(__file__).parent / CARD_FILENAME
        body = await request.app["hass"].async_add_executor_job(
            path.read_text, "utf-8"
        )
        return web.Response(
            text=body,
            content_type="text/javascript",
            headers={"Cache-Control": "no-cache"},
        )


class JSModuleRegistration:
    """Serve and register the FreeSMS XA Lovelace card."""

    def __init__(self, hass: HomeAssistant) -> None:
        self.hass = hass
        self._retries = 0
        self._started_listen = False

    async def async_register(self) -> None:
        """Expose JS files and register them as Lovelace resources."""
        await self._async_register_path()
        try:
            self.hass.http.register_view(FreeSMSXACardView())
        except Exception:  # noqa: BLE001
            _LOGGER.debug("Card HTTP view already registered")

        add_extra_js_url(self.hass, f"{STATIC_CARD_PATH}?v={VERSION}")

        if self.hass.is_running:
            await self._async_register_lovelace_resources()
        elif not self._started_listen:
            self._started_listen = True

            @callback
            def _schedule_started(_event: Event) -> None:
                self.hass.async_create_task(self._async_register_lovelace_resources())

            self.hass.bus.async_listen_once(
                EVENT_HOMEASSISTANT_STARTED, _schedule_started
            )

    async def _async_register_path(self) -> None:
        try:
            await self.hass.http.async_register_static_paths(
                [StaticPathConfig(URL_BASE, str(Path(__file__).parent), False)]
            )
        except RuntimeError:
            _LOGGER.debug("Static path already registered: %s", URL_BASE)

    async def _async_register_lovelace_resources(self) -> None:
        resources = _resources(_lovelace_data(self.hass))
        if resources is None:
            self._schedule_retry("Lovelace resources not available yet")
            return

        load = getattr(resources, "async_load", None)
        if callable(load) and not getattr(resources, "loaded", False):
            try:
                await load()
            except Exception:  # noqa: BLE001
                _LOGGER.debug("Could not load Lovelace resources yet", exc_info=True)
                self._schedule_retry("async_load failed")
                return

        try:
            items = list(resources.async_items())
        except Exception:  # noqa: BLE001
            self._schedule_retry("async_items failed")
            return

        try:
            await self._async_sync_modules(resources, items)
        except Exception:  # noqa: BLE001
            _LOGGER.exception("Failed to register Lovelace card resource")
            self._schedule_retry("create/update failed")

    def _schedule_retry(self, reason: str) -> None:
        if self._retries >= _MAX_RESOURCE_RETRIES:
            _LOGGER.warning(
                "Could not auto-register the Lovelace card after %s tries (%s). "
                "Add %s as a JavaScript module in Settings > Dashboards > Resources",
                _MAX_RESOURCE_RETRIES,
                reason,
                f"{STATIC_CARD_PATH}?v={VERSION}",
            )
            return
        self._retries += 1
        _LOGGER.debug(
            "Retry %s/%s registering card: %s",
            self._retries,
            _MAX_RESOURCE_RETRIES,
            reason,
        )
        async_call_later(self.hass, _RETRY_SECONDS, self._retry_resources)

    async def _retry_resources(self, _now: Any) -> None:
        await self._async_register_lovelace_resources()

    async def _async_sync_modules(self, resources: Any, items: list[dict[str, Any]]) -> None:
        """Keep existing resources, just bump the cache-bust version."""
        wanted = {STATIC_CARD_PATH}
        versioned_static = f"{STATIC_CARD_PATH}?v={VERSION}"
        matching = [
            item for item in items if _path_only(item.get("url", "")) in wanted
        ]

        if matching:
            for resource in matching:
                path = _path_only(resource.get("url", ""))
                versioned = f"{path}?v={VERSION}"
                if resource.get("url") != versioned:
                    await resources.async_update_item(
                        resource["id"],
                        {"res_type": "module", "url": versioned},
                    )
                    _LOGGER.info("Updated Lovelace card resource to %s", versioned)
            return

        await resources.async_create_item(
            {"res_type": "module", "url": versioned_static}
        )
        _LOGGER.info("Registered Lovelace card resource %s", versioned_static)


# ---------------------------------------------------------------------------
# Sidebar panel « Free Mobile SMS »
# ---------------------------------------------------------------------------

_PANEL_REGISTERED = "_panel_registered"
_PANEL_CONFIG = "_panel_config"
_STATIC_REGISTERED = "_static_registered"


async def _ensure_static_path(hass: HomeAssistant) -> None:
    """Serve the frontend folder once (shared with the Lovelace card)."""
    domain_data = hass.data.setdefault(DOMAIN, {})
    if domain_data.get(_STATIC_REGISTERED) or getattr(hass, "http", None) is None:
        return
    try:
        await hass.http.async_register_static_paths(
            [StaticPathConfig(URL_BASE, str(Path(__file__).parent), False)]
        )
    except (RuntimeError, ValueError):
        _LOGGER.debug("Static path already registered: %s", URL_BASE)
    except Exception:  # noqa: BLE001 - the panel must never break entry setup
        _LOGGER.debug("Could not register static path %s", URL_BASE, exc_info=True)
        return
    domain_data[_STATIC_REGISTERED] = True


async def _panel_asset_version(hass: HomeAssistant) -> str:
    """Integration version plus a short hash of the shipped panel JS."""
    path = Path(__file__).parent / PANEL_FILENAME
    try:
        content = await hass.async_add_executor_job(path.read_bytes)
    except OSError:
        return VERSION
    return f"{VERSION}-{hashlib.sha256(content).hexdigest()[:8]}"


def _panel_option(entry: ConfigEntry, key: str, default: Any) -> Any:
    options: Mapping[str, Any] = entry.options or {}
    if key in options:
        return options[key]
    data: Mapping[str, Any] = entry.data or {}
    return data.get(key, default)


def async_unregister_panel(hass: HomeAssistant) -> None:
    """Remove the sidebar panel if this integration registered it."""
    domain_data = hass.data.setdefault(DOMAIN, {})
    if not domain_data.get(_PANEL_REGISTERED):
        return
    frontend.async_remove_panel(hass, PANEL_URL_PATH, warn_if_unknown=False)
    domain_data[_PANEL_REGISTERED] = False
    domain_data.pop(_PANEL_CONFIG, None)


async def async_register_panel(
    hass: HomeAssistant,
    *,
    enabled: bool = DEFAULT_PANEL_ENABLED,
    title: str = DEFAULT_PANEL_TITLE,
    require_admin: bool = DEFAULT_PANEL_ADMIN_ONLY,
) -> bool:
    """Register, update or remove the sidebar panel according to the options."""
    if not enabled:
        async_unregister_panel(hass)
        return False
    if getattr(hass, "http", None) is None:
        return False
    from ..panel_api import async_register_panel_api

    async_register_panel_api(hass)
    await _ensure_static_path(hass)
    clean_title = str(title or DEFAULT_PANEL_TITLE).strip() or DEFAULT_PANEL_TITLE
    version = await _panel_asset_version(hass)
    desired = (clean_title, bool(require_admin), version)
    domain_data = hass.data.setdefault(DOMAIN, {})
    panels = hass.data.get(frontend.DATA_PANELS, {})

    if domain_data.get(_PANEL_REGISTERED):
        if domain_data.get(_PANEL_CONFIG) == desired and PANEL_URL_PATH in panels:
            return True
        # Title/admin/version changed, or the panel disappeared: re-register cleanly.
        frontend.async_remove_panel(hass, PANEL_URL_PATH, warn_if_unknown=False)
        domain_data[_PANEL_REGISTERED] = False
    elif PANEL_URL_PATH in panels:
        # Path already taken (e.g. registered before a module reload): replace it
        # instead of raising "Overwriting panel".
        frontend.async_remove_panel(hass, PANEL_URL_PATH, warn_if_unknown=False)

    try:
        await panel_custom.async_register_panel(
            hass,
            webcomponent_name=PANEL_COMPONENT_NAME,
            frontend_url_path=PANEL_URL_PATH,
            sidebar_title=clean_title,
            sidebar_icon=PANEL_ICON,
            module_url=f"{URL_BASE}/{PANEL_FILENAME}?v={version}",
            require_admin=bool(require_admin),
            embed_iframe=False,
            config={},
        )
    except ValueError:
        _LOGGER.warning("Unable to register the sidebar panel /%s", PANEL_URL_PATH)
        return False
    domain_data[_PANEL_REGISTERED] = True
    domain_data[_PANEL_CONFIG] = desired
    return True


async def async_sync_panel(
    hass: HomeAssistant,
    *,
    excluding_entry_id: str | None = None,
    including_entry: ConfigEntry | None = None,
) -> None:
    """Show or hide the panel from the loaded Free Mobile SMS XA entries.

    `including_entry`: entry currently being set up, which
    `async_loaded_entries` does not return yet (otherwise the panel would be
    removed right after startup, the pitfall fixed in chauffage 3.3.2).
    `excluding_entry_id`: entry being unloaded, still marked loaded.
    The panel is shown when at least one remaining entry enables it; its title
    and admin restriction come from the first such entry (by title).
    """
    try:
        await _async_sync_panel(
            hass,
            excluding_entry_id=excluding_entry_id,
            including_entry=including_entry,
        )
    except Exception:  # noqa: BLE001 - a panel problem must not fail the SMS entry
        _LOGGER.warning("Could not synchronise the Free Mobile SMS sidebar panel", exc_info=True)


async def _async_sync_panel(
    hass: HomeAssistant,
    *,
    excluding_entry_id: str | None = None,
    including_entry: ConfigEntry | None = None,
) -> None:
    loaded = [
        entry
        for entry in hass.config_entries.async_loaded_entries(DOMAIN)
        if entry.entry_id != excluding_entry_id
    ]
    if (
        including_entry is not None
        and including_entry.entry_id != excluding_entry_id
        and all(entry.entry_id != including_entry.entry_id for entry in loaded)
    ):
        loaded.append(including_entry)
    if not loaded:
        async_unregister_panel(hass)
        return
    loaded.sort(key=lambda entry: (str(entry.title or "").lower(), entry.entry_id))
    source = next(
        (
            entry
            for entry in loaded
            if bool(_panel_option(entry, CONF_PANEL_ENABLED, DEFAULT_PANEL_ENABLED))
        ),
        None,
    )
    if source is None:
        async_unregister_panel(hass)
        return
    await async_register_panel(
        hass,
        enabled=True,
        title=str(_panel_option(source, CONF_PANEL_TITLE, DEFAULT_PANEL_TITLE) or DEFAULT_PANEL_TITLE),
        require_admin=bool(
            _panel_option(source, CONF_PANEL_ADMIN_ONLY, DEFAULT_PANEL_ADMIN_ONLY)
        ),
    )
