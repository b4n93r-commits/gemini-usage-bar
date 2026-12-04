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
  function cardData(card) {
    const text = card.textContent || '';
    const value = percent(text);
    if (value === null) return null;
    // Prefer the smallest reset node; parent text can also include the percentage.
    const resetNodes = Array.from(card.querySelectorAll('p, div, span, time'))
      .map(el => el.textContent.trim()).filter(text => resetLabel.test(text))
      .sort((a, b) => a.length - b.length);
    const reset = (resetNodes[0] || text).match(resetLabel)?.[0]
      .replace(/(?:已使用|used)?\s*\d+(?:[.,]\d+)?\s*[%％].*$/i, '').trim() || '';
    return { percent: value, reset };
  }
  function extract(doc) {
    if (!doc) return null;
    const candidates = Array.from(doc.querySelectorAll('li, [role="listitem"], section, article, div'))
      .filter(el => !el.closest('#gemini-usage-pill-container'));
    function read(selector, label, otherLabel) {
      const direct = doc.querySelector(selector);
      if (direct) {
        const data = cardData(direct);
        if (data) return data;
      }
      // A wrapper containing BOTH cards is never a card. This prevents assigning
      // the first percentage to the weekly limit when Google's classes change.
      const matches = candidates.filter(el => {
        const text = el.textContent || '';
        return label.test(text) && !otherLabel.test(text) && percent(text) !== null;
      }).sort((a, b) => a.textContent.length - b.textContent.length);
      return matches.length ? cardData(matches[0]) : null;
    }
    const current = read('[data-test-id="gxu-currently"], .gxu-currently', currentLabel, weeklyLabel);
    const weekly = read('[data-test-id="gxu-weekly"], .gxu-weekly', weeklyLabel, currentLabel);
    if (!current && !weekly) return null;
    return {
      currentPercent: current?.percent ?? null,
      currentReset: current?.reset || '',
      weeklyPercent: weekly?.percent ?? null,
      weeklyReset: weekly?.reset || ''
    };
  }
  root.GeminiUsageParser = { extract, percent };
  if (typeof module !== 'undefined') module.exports = root.GeminiUsageParser;
})(globalThis);
