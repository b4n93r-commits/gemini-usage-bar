// Parse only labelled usage cards, never arbitrary percentages in chat text.
(function (root) {
  'use strict';
  const currentLabel = /current(?:ly)?(?:\s+(?:usage|limit))?|当前用量|目前用量|目前使用量|本次用量/i;
  const weeklyLabel = /weekly|7[ -]days?|每周|每週|本周|本週|每週上限/i;
  const resetLabel = /resets?[^\n]*|重置[^\n]*|重設[^\n]*/i;
  function percent(text) {
    const match = String(text).match(/(?:^|[^\d.,-])(\d{1,3}(?:[.,]\d+)?)\s*[%％]/);
    if (!match) return null;
    const value = Number(match[1].replace(',', '.'));
    return Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
  }
  const excluded = 'script,style,template,noscript,svg,#gemini-usage-pill-container';
  function cardData(card, otherLabel) {
    // Collect only text from this card. Never copy the page or read script source.
    const walker = card.ownerDocument.createTreeWalker(card, 4);
    const parts = [];
    let size = 0;
    for (let node; (node = walker.nextNode());) {
      if (!node.data.trim() || node.parentElement.closest(excluded)) continue;
      size += node.data.length;
      if (size > 8192) return null;
      parts.push(node.data.trim());
    }
    const text = parts.join(' ');
    if (otherLabel.test(text)) return null;
    const value = percent(text);
    if (value === null) return null;
    const reset = text.match(resetLabel)?.[0]
      .replace(/(?:已使用|used)?\s*\d+(?:[.,]\d+)?\s*[%％].*$/i, '').trim() || '';
    return { percent: value, reset };
  }
  function extract(doc) {
    const scope = doc?.body;
    if (!scope) return null;
    const read = (selector, other) => {
      const el = scope.querySelector(selector);
      return el && !el.closest(excluded) ? cardData(el, other) : null;
    };
    let current = read('[data-test-id="gxu-currently"], .gxu-currently', weeklyLabel);
    let weekly = read('[data-test-id="gxu-weekly"], .gxu-weekly', currentLabel);
    if (!current || !weekly) {
      const walker = doc.createTreeWalker(scope, 4);
      for (let node; (node = walker.nextNode());) {
        const label = node.data;
        if (label.length > 256) continue;
        const isCurrent = !current && currentLabel.test(label);
        if (!isCurrent && (weekly || !weeklyLabel.test(label))) continue;
        if (node.parentElement.closest(excluded)) continue;
        let candidate = null;
        let el = node.parentElement;
        for (let depth = 0; el && el !== scope && depth < 7; depth++, el = el.parentElement) {
          const data = cardData(el, isCurrent ? weeklyLabel : currentLabel);
          if (data) candidate = data;
          if (candidate?.reset || el.matches('li,[role="listitem"],section,article,quota-card,main')) break;
        }
        if (isCurrent) current = candidate;
        else weekly = candidate;
        if (current && weekly) break;
      }
    }
    if (!current && !weekly) return null;
    return {
      currentPercent: current?.percent ?? null,
      currentReset: current?.reset || '',
      weeklyPercent: weekly?.percent ?? null,
      weeklyReset: weekly?.reset || ''
    };
  }
  function formatCountdownText(totalMinutes) {
    const mins = Math.max(0, Math.round(totalMinutes));
    if (mins <= 0) return '即将重置';
    const d = Math.floor(mins / 1440);
    const h = Math.floor((mins % 1440) / 60);
    const m = mins % 60;
    if (d >= 1) return h > 0 ? `${d}d ${h}h 后重置` : `${d}d 后重置`;
    if (h >= 1) return `${h}h ${m}m 后重置`;
    return `${m}m 后重置`;
  }
  function to24Hour(hour, ampm) {
    let h = Number(hour);
    if (!ampm) return h;
    const upper = ampm.toUpperCase();
    if (upper === 'PM' && h < 12) h += 12;
    if (upper === 'AM' && h === 12) h = 0;
    return h;
  }
  function formatCountdown(resetText, now = new Date()) {
    if (typeof resetText !== 'string' || resetText.length > 100 || /[{}<>;=]/.test(resetText)) return '';
    const text = resetText.trim();
    if (!text) return '';

    // Relative duration (e.g. "4 小时 32 分钟后重置", "Resets in 3 days", "Resets in 4 hr 32 min")
    const isRelative = /(?:后|後|\bin\b)/i.test(text) || /^\d+\s*[dhm]\b/i.test(text);
    if (isRelative) {
      const dMatch = text.match(/(\d+)\s*(?:天|days?|d)\b/i);
      const hMatch = text.match(/(\d+)\s*(?:小时|小時|hours?|hrs?|h)\b/i);
      const mMatch = text.match(/(\d+)\s*(?:分钟|分鐘|分|minutes?|mins?|m)\b/i);
      if (dMatch || hMatch || mMatch) {
        const total = (dMatch ? Number(dMatch[1]) * 1440 : 0) +
                      (hMatch ? Number(hMatch[1]) * 60 : 0) +
                      (mMatch ? Number(mMatch[1]) : 0);
        return formatCountdownText(total);
      }
    }

    // Chinese date + time (e.g. "重置时间：12月9日8:22", "2026年12月9日 08:22")
    const zhDate = text.match(/(?:(\d{4})\s*年\s*)?(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]\s*(\d{1,2}):(\d{2})/);
    if (zhDate) {
      let year = zhDate[1] ? Number(zhDate[1]) : now.getFullYear();
      const target = new Date(year, Number(zhDate[2]) - 1, Number(zhDate[3]), Number(zhDate[4]), Number(zhDate[5]), 0, 0);
      if (!zhDate[1] && target.getTime() < now.getTime() - 30 * 86400000) {
        target.setFullYear(year + 1);
      }
      return formatCountdownText(Math.ceil((target.getTime() - now.getTime()) / 60000));
    }

    // English month + day + optional time (e.g. "Resets Dec 9, 8:22 AM")
    const enMonths = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
    const enDate = text.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{1,2})(?:,\s*(\d{4}))?(?:[,\s]+(?:at\s+)?(\d{1,2}):(\d{2})\s*(AM|PM)?)?/i);
    if (enDate) {
      let year = enDate[3] ? Number(enDate[3]) : now.getFullYear();
      const month = enMonths[enDate[1].slice(0, 3).toLowerCase()];
      const hour = enDate[4] ? to24Hour(enDate[4], enDate[6]) : 0;
      const min = enDate[5] ? Number(enDate[5]) : 0;
      const target = new Date(year, month, Number(enDate[2]), hour, min, 0, 0);
      if (!enDate[3] && target.getTime() < now.getTime() - 30 * 86400000) {
        target.setFullYear(year + 1);
      }
      return formatCountdownText(Math.ceil((target.getTime() - now.getTime()) / 60000));
    }

    // Time only (e.g. "重置时间：16:22", "Resets at 2:30 PM", "明天 09:00")
    const timeOnly = text.match(/(\d{1,2}):(\d{2})(?:\s*(AM|PM))?/i);
    if (timeOnly) {
      const hour = to24Hour(timeOnly[1], timeOnly[3]);
      const min = Number(timeOnly[2]);
      if (hour >= 0 && hour <= 23 && min >= 0 && min <= 59) {
        const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, min, 0, 0);
        if (/(?:明天|明日|tomorrow)/i.test(text)) {
          target.setDate(target.getDate() + 1);
        } else if (target.getTime() <= now.getTime()) {
          target.setDate(target.getDate() + 1);
        }
        return formatCountdownText(Math.ceil((target.getTime() - now.getTime()) / 60000));
      }
    }

    // Unknown page content must never become a user-facing label.
    return '';
  }
  root.GeminiUsageParser = { extract, percent, formatCountdown };
  if (typeof module !== 'undefined') module.exports = root.GeminiUsageParser;
})(globalThis);
