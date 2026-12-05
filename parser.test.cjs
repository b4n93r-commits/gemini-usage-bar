const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { extract, percent, formatCountdown } = require('./usage-parser');
const parse = html => extract(new JSDOM(html).window.document);

test('current Chinese usage page: separate weekly card and reset times', () => {
  assert.deepEqual(parse(`<main><ul>
    <li><span>当前用量</span><span>已使用 1%</span><div>重置时间：16:22</div></li>
    <li><span>每周限额</span><div>重置时间：12月9日8:22</div><span>已使用 3%</span></li>
  </ul></main>`), {currentPercent:1,currentReset:'重置时间：16:22',weeklyPercent:3,weeklyReset:'重置时间：12月9日8:22'});
});
test('English cards with changed classes and different order', () => {
  assert.deepEqual(parse(`<div><section>Weekly limit<span>24.5% used</span><p>Resets in 3 days</p></section>
  <section>Current usage<span>2% used</span><p>Resets at 16:22</p></section></div>`),
  {currentPercent:2,currentReset:'Resets at 16:22',weeklyPercent:24.5,weeklyReset:'Resets in 3 days'});
});
test('legacy selectors still work', () => {
  assert.equal(parse('<div class="gxu-currently"><span>12% used</span></div>').currentPercent,12);
});
test('missing weekly is unknown, zero is valid', () => {
  assert.deepEqual(parse('<li>当前用量<span>已使用 0%</span></li>'),
    {currentPercent:0,currentReset:'',weeklyPercent:null,weeklyReset:''});
});
test('ignores own UI and unrelated percentages', () => {
  assert.equal(parse('<p>Discount 20%</p><div id="gemini-usage-pill-container"><div>当前用量 10%</div></div>'),null);
});
test('traditional Chinese and fullwidth percent', () => {
  const result = parse('<li>目前用量<span>已使用 8％</span></li><li>每週上限<span>9％</span></li>');
  assert.equal(result.currentPercent,8); assert.equal(result.weeklyPercent,9);
});
test('invalid, negative, overflowing and fractional percentages', () => {
  assert.equal(percent('101%'),null);
  assert.equal(percent('1000%'),null);
  assert.equal(percent('-1%'),null);
  assert.equal(percent('1,5%'),1.5);
});
test('wrappers do not mix current and weekly values', () => {
  const result = parse('<div>Current limit 10%<div>Weekly limit 80%</div></div>');
  assert.equal(result.weeklyPercent,80); assert.equal(result.currentPercent,null);
});

test('content script renders quotas, reset times and toolbar visibility toggle', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dom = new JSDOM('<li>当前用量<span>已使用 1%</span><p>重置时间：16:22</p></li><li>每周限额<span>已使用 3%</span><p>重置时间：12月9日8:22</p></li>',
    {url:'https://gemini.google.com/usage',runScripts:'outside-only'});
  let listener;
  dom.window.chrome = {
    storage:{local:{get:(_defaults,fn)=>fn({usageBarVisible:true}),set:()=>{}}},
    runtime:{onMessage:{addListener:fn=>{listener=fn;}}}
  };
  try {
    for (const file of ['usage-parser.js','content.js']) dom.window.eval(fs.readFileSync(path.join(__dirname,file),'utf8'));
    await new Promise(resolve=>setTimeout(resolve,1200));
    const doc=dom.window.document;
    assert.equal(doc.querySelector('#gt-pill-val').textContent,'1%');
    assert.equal(doc.querySelector('#gt-weekly-val').textContent,'已使用 3%');
    assert.match(doc.querySelector('#gt-current-reset').textContent,/^(?:\d+d \d+h|\d+h \d+m|\d+m) 后重置$/);
    assert.equal(doc.querySelector('iframe'),null);
    listener({action:'toggle_visibility'});
    assert.equal(doc.querySelector('#gt-pill-btn').classList.contains('gt-hidden'),true);
    listener({action:'toggle_visibility'});
    assert.equal(doc.querySelector('#gt-pill-btn').classList.contains('gt-hidden'),false);
  } finally {dom.window.close();}
});

test('formatCountdown converts relative and absolute reset times', () => {
  const now = new Date(2026, 11, 5, 11, 50, 0);
  assert.equal(formatCountdown('重置时间：16:22', now), '4h 32m 后重置');
  assert.equal(formatCountdown('重置时间：12月10日15:50', now), '5d 4h 后重置');
  assert.equal(formatCountdown('Resets in 4 hr 32 min', now), '4h 32m 后重置');
  assert.equal(formatCountdown('Resets in 3 days', now), '3d 后重置');
  assert.equal(formatCountdown('Resets Dec 10, 3:50 PM', now), '5d 4h 后重置');
  assert.equal(formatCountdown('Resets at 2:30 PM', now), '2h 40m 后重置');
  assert.equal(formatCountdown('未知格式文本', now), '未知格式文本');
});

test('extracts reset time when title+percent sit in an inner row separate from reset row', () => {
  const result = parse(`<main>
    <div>
      <div><span>当前用量</span><span>已使用 18%</span></div>
      <div></div>
      <div>重置时间：12:22</div>
    </div>
    <div>
      <div><span>每周限额</span><span>已使用 4%</span></div>
      <div>重置时间：12月9日8:22</div>
    </div>
  </main>`);
  assert.deepEqual(result, {
    currentPercent: 18,
    currentReset: '重置时间：12:22',
    weeklyPercent: 4,
    weeklyReset: '重置时间：12月9日8:22'
  });
});

test('extracts reset time from custom Angular card elements', () => {
  const result = parse(`<main>
    <quota-card>
      <div><span>当前用量</span><span>已使用 18%</span></div>
      <mat-progress-bar></mat-progress-bar>
      <p>重置时间：12:22</p>
    </quota-card>
    <quota-card>
      <div><span>每周限额</span><span>已使用 4%</span></div>
      <p>重置时间：12月9日8:22</p>
    </quota-card>
  </main>`);
  assert.deepEqual(result, {
    currentPercent: 18,
    currentReset: '重置时间：12:22',
    weeklyPercent: 4,
    weeklyReset: '重置时间：12月9日8:22'
  });
});
