/**
 * HA Clipboards Dashboard Card - Versione migliorata
 * Una custom Lovelace card per gestire multiple text clipboards
 */
console.log('[ha-clipboards] Card script loaded v5.1.0');

// Embedded translations for reliability (HA frontend doesn't auto-load custom component translations for cards)
const TRANSLATIONS = {
  it: {
    title: "Clipboards",
    save: "Salva",
    refresh: "Aggiorna",
    create_attribute: "Nuova clipboard",
    attribute_placeholder: "Nome attributo",
    no_active: "Nessun attributo attivo",
    create_new: "Crea nuovo",
    active_attribute: "Attributo attivo",
    attributes: "Attributi",
    text_area_label: "Testo",
    history: "Cronologia",
    history_empty: "Nessun elemento nella cronologia.",
    search_placeholder: "Cerca nella cronologia...",
    clear_history: "Svuota",
    select_all: "Tutti",
    select_none: "Nessuno",
    delete_selected: "Elimina selezionati",
    reuse: "Usa",
    delete_attribute: "Elimina",
    last_used: "Ultimo",
    confirm_clear_history: "Svuotare tutta la cronologia?",
    confirm_delete_selected: "Eliminare {count} voci selezionate?",
    confirm_delete_attribute: "Eliminare l'attributo \"{name}\"",
    paste_from_system: "Incolla da sistema",
    copy_to_system: "Copia in sistema",
    copied: "Copiato!",
    clipboard_read_error: "Impossibile leggere gli appunti di sistema. Verifica i permessi del browser.",
    clipboard_write_error: "Impossibile scrivere negli appunti di sistema. Verifica i permessi del browser.",
    clipboard_requires_https: "Gli appunti di sistema richiedono HTTPS. Accedi via https:// o localhost.",
    scope_global: "Globale (visibile a tutti gli utenti)",
    scope_private: "Privato (solo per te)",
    cancel: "Annulla",
    create: "Crea"
  },
  en: {
    title: "Clipboards",
    save: "Save",
    refresh: "Refresh",
    create_attribute: "New clipboard",
    attribute_placeholder: "Attribute name",
    no_active: "No active attribute",
    create_new: "Create new",
    active_attribute: "Active attribute",
    attributes: "Attributes",
    text_area_label: "Text",
    history: "History",
    history_empty: "No history entries.",
    search_placeholder: "Search history...",
    clear_history: "Clear all",
    select_all: "Select all",
    select_none: "Select none",
    delete_selected: "Delete selected",
    reuse: "Use",
    delete_attribute: "Delete",
    last_used: "Last used",
    confirm_clear_history: "Clear all history?",
    confirm_delete_selected: "Delete {count} selected entries?",
    confirm_delete_attribute: "Delete attribute \"{name}\"",
    paste_from_system: "Paste from system",
    copy_to_system: "Copy to system",
    copied: "Copied!",
    clipboard_read_error: "Unable to read system clipboard. Check browser permissions.",
    clipboard_write_error: "Unable to write to system clipboard. Check browser permissions.",
    clipboard_requires_https: "System clipboard requires HTTPS. Access via https:// or localhost.",
    scope_global: "Global (visible to all users)",
    scope_private: "Private (only for you)",
    cancel: "Cancel",
    create: "Create"
  }
};

function getTranslation(hass, key) {
  // Try HA's localize first (for built-in keys), fallback to embedded
  if (hass && hass.localize) {
    const haResult = hass.localize(`component.ha_clipboards.card.${key}`);
    if (haResult && haResult !== `component.ha_clipboards.card.${key}`) {
      return haResult;
    }
  }
  // Fallback to embedded translations
  const lang = (hass && hass.language) || 'it';
  const dict = TRANSLATIONS[lang] || TRANSLATIONS.it;
  let result = dict[key] || key;
  // Handle interpolation
  return result;
}

class HaClipboardsCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this._hass = null;
    this._config = {};
    this._entityId = 'sensor.ha_clipboards';
    this._attributes = {};
    this._activeAttribute = null;
    this._history = [];
    this._selectedHistoryIndices = new Set();
    this._unsubscribe = null;
    this._lastAttributeKeys = null;
    this._lastActiveAttribute = null;
    this._version = '5.4.0'; // log version for cache verification
    this._pollInterval = null;
    this._pollEnabled = true;
    this._dirty = false;
  }

  setConfig(config) {
    if (!config.entity) {
      throw new Error('Entity ID is required');
    }
    this._config = config;
    this._entityId = config.entity || 'sensor.ha_clipboards';
  }

  set hass(hass) {
    this._hass = hass;
    // Use same change-detection logic as _updateAndRender to avoid re-rendering on text changes
    const state = hass.states[this._entityId];
    if (!state) return;
    
    const attrs = state.attributes.attributes || {};
    const activeAttr = state.attributes.active_attribute;
    const currentKeys = Object.keys(attrs).sort().join(',');

    if (currentKeys !== this._lastAttributeKeys || activeAttr !== this._lastActiveAttribute) {
      this._lastAttributeKeys = currentKeys;
      this._lastActiveAttribute = activeAttr;
      this._updateFromState();
      this.render();
    } else {
      // Text content changed but structure didn't - update textarea only if not focused AND not dirty
      this._updateFromState();
      const textarea = this.shadowRoot.querySelector('#clipboard-text');
      if (textarea && this._activeAttribute && this.shadowRoot.activeElement !== textarea && !this._dirty) {
        const newText = this._attributes[this._activeAttribute] || '';
        if (textarea.value !== newText) {
          textarea.value = newText;
        }
      }
    }
  }

  connectedCallback() {
    if (this._hass) {
      console.debug('[ha-clipboards] Subscribing to state_changed for', this._entityId);
      this._unsubscribe = this._hass.connection.subscribeEvents(
        (event) => {
          if (event.data.entity_id !== this._entityId) return;
          console.debug('[ha-clipboards] state_changed event received for our entity');
          this._updateAndRender();
        },
        'state_changed',
        { entity_id: this._entityId }
      );
      // Also start polling as fallback
      this._startPolling();
    }
  }

  disconnectedCallback() {
    if (typeof this._unsubscribe === 'function') {
      this._unsubscribe();
      this._unsubscribe = null;
    }
    this._stopPolling();
  }

  _startPolling() {
    if (this._pollInterval) return;
    this._pollInterval = setInterval(() => {
      if (!this._pollEnabled) return;
      this._updateAndRender();
    }, 5000); // Poll every 5 seconds
  }

  _stopPolling() {
    if (this._pollInterval) {
      clearInterval(this._pollInterval);
      this._pollInterval = null;
    }
  }

  _updateAndRender() {
    if (!this._hass) return;
    const state = this._hass.states[this._entityId];
    if (!state) return;

    const attrs = state.attributes.attributes || {};
    const activeAttr = state.attributes.active_attribute;
    const currentKeys = Object.keys(attrs).sort().join(',');

    // Only re-render if attribute list or active attribute changed
    // (not on every text content change which would lose focus)
    if (currentKeys !== this._lastAttributeKeys || activeAttr !== this._lastActiveAttribute) {
      this._lastAttributeKeys = currentKeys;
      this._lastActiveAttribute = activeAttr;
      this._updateFromState();
      this.render();
    } else {
      // Text content changed but structure didn't - update textarea only if not focused AND not dirty
      this._updateFromState();
      const textarea = this.shadowRoot.querySelector('#clipboard-text');
      if (textarea && this._activeAttribute && this.shadowRoot.activeElement !== textarea && !this._dirty) {
        const newText = this._attributes[this._activeAttribute] || '';
        if (textarea.value !== newText) {
          textarea.value = newText;
        }
      }
    }
  }

  _updateFromState() {
    if (!this._hass) return;
    const state = this._hass.states[this._entityId];
    if (state) {
      const attrs = state.attributes.attributes || {};
      const active = state.attributes.active_attribute;
      const history = state.attributes.history || [];
      // Only log on actual changes
      if (JSON.stringify(attrs) !== JSON.stringify(this._attributes) || active !== this._activeAttribute) {
        console.debug('[ha-clipboards] _updateFromState changed:', {attrs, active, historyLen: history.length});
      }
      this._attributes = attrs;
      this._activeAttribute = active;
      this._history = history;
    }
  }

  _renderHistoryItems(history) {
    return history.map((entry, index) => {
      const text = entry.text || '';
      const created = entry.created ? new Date(entry.created).toLocaleString() : '';
      const usedCount = (entry.used || []).length;
      const lastUsed = usedCount > 0 ? new Date(entry.used[usedCount - 1]).toLocaleString() : '';
      const preview = text.substring(0, 200);
      const isSelected = this._selectedHistoryIndices.has(index);
      const t = (key, params) => {
      let result = getTranslation(this._hass, key);
      if (params) {
        Object.entries(params).forEach(([k, v]) => {
          result = result.replace(new RegExp(`\\{${k}\\}`, 'g'), v);
        });
      }
      return result;
    };
      return `
        <div class="history-item ${isSelected ? 'selected' : ''}" data-index="${index}">
          <input type="checkbox" class="history-item-checkbox" data-index="${index}" ${isSelected ? 'checked' : ''} />
          <div class="history-item-text" data-index="${index}" title="${text.replace(/"/g, '&quot;')}">${preview}</div>
          <div class="history-item-meta">
            ${created}
            ${usedCount > 0 ? `<br>${t("reuse")} ${usedCount}x` : ''}
            ${lastUsed ? `<br>${t("last_used")}: ${lastUsed}` : ''}
          </div>
          <div class="history-item-actions">
            <button class="btn btn-secondary btn-tiny reuse-history-btn" data-index="${index}">${t("reuse")}</button>
          </div>
        </div>
      `;
    }).join('');
  }

  _updateHistorySelection() {
    console.debug('[ha-clipboards] _updateHistorySelection called, selected set:', Array.from(this._selectedHistoryIndices));
    this.shadowRoot.querySelectorAll('.history-item').forEach(item => {
      const index = parseInt(item.dataset.index);
      const checkbox = item.querySelector('.history-item-checkbox');
      const shouldBeChecked = this._selectedHistoryIndices.has(index);
      if (checkbox) {
        console.debug('[ha-clipboards] _updateHistorySelection item', index, 'checkbox.checked:', checkbox.checked, 'shouldBeChecked:', shouldBeChecked);
        checkbox.checked = shouldBeChecked;
      }
      if (shouldBeChecked) {
        item.classList.add('selected');
      } else {
        item.classList.remove('selected');
      }
    });
  }

  _getAttributeNames() {
    return Object.keys(this._attributes);
  }

  _createNewAttribute() {
    // Show custom dialog for name + scope
    const dialog = document.createElement('div');
    dialog.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.5);display:flex;align-items:center;justify-content:center;z-index:10000;';
    dialog.innerHTML = `
      <div style="background:var(--ha-card-background,#fff);padding:24px;border-radius:12px;min-width:320px;box-shadow:0 4px 20px rgba(0,0,0,0.3);">
        <h3 style="margin:0 0 16px;font-size:18px;">${getTranslation(this._hass, 'create_attribute')}</h3>
        <input type="text" id="new-clipboard-name" placeholder="${getTranslation(this._hass, 'attribute_placeholder')}" style="width:100%;padding:12px;border:1px solid var(--divider-color);border-radius:4px;margin-bottom:16px;font-size:16px;box-sizing:border-box;" />
        <div style="margin-bottom:16px;">
          <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
            <input type="radio" name="scope" value="global" checked />
            <span>${getTranslation(this._hass, 'scope_global')}</span>
          </label>
          <label style="display:flex;align-items:center;gap:8px;cursor:pointer;margin-top:8px;">
            <input type="radio" name="scope" value="private" />
            <span>${getTranslation(this._hass, 'scope_private')}</span>
          </label>
        </div>
        <div style="display:flex;gap:8px;justify-content:flex-end;">
          <button id="cancel-create" class="btn btn-secondary">${getTranslation(this._hass, 'cancel')}</button>
          <button id="confirm-create" class="btn btn-primary">${getTranslation(this._hass, 'create')}</button>
        </div>
      </div>
    `;
    document.body.appendChild(dialog);
    
    const nameInput = dialog.querySelector('#new-clipboard-name');
    nameInput.focus();
    
    const cleanup = () => dialog.remove();
    
    dialog.querySelector('#cancel-create').onclick = cleanup;
    dialog.querySelector('#confirm-create').onclick = () => {
      const name = nameInput.value.trim();
      if (!name) return;
      const scope = dialog.querySelector('input[name="scope"]:checked').value;
      cleanup();
      this._hass.callService('ha_clipboards', 'create_attribute', { name, scope });
    };
    
    nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        dialog.querySelector('#confirm-create').click();
      } else if (e.key === 'Escape') {
        cleanup();
      }
    });
  }

  _setActiveAttribute(name) {
    // Optimistic UI update - immediately show the target clipboard's content
    const targetText = this._attributes[name] || '';
    this._activeAttribute = name;
    const textarea = this.shadowRoot.querySelector('#clipboard-text');
    if (textarea) {
      textarea.value = targetText;
    }
    // Update dropdown selection
    const select = this.shadowRoot.querySelector('#attribute-select');
    if (select) {
      select.value = name;
    }
    // Update active styling on list items
    this.shadowRoot.querySelectorAll('.attribute-item').forEach(item => {
      item.classList.toggle('active', item.dataset.name === name);
    });
    // Call service to persist
    this._hass.callService('ha_clipboards', 'set_active', { name });
  }

  _saveText() {
    const textarea = this.shadowRoot.querySelector('#clipboard-text');
    if (!textarea) {
      console.error('[ha-clipboards] ERROR: textarea not found on save');
      return;
    }
    const text = textarea.value;
    const historyBefore = this._history ? this._history.length : 0;
    console.debug('[ha-clipboards] Save clicked, text length:', text.length, 'historyBefore:', historyBefore);

    this._dirty = false;
    const marker = this.shadowRoot.querySelector('.dirty-marker');
    if (marker) marker.remove();

    // Wait for the state update that includes the new history entry
    let attempts = 0;
    const maxAttempts = 30; // 3 seconds max
    const waitForHistory = () => {
      attempts++;
      const current = this._history ? this._history.length : 0;
      if (current > historyBefore) {
        console.debug('[ha-clipboards] History updated:', historyBefore, '->', current);
        this._lastAttributeKeys = null;
        this._updateAndRender();
      } else if (attempts < maxAttempts) {
        setTimeout(waitForHistory, 100);
      } else {
        console.warn('[ha-clipboards] History did not update after', maxAttempts * 100, 'ms, forcing render');
        this._lastAttributeKeys = null;
        this._updateAndRender();
      }
    };

    this._hass.callService('ha_clipboards', 'save_text', { text });
    setTimeout(waitForHistory, 150);
  }

  _deleteAttribute(name) {
    const msg = getTranslation(this._hass, 'confirm_delete_attribute', { name });
    if (confirm(msg)) {
      this._hass.callService('ha_clipboards', 'delete_attribute', { name });
    }
  }

  _refresh() {
    if (!this._hass) return;
    // Force re-render by updating from current HA state
    const state = this._hass.states[this._entityId];
    console.debug('[ha-clipboards] Refresh requested, HA state:', state?.attributes);
    this._dirty = false;
    this._updateFromState();
    this.render(); // Force render regardless of change detection
  }

  render() {
    if (!this._hass) {
      this.shadowRoot.innerHTML = '<div class="loading">' + (this._hass ? this._hass.localize('ui.common.loading') : 'Caricamento...') + '</div>';
      return;
    }

    const attributeNames = this._getAttributeNames();
    const activeText = this._activeAttribute ? this._attributes[this._activeAttribute] || '' : '';
    const hasActive = this._activeAttribute !== null && this._activeAttribute !== undefined;
    
    const t = (key, params) => {
      let result = getTranslation(this._hass, key);
      if (params) {
        Object.entries(params).forEach(([k, v]) => {
          result = result.replace(new RegExp(`\\{${k}\\}`, 'g'), v);
        });
      }
      return result;
    };

    this.shadowRoot.innerHTML = `
      <style>
        :host {
          display: block;
          font-family: var(--ha-card-font-family, 'Roboto', sans-serif);
        }
        .card {
          padding: 16px;
          background: var(--ha-card-background, #fff);
          border-radius: var(--ha-card-border-radius, 12px);
          box-shadow: var(--ha-card-box-shadow, 0 2px 4px rgba(0,0,0,0.1));
        }
        .header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          margin-bottom: 16px;
        }
        .header-actions {
          display: flex;
          gap: 8px;
          align-items: center;
        }
        .title {
          font-size: 18px;
          font-weight: 500;
          color: var(--primary-text-color, #212121);
        }
        .btn {
          padding: 8px 16px;
          border: none;
          border-radius: 4px;
          cursor: pointer;
          font-size: 14px;
          font-weight: 500;
          transition: background-color 0.2s;
        }
        .btn-primary {
          background: var(--primary-color, #1976d2);
          color: white;
        }
        .btn-primary:hover {
          background: var(--primary-dark-color, #1565c0);
        }
        .btn-secondary {
          background: var(--secondary-background-color, #f5f5f5);
          color: var(--primary-text-color, #212121);
        }
        .btn-secondary:hover {
          background: var(--secondary-background-color, #e0e0e0);
        }
        .btn-danger {
          background: #f44336;
          color: white;
          padding: 4px 8px;
          font-size: 12px;
        }
        .btn-danger:hover {
          background: #d32f2f;
        }
        .attributes-list {
          margin-bottom: 16px;
        }
        .attributes-list label {
          display: block;
          margin-bottom: 8px;
          font-weight: 500;
          color: var(--primary-text-color, #212121);
        }
        .attribute-select {
          width: 100%;
          padding: 10px 12px;
          border: 1px solid var(--divider-color, #e0e0e0);
          border-radius: 4px;
          font-size: 14px;
          background: var(--card-background-color, #fff);
          color: var(--primary-text-color, #212121);
        }
        .attribute-select:focus {
          outline: none;
          border-color: var(--primary-color, #1976d2);
          box-shadow: 0 0 0 2px rgba(25, 118, 210, 0.2);
        }
        .attribute-item {
          display: flex;
          justify-content: space-between;
          align-items: center;
          padding: 8px 12px;
          background: var(--secondary-background-color, #f5f5f5);
          border-radius: 4px;
          margin-bottom: 4px;
        }
        .attribute-item.active {
          background: var(--primary-light-color, #e3f2fd);
          border: 1px solid var(--primary-color, #1976d2);
        }
        .attribute-name {
          font-weight: 500;
        }
        .attribute-actions {
          display: flex;
          gap: 8px;
        }
        .text-area-container {
          margin-bottom: 16px;
        }
        .text-area-container label {
          display: block;
          margin-bottom: 8px;
          font-weight: 500;
          color: var(--primary-text-color, #212121);
        }
        #clipboard-text {
          width: 100%;
          min-height: 200px;
          padding: 12px;
          border: 1px solid var(--divider-color, #e0e0e0);
          border-radius: 4px;
          font-family: 'Monospace', monospace;
          font-size: 14px;
          line-height: 1.5;
          background: var(--card-background-color, #fff);
          color: var(--primary-text-color, #212121);
          resize: vertical;
          box-sizing: border-box;
        }
        #clipboard-text:focus {
          outline: none;
          border-color: var(--primary-color, #1976d2);
          box-shadow: 0 0 0 2px rgba(25, 118, 210, 0.2);
        }
        #clipboard-text:disabled {
          background: var(--disabled-background-color, #f5f5f5);
          color: var(--disabled-text-color, #9e9e9e);
        }
        .save-btn {
          width: 100%;
          padding: 12px;
          font-size: 16px;
        }
        .empty-state {
          text-align: center;
          padding: 32px;
          color: var(--secondary-text-color, #757575);
        }
        .history-section {
          margin-top: 20px;
          border-top: 1px solid var(--divider-color, #e0e0e0);
          padding-top: 16px;
        }
        .history-header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          margin-bottom: 8px;
        }
        .history-search {
          width: 100%;
          padding: 8px 12px;
          border: 1px solid var(--divider-color, #e0e0e0);
          border-radius: 4px;
          font-size: 14px;
          background: var(--card-background-color, #fff);
          color: var(--primary-text-color, #212121);
          box-sizing: border-box;
          margin-bottom: 8px;
        }
        .history-list {
          max-height: 300px;
          overflow-y: auto;
        }
        .history-item {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          padding: 8px 12px;
          background: var(--secondary-background-color, #f5f5f5);
          border-radius: 4px;
          margin-bottom: 4px;
          gap: 8px;
        }
        .history-item-text {
          flex: 1;
          font-family: 'Monospace', monospace;
          font-size: 12px;
          white-space: pre-wrap;
          word-break: break-word;
          max-height: 60px;
          overflow: hidden;
          cursor: pointer;
        }
        .history-item-meta {
          font-size: 10px;
          color: var(--secondary-text-color, #757575);
          white-space: nowrap;
          text-align: right;
        }
        .history-item-actions {
          display: flex;
          gap: 4px;
        }
        .btn-tiny {
          padding: 2px 6px;
          font-size: 10px;
        }
        .attribute-header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          margin-bottom: 8px;
        }
      </style>
      <ha-card class="card">
        <div class="header">
          <div class="title">📋 ${t("title")}</div>
          <div class="header-actions">
            <button class="btn btn-secondary" id="refresh-btn" title="${t("refresh")}">🔄 ${t("refresh")}</button>
            <button class="btn btn-primary" id="create-attr-btn">+ ${t("create_attribute")}</button>
          </div>
        </div>

        <div class="attributes-list">
          <div class="attribute-header">
            <label>${t("attributes")} (${attributeNames.length})</label>
            ${hasActive ? `<span class="attribute-name">${t("active_attribute")}: <strong>${this._activeAttribute}</strong></span>` : ''}
          </div>
          
          ${attributeNames.length === 0 ? `
            <div class="empty-state">
              ${t("history_empty").replace("cronologia", "attributi").replace("elemento", "attributo")}
            </div>
          ` : `
            <select class="attribute-select" id="attribute-select" aria-label="${t("attribute_placeholder")}">
              ${attributeNames.map(name => `
                <option value="${name}" ${name === this._activeAttribute ? 'selected' : ''}>
                  ${name} ${name === this._activeAttribute ? '✓' : ''}
                </option>
              `).join('')}
            </select>
            
            <div class="attribute-list-items">
              ${attributeNames.map(name => `
                <div class="attribute-item ${name === this._activeAttribute ? 'active' : ''}" data-name="${name}">
                  <span class="attribute-name">${name}</span>
                  <div class="attribute-actions">
                    ${name !== this._activeAttribute ? `
                      <button class="btn btn-secondary set-active-btn" data-name="${name}">
                        ${t("reuse")}
                      </button>
                    ` : ''}
                    <button class="btn btn-danger delete-btn" data-name="${name}">
                      ${t("delete_attribute")}
                    </button>
                  </div>
                </div>
              `).join('')}
            </div>
          `}
        </div>

        <div class="text-area-container">
          <label>${t("text_area_label")}: ${hasActive ? this._activeAttribute : t("no_active")}${this._dirty ? ' <span style="color: var(--primary-color, #f44336)">*</span>' : ''}</label>
          <textarea 
            id="clipboard-text" 
            ${!hasActive ? 'disabled' : ''} 
            placeholder="${hasActive ? t("text_area_label") + '...' : t("create_new")}"
          >${activeText}</textarea>
        </div>

        <button class="btn btn-primary save-btn" id="save-btn" ${!hasActive ? 'disabled' : ''}>
          💾 ${t("save")}
        </button>

        <div class="clipboard-actions" style="display: flex; gap: 8px; margin-top: 8px; flex-wrap: wrap;">
          ${hasActive ? `
            <button class="btn btn-secondary" id="paste-from-system-btn" title="${t("paste_from_system")}">
              📋 ${t("paste_from_system")}
            </button>
            <button class="btn btn-secondary" id="copy-to-system-btn" title="${t("copy_to_system")}">
              📋 ${t("copy_to_system")}
            </button>
          ` : ''}
        </div>

        <div class="history-section">
          <div class="history-header">
            <label>${t("history")} (${this._history ? this._history.length : 0})</label>
            ${this._history && this._history.length > 0 ? `
              <button class="btn btn-secondary btn-tiny" id="select-all-history-btn">${t("select_all")}</button>
              <button class="btn btn-secondary btn-tiny" id="select-none-history-btn">${t("select_none")}</button>
              <button class="btn btn-danger btn-tiny" id="delete-selected-history-btn">${t("delete_selected")}</button>
              <button class="btn btn-danger btn-tiny" id="clear-history-btn">${t("clear_history")}</button>
            ` : ''}
          </div>
          ${this._history && this._history.length > 0 ? `
            <input type="text" class="history-search" id="history-search" placeholder="${t("search_placeholder")}" />
            <div class="history-list" id="history-list">
              ${this._renderHistoryItems(this._history)}
            </div>
          ` : '<div class="empty-state" style="padding:16px">${t("history_empty")}</div>'}
        </div>
      </ha-card>
    `;

    // Add event listeners after rendering
    this._attachEventListeners();
  }

  _attachEventListeners() {
    // Create attribute button
    const createBtn = this.shadowRoot.querySelector('#create-attr-btn');
    if (createBtn) {
      createBtn.addEventListener('click', () => this._createNewAttribute());
    }

    // Refresh button
    const refreshBtn = this.shadowRoot.querySelector('#refresh-btn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', () => this._refresh());
    }

    // Save button
    const saveBtn = this.shadowRoot.querySelector('#save-btn');
    if (saveBtn) {
      saveBtn.addEventListener('click', () => this._saveText());
    } else {
      console.error('[ha-clipboards] ERROR: save button not found');
    }

    // Textarea input - mark dirty and show *
    const textarea = this.shadowRoot.querySelector('#clipboard-text');
    if (textarea) {
      textarea.addEventListener('input', () => {
        if (!this._dirty) {
          this._dirty = true;
          const label = this.shadowRoot.querySelector('.text-area-container label');
          if (label && !label.querySelector('.dirty-marker')) {
            const span = document.createElement('span');
            span.className = 'dirty-marker';
            span.style.cssText = 'color: var(--primary-color, #f44336)';
            span.textContent = ' *';
            label.appendChild(span);
          }
        }
      });
    }

    // Attribute select dropdown
    const select = this.shadowRoot.querySelector('#attribute-select');
    if (select) {
      select.addEventListener('change', (e) => this._setActiveAttribute(e.target.value));
    }

    // Set active buttons
    this.shadowRoot.querySelectorAll('.set-active-btn').forEach(btn => {
      btn.addEventListener('click', (e) => this._setActiveAttribute(e.target.dataset.name));
    });

    // Delete buttons
    this.shadowRoot.querySelectorAll('.delete-btn').forEach(btn => {
      btn.addEventListener('click', (e) => this._deleteAttribute(e.target.dataset.name));
    });

    // History: search filter
    const searchInput = this.shadowRoot.querySelector('#history-search');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        const query = e.target.value.toLowerCase();
        const items = this.shadowRoot.querySelectorAll('.history-item');
        items.forEach(item => {
          const text = item.querySelector('.history-item-text').textContent.toLowerCase();
          item.style.display = text.includes(query) ? '' : 'none';
        });
      });
    }

    // History: reuse buttons
    this.shadowRoot.querySelectorAll('.reuse-history-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const index = parseInt(e.target.dataset.index);
        this._hass.callService('ha_clipboards', 'reuse_history', { index });
      });
    });

    // History: click on text to reuse
    this.shadowRoot.querySelectorAll('.history-item-text').forEach(el => {
      el.addEventListener('click', (e) => {
        const index = parseInt(e.target.dataset.index);
        this._hass.callService('ha_clipboards', 'reuse_history', { index });
      });
    });

    // History: clear all
    const clearBtn = this.shadowRoot.querySelector('#clear-history-btn');
    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        const msg = getTranslation(this._hass, 'confirm_clear_history');
        if (confirm(msg)) {
          this._hass.callService('ha_clipboards', 'clear_history', {});
        }
      });
    }

    // History: select all (only visible items)
    const selectAllBtn = this.shadowRoot.querySelector('#select-all-history-btn');
    if (selectAllBtn) {
      selectAllBtn.addEventListener('click', () => {
        this.shadowRoot.querySelectorAll('.history-item').forEach(item => {
          if (item.style.display !== 'none') {
            const index = parseInt(item.dataset.index);
            this._selectedHistoryIndices.add(index);
          }
        });
        this._updateHistorySelection();
      });
    }

    // History: select none (only visible items)
    const selectNoneBtn = this.shadowRoot.querySelector('#select-none-history-btn');
    if (selectNoneBtn) {
      selectNoneBtn.addEventListener('click', () => {
        this.shadowRoot.querySelectorAll('.history-item').forEach(item => {
          if (item.style.display !== 'none') {
            const index = parseInt(item.dataset.index);
            this._selectedHistoryIndices.delete(index);
          }
        });
        this._updateHistorySelection();
      });
    }

    // History: delete selected
    const deleteSelectedBtn = this.shadowRoot.querySelector('#delete-selected-history-btn');
    if (deleteSelectedBtn) {
      deleteSelectedBtn.addEventListener('click', () => {
        const selected = Array.from(this._selectedHistoryIndices).sort((a, b) => b - a);
        if (selected.length === 0) return;
        const msg = getTranslation(this._hass, 'confirm_delete_selected', { count: selected.length });
        if (confirm(msg)) {
          const historyBefore = this._history ? this._history.length : 0;
          console.debug('[ha-clipboards] Delete history clicked, indices:', selected, 'historyBefore:', historyBefore);
          this._hass.callService('ha_clipboards', 'delete_history', { indices: selected });
          // Wait for history to update (length should decrease)
          let attempts = 0;
          const maxAttempts = 30;
          const waitForHistory = () => {
            attempts++;
            const current = this._history ? this._history.length : 0;
            console.debug('[ha-clipboards] waitForHistory delete attempt', attempts, '/', maxAttempts, 'current:', current, 'expected <', historyBefore);
            if (current < historyBefore) {
              console.debug('[ha-clipboards] History updated after delete:', historyBefore, '->', current);
              this._selectedHistoryIndices.clear();
              this._lastAttributeKeys = null;
              this._updateAndRender();
            } else if (attempts < maxAttempts) {
              setTimeout(waitForHistory, 100);
            } else {
              console.warn('[ha-clipboards] History did not update after delete, forcing render');
              this._selectedHistoryIndices.clear();
              this._lastAttributeKeys = null;
              this._updateAndRender();
            }
          };
          setTimeout(waitForHistory, 150);
        }
      });
    }

    // History: checkbox change
    this.shadowRoot.querySelectorAll('.history-item-checkbox').forEach(cb => {
      cb.addEventListener('change', (e) => {
        const index = parseInt(e.target.dataset.index);
        console.debug('[ha-clipboards] Checkbox change, index:', index, 'checked:', e.target.checked, 'before:', this._selectedHistoryIndices.has(index));
        if (e.target.checked) {
          this._selectedHistoryIndices.add(index);
        } else {
          this._selectedHistoryIndices.delete(index);
        }
        console.debug('[ha-clipboards] Checkbox change, index:', index, 'after:', this._selectedHistoryIndices.has(index), 'set size:', this._selectedHistoryIndices.size);
        this._updateHistorySelection();
      });
    });

    // History: click on item (not text/reuse/checkbox) to toggle checkbox
    this.shadowRoot.querySelectorAll('.history-item').forEach(item => {
      item.addEventListener('click', (e) => {
        if (e.target.closest('button') || e.target.closest('.history-item-text') || e.target.closest('.history-item-checkbox')) return;
        const checkbox = item.querySelector('.history-item-checkbox');
        if (checkbox) {
          checkbox.checked = !checkbox.checked;
          checkbox.dispatchEvent(new Event('change'));
        }
      });
    });

    // System clipboard: paste from system clipboard
    const pasteBtn = this.shadowRoot.querySelector('#paste-from-system-btn');
    if (pasteBtn) {
      pasteBtn.addEventListener('click', async () => {
        if (!window.isSecureContext) {
          alert(getTranslation(this._hass, 'clipboard_requires_https') || 'Gli appunti di sistema richiedono HTTPS. Accedi via https:// o localhost.');
          return;
        }
        try {
          const text = await navigator.clipboard.readText();
          if (text) {
            const textarea = this.shadowRoot.querySelector('#clipboard-text');
            if (textarea) {
              textarea.value = text;
              textarea.dispatchEvent(new Event('input'));
              console.debug('[ha-clipboards] Pasted from system clipboard, length:', text.length);
            }
          }
        } catch (err) {
          console.error('[ha-clipboards] Failed to read system clipboard:', err);
          alert(getTranslation(this._hass, 'clipboard_read_error') || 'Impossibile leggere gli appunti di sistema');
        }
      });
    }

    // System clipboard: copy to system clipboard
    const copyBtn = this.shadowRoot.querySelector('#copy-to-system-btn');
    if (copyBtn) {
      copyBtn.addEventListener('click', async () => {
        if (!window.isSecureContext) {
          alert(getTranslation(this._hass, 'clipboard_requires_https') || 'Gli appunti di sistema richiedono HTTPS. Accedi via https:// o localhost.');
          return;
        }
        const textarea = this.shadowRoot.querySelector('#clipboard-text');
        if (textarea && textarea.value) {
          try {
            await navigator.clipboard.writeText(textarea.value);
            console.debug('[ha-clipboards] Copied to system clipboard, length:', textarea.value.length);
            const originalText = copyBtn.textContent;
            copyBtn.textContent = '✓ ' + getTranslation(this._hass, 'copied');
            setTimeout(() => { copyBtn.textContent = originalText; }, 1500);
          } catch (err) {
            console.error('[ha-clipboards] Failed to write system clipboard:', err);
            alert(getTranslation(this._hass, 'clipboard_write_error') || 'Impossibile scrivere negli appunti di sistema');
          }
        }
      });
    }
  }

  getCardSize() {
    return 10;
  }
}

customElements.define('ha-clipboards-card', HaClipboardsCard);