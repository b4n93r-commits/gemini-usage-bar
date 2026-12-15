const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { extract, percent, formatCountdown } = require('./usage-parser');
const parse = html => extract(new JSDOM(html).window.document);

test('boot scripts and styles cannot masquerade as rendered usage', () => {
  const doc = new JSDOM('<main><script>const current = "75%"; resetKey()</script><style>.weekly{width:22%}</style></main>').window.document;
  assert.equal(extract(doc), null);
  assert.ok(doc.querySelector('script'));
  doc.querySelector('main').insertAdjacentHTML('beforeend', '<li>当前用量 已使用 4%<span>重置时间：16:22</span></li>');
  assert.equal(extract(doc).currentPercent, 4);
});

test('loading, exception and retry show readable text without raw errors', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dom = new JSDOM('<main></main>', {url:'https://gemini.google.com/usage',runScripts:'outside-only'});
  const w = dom.window;
  w.chrome = { storage:{local:{get:(_,cb)=>cb({usageBarVisible:true})}}, runtime:{onMessage:{addListener(){}}} };
  const jobs = [];
  w.setTimeout = (fn,ms) => jobs.push({fn,ms});
  w.setInterval = () => {};
  try {
    w.GeminiUsageParser = {extract(){throw new Error('TypeError: invalid <code>');}};
    w.eval(fs.readFileSync(path.join(__dirname,'content.js'),'utf8'));
    await new Promise(resolve => w.addEventListener('load',resolve,{once:true}));
    const q = id => w.document.getElementById(id);
    assert.equal(q('gt-pill-val').textContent,'加载中…');
    assert.doesNotMatch(q('gt-dropdown').textContent,/--%|Loading/);
    await jobs.find(j=>j.ms===1000).fn();
    assert.equal(q('gt-status').textContent,'读取失败');
    assert.doesNotMatch(q('gt-dropdown').textContent,/TypeError|<code>/);
    q('gt-refresh-btn').click();
    assert.equal(q('gt-status').textContent,'读取失败');
    assert.equal(q('gemini-usage-pill-container').classList.contains('gt-loading'),false);
  } finally {w.close();}
});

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
    const junk = 'resetHandler = function() { return ' + 'X'.repeat(4000) + ' }';
    for (const line of doc.querySelectorAll('li p')) line.textContent = junk;
    doc.querySelector('#gt-refresh-btn').click();
    for (const id of ['gt-current-reset', 'gt-weekly-reset']) {
      assert.equal(doc.getElementById(id).textContent, '重置时间暂不可用');
    }
    assert.ok(!doc.querySelector('#gt-dropdown').textContent.includes('resetHandler'));
    for (const line of doc.querySelectorAll('li p')) line.textContent = '重置时间：16:22';
    doc.querySelector('#gt-refresh-btn').click();
    assert.match(doc.querySelector('#gt-weekly-reset').textContent, /后重置$/);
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
  assert.equal(formatCountdown('未知格式文本', now), '');
  assert.equal(formatCountdown('resetTime = function(){return "12:30"}', now), '');
  assert.equal(formatCountdown('重置时间：' + 'X'.repeat(5000), now), '');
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
test('chat waits for load, editor and idle; only completed turns refresh again', async () => {
  const dom = new JSDOM('<main></main>', {url:'https://gemini.google.com/app',runScripts:'outside-only',pretendToBeVisual:true});
  const w = dom.window, doc = w.document;
  const jobs = new Map(), intervals = [];
  w.setTimeout = (fn,ms) => { jobs.set(fn,ms); return fn; };
  w.clearTimeout = w.cancelIdleCallback = fn => jobs.delete(fn);
  w.requestIdleCallback = fn => w.setTimeout(fn,'idle');
  w.setInterval = (fn,ms) => intervals.push({fn,ms});
  w.chrome = {storage:{local:{get:(_,cb)=>cb({usageBarVisible:true})}},runtime:{onMessage:{addListener(){}}}};
  const run = async ms => {
    await Promise.resolve();
    for (const [fn,delay] of [...jobs]) if (delay === ms) {jobs.delete(fn); fn();}
  };
  const frame = () => doc.querySelector('iframe');
  const settle = async () => {await run(250); await run(2500); await run('idle');};
  try {
    for (const file of ['usage-parser.js','content.js'])
      w.eval(require('node:fs').readFileSync(require('node:path').join(__dirname,file),'utf8'));
    await new Promise(resolve => w.addEventListener('load',resolve,{once:true}));
    await settle();
    assert.equal(frame(),null);
    const editor = doc.createElement('textarea');
    doc.body.append(editor);
    await run(250);
    await run(2500);
    assert.equal(frame(),null);
    await run('idle');
    assert.ok(frame());
    editor.dispatchEvent(new w.Event('input'));
    assert.equal(frame(),null);
    const stop = doc.createElement('button');
    stop.setAttribute('aria-label','停止生成');
    doc.body.append(stop);
    await settle();
    assert.equal(frame(),null);
    stop.remove();
    await settle();
    assert.ok(frame());
    await run(30000);
    assert.equal(frame(),null);
    for (const {fn,ms} of intervals) { assert.equal(ms,60000); fn(); }
    doc.dispatchEvent(new w.Event('visibilitychange'));
    await settle();
    assert.equal(frame(),null);
  } finally { w.close(); }
});
