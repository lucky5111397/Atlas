import {
  ATLAS_STUDIO_URL,
  ATLAS_TERMINAL_URL,
  SESSION_TOKEN_KEY,
  fetchAtlasSnapshot
} from './atlasClient.js';

const els = {
  statusBadge: document.getElementById('status-badge'),
  statusBadgeText: document.getElementById('status-badge-text'),
  refreshBtn: document.getElementById('refresh-btn'),

  viewLoading: document.getElementById('view-loading'),
  viewConnect: document.getElementById('view-connect'),
  viewOffline: document.getElementById('view-offline'),
  viewConnected: document.getElementById('view-connected'),

  connectAlert: document.getElementById('connect-alert'),
  connectNotice: document.getElementById('connect-notice'),
  connectHeading: document.getElementById('connect-heading'),
  studioLink: document.getElementById('studio-link'),
  connectForm: document.getElementById('connect-form'),
  tokenInput: document.getElementById('token-input'),
  toggleTokenBtn: document.getElementById('toggle-token-btn'),
  tokenError: document.getElementById('token-error'),
  connectSubmitBtn: document.getElementById('connect-submit-btn'),

  offlineHeading: document.getElementById('offline-heading'),
  offlineDetail: document.getElementById('offline-detail'),
  retryBtn: document.getElementById('retry-btn'),

  lastUpdated: document.getElementById('last-updated'),
  tabStrategies: document.getElementById('tab-strategies'),
  tabOrders: document.getElementById('tab-orders'),
  strategiesCount: document.getElementById('strategies-count'),
  ordersCount: document.getElementById('orders-count'),
  panelStrategies: document.getElementById('panel-strategies'),
  panelOrders: document.getElementById('panel-orders'),
  strategiesEmpty: document.getElementById('strategies-empty'),
  strategiesList: document.getElementById('strategies-list'),
  ordersEmpty: document.getElementById('orders-empty'),
  ordersList: document.getElementById('orders-list'),

  openTerminalBtn: document.getElementById('open-terminal-btn'),
  disconnectBtn: document.getElementById('disconnect-btn'),
  liveAnnouncer: document.getElementById('live-announcer')
};

const tabs = [els.tabStrategies, els.tabOrders];
const panels = [els.panelStrategies, els.panelOrders];

let activeToken = '';
let activeController = null;
let requestCounter = 0;

function announce(message) {
  if (!els.liveAnnouncer) return;
  els.liveAnnouncer.textContent = '';
  requestAnimationFrame(() => {
    els.liveAnnouncer.textContent = message;
  });
}

function setStatusBadge(variant, text) {
  els.statusBadge.className = `status-pill status-pill--${variant}`;
  els.statusBadgeText.textContent = text;
}

function showView(target) {
  const views = [els.viewLoading, els.viewConnect, els.viewOffline, els.viewConnected];
  for (const view of views) {
    view.hidden = view !== target;
  }
}

function setTokenError(message) {
  if (!message) {
    els.tokenError.textContent = '';
    els.tokenError.hidden = true;
    els.tokenInput.removeAttribute('aria-invalid');
    return;
  }
  els.tokenError.textContent = message;
  els.tokenError.hidden = false;
  els.tokenInput.setAttribute('aria-invalid', 'true');
}

function setConnectBanners({ alert = '', notice = '' } = {}) {
  els.connectAlert.textContent = alert;
  els.connectAlert.hidden = !alert;
  els.connectNotice.textContent = notice;
  els.connectNotice.hidden = !notice;
}

function setBusyConnect(isBusy) {
  els.connectSubmitBtn.disabled = isBusy;
  els.connectSubmitBtn.textContent = isBusy ? 'Validating…' : 'Connect Atlas';
}

function setBusyRetry(isBusy) {
  els.retryBtn.disabled = isBusy;
  els.retryBtn.textContent = isBusy ? 'Retrying…' : 'Retry';
}

function setBusyRefresh(isBusy) {
  els.refreshBtn.disabled = isBusy;
  els.refreshBtn.classList.toggle('is-spinning', isBusy);
}

