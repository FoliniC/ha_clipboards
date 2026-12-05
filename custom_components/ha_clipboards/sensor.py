"""HA Clipboards Sensor Entity."""
import logging
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from homeassistant.components.sensor import SensorEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.storage import Store
import voluptuous as vol

from .const import (
    DOMAIN,
    MAX_HISTORY_BYTES,
    MAX_HISTORY_ENTRIES,
    STORAGE_KEY,
    STORAGE_VERSION,
)

_LOGGER = logging.getLogger(__name__)


def _now() -> str:
    """Return current UTC time as ISO 8601 string."""
    return datetime.now(timezone.utc).isoformat()


# Service schemas
CREATE_ATTRIBUTE_SCHEMA = vol.Schema({
    vol.Required("name"): vol.All(str, vol.Length(min=1)),
    vol.Optional("scope", default="global"): vol.In(["global", "private"]),
})

SET_ACTIVE_SCHEMA = vol.Schema({
    vol.Required("name"): vol.All(str, vol.Length(min=1)),
})

SAVE_TEXT_SCHEMA = vol.Schema({
    vol.Optional("text", default=""): str,
})

DELETE_ATTRIBUTE_SCHEMA = vol.Schema({
    vol.Required("name"): vol.All(str, vol.Length(min=1)),
})

REUSE_HISTORY_SCHEMA = vol.Schema({
    vol.Required("index"): vol.All(int, vol.Range(min=0)),
})

CLEAR_HISTORY_SCHEMA = vol.Schema({})

DELETE_HISTORY_SCHEMA = vol.Schema({
    vol.Required("indices"): vol.All(list, [vol.All(int, vol.Range(min=0))]),
})

GET_USER_DATA_SCHEMA = vol.Schema({})


