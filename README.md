# HA Clipboards

[![hacs_badge](https://img.shields.io/badge/HACS-Custom-orange.svg)](https://github.com/hacs/integration)
[![GitHub Release](https://img.shields.io/github/v/release/FoliniC/ha_clipboards)](https://github.com/FoliniC/ha_clipboards/releases)
[![GitHub License](https://img.shields.io/github/license/FoliniC/ha_clipboards)](https://github.com/FoliniC/ha_clipboards/blob/main/LICENSE)

A **multi-clipboard manager** for Home Assistant with history, search, and cross-client synchronization. Built as a custom integration with a Lovelace card.

## Features

- **Multiple clipboards** — Create named attributes (clipboards) and switch between them
- **History / Storicizzazione** — Every saved text is recorded with timestamp (max 50 entries, 100KB total)
- **Search & filter** — Find past entries instantly
- **Select & bulk delete** — Checkbox selection with "Select all/none" (respects active filter)
- **Reuse history** — One-click to load a past entry into the active clipboard
- **Cross-client sync** — WebSocket push + 5s polling fallback keeps all browser tabs in sync
- **Focus-preserving editor** — Typing never overwrites your input (only updates when textarea loses focus)
- **Internationalization** — Italian (default) & English translations
- **Cache-busting versioning** — Resource version in `configuration.yaml` ensures fresh loads

## Screenshots

*(Add screenshots here)*

## Installation

### Via HACS (Recommended)

1. Open HACS → Integrations → ⋮ → Custom repositories
2. Add `https://github.com/FoliniC/ha_clipboards` as **Integration**
3. Search for "HA Clipboards" and install
4. Restart Home Assistant
5. Add the **HA Clipboards** integration via Settings → Devices & Services → Add Integration

### Manual

1. Copy `custom_components/ha_clipboards` to your `config/custom_components/`
2. Copy `www/ha_clipboards` to your `config/www/`
3. Add the resource to `configuration.yaml`:
   ```yaml
   lovelace:
     resources:
       - url: /local/ha_clipboards/ha-clipboards-card.js?v=500
         type: module
   ```
4. Restart Home Assistant
5. Add the **HA Clipboards** integration via Settings → Devices & Services → Add Integration

## Lovelace Card

Add to your dashboard:

```yaml
type: custom:ha-clipboards-card
entity: sensor.ha_clipboards
```

Or use the UI editor: *Add Card → Custom: HA Clipboards*

## Services

| Service | Description | Parameters |
|---------|-------------|------------|
| `ha_clipboards.save_text` | Save text to active clipboard + record in history | `text` (string) |
| `ha_clipboards.reuse_history` | Load history entry into active clipboard | `index` (int) |
| `ha_clipboards.clear_history` | Delete all history entries | — |
| `ha_clipboards.delete_history` | Delete specific history entries | `indices` (list[int]) |
| `ha_clipboards.create_attribute` | Create new clipboard | `name` (string) |
| `ha_clipboards.set_active` | Switch active clipboard | `name` (string) |
| `ha_clipboards.delete_attribute` | Delete a clipboard | `name` (string) |

## Architecture

- **Backend**: `custom_components/ha_clipboards/sensor.py` — Sensor entity with persistent storage (`.storage/ha_clipboards_data`)
- **Frontend**: `www/ha_clipboards/ha-clipboards-card.js` — Lovelace custom card (ES Module)
- **State**: Single sensor `sensor.ha_clipboards` with attributes:
  - `attributes`: {clipboard_name: text, ...}
  - `active_attribute`: current clipboard name
  - `history`: [{text, created, used: [timestamps...]}, ...]

## History Limits

- **Max entries**: 50 (newest first)
- **Max total size**: 100 KB (UTF-8 encoded text)
- Auto-prunes oldest entries when limits exceeded

## Configuration

No YAML configuration needed — everything is managed via the UI (config flow).

## Development

```bash
# Clone
git clone https://github.com/FoliniC/ha_clipboards.git

# Link for development (Linux/macOS)
ln -s $(pwd)/custom_components/ha_clipboards /path/to/ha/config/custom_components/
ln -s $(pwd)/www/ha_clipboards /path/to/ha/config/www/
```

## License

MIT License — see [LICENSE](LICENSE)

## Credits

Built for Home Assistant by [Carlo Folini](https://github.com/FoliniC)