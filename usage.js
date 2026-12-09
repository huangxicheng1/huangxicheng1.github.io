/* 用量科 · 渲染每日 token 用量
   数据来自 usage-data.js（tools/token_usage.py 生成），无外部依赖。 */
(function () {
  'use strict';

  var DATA = window.TOKEN_USAGE;
  var root = document.getElementById('tmChart');
  if (!root) return;

  // 来源区文案：某个采集源这次读到 0 个会话时也要能出现，
  // 只要它带着「有归档被跳过」这类信息 —— 否则「没读到」会被静默吞掉。
  function sourcesText(sources) {
    return (sources || []).filter(function (s) {
      return s && (s.sessions || s.skipped_zst);
    }).map(function (s) {
      var t = s.label + ' ' + (Number(s.sessions) || 0) + ' 会话';
      if (s.skipped_zst) {
        t += ' · ' + s.skipped_zst + ' 个 .zst 归档未解压（缺 zstandard）';
      }
      return t;
    }).join(' · ');
  }

  if (!DATA || !DATA.days || !DATA.days.length) {
    root.innerHTML = '<p class="tm-empty">还没有数据：先在本机跑 <code>python tools/token_usage.py</code> 再发布。</p>';
    var emptyNote = sourcesText(DATA && DATA.sources);
    if (emptyNote) {
      // 没有可展示的用量，但采集侧的问题（归档没解压）仍然要说出来
      var warn = document.createElement('p');
      warn.className = 'tm-note';
      warn.textContent = '来源：' + emptyNote;
      root.appendChild(warn);
      var stamp = document.getElementById('tmSources');
      if (stamp) {
        stamp.textContent = emptyNote;
        stamp.title = '本次采集没有产生可展示的用量数据';
      }
    }
    return;
  }

  var HARNESS_LABEL = { hermes: 'Hermes', codex: 'Codex', opencode: 'opencode', workbuddy: 'WorkBuddy', zcode: 'ZCode', dsh: 'DSH', 'claude-code': 'Claude Code', minimax: 'MiniMax' };
  var HARNESS_COLOR = { hermes: '#ff7500', codex: '#1f5fa8', opencode: '#6b4fa0', workbuddy: '#2e9e63', zcode: '#c2185b', dsh: '#b3502e', 'claude-code': '#8b5e3c', minimax: '#0f8a8a' };
  var FALLBACK = ['#8b897f', '#b35400', '#1f5fa8', '#6b4fa0', '#2e9e63'];
  var ORDER = ['zcode', 'dsh', 'codex', 'workbuddy', 'opencode', 'hermes'];
  var harnesses = DATA.harnesses.slice().sort(function (a, b) {
    var ia = ORDER.indexOf(a), ib = ORDER.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  harnesses.forEach(function (h, i) {
    if (!HARNESS_COLOR[h]) HARNESS_COLOR[h] = FALLBACK[i % FALLBACK.length];
    if (!HARNESS_LABEL[h]) HARNESS_LABEL[h] = h;
  });

  var state = { mode: 'all', range: 30 };

  /* ---------- helpers ---------- */
  function num(n) { return Number(n) || 0; }
  function cell(date, h) {
    var d = DATA.daily[date];
    return (d && d[h]) || null;
  }
  function val(c) {
    if (!c) return 0;
    return state.mode === 'all' ? num(c.total) : num(c.fresh) + num(c.out);
  }
  function dayTotal(date) {
    var t = 0;
    harnesses.forEach(function (h) { t += val(cell(date, h)); });
    return t;
  }
  function fmt(n) {
    n = num(n);
    if (n >= 1e9) return { v: (n / 1e9).toFixed(2), u: 'B' };
    if (n >= 1e6) return { v: (n / 1e6).toFixed(n >= 1e8 ? 0 : 2), u: 'M' };
    if (n >= 1e3) return { v: (n / 1e3).toFixed(n >= 1e5 ? 0 : 1), u: 'K' };
    return { v: String(Math.round(n)), u: '' };
  }
  // 坐标轴刻度要干净：50M 而不是 50.00M
  function fmtAxis(n) {
    n = num(n);
    if (n >= 1e9) return (n / 1e9).toFixed(n % 1e9 ? 1 : 0) + 'B';
    if (n >= 1e6) return (n / 1e6).toFixed(n % 1e6 ? 1 : 0) + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(n % 1e3 ? 1 : 0) + 'K';
    return String(Math.round(n));
  }
  function html(n) {
    var f = fmt(n);
    return f.v + (f.u ? '<small>' + f.u + '</small>' : '');
  }
  function text(n) { var f = fmt(n); return f.v + f.u; }
  function pct(part, whole) { return whole > 0 ? Math.round((part / whole) * 100) : 0; }
  function mmdd(iso) { return iso.slice(5).replace('-', '/'); }
  // 按 UTC 零点解析、取 UTC 星期：MMDD 是个日历日，不该随浏览器时区漂移
  function weekday(iso) { return '日一二三四五六'[new Date(iso + 'T00:00:00Z').getUTCDay()]; }

  // 按采集端的时区切日（usage-data.json 的 tz，默认 Asia/Shanghai）。
  // 旧写法 Date.now() + 8h + getTimezoneOffset()*min 是错的：浏览器本身在 UTC+8 时
  // getTimezoneOffset() 返回 -480，正好把 +8h 抵消掉，于是 00:00–08:00 会读到前一天
  // （东八区以东同理）；西半球则是另一个窗口会提前跳日。
  var DAY_TZ = (DATA && DATA.tz) || 'Asia/Shanghai';
  var DAY_FMT = null;
  function todayISO() {
    try {
      DAY_FMT = DAY_FMT || new Intl.DateTimeFormat('en-CA', {
        timeZone: DAY_TZ, year: 'numeric', month: '2-digit', day: '2-digit'
      });
      if (DAY_FMT.formatToParts) {
        var parts = {};
        DAY_FMT.formatToParts(new Date()).forEach(function (p) { parts[p.type] = p.value; });
        if (parts.year && parts.month && parts.day) {
          return parts.year + '-' + parts.month + '-' + parts.day;
        }
      }
    } catch (e) { /* 老浏览器不认识 IANA 时区，退回下面 */ }
    return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  }

  function allDays() { return DATA.days.slice().sort(); }
  function isoAdd(iso, n) {
    var t = Date.parse(iso + 'T00:00:00Z');
    return new Date(t + n * 86400000).toISOString().slice(0, 10);
  }
  // 时间轴必须是连续日历日：没有记录的那天也要占一格，否则柱子的间距会骗人
  function rangeDays(startIso, endIso) {
    var out = [], guard = 0, d = startIso;
    while (d <= endIso && guard++ < 2000) { out.push(d); d = isoAdd(d, 1); }
    return out;
  }
  function visibleDays() {
    var ds = allDays();
    if (!ds.length) return [];
    var first = ds[0];
    var last = ds[ds.length - 1];
    var end = last > TODAY ? last : TODAY;
    var start = first;
    if (state.range > 0) {
      var winStart = isoAdd(TODAY, -(state.range - 1));
      if (winStart > start) start = winStart;
    }
    return rangeDays(start, end);
  }
  function sumOver(days, fn) {
    var t = 0;
    days.forEach(function (d) { t += fn(d); });
    return t;
  }
  function harnessTotal(h) {
    return sumOver(allDays(), function (d) { return val(cell(d, h)); });
  }

  /* ---------- KPI ---------- */
  var TODAY = todayISO();
  var days = allDays();
  var last7 = rangeDays(isoAdd(TODAY, -6), TODAY);
  var last30 = rangeDays(isoAdd(TODAY, -29), TODAY);

  function setKpi(id, value, sub) {
    var el = document.getElementById(id);
    var s = document.getElementById(id + 'Sub');
    if (el) el.innerHTML = html(value);
    if (s) s.innerHTML = sub || '&nbsp;';
  }
  function harnessLine(dates) {
    var parts = [];
    harnesses.forEach(function (h) {
      var v = sumOver(dates, function (d) { return val(cell(d, h)); });
      if (v > 0) parts.push(HARNESS_LABEL[h] + ' ' + text(v));
    });
    return parts.length ? parts.join(' · ') : '无记录';
  }

  function renderKpis() {
    var tToday = dayTotal(TODAY);
    var t7 = sumOver(last7, dayTotal);
    var t30 = sumOver(last30, dayTotal);
    var tAll = sumOver(days, dayTotal);
    var callsToday = 0;
    harnesses.forEach(function (h) { var c = cell(TODAY, h); if (c) callsToday += num(c.calls); });

    setKpi('kpiToday', tToday, harnessLine([TODAY]) + (callsToday ? ' · ' + callsToday + ' 次已记录调用' : ''));
    setKpi('kpi7', t7, '日均 ' + text(last7.length ? t7 / last7.length : 0));
    setKpi('kpi30', t30, '日均 ' + text(last30.length ? t30 / last30.length : 0));
    setKpi('kpiAll', tAll, days.length + ' 天有记录 · ' + harnessLine(days));

    document.getElementById('tmUpdated').textContent =
      (DATA.generated_at || '').replace('T', ' ').slice(0, 16);
    document.getElementById('tmRange').textContent = days[0] + ' → ' + days[days.length - 1];
    var src = sourcesText(DATA.sources);
    document.getElementById('tmSources').textContent = src || '—';
    document.getElementById('chartCopy').textContent =
      '从最早的记录到今天，每根柱子是一天；' + (state.mode === 'all' ? '含缓存读取' : '仅新输入 + 输出');
  }

  /* ---------- 柱状图 ---------- */
  var NS = 'http://www.w3.org/2000/svg';
  function svgEl(name, attrs) {
    var el = document.createElementNS(NS, name);
    for (var k in attrs) if (attrs.hasOwnProperty(k)) el.setAttribute(k, attrs[k]);
    return el;
  }

  function niceMax(v) {
    if (v <= 0) return 1;
    var exp = Math.pow(10, Math.floor(Math.log10(v)));
    var f = v / exp;
    var mult = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
    return mult * exp;
  }

  var tip = document.getElementById('tmTip');

  function showTip(evt, date) {
    if (!tip) return;
    var rows = harnesses.map(function (h) {
      var c = cell(date, h);
      var v = val(c);
      return v ? String('<div class="tm-tip-row"><span><i class="tm-tip-dot" style="background:' + HARNESS_COLOR[h] +
        '"></i>' + HARNESS_LABEL[h] + '</span><b>' + text(v) + '</b></div>') : '';
    }).join('');
    tip.innerHTML = '<div><b>' + date + '</b> 周' + weekday(date) + '</div>' + rows +
      '<div class="tm-tip-row" style="border-top:1px solid rgba(255,255,255,.25);margin-top:5px;padding-top:4px">' +
      '<span>合计</span><b>' + text(dayTotal(date)) + '</b></div>';
    tip.hidden = false;
    var box = root.getBoundingClientRect();
    var wrapBox = tip.parentElement.getBoundingClientRect();
    var x = evt.clientX - wrapBox.left + 14;
    var y = evt.clientY - wrapBox.top - tip.offsetHeight - 10;
    if (x + tip.offsetWidth > wrapBox.width) x = wrapBox.width - tip.offsetWidth - 4;
    if (y < 0) y = evt.clientY - wrapBox.top + 16;
    tip.style.left = Math.max(2, x) + 'px';
    tip.style.top = Math.max(2, y) + 'px';
  }
  function hideTip() { if (tip) tip.hidden = true; }

  function renderChart() {
    var list = visibleDays();
    var width = Math.max(root.clientWidth || 640, 320);
    var compact = width < 620;
    var padL = compact ? 38 : 52, padR = 8, padT = 16, padB = 30;
    var h = compact ? 230 : 300;
    var innerW = width - padL - padR;
    var innerH = h - padT - padB;

    var totals = list.map(dayTotal);
    var max = niceMax(Math.max.apply(null, totals.concat([1])));
    var step = innerW / Math.max(list.length, 1);
    var barW = Math.max(Math.min(step * 0.62, 34), 3);
    var today = TODAY;

    var svg = svgEl('svg', { viewBox: '0 0 ' + width + ' ' + h, width: width, height: h, role: 'presentation' });

    // 横向网格 + y 轴刻度
    var ticks = 4;
    for (var i = 0; i <= ticks; i++) {
      var gv = (max / ticks) * i;
      var gy = padT + innerH - (gv / max) * innerH;
      svg.appendChild(svgEl('line', { x1: padL, x2: width - padR, y1: gy, y2: gy, 'class': 'tm-gridline' }));
      var t = svgEl('text', { x: padL - 7, y: gy + 3, 'text-anchor': 'end' });
      t.textContent = gv ? fmtAxis(gv) : '0';
      svg.appendChild(t);
    }

    var labelEvery = Math.max(1, Math.ceil(list.length / (compact ? 5 : 9)));

    list.forEach(function (date, idx) {
      var x = padL + idx * step + (step - barW) / 2;
      var g = svgEl('g', { 'class': 'tm-col' });
      if (date === today) {
        g.appendChild(svgEl('rect', {
          x: padL + idx * step, y: padT, width: step, height: innerH, 'class': 'tm-col-today'
        }));
      }
      var yCursor = padT + innerH;
      var daySum = dayTotal(date);
      if (daySum <= 0) {
        // 没有用量的一天也留一根底线，免得时间轴看起来是连续的"有数据日"
        g.appendChild(svgEl('rect', {
          x: x, y: padT + innerH - 1.5, width: barW, height: 1.5,
          fill: 'var(--hair)', 'class': 'tm-bar tm-bar-zero'
        }));
      }
      harnesses.forEach(function (hn) {
        var v = val(cell(date, hn));
        if (v <= 0) return;
        var bh = (v / max) * innerH;
        yCursor -= bh;
        g.appendChild(svgEl('rect', {
          x: x, y: yCursor, width: barW, height: Math.max(bh, 0.8),
          fill: HARNESS_COLOR[hn], 'class': 'tm-bar'
        }));
      });
      // 命中区（比柱子宽，方便 hover）
      var hit = svgEl('rect', { x: padL + idx * step, y: padT, width: step, height: innerH, fill: 'transparent' });
      hit.style.cursor = 'crosshair';
      hit.addEventListener('mousemove', function (e) { showTip(e, date); });
      hit.addEventListener('mouseleave', hideTip);
      hit.addEventListener('touchstart', function (e) {
        if (e.touches[0]) showTip({ clientX: e.touches[0].clientX, clientY: e.touches[0].clientY }, date);
      }, { passive: true });
      g.appendChild(hit);
      svg.appendChild(g);

      if (idx % labelEvery === 0 || idx === list.length - 1) {
        var lt = svgEl('text', {
          x: padL + idx * step + step / 2, y: h - 10, 'text-anchor': 'middle',
          'class': date === today ? 'tm-day-today' : ''
        });
        lt.textContent = mmdd(date);
        svg.appendChild(lt);
      }
    });

    svg.appendChild(svgEl('line', {
      x1: padL, x2: width - padR, y1: padT + innerH, y2: padT + innerH, 'class': 'tm-axis'
    }));

    root.innerHTML = '';
    root.appendChild(svg);
    hideTip();
  }

  function renderLegend() {
    var box = document.getElementById('tmLegend');
    var totals = harnesses.map(function (h) { return { h: h, v: harnessTotal(h) }; });
    var sum = totals.reduce(function (a, b) { return a + b.v; }, 0);
    box.innerHTML = totals.map(function (t) {
      return '<span><i style="background:' + HARNESS_COLOR[t.h] + '"></i>' + HARNESS_LABEL[t.h] +
        ' · ' + text(t.v) + '（' + pct(t.v, sum) + '%）</span>';
    }).join('');
  }

  /* ---------- 横条：来源 / 模型 ---------- */
  function barRow(label, value, max, color) {
    return '<div class="tm-bar-row"><div class="tm-bar-top"><span>' + label + '</span><b>' + text(value) + '</b></div>' +
      '<div class="tm-bar-track"><div class="tm-bar-fill" style="width:' +
      Math.max(1, Math.round((value / max) * 100)) + '%;background:' + color + '"></div></div></div>';
  }

  function renderHarnessBars() {
    var box = document.getElementById('tmHarness');
    var items = harnesses.map(function (h) { return { h: h, v: harnessTotal(h) }; })
      .sort(function (a, b) { return b.v - a.v; });
    var max = items.length ? items[0].v : 1;
    box.innerHTML = items.map(function (it) {
      return barRow(HARNESS_LABEL[it.h], it.v, max, HARNESS_COLOR[it.h]);
    }).join('') || '<p class="tm-empty">暂无数据</p>';
  }

  function renderModelBars() {
    var box = document.getElementById('tmModels');
    var agg = {}, keys = [];
    (DATA.rows || []).forEach(function (r) {
      var v = state.mode === 'all' ? num(r.total) : num(r.fresh) + num(r.out);
      if (!v) return;
      var k = r.harness + '|' + r.model;
      if (!agg[k]) { agg[k] = { harness: r.harness, model: r.model, v: 0 }; keys.push(k); }
      agg[k].v += v;
    });
    var items = keys.map(function (k) { return agg[k]; }).sort(function (a, b) { return b.v - a.v; }).slice(0, 6);
    var max = items.length ? items[0].v : 1;
    box.innerHTML = items.map(function (it) {
      return barRow('<b>' + (it.model || 'unknown') + '</b> <span style="color:var(--muted)">' +
        HARNESS_LABEL[it.harness] + '</span>', it.v, max, HARNESS_COLOR[it.harness]);
    }).join('') || '<p class="tm-empty">暂无数据</p>';
  }

  /* ---------- 表格 ---------- */
  function renderTable() {
    var table = document.getElementById('tmTable');
    var list = rangeDays(isoAdd(TODAY, -13), TODAY).reverse();
    var head = '<tr><th>日期</th><th>合计</th>' + harnesses.map(function (h) {
      return '<th><span class="tm-dot" style="background:' + HARNESS_COLOR[h] + '"></span>' + HARNESS_LABEL[h] + '</th>';
    }).join('') + '<th title="各来源上报的调用次数合计；opencode 目前没有采集调用次数，所以这里不含它，也不代表它为 0">已记录调用</th></tr>';
    var body = list.map(function (d) {
      var calls = 0;
      harnesses.forEach(function (h) { var c = cell(d, h); if (c) calls += num(c.calls); });
      return '<tr><td>' + d + ' <span style="color:var(--muted)">周' + weekday(d) + '</span></td>' +
        '<td class="tm-total">' + text(dayTotal(d)) + '</td>' +
        harnesses.map(function (h) {
          var v = val(cell(d, h));
          return '<td>' + (v ? text(v) : '—') + '</td>';
        }).join('') +
        '<td>' + (calls ? calls : '—') + '</td></tr>';
    }).join('');
    table.querySelector('thead').innerHTML = head;
    table.querySelector('tbody').innerHTML = body || '<tr><td colspan="9">暂无数据</td></tr>';
  }

  /* ---------- 渲染总控 ---------- */
  function renderAll() {
    renderKpis();
    renderChart();
    renderLegend();
    renderHarnessBars();
    renderModelBars();
    renderTable();
  }

  document.querySelectorAll('.tm-seg-btn[data-mode]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      document.querySelectorAll('.tm-seg-btn[data-mode]').forEach(function (b) { b.classList.remove('active'); });
      btn.classList.add('active');
      state.mode = btn.dataset.mode;
      renderAll();
    });
  });
  document.querySelectorAll('.tm-seg-btn[data-days]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      document.querySelectorAll('.tm-seg-btn[data-days]').forEach(function (b) { b.classList.remove('active'); });
      btn.classList.add('active');
      state.range = parseInt(btn.dataset.days, 10) || 0;
      renderAll();
    });
  });

  var rt;
  window.addEventListener('resize', function () {
    clearTimeout(rt);
    rt = setTimeout(renderChart, 120);
  });

  renderAll();
})();