function formatUpdatedTime(date = new Date()) {
  try {
    return `Updated ${date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  } catch {
    return '';
  }
}

async function readSessionToken() {
  if (!globalThis.chrome?.storage?.session) return '';
  const data = await chrome.storage.session.get(SESSION_TOKEN_KEY);
  const raw = data?.[SESSION_TOKEN_KEY];
  return typeof raw === 'string' ? raw.trim() : '';
}

async function saveSessionToken(token) {
  if (!globalThis.chrome?.storage?.session) return;
  await chrome.storage.session.set({ [SESSION_TOKEN_KEY]: token });
}

async function clearSessionToken() {
  if (!globalThis.chrome?.storage?.session) return;
  await chrome.storage.session.remove(SESSION_TOKEN_KEY);
}

function openExternalUrl(url) {
  if (globalThis.chrome?.tabs?.create) {
    chrome.tabs.create({ url });
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

function createMetaCell(labelText, valueNodeOrText, alignRight = false) {
  const cell = document.createElement('div');
  cell.className = alignRight ? 'meta-cell meta-cell--right' : 'meta-cell';

  const label = document.createElement('span');
  label.className = 'meta-label';
  label.textContent = labelText;

  cell.appendChild(label);

  if (typeof valueNodeOrText === 'string') {
    const val = document.createElement('span');
    val.className = 'meta-value';
    val.textContent = valueNodeOrText;
    cell.appendChild(val);
  } else {
    cell.appendChild(valueNodeOrText);
  }

  return cell;
}

function renderStrategies(strategies) {
  els.strategiesCount.textContent = String(strategies.length);
  els.strategiesList.replaceChildren();

  if (strategies.length === 0) {
    els.strategiesEmpty.hidden = false;
    els.strategiesList.hidden = true;
    return;
  }

  els.strategiesEmpty.hidden = true;
  els.strategiesList.hidden = false;

  const fragment = document.createDocumentFragment();
  for (const strategy of strategies) {
    const li = document.createElement('li');
    li.className = 'record-card';

    const top = document.createElement('div');
    top.className = 'record-top';

    const title = document.createElement('span');
    title.className = 'record-title';
    title.textContent = strategy.name;

    const statusBadge = document.createElement('span');
    statusBadge.className = `badge ${strategy.isActive ? 'badge--active' : 'badge--paused'}`;
    statusBadge.textContent = strategy.statusLabel;

    top.append(title, statusBadge);

    const meta = document.createElement('div');
    meta.className = 'record-meta';

    const pairVal = document.createElement('span');
    pairVal.className = 'meta-value num-val';
    pairVal.textContent = strategy.pair;

    const triggerVal = document.createElement('span');
    triggerVal.className = 'meta-value meta-value--trigger';
    if (strategy.trigger.direction && strategy.trigger.priceText) {
      const dirSpan = document.createElement('span');
      dirSpan.className = 'trigger-dir';
      dirSpan.textContent = strategy.trigger.direction;

      const priceSpan = document.createElement('span');
      priceSpan.className = 'num-val';
      priceSpan.textContent = strategy.trigger.priceText;

      triggerVal.append(dirSpan, priceSpan);
    } else {
      triggerVal.textContent = strategy.trigger.text;
    }

    meta.append(
      createMetaCell('Pair', pairVal, false),
      createMetaCell('Trigger', triggerVal, true)
    );

    li.append(top, meta);
    fragment.appendChild(li);
  }

  els.strategiesList.appendChild(fragment);
}

function renderOrders(orders) {
  els.ordersCount.textContent = String(orders.length);
  els.ordersList.replaceChildren();

  if (orders.length === 0) {
    els.ordersEmpty.hidden = false;
    els.ordersList.hidden = true;
    return;
  }

  els.ordersEmpty.hidden = true;
  els.ordersList.hidden = false;

  const fragment = document.createDocumentFragment();
  for (const order of orders) {
    const li = document.createElement('li');
    li.className = 'record-card';

    const top = document.createElement('div');
    top.className = 'record-top';

    const titleGroup = document.createElement('div');
    titleGroup.className = 'record-title-group';

    const sideBadge = document.createElement('span');
    sideBadge.className = `badge badge--${order.sideClass}`;
    sideBadge.textContent = order.side;
    titleGroup.appendChild(sideBadge);

    if (order.symbol) {
      const symbolSpan = document.createElement('span');
      symbolSpan.className = 'record-title num-val';
      symbolSpan.textContent = order.symbol;
      titleGroup.appendChild(symbolSpan);
    }

    const statusBadge = document.createElement('span');
    statusBadge.className = 'badge badge--status';
    statusBadge.textContent = order.statusLabel;

    top.append(titleGroup, statusBadge);

    const meta = document.createElement('div');
    meta.className = 'record-meta';

    const qtyVal = document.createElement('span');
    qtyVal.className = 'meta-value num-val';
    qtyVal.textContent = order.quantityText;
    meta.appendChild(createMetaCell('Quantity', qtyVal, false));

    if (order.hasPrice) {
      const priceVal = document.createElement('span');
      priceVal.className = 'meta-value num-val';
      priceVal.textContent = order.priceText;
      meta.appendChild(createMetaCell('Price', priceVal, true));
    } else if (order.type === 'MARKET') {
      const typeVal = document.createElement('span');
      typeVal.className = 'meta-value';
      typeVal.textContent = 'Market';
      meta.appendChild(createMetaCell('Execution', typeVal, true));
    }

    li.append(top, meta);
    fragment.appendChild(li);
  }

  els.ordersList.appendChild(fragment);
}

function selectTab(selectedTab, { focusTab = false } = {}) {
  const selectedIndex = tabs.indexOf(selectedTab);
  if (selectedIndex === -1) return;

  tabs.forEach((tab, index) => {
    const isSelected = index === selectedIndex;
    tab.setAttribute('aria-selected', String(isSelected));
    tab.tabIndex = isSelected ? 0 : -1;
    panels[index].hidden = !isSelected;
  });

  if (focusTab) {
    selectedTab.focus();
  }
}

function enterConnectView({ alert = '', notice = '', statusVariant = 'neutral', statusText = 'Not connected', focusInput = false } = {}) {
  activeToken = '';
  els.refreshBtn.hidden = true;
  els.disconnectBtn.hidden = true;
  setStatusBadge(statusVariant, statusText);
  setConnectBanners({ alert, notice });
  setTokenError('');
  showView(els.viewConnect);
  if (focusInput) {
    els.tokenInput.focus();
  }
}

function enterOfflineView(detailMessage) {
  els.refreshBtn.hidden = true;
  els.disconnectBtn.hidden = false;
  setStatusBadge('offline', 'Offline');
  els.offlineDetail.textContent =
    detailMessage ||
    'Unable to reach http://127.0.0.1:3001. Your session token is preserved.';
  showView(els.viewOffline);
}

function enterConnectedView(snapshot) {
  els.refreshBtn.hidden = false;
  els.disconnectBtn.hidden = false;
  setStatusBadge('connected', 'Connected');
  renderStrategies(snapshot.strategies);
  renderOrders(snapshot.orders);
  els.lastUpdated.textContent = formatUpdatedTime(new Date());
  showView(els.viewConnected);
}

async function loadExistingSession({ fromRetry = false, fromRefresh = false } = {}) {
  if (!activeToken) {
    enterConnectView();
    return;
  }

  if (activeController) {
    activeController.abort();
  }
  const controller = new AbortController();
  activeController = controller;
  const currentReq = ++requestCounter;

  if (fromRetry) {
    setBusyRetry(true);
  } else if (fromRefresh) {
    setBusyRefresh(true);
  } else {
    setStatusBadge('neutral', 'Connecting');
    showView(els.viewLoading);
  }

  const result = await fetchAtlasSnapshot(activeToken, { signal: controller.signal });

  if (currentReq !== requestCounter || result.kind === 'aborted') {
    return;
  }

  setBusyRetry(false);
  setBusyRefresh(false);

  if (result.ok) {
    enterConnectedView(result);
    if (fromRetry || fromRefresh) {
      announce('Atlas data refreshed.');
    }
    return;
  }

  if (result.kind === 'unauthorized') {
    await clearSessionToken();
    enterConnectView({
      alert: 'Your session token expired or was revoked. Generate a new read-only token in Strategy Studio and reconnect.',
      statusVariant: 'error',
      statusText: 'Reconnect',
      focusInput: true
    });
    return;
  }

  if (result.kind === 'forbidden') {
    await clearSessionToken();
    enterConnectView({
      alert: 'This token lacks read permissions for strategies and open orders. Generate a new token and reconnect.',
      statusVariant: 'error',
      statusText: 'Reconnect',
      focusInput: true
    });
    return;
  }

  if (result.kind === 'offline') {
    enterOfflineView('Unable to reach http://127.0.0.1:3001. Your session token is preserved.');
    return;
  }

  // Server 5xx or unexpected response: preserve stored session token and let user retry
  enterOfflineView(result.message || 'Atlas backend returned an error. Your session token is preserved.');
}

async function handleConnectSubmit(event) {
  event.preventDefault();
  setConnectBanners();

  const candidate = els.tokenInput.value.trim();
  if (!candidate) {
    setTokenError('Enter a read-only token from Strategy Studio.');
    els.tokenInput.focus();
    return;
  }

  setTokenError('');
  if (activeController) {
    activeController.abort();
  }
  const controller = new AbortController();
  activeController = controller;
  const currentReq = ++requestCounter;

  setBusyConnect(true);
  const result = await fetchAtlasSnapshot(candidate, { signal: controller.signal });
  if (currentReq !== requestCounter || result.kind === 'aborted') {
    return;
  }
  setBusyConnect(false);

  if (result.ok) {
    activeToken = candidate;
    await saveSessionToken(candidate);
    els.tokenInput.value = '';
    els.tokenInput.type = 'password';
    els.toggleTokenBtn.setAttribute('aria-pressed', 'false');
    els.toggleTokenBtn.setAttribute('aria-label', 'Show token');
    enterConnectedView(result);
    announce('Connected to Atlas.');
    return;
  }

  if (result.kind === 'unauthorized') {
    setStatusBadge('error', 'Invalid token');
    setTokenError('Token was rejected (401). Generate a valid read-only token in Strategy Studio and try again.');
    els.tokenInput.focus();
    return;
  }

  if (result.kind === 'forbidden') {
    setStatusBadge('error', 'Invalid token');
    setTokenError('Token does not have read access to strategies and orders.');
    els.tokenInput.focus();
    return;
  }

  if (result.kind === 'offline') {
    setStatusBadge('offline', 'Offline');
    setTokenError('Atlas is offline. Start the local backend at http://127.0.0.1:3001 and retry.');
    return;
  }

  setStatusBadge('error', 'Error');
  setTokenError(result.message || 'Unable to validate token against Atlas backend.');
}

function handleToggleTokenVisibility() {
  const isMasked = els.tokenInput.type === 'password';
  els.tokenInput.type = isMasked ? 'text' : 'password';
  els.toggleTokenBtn.setAttribute('aria-pressed', String(isMasked));
  els.toggleTokenBtn.setAttribute('aria-label', isMasked ? 'Hide token' : 'Show token');
}

async function handleDisconnect() {
  if (activeController) {
    activeController.abort();
    activeController = null;
  }
  requestCounter += 1;
  await clearSessionToken();
  els.tokenInput.value = '';
  enterConnectView({
    notice: 'Disconnected. Session token removed.',
    focusInput: true
  });
  announce('Disconnected from Atlas.');
}

function wireEvents() {
  els.connectForm.addEventListener('submit', (e) => {
    void handleConnectSubmit(e);
  });

  els.tokenInput.addEventListener('input', () => {
    if (!els.tokenError.hidden) {
      setTokenError('');
    }
  });

  els.toggleTokenBtn.addEventListener('click', handleToggleTokenVisibility);

  els.studioLink.addEventListener('click', (e) => {
    if (globalThis.chrome?.tabs?.create) {
      e.preventDefault();
      openExternalUrl(ATLAS_STUDIO_URL);
    }
  });

  els.openTerminalBtn.addEventListener('click', () => {
    openExternalUrl(ATLAS_TERMINAL_URL);
  });

  els.disconnectBtn.addEventListener('click', () => {
    void handleDisconnect();
  });

  els.retryBtn.addEventListener('click', () => {
    void loadExistingSession({ fromRetry: true });
  });

  els.refreshBtn.addEventListener('click', () => {
    void loadExistingSession({ fromRefresh: true });
  });

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => {
      selectTab(tab);
    });

    tab.addEventListener('keydown', (e) => {
      let nextIndex = null;
      if (e.key === 'ArrowRight') {
        nextIndex = (index + 1) % tabs.length;
      } else if (e.key === 'ArrowLeft') {
        nextIndex = (index - 1 + tabs.length) % tabs.length;
      } else if (e.key === 'Home') {
        nextIndex = 0;
      } else if (e.key === 'End') {
        nextIndex = tabs.length - 1;
      }

      if (nextIndex !== null) {
        e.preventDefault();
        selectTab(tabs[nextIndex], { focusTab: true });
      }
    });
  });
}

async function init() {
  wireEvents();
  const storedToken = await readSessionToken();
  if (!storedToken) {
    enterConnectView();
    return;
  }

  activeToken = storedToken;
  await loadExistingSession();
}

document.addEventListener('DOMContentLoaded', () => {
  void init();
});
