// Gemini Tweaks - Content Script

(function () {
  // We only run this script in the top-level main application page
  if (window.self !== window.top) {
    return;
  }

  console.log("[Gemini Tweaks] Running in main chat application mode...");

  let usageData = null;
  let isPillVisible = false;
  let stopControl = null;
  let cachedSidebarElement = null;

  let reading = false;
  let lastUpdated = null;
  let failure = '';
  const isUsagePage = () => /\/usage\/?$/.test(location.pathname);

  function usageURL() {
    const prefix = location.pathname.match(/^\/u\/\d+/)?.[0] || '';
    const url = new URL(prefix + '/usage', location.origin);
    const account = new URL(location.href).searchParams.get('authuser');
    if (account !== null) url.searchParams.set('authuser', account);
    return url.href;
  }

  function showUnavailable(message) {
    failure = message;
    setPillLoading(false);
    if (usageData) updateUsageUI();
    else {
      document.getElementById('gt-pill-val').textContent = '暂不可用';
      document.getElementById('gt-current-val').textContent = '未读取';
      document.getElementById('gt-weekly-val').textContent = '未读取';
      document.getElementById('gt-current-reset').textContent = '';
      document.getElementById('gt-weekly-reset').textContent = '';
    }
    document.getElementById('gt-status').textContent =
      usageData ? '上次数据' : message;
  }

  // Match response actions, not audio playback or microphone controls.
  const responseLabels = new Set([
    'stop response', 'stop generating', 'stop generating response', 'stop generation', 'stop generating content',
    '停止生成', '停止回答', '停止回复', '停止回覆', '停止回应', '停止回應',
    '停止生成回答', '停止生成回复', '停止生成回覆', '停止生成内容', '停止生成內容'
  ]);
  const stopSelector = [
    ...Array.from(responseLabels, label => 'button[aria-label="' + label + '" i]'),
    'button.send-button[aria-label="Stop" i]', 'button.send-button[aria-label="停止"]',
    'button.send-button:not([aria-label]) mat-icon[fonticon="stop"]',
    'button.send-button:not([aria-label]) gem-icon[name="stop"]',
    '.generating-indicator'
  ].join(',');
  let pending = true;
  let turnTimer = null;

  function flushPending() {
    if (pending && turnTimer === null && (!document.hidden || isUsagePage()) && isPillVisible) refreshUsageData();
  }

  function refreshUsageData() {
    if (reading || document.querySelector(stopSelector)) return;
    clearTimeout(turnTimer);
    turnTimer = null;
    reading = true;
    pending = false;
    setPillLoading(true);
    document.getElementById('gt-status').textContent = '刷新中…';
    if (!usageData) document.getElementById('gt-pill-val').textContent = '加载中…';

    let frame, observer, debounce;
    const timeout = setTimeout(() => finish(null, '读取超时'), 30000);
    function finish(data, message) {
      clearTimeout(timeout);
      clearTimeout(debounce);
      observer?.disconnect();
      if (frame) {
        frame.onload = null;
        frame.remove();
      }
      reading = false;
      if (data) {
        failure = '';
        usageData = data;
        lastUpdated = new Date();
        updateUsageUI();
      } else showUnavailable(message);
      flushPending();
    }

    // Observe the rendered usage cards. No polling while the network is stalled.
    function watch(doc) {
      if (!doc?.body) return finish(null, '读取失败');
      function read() {
        debounce = null;
        try {
          const data = GeminiUsageParser.extract(doc);
          if (data) finish(data);
        } catch { finish(null, '读取失败'); }
      }
      observer = new MutationObserver(() => {
        if (debounce == null) debounce = setTimeout(read, 750);
      });
      observer.observe(doc.body, {subtree:true, childList:true, characterData:true});
      read();
    }
    if (isUsagePage()) return watch(document);
    frame = document.createElement('iframe');
    frame.hidden = true;
    frame.id = 'gemini-usage-iframe';
    frame.onload = () => watch(frame.contentDocument);
    frame.src = usageURL();
    document.body.appendChild(frame);
  }

  // Listen for toggle messages from background script (shortcut Alt+U)
  chrome.runtime.onMessage.addListener((message) => {
    if (message.action === "toggle_visibility") {
      toggleVisibility();
    }
  });

  // Create or retrieve the UI elements
  function getOrCreateUI() {
    let container = document.getElementById('gemini-usage-pill-container');
    if (container) return container;

    container = document.createElement('div');
    container.id = 'gemini-usage-pill-container';
    container.className = 'gemini-usage-pill-container gt-loading';

    // Inner Pill HTML
    container.innerHTML = `
      <div class="gemini-usage-pill" id="gt-pill-btn" title="查看用量详情">
        <span class="gt-pill-label">用量：</span>
        <span class="gt-pill-value" id="gt-pill-val">加载中…</span>
        <div class="gt-pill-track">
          <div class="gt-pill-indicator" id="gt-pill-indicator"></div>
        </div>
      </div>
      <button class="gt-eye-toggle-btn gt-hidden" id="gt-eye-toggle" title="Show usage bar (Alt+U)">
        <svg viewBox="0 0 24 24">
          <path d="M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z"/>
        </svg>
      </button>
      <div class="gemini-usage-dropdown" id="gt-dropdown">
        <div class="gt-dropdown-header">
          <h3>Gemini Usage</h3>
          <div class="gt-header-actions">
            <a class="gt-reset-time gt-status-link" id="gt-status" role="status" target="_blank" rel="noopener noreferrer" title="点击打开官方用量页"></a>
            <button class="gt-action-btn" id="gt-refresh-btn" title="Refresh Usage">
              <svg viewBox="0 0 24 24" width="14" height="14">
                <path d="M17.65 6.35C16.2 4.9 14.21 4 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08c-.82 2.33-3.04 4-5.65 4-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/>
              </svg>
            </button>
            <button class="gt-close-btn" id="gt-dropdown-close" title="Hide Pill (Alt+U)">&times;</button>
          </div>
        </div>
        <div class="gt-dropdown-content">
          <!-- Current Usage -->
          <div class="gt-usage-section">
            <div class="gt-section-title-row">
              <span class="gt-section-title">当前用量</span>
              <span class="gt-section-value" id="gt-current-val">读取中…</span>
            </div>
            <div class="gt-dropdown-track">
              <div class="gt-dropdown-indicator" id="gt-current-indicator"></div>
            </div>
            <div class="gt-reset-time" id="gt-current-reset"></div>
          </div>
          
          <!-- Weekly Usage -->
          <div class="gt-usage-section" style="margin-top: 8px;">
            <div class="gt-section-title-row">
              <span class="gt-section-title">每周限额</span>
              <span class="gt-section-value" id="gt-weekly-val">读取中…</span>
            </div>
            <div class="gt-dropdown-track">
              <div class="gt-dropdown-indicator" id="gt-weekly-indicator" style="background-color: var(--gt-accent-weekly);"></div>
            </div>
            <div class="gt-reset-time" id="gt-weekly-reset"></div>
          </div>
        </div>
      </div>
    `;

    container.querySelector('#gt-status').href = usageURL();

    // Event: Toggle dropdown on pill click
    const pillBtn = container.querySelector('#gt-pill-btn');
    pillBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      container.classList.toggle('dropdown-open');
    });

    // Event: Close pill from dropdown close button
    const closeBtn = container.querySelector('#gt-dropdown-close');
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      container.classList.remove('dropdown-open');
      toggleVisibility(false);
    });

    // Event: Click on eye toggle button to show the usage bar
    const eyeBtn = container.querySelector('#gt-eye-toggle');
    eyeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleVisibility(true);
    });

    // Event: Manual refresh button click
    const refreshBtn = container.querySelector('#gt-refresh-btn');
    refreshBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      refreshUsageData();
    });

    // Prevent closing when clicking inside the dropdown
    const dropdown = container.querySelector('#gt-dropdown');
    dropdown.addEventListener('click', (e) => {
      e.stopPropagation();
    });

    return container;
  }

  // Set UI loading state
  function setPillLoading(loading) {
    const container = getOrCreateUI();
    container.classList.toggle('gt-loading', loading);
    container.querySelector('#gt-refresh-btn').classList.toggle('spinning', loading);
  }

  function findSidebarElement() {
    if (cachedSidebarElement && cachedSidebarElement.isConnected) {
      return cachedSidebarElement;
    }

    // Search for the vertical sidebar container on the left side of the screen
    const allElements = document.querySelectorAll('mat-sidenav, mat-drawer, aside, [role=\"navigation\"], [role=\"complementary\"], bard-sidenav, .sidenav');
    const candidates = [];
    const minWidth = 40;
    const maxWidth = Math.min(450, window.innerWidth * 0.5);

    for (const el of allElements) {
      const rect = el.getBoundingClientRect();
      if (rect.left <= 15 && 
          rect.height >= window.innerHeight * 0.7 && 
          rect.width >= minWidth && rect.width <= maxWidth) {
        candidates.push(el);
      }
    }

    if (candidates.length > 0) {
      // Find the outermost matching container (the element not contained in any other candidate)
      const outermost = candidates.find(c => !candidates.some(other => other !== c && other.contains(c)));
      if (outermost) {
        cachedSidebarElement = outermost;
        return outermost;
      }
    }
    
    return null;
  }

  // Adjust pill position based on sidebar visibility and width
  function adjustPillPosition() {
    const container = document.getElementById('gemini-usage-pill-container');
    if (!container) return;

    const sidebar = findSidebarElement();
    let sidebarRight = 0;
    
    if (sidebar) {
      const rect = sidebar.getBoundingClientRect();
      // A sidebar is considered open/visible if it has a width > 100px,
      // its right edge is > 100px, its left edge is near the left edge (< 50px),
      // and it doesn't span the entire width of the viewport (less than 450px).
      if (rect.width > 100 && rect.width < 450 && rect.right > 100 && rect.left < 50) {
        sidebarRight = rect.right;
      }
    }

    const newLeft = sidebarRight > 0 ? `${sidebarRight + 12}px` : '68px';
    if (container.style.left !== newLeft) {
      container.style.left = newLeft;
    }
  }

  // Mount UI in the header or fallback
  function mountUI() {
    const container = getOrCreateUI();

    // Since we use always-fixed positioning, we mount directly to document.body
    if (container.parentElement !== document.body) {
      document.body.appendChild(container);
      if (usageData) updateUsageUI();
      if (failure) showUnavailable(failure);
      if (reading) setPillLoading(true);
    }

    updateVisibilityDOM();
    adjustPillPosition();
  }

  // Update UI elements with scraped data
  function applyUsageColor(el, pct) {
    if (!el) return;
    if (pct === null || pct === undefined) {
      el.style.backgroundColor = '';
    } else if (pct < 50) {
      el.style.backgroundColor = 'var(--gt-accent-low)';
    } else if (pct < 80) {
      el.style.backgroundColor = 'var(--gt-accent-medium)';
    } else {
      el.style.backgroundColor = 'var(--gt-accent-high)';
    }
  }

  function updateUsageUI() {
    if (!usageData) return;
    setPillLoading(false);

    const statusEl = document.getElementById('gt-status');
    if (statusEl) statusEl.href = usageURL();

    const valText = document.getElementById('gt-pill-val');
    const indicator = document.getElementById('gt-pill-indicator');
    const curVal = document.getElementById('gt-current-val');
    const curIndicator = document.getElementById('gt-current-indicator');
    const curReset = document.getElementById('gt-current-reset');
    
    const wkVal = document.getElementById('gt-weekly-val');
    const wkIndicator = document.getElementById('gt-weekly-indicator');
    const wkReset = document.getElementById('gt-weekly-reset');

    if (valText) valText.textContent = usageData.currentPercent === null ? '未读取' : `${usageData.currentPercent ?? 0}%`;
    if (statusEl) statusEl.textContent = failure ? '上次数据' : lastUpdated.toLocaleTimeString();
    if (indicator) {
      indicator.style.width = `${usageData.currentPercent ?? 0}%`;
      applyUsageColor(indicator, usageData.currentPercent);
    }

    // Update dropdown details
    if (curVal) curVal.textContent = usageData.currentPercent === null ? '未提供' : `已使用 ${usageData.currentPercent}%`;
    if (curIndicator) {
      curIndicator.style.width = `${usageData.currentPercent ?? 0}%`;
      applyUsageColor(curIndicator, usageData.currentPercent);
    }
    function resetLabel(raw) {
      const value = GeminiUsageParser.formatCountdown?.(raw);
      return /^(?:即将重置|(?:\d{1,4}d(?: \d{1,2}h)?|\d{1,2}h \d{1,2}m|\d{1,2}m) 后重置)$/.test(value)
        ? value : '重置时间暂不可用';
    }
    if (curReset) curReset.textContent = resetLabel(usageData.currentReset);

    if (wkVal) wkVal.textContent = usageData.weeklyPercent === null ? '未提供' : `已使用 ${usageData.weeklyPercent}%`;
    if (wkIndicator) wkIndicator.style.width = `${usageData.weeklyPercent ?? 0}%`;
    if (wkReset) wkReset.textContent = resetLabel(usageData.weeklyReset);
  }

  // Toggle the visible state
  function toggleVisibility(forceState) {
    isPillVisible = forceState !== undefined ? forceState : !isPillVisible;
    chrome.storage.local.set({ usageBarVisible: isPillVisible });
    flushPending();
    updateVisibilityDOM();
  }

  // Sync visibility state with the DOM
  function updateVisibilityDOM() {
    const container = document.getElementById('gemini-usage-pill-container');
    if (!container) return;

    const pill = container.querySelector('#gt-pill-btn');
    const eyeBtn = container.querySelector('#gt-eye-toggle');

    pill.classList.toggle('gt-hidden', !isPillVisible);
    eyeBtn.classList.toggle('gt-hidden', isPillVisible);
    if (!isPillVisible) container.classList.remove('dropdown-open');
  }

  function hasStop(node) {
    return node.matches?.(stopSelector) || node.querySelector?.(stopSelector);
  }

  // Watch class changes only on the active indicator, never on the whole page.
  const indicatorObserver = new MutationObserver(observeTurn);
  function trackStopControl() {
    indicatorObserver.disconnect();
    stopControl = document.querySelector(stopSelector);
    if (stopControl?.classList.contains('generating-indicator')) {
      indicatorObserver.observe(stopControl, {attributes:true, attributeFilter:['class']});
    }
  }

  // Keep the active control so streaming text never triggers a full DOM scan.
  function observeTurn(records) {
    if (stopControl?.isConnected && stopControl.matches(stopSelector)) return;
    if (!stopControl) {
      const seen = records.some(r => r.type === 'attributes'
        ? r.target.matches(stopSelector) ||
          (r.attributeName === 'aria-label' && r.target.matches('button') && responseLabels.has(r.oldValue?.toLowerCase()))
        : Array.prototype.some.call(r.addedNodes, hasStop));
      if (!seen) return;
    }
    trackStopControl();
    clearTimeout(turnTimer);
    turnTimer = null;
    if (stopControl) return;
    pending = true;
    turnTimer = setTimeout(() => {
      turnTimer = null;
      flushPending();
    }, 250);
  }

  function init() {
    mountUI();
    // The host can remove the bar. Never retain a detached bar in this listener.
    document.addEventListener('click', () => {
      document.getElementById('gemini-usage-pill-container')?.classList.remove('dropdown-open');
    });
    window.addEventListener('resize', adjustPillPosition);
    const tick = () => {
      if (!document.hidden && usageData && !reading) updateUsageUI();
    };
    setInterval(tick, 60000);
    trackStopControl();
    chrome.storage.local.get({ usageBarVisible: true }, result => {
      isPillVisible = result.usageBarVisible;
      updateVisibilityDOM();
      flushPending();
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) { tick(); flushPending(); }
    });

    let checkTimer = null;
    const bodyObserver = new MutationObserver(records => {
      if (records.every(r => r.target.closest?.('#gemini-usage-pill-container'))) return;
      if (!isUsagePage()) observeTurn(records);
      if (stopControl || checkTimer !== null ||
          !records.some(r => r.type === 'childList' || r.attributeName === 'aria-expanded')) return;
      checkTimer = setTimeout(() => {
        checkTimer = null;
        if (!document.getElementById('gemini-usage-pill-container')) mountUI();
        if (isUsagePage()) return;
        if (!stopControl) adjustPillPosition();
      }, 250);
    });
    bodyObserver.observe(document.body, {
      childList:true, subtree:true, attributes:true,
      attributeOldValue:true, attributeFilter:['aria-expanded', 'aria-label', 'fonticon', 'name']
    });
  }


  // Run initialization when DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();