class HAClipboardsSensor(SensorEntity):
    """Sensor representing the HA Clipboards."""

    _attr_name = "HA Clipboards"
    _attr_unique_id = "ha_clipboards"
    _attr_icon = "mdi:clipboard-text-multiple"

    def __init__(self, hass: HomeAssistant, store: Store, data: Dict[str, Any]) -> None:
        """Initialize the sensor."""
        self.hass = hass
        self._store = store
        self._data = data
        # Structure: {"global": {attributes, active_attribute, history, attribute_meta},
        #             "users": {user_id: {attributes, active_attribute, history, attribute_meta}}}
        self._data.setdefault("global", {"attributes": {}, "active_attribute": None, "history": [], "attribute_meta": {}})
        self._data.setdefault("users", {})
        self._attr_native_value = self._get_state()

    def _get_user_data(self, user_id: str) -> Dict[str, Any]:
        """Get or create user-specific data store."""
        if user_id not in self._data["users"]:
            self._data["users"][user_id] = {
                "attributes": {},
                "active_attribute": None,
                "history": [],
                "attribute_meta": {}
            }
        return self._data["users"][user_id]

    def _get_global_data(self) -> Dict[str, Any]:
        """Get global data store."""
        return self._data["global"]

    def _get_active_store(self, user_id: Optional[str] = None, scope: str = "global") -> Dict[str, Any]:
        """Get the appropriate data store based on scope."""
        if scope == "private" and user_id:
            return self._get_user_data(user_id)
        return self._get_global_data()

    def _get_state(self) -> str:
        """Get the current state."""
        global_data = self._get_global_data()
        active = global_data.get("active_attribute")
        if active is None:
            return "no_active"
        return f"active: {active}"

    @property
    def extra_state_attributes(self) -> Dict[str, Any]:
        """Return global clipboards (visible to all). Private clipboards are NOT exposed here."""
        global_data = self._get_global_data()
        attributes = dict(global_data.get("attributes", {}))
        meta = dict(global_data.get("attribute_meta", {}))
        history = [dict(entry) for entry in global_data.get("history", [])]
        return {
            "attributes": attributes,
            "active_attribute": global_data.get("active_attribute"),
            "attribute_names": list(attributes),
            "attribute_meta": meta,
            "history": history,
            "history_count": len(history),
        }

    async def _save_and_update(self) -> None:
        """Save data to storage and update state."""
        await self._store.async_save(self._data)
        self._attr_native_value = self._get_state()
        self.async_write_ha_state()

    async def async_added_to_hass(self) -> None:
        """Register callbacks."""
        pass

    # --- History helpers ---
    def _prune_history(self, history: List[Dict[str, Any]]) -> None:
        """Enforce max entries and max total byte size, newest first."""
        # Drop oldest beyond the entry cap
        if len(history) > MAX_HISTORY_ENTRIES:
            history[:] = history[:MAX_HISTORY_ENTRIES]
        # Drop oldest until total text size fits the byte budget
        total = sum(len(e.get("text", "").encode("utf-8")) for e in history)
        while history and total > MAX_HISTORY_BYTES:
            removed = history.pop()
            total -= len(removed.get("text", "").encode("utf-8"))

    def _add_to_history(self, history: List[Dict[str, Any]], text: str) -> None:
        """Insert text at the top of history, or bump an existing identical entry."""
        if not text:
            return
        now = _now()
        # If the same text already exists, move it to the top and record a use
        for entry in history:
            if entry.get("text") == text:
                entry["used"] = entry.get("used", []) + [now]
                history.remove(entry)
                history.insert(0, entry)
                self._prune_history(history)
                return
        # Otherwise create a new entry
        history.insert(0, {"text": text, "created": now, "used": []})
        self._prune_history(history)

    # --- Service handlers ---
    async def create_attribute(self, name: str, scope: str = "global", user_id: Optional[str] = None) -> None:
        """Create a new empty attribute (clipboard)."""
        store = self._get_active_store(user_id, scope)
        attrs = store.setdefault("attributes", {})
        if name not in attrs:
            attrs[name] = ""
        # Store metadata for display
        meta = store.setdefault("attribute_meta", {})
        meta[name] = {"display_name": name, "scope": scope, "user_id": user_id}
        if store.get("active_attribute") is None:
            store["active_attribute"] = name
        await self._save_and_update()

    async def set_active(self, name: str, user_id: Optional[str] = None, scope: str = "global") -> None:
        """Set the active attribute."""
        store = self._get_active_store(user_id, scope)
        attrs = store.get("attributes", {})
        if name in attrs:
            store["active_attribute"] = name
            await self._save_and_update()

    async def save_text(self, text: str, user_id: Optional[str] = None, scope: str = "global") -> None:
        """Save text into the active attribute and record it in history."""
        store = self._get_active_store(user_id, scope)
        active = store.get("active_attribute")
        if active is not None:
            store.setdefault("attributes", {})[active] = text
            self._add_to_history(store.setdefault("history", []), text)
            await self._save_and_update()

    async def reuse_history(self, index: int, user_id: Optional[str] = None, scope: str = "global") -> None:
        """Copy a history entry into the active attribute and mark it used."""
        store = self._get_active_store(user_id, scope)
        history: List[Dict[str, Any]] = store.get("history", [])
        if not (0 <= index < len(history)):
            return
        entry = history[index]
        text = entry.get("text", "")
        active = store.get("active_attribute")
        if active is not None:
            store.setdefault("attributes", {})[active] = text
        # Record the reuse timestamp and move to top
        entry["used"] = entry.get("used", []) + [_now()]
        history.remove(entry)
        history.insert(0, entry)
        await self._save_and_update()

    async def clear_history(self, user_id: Optional[str] = None, scope: str = "global") -> None:
        """Delete all history entries."""
        store = self._get_active_store(user_id, scope)
        store["history"] = []
        await self._save_and_update()

    async def delete_history(self, indices: list[int], user_id: Optional[str] = None, scope: str = "global") -> None:
        """Delete specific history entries by indices (sorted descending)."""
        store = self._get_active_store(user_id, scope)
        history = store.get("history", [])
        for idx in sorted(indices, reverse=True):
            if 0 <= idx < len(history):
                history.pop(idx)
        await self._save_and_update()

    async def delete_attribute(self, name: str, user_id: Optional[str] = None, scope: str = "global") -> None:
        """Delete an attribute."""
        store = self._get_active_store(user_id, scope)
        attrs = store.get("attributes", {})
        if name in attrs:
            del attrs[name]
            if store.get("active_attribute") == name:
                store["active_attribute"] = next(iter(attrs), None)
            await self._save_and_update()

    async def get_user_data(self, user_id: str) -> Dict[str, Any]:
        """Return private clipboards for a specific user."""
        user_store = self._get_user_data(user_id)
        attributes = dict(user_store.get("attributes", {}))
        meta = dict(user_store.get("attribute_meta", {}))
        history = [dict(entry) for entry in user_store.get("history", [])]
        return {
            "attributes": attributes,
            "active_attribute": user_store.get("active_attribute"),
            "attribute_names": list(attributes),
            "attribute_meta": meta,
            "history": history,
            "history_count": len(history),
        }


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Set up the HA Clipboards sensor platform from config entry."""
    store = Store(hass, STORAGE_VERSION, STORAGE_KEY)
    data = await store.async_load() or {}

    entity = HAClipboardsSensor(hass, store, data)
    async_add_entities([entity], True)

    # --- Register services (once) ---
    if not hass.services.has_service(DOMAIN, "create_attribute"):
        async def _handle_create(call: ServiceCall) -> None:
            scope = call.data.get("scope", "global")
            user_id = call.context.user_id if call.context and call.context.user_id else None
            await entity.create_attribute(call.data["name"], scope, user_id)

        async def _handle_set_active(call: ServiceCall) -> None:
            user_id = call.context.user_id if call.context and call.context.user_id else None
            scope = call.data.get("scope", "global")
            await entity.set_active(call.data["name"], user_id, scope)

        async def _handle_save_text(call: ServiceCall) -> None:
            user_id = call.context.user_id if call.context and call.context.user_id else None
            scope = call.data.get("scope", "global")
            await entity.save_text(call.data.get("text", ""), user_id, scope)

        async def _handle_delete(call: ServiceCall) -> None:
            user_id = call.context.user_id if call.context and call.context.user_id else None
            scope = call.data.get("scope", "global")
            await entity.delete_attribute(call.data["name"], user_id, scope)

        async def _handle_reuse_history(call: ServiceCall) -> None:
            user_id = call.context.user_id if call.context and call.context.user_id else None
            scope = call.data.get("scope", "global")
            await entity.reuse_history(call.data["index"], user_id, scope)

        async def _handle_clear_history(call: ServiceCall) -> None:
            user_id = call.context.user_id if call.context and call.context.user_id else None
            scope = call.data.get("scope", "global")
            await entity.clear_history(user_id, scope)

        async def _handle_delete_history(call: ServiceCall) -> None:
            user_id = call.context.user_id if call.context and call.context.user_id else None
            scope = call.data.get("scope", "global")
            await entity.delete_history(call.data["indices"], user_id, scope)

        async def _handle_get_user_data(call: ServiceCall) -> None:
            user_id = call.context.user_id if call.context and call.context.user_id else None
            if user_id:
                user_data = await entity.get_user_data(user_id)
                # Fire event with user's private data
                hass.bus.async_fire("ha_clipboards_user_data", {"user_id": user_id, "data": user_data})

        hass.services.async_register(DOMAIN, "create_attribute", _handle_create, schema=CREATE_ATTRIBUTE_SCHEMA)
        hass.services.async_register(DOMAIN, "set_active", _handle_set_active, schema=SET_ACTIVE_SCHEMA)
        hass.services.async_register(DOMAIN, "save_text", _handle_save_text, schema=SAVE_TEXT_SCHEMA)
        hass.services.async_register(DOMAIN, "delete_attribute", _handle_delete, schema=DELETE_ATTRIBUTE_SCHEMA)
        hass.services.async_register(DOMAIN, "reuse_history", _handle_reuse_history, schema=REUSE_HISTORY_SCHEMA)
        hass.services.async_register(DOMAIN, "clear_history", _handle_clear_history, schema=CLEAR_HISTORY_SCHEMA)
        hass.services.async_register(DOMAIN, "delete_history", _handle_delete_history, schema=DELETE_HISTORY_SCHEMA)
        hass.services.async_register(DOMAIN, "get_user_data", _handle_get_user_data, schema=GET_USER_DATA_SCHEMA)