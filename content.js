// Gemini Tweaks - Content Script

(function () {
  // We only run this script in the top-level main application page
  if (window.self !== window.top) {
    return;
  }

  console.log("[Gemini Tweaks] Running in main chat application mode...");

  let usageData = null;
  let isPillVisible = true;
  let isGeneratingResponse = false;
  let iframeElement = null;
  let cachedSidebarElement = null;

  // Load visibility settings on startup
  chrome.storage.local.get({ usageBarVisible: true }, (result) => {
    isPillVisible = result.usageBarVisible;
    updateVisibilityDOM();
  });

  // Create the hidden iframe
  function initIframe() {
    if (document.getElementById('gemini-usage-iframe')) return;

    iframeElement = document.createElement('iframe');
    iframeElement.id = 'gemini-usage-iframe';
    iframeElement.setAttribute('aria-hidden', 'true');
    iframeElement.tabIndex = -1;
    iframeElement.style.position = 'absolute';
    iframeElement.style.width = '0';
    iframeElement.style.height = '0';
    iframeElement.style.border = 'none';
    iframeElement.style.visibility = 'hidden';
    iframeElement.style.pointerEvents = 'none';
    document.body.appendChild(iframeElement);
  }

  const extractDataFromDocument = GeminiUsageParser.extract;
  let refreshInFlight = false;
  let lastUpdated = null;
  const isUsagePage = () => /\/usage\/?$/.test(location.pathname);

  function usageURL() {
    const prefix = location.pathname.match(/^\/u\/\d+/)?.[0] || '';
    const url = new URL(prefix + '/usage', location.origin);
    const account = new URL(location.href).searchParams.get('authuser');
    if (account !== null) url.searchParams.set('authuser', account);
    return url.href;
  }

  function showUnavailable(message) {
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
      (usageData ? '上次数据 · ' : '') + message;
  }

  async function refreshUsageData() {
    if (refreshInFlight) return;
    refreshInFlight = true;
    setPillLoading(true);
    document.getElementById('gt-status').textContent = '正在读取官方用量…';
    try {
      let data = isUsagePage() ? extractDataFromDocument(document) : null;
      if (!data && !isUsagePage()) {
        // A rendered document is required; the initial Angular HTML has no quotas.
        initIframe();
        iframeElement.src = usageURL();
      }
      for (let attempt = 0; !data && attempt < 60; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 500));
        let doc;
        try {
          doc = isUsagePage() ? document : iframeElement.contentWindow.document;
        } catch (_) {
          throw new Error('无法读取用量页，请打开官方用量页检查登录状态');
        }
        data = extractDataFromDocument(doc);
      }
      if (!data) throw new Error('读取超时，请打开官方用量页后重试');
      usageData = data;
      lastUpdated = new Date();
      updateUsageUI();
    } catch (error) {
      showUnavailable(error.message);
    } finally {
      refreshInFlight = false;
      setPillLoading(false);
      // Release the full Gemini application loaded for scraping.
      iframeElement?.remove();
      iframeElement = null;
    }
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
        <span class="gt-pill-label">用量:</span>
        <span class="gt-pill-value" id="gt-pill-val">--%</span>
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
              <span class="gt-section-value" id="gt-current-val">--% used</span>
            </div>
            <div class="gt-dropdown-track">
              <div class="gt-dropdown-indicator" id="gt-current-indicator"></div>
            </div>
            <div class="gt-reset-time" id="gt-current-reset">Loading...</div>
          </div>
          
          <!-- Weekly Usage -->
          <div class="gt-usage-section" style="margin-top: 8px;">
            <div class="gt-section-title-row">
              <span class="gt-section-title">每周限额</span>
              <span class="gt-section-value" id="gt-weekly-val">--% used</span>
            </div>
            <div class="gt-dropdown-track">
              <div class="gt-dropdown-indicator" id="gt-weekly-indicator" style="background-color: var(--gt-accent-weekly);"></div>
            </div>
            <div class="gt-reset-time" id="gt-weekly-reset">Loading...</div>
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

    // Close dropdown when clicking anywhere else
    document.addEventListener('click', () => {
      container.classList.remove('dropdown-open');
    });

    return container;
  }

  // Set UI loading state
  function setPillLoading(isLoading) {
    const container = getOrCreateUI();
    if (isLoading) {
      if (!container.classList.contains('gt-loading')) {
        container.classList.add('gt-loading');
      }
    } else {
      if (container.classList.contains('gt-loading')) {
        container.classList.remove('gt-loading');
      }
    }

    const refreshBtn = document.getElementById('gt-refresh-btn');
    if (refreshBtn) {
      if (isLoading) {
        if (!refreshBtn.classList.contains('spinning')) {
          refreshBtn.classList.add('spinning');
        }
      } else {
        if (refreshBtn.classList.contains('spinning')) {
          refreshBtn.classList.remove('spinning');
        }
      }
    }
  }

  // Find the sidebar element in a completely robust way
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
    if (statusEl) statusEl.textContent = lastUpdated ? lastUpdated.toLocaleTimeString() : '--';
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
    const formatReset = GeminiUsageParser.formatCountdown || (s => s);
    if (curReset) curReset.textContent = usageData.currentReset ? formatReset(usageData.currentReset) : '未提供重置时间';

    if (wkVal) wkVal.textContent = usageData.weeklyPercent === null ? '未提供' : `已使用 ${usageData.weeklyPercent}%`;
    if (wkIndicator) wkIndicator.style.width = `${usageData.weeklyPercent ?? 0}%`;
    if (wkReset) wkReset.textContent = usageData.weeklyReset ? formatReset(usageData.weeklyReset) : '未提供重置时间';
  }

  // Toggle the visible state
  function toggleVisibility(forceState) {
    isPillVisible = forceState !== undefined ? forceState : !isPillVisible;
    chrome.storage.local.set({ usageBarVisible: isPillVisible });
    updateVisibilityDOM();
  }

  // Sync visibility state with the DOM
  function updateVisibilityDOM() {
    const container = document.getElementById('gemini-usage-pill-container');
    if (!container) return;

    const pill = container.querySelector('#gt-pill-btn');
    const eyeBtn = container.querySelector('#gt-eye-toggle');

    if (isPillVisible) {
      if (pill && pill.classList.contains('gt-hidden')) {
        pill.classList.remove('gt-hidden');
      }
      if (eyeBtn && !eyeBtn.classList.contains('gt-hidden')) {
        eyeBtn.classList.add('gt-hidden');
      }
    } else {
      if (pill && !pill.classList.contains('gt-hidden')) {
        pill.classList.add('gt-hidden');
      }
      if (eyeBtn && eyeBtn.classList.contains('gt-hidden')) {
        eyeBtn.classList.remove('gt-hidden');
      }
      if (container.classList.contains('dropdown-open')) {
        container.classList.remove('dropdown-open');
      }
    }
  }

  // Monitor response status
  function checkResponseState() {
    // Look for a Stop Button or Generating Indicators
    const stopBtn = document.querySelector('button[aria-label*="停止"]') ||
                    document.querySelector('button[aria-label*="Stop" i]') ||
                    document.querySelector('button[aria-label*="Cancel" i]') ||
                    document.querySelector('mat-icon[fonticon="stop"]') ||
                    document.querySelector('gem-icon[name="stop"]') ||
                    document.querySelector('.generating-indicator') ||
                    document.querySelector('div[class*="generating" i]');
    
    const currentlyGenerating = !!stopBtn;

    if (currentlyGenerating && !isGeneratingResponse) {
      // Just started generating
      isGeneratingResponse = true;
      console.log("[Gemini Tweaks] Generation started...");
    } else if (!currentlyGenerating && isGeneratingResponse) {
      // Just finished generating
      isGeneratingResponse = false;
      console.log("[Gemini Tweaks] Generation completed! Triggering refresh.");
      // Give the page a slight moment to process backend logs before fetching
      setTimeout(refreshUsageData, 1000);
    }
  }

  // Initialize all components
  function init() {
    mountUI();

    // Listen to window resize to reposition the pill if sidebar width changes
    window.addEventListener('resize', adjustPillPosition);

    // Mutation observer to maintain injection and dynamically adjust position
    let observerTimer = null;
    const bodyObserver = new MutationObserver((records) => {
      // Ignore our own changes, including loading animations and progress bars.
      if (records.every(record => record.target.closest?.('#gemini-usage-pill-container'))) return;
      if (observerTimer !== null) return;
      observerTimer = setTimeout(() => {
        observerTimer = null;
        if (!document.getElementById('gemini-usage-pill-container')) mountUI();
        adjustPillPosition();
        checkResponseState();
      }, 250);
    });
    bodyObserver.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'aria-expanded', 'aria-label']
    });

    // Initial layout mounting checks
    setTimeout(mountUI, 500);
    setTimeout(mountUI, 1500);
    setTimeout(mountUI, 3000);

    // Initial fetch of usage data
    setTimeout(refreshUsageData, 1000);

    // Periodically refresh the data (e.g. every 5 minutes in case of external usage)
    setInterval(() => { if (!document.hidden) refreshUsageData(); }, 5 * 60 * 1000);

    // Refresh when returning to foreground if stale (>= 5 minutes), and tick countdown every minute
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        if (!lastUpdated || Date.now() - lastUpdated.getTime() >= 5 * 60 * 1000) {
          refreshUsageData();
        } else if (usageData) {
          updateUsageUI();
        }
      }
    });
    setInterval(() => { if (!document.hidden && usageData) updateUsageUI(); }, 60 * 1000);
  }

  // Run initialization when DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();

