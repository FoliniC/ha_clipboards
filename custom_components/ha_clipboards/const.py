"""Constants for HA Clipboards."""
DOMAIN = "ha_clipboards"
PLATFORMS = ["sensor"]
DEFAULT_NAME = "HA Clipboards"
STORAGE_KEY = "ha_clipboards_data"
STORAGE_VERSION = 1

# History: max number of stored entries and max total size (bytes) of all texts.
# The attribute payload must stay well below HA's practical state size limits.
MAX_HISTORY_ENTRIES = 50
MAX_HISTORY_BYTES = 100 * 1024  # 100 KB total across all history texts