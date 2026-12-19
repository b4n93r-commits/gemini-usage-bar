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

test('exception and retry show readable text without raw errors', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dom = new JSDOM('<main></main>', {url:'https://gemini.google.com/usage',runScripts:'outside-only'});
  const w = dom.window;
  w.chrome = { storage:{local:{get:(_,cb)=>cb({usageBarVisible:true})}}, runtime:{onMessage:{addListener(){}}} };
  w.setInterval = () => {};
  try {
    w.GeminiUsageParser = {extract(){throw new Error('TypeError: invalid <code>');}};
    w.eval(fs.readFileSync(path.join(__dirname,'content.js'),'utf8'));
    await new Promise(resolve => w.addEventListener('load',resolve,{once:true}));
    const q = id => w.document.getElementById(id);
    assert.equal(q('gt-pill-val').textContent,'暂不可用');
    assert.doesNotMatch(q('gt-dropdown').textContent,/--%|Loading/);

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
    await new Promise(resolve=>dom.window.addEventListener('load',resolve,{once:true}));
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

async function chat(t, visible = true) {
  const dom = new JSDOM('<main></main>', {url:'https://gemini.google.com/app',runScripts:'outside-only',pretendToBeVisual:true});
  const w = dom.window, doc = w.document;
  t.after(() => w.close());
  const stats = {clicks:0, callbacks:0, queries:0};
  const listen = doc.addEventListener.bind(doc);
  doc.addEventListener = (type,...args) => {
    if (type === 'click') stats.clicks++;
    return listen(type,...args);
  };
  w.MutationObserver = class extends w.MutationObserver {
    constructor(callback) {
      super(records => { stats.callbacks++; callback(records); });
    }
  };
  const create = doc.createElement.bind(doc);
  doc.createElement = (tag,...args) => {
    if (tag === 'iframe') stats.queries++;
    return create(tag,...args);
  };
  const jobs = new Map();
  w.setTimeout = (fn,ms) => { jobs.set(fn,ms); return fn; };
  w.clearTimeout = fn => jobs.delete(fn);
  w.chrome = {storage:{local:{get:(_,cb)=>cb({usageBarVisible:visible}),set(){}}},runtime:{onMessage:{addListener(){}}}};
  const run = async (ms=250) => {
    await Promise.resolve();
    for (const [fn,delay] of [...jobs]) if (delay === ms && jobs.delete(fn)) fn();
  };
  const frame = () => doc.querySelector('iframe');
  const finish = pct => {
    const f = frame();
    f.contentDocument.appendChild(f.contentDocument.createElement('html'));
    f.contentDocument.documentElement.innerHTML = '<body><li>当前用量 已使用 '+pct+'%</li></body>';
    f.onload();
  };
  const hide = hidden => {
    Object.defineProperty(doc,'hidden',{configurable:true,value:hidden});
    doc.dispatchEvent(new w.Event('visibilitychange'));
  };
  for (const file of ['usage-parser.js','content.js'])
    w.eval(require('node:fs').readFileSync(require('node:path').join(__dirname,file),'utf8'));
  await new Promise(resolve => w.addEventListener('load',resolve,{once:true}));
  const stop = doc.createElement('button');
  stop.setAttribute('aria-label','停止生成');
  return {doc,stop,run,frame,finish,hide,stats};
}

test('immediate read survives typing and tab switches without extra requests', async t => {
  const {doc,frame,finish,hide,run} = await chat(t);
  const first = frame();
  assert.ok(first);
  doc.body.dispatchEvent(new doc.defaultView.Event('input'));
  hide(true);
  hide(false);
  assert.equal(frame(),first);
  finish(12);
  assert.equal(doc.querySelector('#gt-pill-val').textContent,'12%');
  hide(true);
  hide(false);
  await run();
  assert.equal(frame(),null);
});

test('a full response queues one read after an overlapping startup request', async t => {
  const {doc,stop,run,frame,finish} = await chat(t);
  const first = frame();
  doc.body.append(stop);
  await run();
  stop.remove();
  await run();
  assert.equal(frame(),first);
  assert.equal(doc.querySelectorAll('iframe').length,1);
  finish(3);
  assert.ok(frame());
  finish(4);
  await run();
  assert.equal(frame(),null);
  assert.equal(doc.querySelector('#gt-pill-val').textContent,'4%');
});

test('short turns and reused buttons trigger reads, hidden tabs defer them', async t => {
  const {doc,stop,run,frame,finish,hide} = await chat(t);
  finish(5);
  doc.body.append(stop);
  stop.remove();
  await run();
  finish(6);
  hide(true);
  doc.body.append(stop);
  stop.setAttribute('aria-label','Send');
  await run();
  assert.equal(frame(),null);
  hide(false);
  assert.ok(frame());
  await run(30000);
  await run();
  assert.equal(frame(),null);
});

test('hidden bar waits for reveal, generating blocks new reads', async t => {
  const {doc,stop,run,frame} = await chat(t,false);
  assert.equal(frame(),null);
  doc.body.append(stop);
  await run();
  doc.querySelector('#gt-eye-toggle').click();
  assert.equal(frame(),null);
  stop.remove();
  await run();
  assert.ok(frame());
});

test('streaming and stop control replacement do not refresh mid-turn', async t => {
  const {doc,stop,run,frame,finish} = await chat(t);
  finish(5);
  for (const pct of [6,7]) {
    doc.body.append(stop);
    await run();
    const next = stop.cloneNode();
    stop.replaceWith(next);
    doc.querySelector('main').textContent = 'streaming';
    await run();
    assert.equal(frame(),null);
    next.remove();
    await run();
    finish(pct);
    await run();
    assert.equal(frame(),null);
    assert.equal(doc.querySelector('#gt-pill-val').textContent,pct+'%');
  }
});

test('remounts share one outside click handler that closes the current dropdown', async t => {
  const {doc,run,finish,stats} = await chat(t);
  finish(8);
  for (let i=0; i<10; i++) {
    doc.getElementById('gemini-usage-pill-container').remove();
    await run();
  }
  assert.equal(stats.clicks,1);
  const bar = doc.getElementById('gemini-usage-pill-container');
  bar.querySelector('#gt-pill-btn').click();
  assert.ok(bar.classList.contains('dropdown-open'));
  doc.body.click();
  assert.ok(!bar.classList.contains('dropdown-open'));
  assert.equal(stats.queries,1);
});

test('unrelated class mutations do not wake the observer', async t => {
  const {doc,run,finish,stats} = await chat(t);
  finish(8);
  await run();
  await run();
  const before = stats.callbacks;
  const main = doc.querySelector('main');
  for (let i=0; i<1000; i++) {
    main.classList.toggle('animated');
    await Promise.resolve();
  }
  assert.equal(stats.callbacks-before,0);
  assert.equal(stats.queries,1);
});

test('audio controls including stop icons never queue or block quota reads', async t => {
  const {doc,run,finish,stats,frame} = await chat(t);
  finish(8);
  const audio = doc.createElement('button');
  doc.body.append(audio);
  for (const label of ['Stop playback','停止播放','Stop recording','停止朗读','Stop']) {
    audio.setAttribute('aria-label',label);
    audio.innerHTML = '<mat-icon fonticon="stop"></mat-icon><gem-icon name="stop"></gem-icon>';
    await run();
    audio.setAttribute('aria-label','Play');
    audio.replaceChildren();
    await run();
    assert.equal(stats.queries,1);
  }
  audio.setAttribute('aria-label','Stop playback');
  doc.getElementById('gt-refresh-btn').click();
  assert.ok(frame());
});

test('localized response controls and the composer stop icon still refresh once', async t => {
  const {doc,stop,run,finish,stats} = await chat(t);
  finish(8);
  doc.body.append(stop);
  for (const label of ['Stop response','停止回答','停止回覆','Stop generating']) {
    stop.setAttribute('aria-label',label);
    await run();
    stop.setAttribute('aria-label','Send');
    await run();
    finish(9);
  }
  stop.className = 'send-button';
  stop.removeAttribute('aria-label');
  stop.innerHTML = '<mat-icon fonticon="stop"></mat-icon>';
  await run();
  stop.replaceChildren();
  await run();
  finish(10);
  assert.equal(stats.queries,6);
});

test('only the active indicator watches class changes and releases after completion', async t => {
  const {doc,run,finish,stats} = await chat(t);
  finish(8);
  const indicator = doc.createElement('div');
  indicator.className = 'generating-indicator';
  doc.body.append(indicator);
  await run();
  assert.equal(stats.queries,1);
  indicator.className = 'finished';
  await run();
  assert.equal(stats.queries,2);
  finish(9);
  await run();
  const before = stats.callbacks;
  indicator.className = 'inactive';
  await run();
  assert.equal(stats.callbacks,before);
});
