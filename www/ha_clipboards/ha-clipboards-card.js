class HaClipboardsCard extends HTMLElement {
  static getConfigElement() {
    return document.createElement('ha-clipboards-card-editor');
  }

  static getStubConfig() {
    return { entity: 'sensor.ha_clipboards' };
  }

  setConfig(config) {
    if (!config.entity) {
      throw new Error('Entity is required');
    }
    this._entityId = config.entity;
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._initialized) {
      this._initialized = true;
      this._attributes = {};
      this._allAttributes = {};
      this._attributeMeta = {};
      this._userAttributes = {};
      this._userMeta = {};
      this._activeAttribute = null;
      this._userActiveAttribute = null;
      this._history = [];
      this._userHistory = [];
      this._selectedHistoryIndices = new Set();
      this._lastAttributeKeys = null;
      this._lastActiveAttribute = null;
      this._lastUserAttributeKeys = null;
      this._lastUserActiveAttribute = null;
      this._dirty = false;
      this._pollEnabled = true;
      this._userDataLoaded = false;
      this._showHistory = false;
      this._historyFilter = '';
      this._version = '5.5.0';
      console.log('[ha-clipboards] Card script loaded v5.5.0');

      this._subscribeToEvents();
      this._loadUserData();
      this._startPolling();
    }
    this.render();
  }

  _subscribeToEvents() {
    this._unsubStateChanged = this._hass.connection.subscribeEvents(() => {
      this._updateAndRender();
    }, 'state_changed', { entity_id: this._entityId });

    // Listen for user data response
    this._unsubUserData = this._hass.connection.subscribeEvents((event) => {
      const data = event.data.data;
      if (data) {
        this._userAttributes = data.attributes || {};
        this._userMeta = data.attribute_meta || {};
        this._userActiveAttribute = data.active_attribute;
        this._userHistory = data.history || [];
        this._mergeAndRender();
      }
    }, 'ha_clipboards_user_data');
  }

  _loadUserData() {
    if (this._hass && this._hass.user) {
      this._hass.callService('ha_clipboards', 'get_user_data', {});
    }
  }

  _mergeAndRender() {
    // Merge global + user attributes (user wins on conflict)
    this._attributes = { ...this._allAttributes, ...this._userAttributes };
    this._attributeMeta = { ...this._attributeMeta, ...this._userMeta };
    this._history = [...(this._history || []), ...(this._userHistory || [])];
    // Sort history by created date, newest first
    this._history.sort((a, b) => new Date(b.created || 0) - new Date(a.created || 0));
    this._userDataLoaded = true;
    this.render();
  }

  _updateAndRender() {
    if (!this._hass) return;
    const state = this._hass.states[this._entityId];
    if (!state) return;

    const attrs = state.attributes.attributes || {};
    const meta = state.attributes.attribute_meta || {};
    const activeAttr = state.attributes.active_attribute;
    const history = state.attributes.history || [];
    const currentKeys = Object.keys(attrs).sort().join(',');

    if (currentKeys !== this._lastAttributeKeys || activeAttr !== this._lastActiveAttribute) {
      this._lastAttributeKeys = currentKeys;
      this._lastActiveAttribute = activeAttr;
      this._allAttributes = attrs;
      this._attributeMeta = meta;
      this._activeAttribute = activeAttr;
      this._history = history;
      this._mergeAndRender();
    } else {
      this._allAttributes = attrs;
      this._attributeMeta = meta;
      this._activeAttribute = activeAttr;
      this._history = history;
      // Text content changed but structure didn't - update textarea only if not focused AND not dirty
      const textarea = this.shadowRoot?.querySelector('#clipboard-text');
      if (textarea && this._activeAttribute && this.shadowRoot.activeElement !== textarea && !this._dirty) {
        const merged = { ...this._allAttributes, ...this._userAttributes };
        const newText = merged[this._activeAttribute] || '';
        if (textarea.value !== newText) {
          textarea.value = newText;
        }
      }
    }
  }

  _startPolling() {
    this._pollInterval = setInterval(() => {
      if (!this._pollEnabled) return;
      this._updateAndRender();
    }, 5000);
  }

  _stopPolling() {
    if (this._pollInterval) {
      clearInterval(this._pollInterval);
      this._pollInterval = null;
    }
  }

  disconnectedCallback() {
    this._stopPolling();
    if (this._unsubStateChanged) {
      this._unsubStateChanged();
    }
    if (this._unsubUserData) {
      this._unsubUserData();
    }
  }

  _createNewAttribute() {
    const dialog = document.createElement('div');
    dialog.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.5);display:flex;align-items:center;justify-content:center;z-index:10000;';
    const t = (key) => getTranslation(this._hass, key);
    dialog.innerHTML = `
      <div style="background:var(--ha-card-background,#fff);padding:24px;border-radius:12px;min-width:320px;box-shadow:0 4px 20px rgba(0,0,0,0.3);">
        <h3 style="margin:0 0 16px;font-size:18px;">${t('create_attribute')}</h3>
        <input type="text" id="new-clipboard-name" placeholder="${t('attribute_placeholder')}" style="width:100%;padding:12px;border:1px solid var(--divider-color);border-radius:4px;margin-bottom:16px;font-size:16px;box-sizing:border-box;" />
        <div style="margin-bottom:16px;">
          <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
            <input type="radio" name="scope" value="global" checked />
            <span>${t('scope_global')}</span>
          </label>
          <label style="display:flex;align-items:center;gap:8px;cursor:pointer;margin-top:8px;">
            <input type="radio" name="scope" value="private" />
            <span>${t('scope_private')}</span>
          </label>
        </div>
        <div style="display:flex;gap:8px;justify-content:flex-end;">
          <button id="cancel-create" class="btn btn-secondary">${t('cancel')}</button>
          <button id="confirm-create" class="btn btn-primary">${t('create')}</button>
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

  _setActiveAttribute(name, scope) {
    const merged = { ...this._allAttributes, ...this._userAttributes };
    const targetText = merged[name] || '';
    if (scope === 'private') {
      this._userActiveAttribute = name;
    } else {
      this._activeAttribute = name;
    }
    const textarea = this.shadowRoot.querySelector('#clipboard-text');
    if (textarea) {
      textarea.value = targetText;
    }
    const select = this.shadowRoot.querySelector('#attribute-select');
    if (select) {
      select.value = name;
    }
    this.shadowRoot.querySelectorAll('.attribute-item').forEach(item => {
      item.classList.toggle('active', item.dataset.name === name);
    });
    this._hass.callService('ha_clipboards', 'set_active', { name, scope });
  }

  _saveText() {
    const textarea = this.shadowRoot.querySelector('#clipboard-text');
    if (!textarea) return;
    const text = textarea.value;
    const scope = this._userAttributes[this._userActiveAttribute] !== undefined ? 'private' : 'global';
    this._hass.callService('ha_clipboards', 'save_text', { text, scope });
    this._dirty = false;
    // Invalidate to force history re-render
    this._lastAttributeKeys = null;
  }

  _deleteAttribute(name, scope) {
    const t = (key) => getTranslation(this._hass, key);
    if (!confirm(t('confirm_delete_attribute', { name }))) return;
    this._hass.callService('ha_clipboards', 'delete_attribute', { name, scope });
  }

  _handleTextareaInput() {
    this._dirty = true;
  }

  _handleTextareaBlur() {
    this._dirty = false;
  }

  _pasteFromSystem() {
    if (!window.isSecureContext) {
      alert(getTranslation(this._hass, 'clipboard_requires_https'));
      return;
    }
    navigator.clipboard.readText().then(text => {
      const textarea = this.shadowRoot.querySelector('#clipboard-text');
      if (textarea) {
        textarea.value = text;
        textarea.dispatchEvent(new Event('input'));
      }
    }).catch(err => {
      console.error('[ha-clipboards] Paste failed:', err);
      alert(getTranslation(this._hass, 'clipboard_paste_failed'));
    });
  }

  _copyToSystem() {
    if (!window.isSecureContext) {
      alert(getTranslation(this._hass, 'clipboard_requires_https'));
      return;
    }
    const textarea = this.shadowRoot.querySelector('#clipboard-text');
    if (!textarea || !textarea.value) return;
    navigator.clipboard.writeText(textarea.value).catch(err => {
      console.error('[ha-clipboards] Copy failed:', err);
      alert(getTranslation(this._hass, 'clipboard_copy_failed'));
    });
  }

  _toggleHistory() {
    this._showHistory = !this._showHistory;
    this.render();
  }

  _filterHistory() {
    const input = this.shadowRoot.querySelector('#history-search');
    this._historyFilter = input?.value.toLowerCase() || '';
    this.render();
  }

  _clearHistoryFilter() {
    this._historyFilter = '';
    const input = this.shadowRoot.querySelector('#history-search');
    if (input) input.value = '';
    this.render();
  }

  _getFilteredHistory() {
    if (!this._historyFilter) return this._history;
    return this._history.filter(entry => (entry.text || '').toLowerCase().includes(this._historyFilter));
  }

  _updateHistorySelection() {
    const filtered = this._getFilteredHistory();
    filtered.forEach((entry, index) => {
      const realIndex = this._history.indexOf(entry);
      const checkbox = this.shadowRoot.querySelector(`.history-item-checkbox[data-real-index="${realIndex}"]`);
      if (checkbox) {
        checkbox.checked = this._selectedHistoryIndices.has(realIndex);
      }
    });
    this._updateSelectAllState();
  }

  _updateSelectAllState() {
    const filtered = this._getFilteredHistory();
    const selectAll = this.shadowRoot.querySelector('#history-select-all');
    if (!selectAll) return;
    const visibleIndices = filtered.map((_, i) => this._history.indexOf(filtered[i]));
    const allSelected = visibleIndices.every(idx => this._selectedHistoryIndices.has(idx));
    const someSelected = visibleIndices.some(idx => this._selectedHistoryIndices.has(idx));
    selectAll.checked = allSelected;
    selectAll.indeterminate = someSelected && !allSelected;
  }

  _toggleSelectAll() {
    const filtered = this._getFilteredHistory();
    const selectAll = this.shadowRoot.querySelector('#history-select-all');
    const visibleIndices = filtered.map((_, i) => this._history.indexOf(filtered[i]));
    if (selectAll.checked) {
      visibleIndices.forEach(idx => this._selectedHistoryIndices.add(idx));
    } else {
      visibleIndices.forEach(idx => this._selectedHistoryIndices.delete(idx));
    }
    this._updateHistorySelection();
  }

  _toggleHistoryItem(realIndex) {
    if (this._selectedHistoryIndices.has(realIndex)) {
      this._selectedHistoryIndices.delete(realIndex);
    } else {
      this._selectedHistoryIndices.add(realIndex);
    }
    this._updateSelectAllState();
  }

  _reuseHistoryEntry(realIndex) {
    const entry = this._history[realIndex];
    if (!entry) return;
    const textarea = this.shadowRoot.querySelector('#clipboard-text');
    if (textarea) {
      textarea.value = entry.text || '';
      textarea.dispatchEvent(new Event('input'));
    }
    const scope = this._userAttributes[this._userActiveAttribute] !== undefined ? 'private' : 'global';
    this._hass.callService('ha_clipboards', 'reuse_history', { index: realIndex, scope });
  }

  _deleteSelectedHistory() {
    const t = (key) => getTranslation(this._hass, key);
    if (this._selectedHistoryIndices.size === 0) return;
    if (!confirm(t('confirm_delete_selected'))) return;
    const scope = this._userAttributes[this._userActiveAttribute] !== undefined ? 'private' : 'global';
    this._hass.callService('ha_clipboards', 'delete_history', {
      indices: Array.from(this._selectedHistoryIndices).sort((a, b) => b - a),
      scope
    });
    this._selectedHistoryIndices.clear();
  }

  _clearAllHistory() {
    const t = (key) => getTranslation(this._hass, key);
    if (!confirm(t('confirm_clear_history'))) return;
    const scope = this._userAttributes[this._userActiveAttribute] !== undefined ? 'private' : 'global';
    this._hass.callService('ha_clipboards', 'clear_history', { scope });
    this._selectedHistoryIndices.clear();
  }

  render() {
    if (!this._hass) return;
    const state = this._hass.states[this._entityId];
    if (!state && !this._userDataLoaded) {
      this.innerHTML = '<div style="padding:16px;">Loading...</div>';
      return;
    }

    const t = (key, params) => {
      let result = getTranslation(this._hass, key);
      if (params) {
        Object.entries(params).forEach(([k, v]) => {
          result = result.replace(new RegExp(`\\{${k}\\}`, 'g'), v);
        });
      }
      return result;
    };

    const mergedAttributes = { ...this._allAttributes, ...this._userAttributes };
    const attributeNames = Object.keys(mergedAttributes).sort();
    const activeName = this._userActiveAttribute || this._activeAttribute;

    // Build attribute list items
    const attributeItems = attributeNames.map(name => {
      const isActive = name === activeName;
      const isPrivate = this._userAttributes[name] !== undefined;
      const meta = this._attributeMeta[name] || this._userMeta[name] || {};
      const scopeLabel = isPrivate ? t('scope_private') : t('scope_global');
      return `
        <div class="attribute-item ${isActive ? 'active' : ''}" data-name="${name}" data-scope="${isPrivate ? 'private' : 'global'}">
          <span class="attribute-name">${name}</span>
          <span class="attribute-scope">${scopeLabel}</span>
          <ha-icon-button
            class="delete-attr"
            data-name="${name}"
            data-scope="${isPrivate ? 'private' : 'global'}"
            .label="${t('delete_attribute')}"
            .path=${`M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z`}
          ></ha-icon-button>
        </div>
      `;
    }).join('');

    // Build dropdown options
    const dropdownOptions = attributeNames.map(name => {
      const isPrivate = this._userAttributes[name] !== undefined;
      const scopeLabel = isPrivate ? ' 🔒' : ' 🌐';
      return `<option value="${name}">${name}${scopeLabel}</option>`;
    }).join('');

    // History
    const filteredHistory = this._getFilteredHistory();
    const historyItems = filteredHistory.map((entry, displayIndex) => {
      const realIndex = this._history.indexOf(entry);
      const text = entry.text || '';
      const created = entry.created ? new Date(entry.created).toLocaleString() : '';
      const usedCount = (entry.used || []).length;
      const lastUsed = usedCount > 0 ? new Date(entry.used[usedCount - 1]).toLocaleString() : '';
      const preview = text.substring(0, 200);
      const isSelected = this._selectedHistoryIndices.has(realIndex);
      return `
        <div class="history-item ${isSelected ? 'selected' : ''}" data-real-index="${realIndex}">
          <input type="checkbox" class="history-item-checkbox" data-real-index="${realIndex}" ${isSelected ? 'checked' : ''} />
          <div class="history-item-text" data-real-index="${realIndex}" title="${text.replace(/"/g, '&quot;')}">${preview}</div>
          <div class="history-item-meta">
            ${created}
            ${usedCount > 0 ? `<br>${t('reuse')} ${usedCount}x` : ''}
            ${lastUsed ? `<br>${t('last_used')}: ${lastUsed}` : ''}
          </div>
          <ha-icon-button
            class="reuse-btn"
            data-real-index="${realIndex}"
            .label="${t('reuse')}"
            .path=${`M14 2H6c-1.1 0-1.99.9-1.99 2L4 20c0 1.1.89 2 1.99 2H18c1.1 0 2-.9 2-2V8l-6-6zm2 16H8v-2h8v2zm0-4H8v-2h8v2zm-3-5V3.5L18.5 9H13z`}
          ></ha-icon-button>
        </div>
      `;
    }).join('');

    const selectAllChecked = filteredHistory.length > 0 && filteredHistory.every((_, i) => this._selectedHistoryIndices.has(this._history.indexOf(filteredHistory[i])));
    const selectAllIndeterminate = filteredHistory.length > 0 && filteredHistory.some((_, i) => this._selectedHistoryIndices.has(this._history.indexOf(filteredHistory[i]))) && !selectAllChecked;

    this.innerHTML = `
      <style>
        :host { display: block; font-family: var(--ha-font-family, inherit); }
        .card { padding: 16px; }
        .header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; }
        .header h3 { margin: 0; font-size: 18px; }
        .toolbar { display: flex; gap: 8px; margin-bottom: 12px; flex-wrap: wrap; }
        .toolbar button, .toolbar ha-icon-button { height: 40px; }
        .dropdown-wrapper { flex: 1; min-width: 200px; }
        #attribute-select { width: 100%; padding: 10px 12px; border: 1px solid var(--divider-color); border-radius: 4px; font-size: 16px; background: var(--ha-card-background); color: var(--primary-text-color); }
        .attribute-list { max-height: 200px; overflow-y: auto; border: 1px solid var(--divider-color); border-radius: 4px; margin-bottom: 12px; background: var(--ha-card-background); }
        .attribute-item { display: flex; align-items: center; padding: 8px 12px; gap: 8px; border-bottom: 1px solid var(--divider-color); cursor: pointer; transition: background 0.15s; }
        .attribute-item:last-child { border-bottom: none; }
        .attribute-item:hover { background: var(--secondary-background-color); }
        .attribute-item.active { background: var(--primary-color); color: var(--text-primary-color); }
        .attribute-item.active .attribute-scope { opacity: 0.8; }
        .attribute-name { flex: 1; font-size: 14px; }
        .attribute-scope { font-size: 11px; padding: 2px 6px; border-radius: 10px; background: var(--secondary-background-color); color: var(--secondary-text-color); }
        .attribute-item.active .attribute-scope { background: rgba(255,255,255,0.2); color: var(--text-primary-color); }
        .delete-attr { opacity: 0; transition: opacity 0.15s; }
        .attribute-item:hover .delete-attr { opacity: 1; }
        .textarea-wrapper { position: relative; margin-bottom: 12px; }
        #clipboard-text { width: 100%; min-height: 120px; padding: 12px; border: 1px solid var(--divider-color); border-radius: 4px; font-family: monospace; font-size: 14px; line-height: 1.5; resize: vertical; box-sizing: border-box; background: var(--ha-card-background); color: var(--primary-text-color); }
        #clipboard-text:focus { outline: none; border-color: var(--primary-color); box-shadow: 0 0 0 2px var(--primary-color-20); }
        .actions { display: flex; gap: 8px; margin-bottom: 16px; flex-wrap: wrap; }
        .actions button { padding: 10px 16px; border: none; border-radius: 4px; font-size: 14px; cursor: pointer; transition: background 0.15s; }
        .btn-primary { background: var(--primary-color); color: var(--text-primary-color); }
        .btn-primary:hover { filter: brightness(1.1); }
        .btn-secondary { background: var(--secondary-background-color); color: var(--primary-text-color); border: 1px solid var(--divider-color); }
        .btn-secondary:hover { background: var(--tertiary-background-color); }
        .btn-danger { background: var(--error-color); color: var(--text-primary-color); }
        .history-header { display: flex; justify-content: space-between; align-items: center; margin: 16px 0 8px; }
        .history-header h4 { margin: 0; font-size: 16px; }
        .history-search { flex: 1; max-width: 300px; margin-left: 16px; padding: 8px 12px; border: 1px solid var(--divider-color); border-radius: 4px; font-size: 14px; background: var(--ha-card-background); color: var(--primary-text-color); }
        .history-toolbar { display: flex; gap: 8px; margin-bottom: 8px; flex-wrap: wrap; }
        .history-list { max-height: 300px; overflow-y: auto; border: 1px solid var(--divider-color); border-radius: 4px; background: var(--ha-card-background); }
        .history-item { display: flex; align-items: flex-start; padding: 10px 12px; gap: 8px; border-bottom: 1px solid var(--divider-color); }
        .history-item:last-child { border-bottom: none; }
        .history-item.selected { background: var(--primary-color-10); }
        .history-item-checkbox { margin-top: 4px; }
        .history-item-text { flex: 1; font-family: monospace; font-size: 13px; white-space: pre-wrap; word-break: break-word; cursor: pointer; }
        .history-item-meta { font-size: 11px; color: var(--secondary-text-color); min-width: 140px; }
        .reuse-btn { opacity: 0.5; transition: opacity 0.15s; }
        .history-item:hover .reuse-btn { opacity: 1; }
        .history-empty { padding: 24px; text-align: center; color: var(--secondary-text-color); }
      </style>
      <div class="card">
        <div class="header">
          <h3>${t('title')}</h3>
          <ha-icon-button
            @click="${this._toggleHistory}"
            .label="${this._showHistory ? t('hide_history') : t('show_history')}"
            .path=${`M12 8l-6 6 1.41 1.41L12 10.83l4.59 4.58L18 14z`}
          ></ha-icon-button>
        </div>

        <div class="toolbar">
          <div class="dropdown-wrapper">
            <select id="attribute-select" @change="${(e) => this._setActiveAttribute(e.target.value, this._userAttributes[e.target.value] !== undefined ? 'private' : 'global')}">
              ${dropdownOptions}
            </select>
          </div>
          <ha-icon-button
            @click="${this._createNewAttribute}"
            .label="${t('new_attribute')}"
            .path=${`M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z`}
          ></ha-icon-button>
        </div>

        <div class="attribute-list">
          ${attributeItems || `<div style="padding:16px;text-align:center;color:var(--secondary-text-color);">${t('no_attributes')}</div>`}
        </div>

        <div class="textarea-wrapper">
          <textarea id="clipboard-text"
            @input="${this._handleTextareaInput}"
            @blur="${this._handleTextareaBlur}"
            placeholder="${t('placeholder')}"></textarea>
        </div>

        <div class="actions">
          <button class="btn-primary" @click="${this._saveText}">${t('save')}</button>
          <button class="btn-secondary" @click="${this._pasteFromSystem}">${t('paste_from_system')}</button>
          <button class="btn-secondary" @click="${this._copyToSystem}">${t('copy_to_system')}</button>
        </div>

        ${this._showHistory ? `
        <div class="history-header">
          <h4>${t('history')}</h4>
          <input type="text" id="history-search" class="history-search" placeholder="${t('search_history')}" @input="${this._filterHistory}" value="${this._historyFilter || ''}" />
          ${this._historyFilter ? `<button class="btn-secondary" @click="${this._clearHistoryFilter}" style="padding:8px 12px;font-size:12px;">${t('clear_filter')}</button>` : ''}
        </div>
        <div class="history-toolbar">
          <label style="display:flex;align-items:center;gap:6px;font-size:13px;cursor:pointer;">
            <input type="checkbox" id="history-select-all" @change="${this._toggleSelectAll}" ${selectAllChecked ? 'checked' : ''} />
            ${t('select_all')}
          </label>
          <button class="btn-secondary" @click="${this._deleteSelectedHistory}" style="padding:8px 12px;font-size:12px;" ${this._selectedHistoryIndices.size === 0 ? 'disabled' : ''}>${t('delete_selected')}</button>
          <button class="btn-danger" @click="${this._clearAllHistory}" style="padding:8px 12px;font-size:12px;">${t('clear_all_history')}</button>
        </div>
        <div class="history-list">
          ${historyItems || `<div class="history-empty">${t('no_history')}</div>`}
        </div>
        ` : ''}
      </div>
    `;

    // Attach event listeners after render
    this.shadowRoot?.querySelectorAll('.attribute-item').forEach(item => {
      item.addEventListener('click', (e) => {
        if (e.target.closest('.delete-attr')) return;
        const name = item.dataset.name;
        const scope = item.dataset.scope;
        this._setActiveAttribute(name, scope);
      });
    });

    this.shadowRoot?.querySelectorAll('.delete-attr').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const name = btn.dataset.name;
        const scope = btn.dataset.scope;
        this._deleteAttribute(name, scope);
      });
    });

    this.shadowRoot?.querySelectorAll('.history-item-checkbox').forEach(cb => {
      cb.addEventListener('change', (e) => {
        const realIndex = parseInt(e.target.dataset.realIndex, 10);
        this._toggleHistoryItem(realIndex);
      });
    });

    this.shadowRoot?.querySelectorAll('.history-item-text').forEach(text => {
      text.addEventListener('click', (e) => {
        const realIndex = parseInt(e.target.dataset.realIndex, 10);
        this._toggleHistoryItem(realIndex);
      });
    });

    this.shadowRoot?.querySelectorAll('.reuse-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const realIndex = parseInt(btn.dataset.realIndex, 10);
        this._reuseHistoryEntry(realIndex);
      });
    });
  }
}

// Translation system
const TRANSLATIONS = {
  it: {
    title: "Appunti HA",
    new_attribute: "Nuova clipboard",
    attribute_placeholder: "Nome clipboard",
    create_attribute: "Crea nuova clipboard",
    scope_global: "Globale (visibile a tutti gli utenti)",
    scope_private: "Privato (solo per te)",
    cancel: "Annulla",
    create: "Crea",
    save: "Salva",
    paste_from_system: "Incolla da sistema",
    copy_to_system: "Copia in sistema",
    placeholder: "Scrivi o incolla il testo...",
    delete_attribute: "Elimina clipboard",
    confirm_delete_attribute: "Eliminare la clipboard \"{name}\"?",
    history: "Cronologia",
    show_history: "Mostra cronologia",
    hide_history: "Nascondi cronologia",
    search_history: "Cerca nella cronologia...",
    clear_filter: "Pulisci filtro",
    no_history: "Nessuna voce in cronologia",
    no_attributes: "Nessuna clipboard. Clicca \"Nuova clipboard\" per iniziare.",
    select_all: "Seleziona tutti",
    delete_selected: "Elimina selezionati",
    confirm_delete_selected: "Eliminare le voci selezionate?",
    clear_all_history: "Svuota cronologia",
    confirm_clear_history: "Eliminare tutta la cronologia?",
    reuse: "Riutilizzato",
    last_used: "Ultimo uso",
    clipboard_requires_https: "Gli appunti di sistema richiedono HTTPS. Accedi via https:// o localhost.",
    clipboard_paste_failed: "Impossibile incollare dagli appunti di sistema. Controlla i permessi del browser.",
    clipboard_copy_failed: "Impossibile copiare negli appunti di sistema. Controlla i permessi del browser."
  },
  en: {
    title: "HA Clipboards",
    new_attribute: "New clipboard",
    attribute_placeholder: "Clipboard name",
    create_attribute: "Create new clipboard",
    scope_global: "Global (visible to all users)",
    scope_private: "Private (only for you)",
    cancel: "Cancel",
    create: "Create",
    save: "Save",
    paste_from_system: "Paste from system",
    copy_to_system: "Copy to system",
    placeholder: "Type or paste text...",
    delete_attribute: "Delete clipboard",
    confirm_delete_attribute: "Delete clipboard \"{name}\"?",
    history: "History",
    show_history: "Show history",
    hide_history: "Hide history",
    search_history: "Search history...",
    clear_filter: "Clear filter",
    no_history: "No history entries",
    no_attributes: "No clipboards. Click \"New clipboard\" to start.",
    select_all: "Select all",
    delete_selected: "Delete selected",
    confirm_delete_selected: "Delete selected entries?",
    clear_all_history: "Clear all history",
    confirm_clear_history: "Delete all history?",
    reuse: "Reused",
    last_used: "Last used",
    clipboard_requires_https: "System clipboard requires HTTPS. Access via https:// or localhost.",
    clipboard_paste_failed: "Unable to paste from system clipboard. Check browser permissions.",
    clipboard_copy_failed: "Unable to copy to system clipboard. Check browser permissions."
  }
};

function getTranslation(hass, key) {
  const lang = (hass?.language || 'en').startsWith('it') ? 'it' : 'en';
  return TRANSLATIONS[lang]?.[key] || TRANSLATIONS.en[key] || key;
}

customElements.define('ha-clipboards-card', HaClipboardsCard);

// Editor (minimal)
class HaClipboardsCardEditor extends HTMLElement {
  setConfig(config) {
    this._config = config;
    this.innerHTML = `
      <div style="padding: 16px;">
        <paper-input
          label="Entity"
          .value="${config.entity || 'sensor.ha_clipboards'}"
          @value-changed="${e => this._update(e.target.value)}"
        ></paper-input>
      </div>
    `;
  }
  _update(entity) {
    const event = new Event('config-changed', { bubbles: true, composed: true });
    event.detail = { config: { ...this._config, entity } };
    this.dispatchEvent(event);
  }
}
customElements.define('ha-clipboards-card-editor', HaClipboardsCardEditor);
