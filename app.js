(() => {
  'use strict';

  const entries = Array.isArray(window.SITE_ENTRIES)
    ? window.SITE_ENTRIES.filter(item => item && /^\d{4}-\d{2}-\d{2}$/.test(item.date))
        .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id))
    : [];
  // 加密笔记：标题/日期/标签来自 vault/enc.js 里的公开元数据，正文是密文，点开时才解密。
  if (window.SecretNotes && window.SecretNotes.ready) {
    for (const meta of window.SecretNotes.meta) {
      if (!entries.some(item => item.id === meta.id)) {
        entries.push(Object.assign({}, meta, {secret: true, content: ''}));
      }
    }
    entries.sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  }
  const byDay = new Map();
  for (const entry of entries) {
    if (!byDay.has(entry.date)) byDay.set(entry.date, []);
    byDay.get(entry.date).push(entry);
  }
  const today = new Date();
  const todayKey = keyOf(today);
  const page = document.body.dataset.page;
  const $ = selector => document.querySelector(selector);
  const kindName = entry => entry.type === 'diary' ? '生活记录' : '学习笔记';
  // 文字笔记库（notes.html）只收正文是 markdown 的笔记。正文是整份 HTML 的那些
  // 已经归到「图文笔记」（html-notes.html）卡片墙里，不该在这里再出现一遍；
  // 日历与首页仍然照常显示它们，只是这一页不重复列。
  const notes = entries.filter(entry => entry.type === 'note' && entry.format !== 'html');
  const due = notes.filter(entry => entry.review && entry.review <= todayKey)
    .sort((a, b) => a.review.localeCompare(b.review));
  const state = {year: today.getFullYear(), month: today.getMonth(), selected: todayKey, heatYear: today.getFullYear(), noteView: 'all', category: '', query: ''};

  function keyOf(date) {
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
  }
  function dateOf(key) {
    const [year, month, day] = key.split('-').map(Number);
    return new Date(year, month - 1, day, 12);
  }
  function validDate(key) {
    return /^\d{4}-\d{2}-\d{2}$/.test(key || '') && keyOf(dateOf(key)) === key;
  }
  function fmt(key) {
    return new Intl.DateTimeFormat('zh-CN', {year:'numeric', month:'long', day:'numeric'}).format(dateOf(key));
  }
  function itemsOn(key) { return byDay.get(key) || []; }
  function entryUrl(entry) {
    // 整份 HTML 当正文的加密笔记走独立阅读页，其余走手册式阅读页。
    const base = entry && entry.secret && entry.format === 'html' ? './read.html' : './entry.html';
    return `${base}?id=${encodeURIComponent(entry.id)}`;
  }
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function getSetting(key) { try { return localStorage.getItem(key); } catch { return null; } }
  function saveSetting(key, value) { try { localStorage.setItem(key, value); } catch { /* Site still works without local storage. */ } }

  function initShared() {
    const toggle = $('#themeToggle');
    if (getSetting('muse-theme') === 'light') document.body.classList.add('light');
    toggle.textContent = document.body.classList.contains('light') ? '☾' : '☼';
    toggle.addEventListener('click', () => {
      const light = document.body.classList.toggle('light');
      toggle.textContent = light ? '☾' : '☼';
      saveSetting('muse-theme', light ? 'light' : 'dark');
      renderMermaid(document, true);
    });
    $('#footerYear').textContent = today.getFullYear();
  }

  function renderMonth() {
    const grid = $('#calendarGrid');
    if (!grid) return;
    const {year, month} = state;
    $('#monthTitle').textContent = `${year} 年 ${String(month + 1).padStart(2, '0')} 月`;
    grid.replaceChildren();
    const offset = (new Date(year, month, 1).getDay() + 6) % 7;
    const days = new Date(year, month + 1, 0).getDate();
    const cells = Math.ceil((offset + days) / 7) * 7;
    for (let index = 0; index < cells; index++) {
      const day = index - offset + 1;
      if (day < 1 || day > days) {
        const blank = el('div', 'calendar-blank');
        blank.setAttribute('aria-hidden', 'true');
        grid.append(blank);
        continue;
      }
      const key = keyOf(new Date(year, month, day, 12));
      const items = itemsOn(key);
      const cell = el('div', 'calendar-day');
      cell.setAttribute('role', 'gridcell');
      cell.setAttribute('aria-label', `${fmt(key)}，${items.length ? `${items.length} 篇记录` : '无记录'}`);
      cell.setAttribute('aria-selected', String(key === state.selected));
      if (key === todayKey) cell.classList.add('today');
      if (key === state.selected) cell.classList.add('selected');
      if (items.length) cell.classList.add('has-entry');
      cell.append(el('span', 'day-number', String(day)));
      if (items.length) {
        const links = el('div', 'day-entry-list');
        for (const item of items) {
          const link = el('a', `day-entry ${item.type === 'note' ? 'note' : 'diary'}`, item.title);
          link.href = entryUrl(item);
          link.title = item.title;
          link.setAttribute('aria-label', `${kindName(item)}：${item.title}`);
          links.append(link);
        }
        cell.append(links);
      }
      grid.append(cell);
    }
  }
  function changeMonth(offset) {
    const d = new Date(state.year, state.month + offset, 1, 12);
    state.year = d.getFullYear(); state.month = d.getMonth();
    const prefix = `${state.year}-${String(state.month + 1).padStart(2, '0')}-`;
    state.selected = entries.find(item => item.date.startsWith(prefix))?.date || keyOf(d);
    renderMonth();
  }
  function initMonth() {
    if (!$('#calendarGrid')) return;
    $('#prevMonth').addEventListener('click', () => changeMonth(-1));
    $('#nextMonth').addEventListener('click', () => changeMonth(1));
    $('#goToday')?.addEventListener('click', () => {
      state.year = today.getFullYear(); state.month = today.getMonth(); state.selected = todayKey;
      state.heatYear = state.year; renderMonth(); renderYear();
    });
    renderMonth();
  }

  function renderYear() {
    const grid = $('#heatmapGrid');
    if (!grid) return;
    const year = state.heatYear;
    $('#heatmapYear').textContent = `${year} 年`;
    grid.replaceChildren();
    const months = $('#yearMonths'); months.replaceChildren();
    const start = new Date(year, 0, 1, 12);
    start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
    const end = new Date(year, 11, 31, 12);
    end.setDate(end.getDate() + ((7 - end.getDay()) % 7));
    const cursor = new Date(start);
    let count = 0;
    for (let index = 0; cursor <= end; index++, cursor.setDate(cursor.getDate() + 1)) {
      const key = keyOf(cursor);
      const inYear = cursor.getFullYear() === year;
      const items = itemsOn(key);
      const cell = el(inYear ? 'button' : 'span', inYear ? 'heat-cell' : 'heat-blank');
      if (inYear) {
        cell.type = 'button';
        const level = Math.min(items.length, 4);
        cell.classList.add(`level-${level}`);
        if (key > todayKey) cell.classList.add('future');
        cell.setAttribute('aria-label', `${fmt(key)}，${items.length ? `${items.length} 篇记录` : '无记录'}`);
        cell.title = `${fmt(key)} · ${items.length ? `${items.length} 篇记录` : '无记录'}`;
        cell.addEventListener('click', () => {
          if (page === 'home') {
            location.href = `./calendar.html?date=${key}#month-view`;
          } else {
            const chosen = dateOf(key);
            state.year = chosen.getFullYear();
            state.month = chosen.getMonth();
            state.selected = key;
            renderMonth();
            $('#month-view').scrollIntoView({behavior:'smooth', block:'start'});
          }
        });
        if (cursor.getDate() === 1) {
          const label = el('span', '', `${cursor.getMonth() + 1}月`);
          label.style.gridColumn = String(Math.floor(index / 7) + 1);
          months.append(label);
        }
        count += items.length;
      } else cell.setAttribute('aria-hidden', 'true');
      grid.append(cell);
    }
    const weeks = Math.ceil(grid.children.length / 7);
    months.style.setProperty('--weeks', String(weeks));
    $('#yearStats').textContent = `${[...byDay.keys()].filter(key => key.startsWith(`${year}-`)).length} 个有记录的日子 · ${count} 篇记录`;
    renderYearChapters();
  }
  function renderYearChapters() {
    const grid = $('#yearMonthGrid');
    if (!grid) return;
    grid.replaceChildren();
    for (let month = 0; month < 12; month++) {
      const prefix = `${state.heatYear}-${String(month + 1).padStart(2, '0')}-`;
      const monthEntries = entries.filter(item => item.date.startsWith(prefix));
      const days = new Set(monthEntries.map(item => item.date)).size;
      const button = el('button', 'chapter-card'); button.type = 'button';
      button.append(el('span', 'chapter-number', String(month + 1).padStart(2, '0')),
        el('strong', '', `${month + 1} 月`),
        el('small', '', days ? `${days} 天有记录 · ${monthEntries.length} 篇` : '等待新的故事'));
      button.addEventListener('click', () => {
        state.year = state.heatYear; state.month = month;
        state.selected = monthEntries[0]?.date || keyOf(new Date(state.year, month, 1, 12));
        renderMonth();
        $('#month-view').scrollIntoView({behavior:'smooth', block:'start'});
      });
      grid.append(button);
    }
  }
  function initYear() {
    if (!$('#heatmapGrid')) return;
    $('#yearPrev').addEventListener('click', () => { state.heatYear--; renderYear(); });
    $('#yearNext').addEventListener('click', () => { state.heatYear++; renderYear(); });
    renderYear();
  }

  function makeCard(entry) {
    const card = el('a', 'entry-card'); card.href = entryUrl(entry);
    const body = el('div');
    const meta = el('div', 'meta');
    const kind = el('span', entry.type === 'note' ? 'note-kind' : '', kindName(entry));
    meta.append(kind, document.createTextNode(fmt(entry.date)));
    if (entry.secret) {
      const badge = el('span', 'lock-badge', '加密');
      badge.setAttribute('title', '封存档案 · 正文需要口令');
      meta.append(badge);
      card.classList.add('is-locked');
    }
    body.append(meta);
    if (entry.type === 'note') body.append(el('div', 'category-line', entry.category || '未分类'));
    body.append(el('h3', '', entry.title));
    if (entry.summary) body.append(el('p', '', entry.summary));
    const arrow = el('span', 'arrow', '↗'); arrow.setAttribute('aria-hidden', 'true');
    card.append(body, arrow);
    return card;
  }
  function renderRecent() {
    const list = $('#recentList');
    if (!list) return;
    list.replaceChildren();
    for (const entry of entries.slice(0, 5)) list.append(makeCard(entry));
    if (!entries.length) list.append(el('p', 'empty-message', '还没有记录。写下一篇 Markdown，让这里亮起来。'));
  }
  function renderDue() {
    const list = $('#dueList');
    if (!list) return;
    list.replaceChildren();
    if (!due.length) { list.append(el('p', 'due-empty', '今天没有到期的笔记。去翻翻日历吧。')); return; }
    for (const entry of due.slice(0, 3)) {
      const link = el('a', 'due-item'); link.href = entryUrl(entry);
      link.append(el('strong', '', entry.title), el('span', '', `计划复习 · ${fmt(entry.review)}`));
      list.append(link);
    }
  }
  function renderQuote() {
    const quotes = [
      '“把平凡的一天留住，\n它就有了自己的光。”',
      '“慢一点也没关系，\n你正在走自己的路。”',
      '“那些很小的进步，\n也值得被好好看见。”',
      '“今天不必完整，\n只要真实地度过。”',
      '“写下来，不是为了记住一切，\n是为了有一天能温柔地回望。”',
      '“生活里的微光，\n常常藏在不经意间。”',
      '“让今天成为今天，\n不必急着把它变成明天。”',
      '“有些答案，会在下一次翻阅时出现。”',
      '“留一点空白，\n给还没发生的好事。”',
      '“值得珍藏的，不止是特别的日子。”',
      '“一页一页，\n都是认真生活的痕迹。”'
    ];
    const now = new Date();
    const pick = key => { let hash = 2166136261; for (const digit of key) hash = Math.imul(hash ^ digit.charCodeAt(0), 16777619); return (hash >>> 0) % quotes.length; };
    const yesterday = new Date(now); yesterday.setDate(yesterday.getDate() - 1);
    const chosen = pick(keyOf(now));
    $('#dailyQuote').textContent = quotes[chosen === pick(keyOf(yesterday)) ? (chosen + 1) % quotes.length : chosen];
  }
  function initDogSprite() {
    const sprite = $('#dogSprite');
    if (!sprite) return;
    const showMissing = () => {
      sprite.hidden = true;
      $('#dogAssetHint').hidden = false;
    };
    sprite.addEventListener('error', showMissing);
    if (sprite.complete && sprite.naturalWidth === 0) showMissing();
  }

  function initNotes() {
    const grid = $('#categoryGrid');
    if (!grid) return;
    const params = new URLSearchParams(location.search);
    const requested = params.get('category');
    const categories = [...new Set(notes.map(item => item.category || '未分类'))];
    if (categories.includes(requested)) { state.noteView = 'category'; state.category = requested; }
    else if (params.get('due') === '1') state.noteView = 'due';
    const choices = [{kind:'all',name:'',label:'全部笔记',symbol:'✦',count:notes.length},
      ...categories.map((name,index) => ({kind:'category',name,label:name,symbol:['⌘','◇','☷','✳','◈'][index % 5],count:notes.filter(item => (item.category || '未分类') === name).length}))];
    function renderCategories() {
      grid.replaceChildren();
      for (const choice of choices) {
        const button = el('button', 'category-card'); button.type = 'button';
        const active = choice.kind === state.noteView && (choice.kind !== 'category' || choice.name === state.category);
        if (active) button.classList.add('active');
        button.setAttribute('aria-pressed', String(active));
        button.append(el('span','category-symbol',choice.symbol));
        const info = el('span'); info.append(el('strong','',choice.label),el('small','',`${choice.count} 篇笔记`));
        button.append(info);
        button.addEventListener('click', () => { state.noteView = choice.kind; state.category = choice.name; renderCategories(); renderLibrary(); });
        grid.append(button);
      }
    }
    function renderLibrary() {
      const list = $('#notesList'); list.replaceChildren();
      const visible = notes.filter(item => (state.noteView === 'all' ||
        (state.noteView === 'due' ? !!item.review && item.review <= todayKey : (item.category || '未分类') === state.category)) &&
        (!state.query || [item.title,item.summary,item.category,...(item.tags || []),item.content].join(' ').toLocaleLowerCase().includes(state.query)));
      $('#libraryHeading').textContent = state.noteView === 'all' ? '全部学习笔记' : state.noteView === 'due' ? '今天待复习' : state.category;
      $('#libraryCount').textContent = `${visible.length} 篇`;
      $('#notesEmpty').hidden = !!visible.length;
      $('#showDue').setAttribute('aria-pressed', String(state.noteView === 'due'));
      $('#showDue').firstChild.textContent = state.noteView === 'due' ? '查看全部笔记 ' : '只看待复习 ';
      for (const item of visible) list.append(makeCard(item));
    }
    $('#noteSearch').addEventListener('input', event => { state.query = event.target.value.trim().toLocaleLowerCase(); renderLibrary(); });
    $('#showDue').addEventListener('click', () => { state.noteView = state.noteView === 'due' ? 'all' : 'due'; renderCategories(); renderLibrary(); $('#libraryTitle').scrollIntoView({behavior:'smooth'}); });
    $('#notesDueSummary').textContent = due.length ? `有 ${due.length} 篇笔记到了回看的时候。先试着回答，再翻开原文。` : '今天没有到期的笔记。翻一篇感兴趣的内容也很好。';
    renderCategories(); renderLibrary();
  }

  function escapeHTML(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  }
  function inline(raw) {
    const codeSlots = [];
    const withoutCode = String(raw).replace(/`([^`\n]+)`/g, (_match, code) => {
      const index = codeSlots.push(`<code>${escapeHTML(code)}</code>`) - 1;
      return `\uE000${index}\uE001`;
    });
    let html = escapeHTML(withoutCode);
    html = html.replace(/==([^=\n]+)==/g, '<mark class="md-highlight">$1</mark>');
    html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/\*([^*]+)\*/g, '<em>$1</em>');
    /* 图片要先于链接处理，否则 ![...](...) 会被链接规则啃掉一半。
       data:image/...;base64 是给加密笔记用的内嵌图：图随正文一起加密，不外链、不落盘。 */
    html = html.replace(/!\[([^\]]*)\]\((https?:\/\/[^\s<>)"']+|\.{0,2}\/[\w\-./%]+|data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=]+)\)/g,
      '<img src="$2" alt="$1" loading="lazy" decoding="async">');
    html = html.replace(/\[([^\]]+)\]\((https?:\/\/[^\s<>)"']+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    html = html.replace(/\[([^\]]+)\]\(#([\p{L}\p{N}_-]+)\)/gu, '<a href="#$2">$1</a>');
    return html.replace(/\uE000(\d+)\uE001/g, (_match, index) => codeSlots[Number(index)] || '');
  }
  function headingSlug(raw) {
    return String(raw).replace(/`([^`]*)`/g, '$1').replace(/\*\*|\*/g, '')
      .toLowerCase().replace(/[^\p{L}\p{N}_ -]/gu, '').trim().replace(/\s+/g, '-');
  }
  function highlightCode(source, language) {
    const js = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b(?:const|let|var|return|function|async|await|if|else|for|of|new|class|export|import|from|try|catch|throw|true|false|null|undefined)\b|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][\w$]*(?=\s*\()/g;
    const css = /\/\*[\s\S]*?\*\/|#[\da-fA-F]{3,8}\b|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[.#][\w-]+(?=\s*[{,:])|\b[\w-]+(?=\s*:)|\b\d+(?:\.\d+)?(?:px|rem|em|%|vh|vw)?\b/g;
    const html = /<!--[\s\S]*?-->|<\/?[A-Za-z][\w-]*|\/?>|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b[\w-]+(?==)/g;
    const java = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|@\w+|\b(?:public|private|protected|class|new|return|if|else|try|catch|throw|final|static|void|long|int|boolean|true|false|null|this|extends|implements|import|package)\b|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][\w$]*(?=\s*\()/g;
    const lua = /--[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b(?:local|if|then|else|elseif|end|return|and|or|not|false|true|nil|function)\b|\b\d+\b|\b[A-Za-z_][\w]*(?=\s*\()/g;
    const sql = /--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|\b(?:SELECT|UPDATE|SET|WHERE|AND|OR|INSERT|INTO|VALUES|FROM|LIMIT|NOW|INTERVAL|MINUTE|NULL|NOT|INDEX|CREATE|UNIQUE|AS|ORDER|BY)\b|\b\d+\b|\b[A-Za-z_][\w]*(?=\s*\()/gi;
    /* 注：三引号 docstring 必须排在普通引号之前，否则 """ 会被拆成两个空串 */
    const py = /#[^\n]*|"""[\s\S]*?"""|'''[\s\S]*?'''|[fFrRbBuU]{0,2}"(?:\\.|[^"\\])*"|[fFrRbBuU]{0,2}'(?:\\.|[^'\\])*'|@[\w.]+|\b(?:def|class|return|if|elif|else|while|for|in|not|and|or|is|None|True|False|try|except|finally|raise|with|as|lambda|pass|break|continue|import|from|global|nonlocal|assert|del|yield|async|await)\b|\b\d+(?:\.\d+)?\b|\b[A-Za-z_]\w*(?=\s*\()/g;
    /* JSON 没有关键字可言：键靠“后面紧跟冒号”判定为 property，值一律 string/number/literal */
    const json = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|\b(?:true|false|null)\b/g;
    /* Shell 也没有统一语法边界：命令名靠“是否处在命令位”判定，普通参数不着色（见下方 isSh 分支） */
    const sh = /#[^\n]*|"(?:\\.|[^"\\])*"|'[^']*'|\$\{[^}]*\}|\$[A-Za-z_]\w*|\$[0-9@*?#!$-]|&&|\|\||\||\b\d+\b|--?[A-Za-z][\w-]*|\b[A-Za-z_][\w.-]*\b/g;
    const lang = String(language).toLowerCase();
    const isPy = /^(py|python|python3)$/.test(lang);
    const isJson = /^(json|jsonc)$/.test(lang);
    const isSh = /^(bash|sh|shell|zsh)$/.test(lang);
    const pattern = /^(js|javascript|ts|typescript|jsx)$/.test(lang) ? js : lang === 'css' ? css : lang === 'html' ? html : lang === 'java' ? java : lang === 'lua' ? lua : lang === 'sql' ? sql : isPy ? py : isJson ? json : isSh ? sh : null;
    if (!pattern) return escapeHTML(source);
    let result = '', last = 0, match;
    while ((match = pattern.exec(source)) !== null) {
      result += escapeHTML(source.slice(last, match.index));
      const token = match[0];
      let kind;
      if (isSh) {
        if (token.startsWith('#')) kind = 'comment';
        else if (/^['"]/.test(token)) kind = 'string';
        else if (token.startsWith('$')) kind = 'property';
        else if (/^-/.test(token)) kind = 'number';
        else if (/^[|&]+$/.test(token)) kind = 'keyword';
        else if (/^(?:if|then|else|elif|fi|for|while|until|do|done|case|esac|in|function|return|break|continue|export|local|readonly|declare|typeset|unset|shift|set|trap)$/.test(token)) kind = 'keyword';
        else {
          const after = source.slice(match.index + token.length);
          if (/^[A-Za-z_]\w*$/.test(token) && /^=(?!=)/.test(after)) kind = 'property';  /* NAME=value 赋值左侧算变量 */
          else {
            /* 命令位：行首，或紧跟在 ; | && || ( { 或 sudo/env/nohup/time/xargs 这类包装命令之后 */
            const before = source.slice(Math.max(0, match.index - 48), match.index);
            kind = /(?:^|[\n;|&({]|\b(?:then|do|else|elif|sudo|env|nohup|time|xargs|exec|command|eval)\s)\s*$/.test(before) ? 'function' : '';
          }
        }
      }
      else if (token.startsWith('//') || token.startsWith('/*') || token.startsWith('<!--') || token.startsWith('--') || (isPy && token.startsWith('#'))) kind = 'comment';
      else if (/^(?:[fFrRbBuU]{1,2})?['"`]/.test(token)) kind = 'string';
      else if (/^-?\d/.test(token) || (lang === 'css' && token.startsWith('#'))) kind = 'number';
      else if (token.startsWith('<') || token === '>' || token === '/>') kind = 'tag';
      else if (/^(?:const|let|var|return|function|async|await|if|else|elseif|then|end|for|of|new|class|export|import|from|try|catch|throw|true|false|null|undefined|public|private|protected|final|static|void|long|int|boolean|this|extends|implements|package|local|and|or|not|nil|def|elif|while|in|is|as|with|except|finally|raise|yield|lambda|pass|break|continue|global|nonlocal|assert|del|None|True|False|SELECT|UPDATE|SET|WHERE|INSERT|INTO|VALUES|FROM|LIMIT|NOW|INTERVAL|MINUTE|NOT|INDEX|CREATE|UNIQUE|AS|ORDER|BY)$/i.test(token)) kind = 'keyword';
      else if (lang === 'css' && /^[.#]/.test(token)) kind = 'selector';
      else if (lang === 'css' || lang === 'html' || token.startsWith('@')) kind = 'property';
      else kind = 'function';
      if (isJson && kind === 'string' && /^\s*:/.test(source.slice(match.index + token.length))) kind = 'property';
      result += kind ? `<span class="tok tok-${kind}">${escapeHTML(token)}</span>` : escapeHTML(token);
      last = pattern.lastIndex;
    }
    return result + escapeHTML(source.slice(last));
  }
  function codeBlock(lines, language) {
    const lang = /^[a-zA-Z0-9+#-]{1,20}$/.test(language) ? language.toLowerCase() : '';
    const labels = {js:'JavaScript',javascript:'JavaScript',ts:'TypeScript',typescript:'TypeScript',css:'CSS',html:'HTML',json:'JSON',jsonc:'JSON',java:'Java',lua:'Lua',sql:'SQL',py:'Python',python:'Python',bash:'Bash',sh:'Shell',shell:'Shell',zsh:'Zsh',mermaid:'MERMAID'};
    const label = Object.hasOwn(labels, lang) ? labels[lang] : (lang ? lang.toUpperCase() : 'CODE');
    if (lang === 'mermaid') {
      return `<div class="md-code md-mermaid"><div class="md-code-head"><span class="code-dots" aria-hidden="true">● ● ●</span><span>MERMAID</span></div><div class="mermaid-body"><pre class="mermaid-src">${escapeHTML(lines.join('\n'))}</pre><div class="mermaid-graph"></div></div></div>`;
    }
    return `<div class="md-code"><div class="md-code-head"><span class="code-dots" aria-hidden="true">● ● ●</span><span>${escapeHTML(label)}</span></div><pre><code>${highlightCode(lines.join('\n'), lang)}</code></pre></div>`;
  }
  function pipeCells(line) {
    const trimmed = line.trim();
    return trimmed.startsWith('|') && trimmed.endsWith('|')
      ? trimmed.slice(1, -1).split('|').map(cell => cell.trim()) : null;
  }
  function markdown(source) {
    const lines = String(source || '').replace(/\r\n/g,'\n').split('\n');
    const output = []; let paragraph = [], list = null, quote = [], code = [], fenced = false, codeLanguage = '';
    const headingIds = new Map();
    /* 标题层级要按「本篇最浅的一级」对齐，不能按 # 的个数硬算：
       正文里没有 h1（标题在 front matter），有的篇从 # 起、有的从 ## 起。
       硬算的话 `# 三、分块大小的选择` 和 `## 3.1 …` 都会落成 h2 —— 正文看着同级，
       左侧目录也排不出父子关系。先扫一遍（跳过代码块）拿到最浅一级，再补偏移。 */
    let topLevel = 5;
    for (let i = 0, inFence = false; i < lines.length; i++) {
      const probeLine = lines[i];
      if (/^```/.test(probeLine)) { inFence = !inFence; continue; }
      if (inFence) continue;
      const probe = /^(#{1,4})\s+(.+)$/.exec(probeLine);
      if (probe && probe[1].length < topLevel) topLevel = probe[1].length;
    }
    if (topLevel > 4) topLevel = 1;
    const flushParagraph = () => { if (paragraph.length) { output.push(`<p>${inline(paragraph.join(' '))}</p>`); paragraph = []; } };
    const flushList = () => { if (list) { output.push(`</${list}>`); list = null; } };
    const flushQuote = () => { if (quote.length) { output.push(`<blockquote><p>${inline(quote.join(' '))}</p></blockquote>`); quote = []; } };
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/^```/.test(line)) {
        flushParagraph(); flushList(); flushQuote();
        if (fenced) { output.push(codeBlock(code, codeLanguage)); code = []; codeLanguage = ''; fenced = false; }
        else { codeLanguage = line.slice(3).trim().split(/\s+/)[0] || ''; fenced = true; }
        continue;
      }
      if (fenced) { code.push(line); continue; }
      const headers = pipeCells(line);
      const separator = pipeCells(lines[i + 1] || '');
      if (headers?.length && separator?.length === headers.length && separator.every(cell => /^:?-{3,}:?$/.test(cell))) {
        flushParagraph(); flushList(); flushQuote();
        const head = headers.map(cell => `<th scope="col">${inline(cell)}</th>`).join('');
        const rows = [];
        i++;
        while (i + 1 < lines.length) {
          const cells = pipeCells(lines[i + 1]);
          if (!cells || cells.length !== headers.length) break;
          rows.push(`<tr>${cells.map(cell => `<td>${inline(cell)}</td>`).join('')}</tr>`);
          i++;
        }
        output.push(`<div class="md-table-scroll" role="region" aria-label="文章表格" tabindex="0"><table><thead><tr>${head}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`);
        continue;
      }
      if (!line.trim()) { flushParagraph(); flushList(); flushQuote(); continue; }
      if (/^\s*(?:-{3,}|\*{3,})\s*$/.test(line)) { flushParagraph(); flushList(); flushQuote(); output.push('<hr>'); continue; }
      const heading = /^(#{1,4})\s+(.+)$/.exec(line);
      if (heading) {
        flushParagraph(); flushList(); flushQuote();
        const depth = Math.min(5, Math.max(2, heading[1].length - topLevel + 2));
        const base = headingSlug(heading[2]) || 'section';
        const count = headingIds.get(base) || 0;
        headingIds.set(base, count + 1);
        const id = count ? `${base}-${count}` : base;
        output.push(`<h${depth} id="${escapeHTML(id)}">${inline(heading[2])}</h${depth}>`);
        continue;
      }
      const bullet = /^\s*[-*]\s+(.+)$/.exec(line);
      const numbered = /^\s*\d+\.\s+(.+)$/.exec(line);
      if (bullet || numbered) { flushParagraph(); flushQuote(); const target = bullet ? 'ul' : 'ol'; if (list && list !== target) flushList(); if (!list) { list = target; output.push(`<${target}>`); } output.push(`<li>${inline((bullet || numbered)[1])}</li>`); continue; }
      const quoted = /^>\s?(.+)$/.exec(line);
      if (quoted) { flushParagraph(); flushList(); quote.push(quoted[1]); continue; }
      flushList(); flushQuote(); paragraph.push(line.trim());
    }
    flushParagraph(); flushList(); flushQuote();
    if (fenced) output.push(codeBlock(code, codeLanguage));
    return output.join('');
  }
  /* 编辑页（admin.html）复用同一个 Markdown 渲染器，保证"预览"和"线上"是同一套代码 */
  window.SITE_MD = markdown;
  window.SITE_RENDER_MERMAID = renderMermaid;
  /* Mermaid 图表：只在页面上真的出现 ```mermaid 时才去加载 3 MB 的渲染器 */
  let mermaidPromise = null;
  function ensureMermaid() {
    if (window.mermaid) return Promise.resolve(window.mermaid);
    if (!mermaidPromise) {
      mermaidPromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'vendor/mermaid.min.js';
        script.async = true;
        script.onload = () => (window.mermaid ? resolve(window.mermaid) : reject(new Error('mermaid 未挂载')));
        script.onerror = () => reject(new Error('mermaid 加载失败'));
        document.head.append(script);
      });
    }
    return mermaidPromise;
  }
  async function renderMermaid(root, force) {
    const scope = root || document;
    const blocks = Array.from(scope.querySelectorAll('.md-mermaid'));
    if (!blocks.length) return;
    let mermaid;
    try { mermaid = await ensureMermaid(); } catch { return; }
    const dark = !document.body.classList.contains('light');
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: dark ? 'dark' : 'default',
      fontFamily: 'inherit',
      flowchart: { useMaxWidth: true, htmlLabels: true, curve: 'basis' },
      sequence: { useMaxWidth: true }
    });
    let seq = 0;
    for (const block of blocks) {
      if (block.classList.contains('is-rendered') && !force) continue;
      const source = block.querySelector('.mermaid-src');
      const graph = block.querySelector('.mermaid-graph');
      if (!source || !graph) continue;
      try {
        const { svg } = await mermaid.render(`mmd-${Date.now().toString(36)}-${++seq}`, source.textContent);
        graph.innerHTML = svg;
        block.classList.add('is-rendered');
        block.classList.remove('is-render-error');
      } catch (error) {
        graph.innerHTML = '';
        block.classList.add('is-render-error');
      }
    }
  }
  /** 整份 HTML 当正文的加密笔记（可视化页那种）：认一下开头是不是 HTML 文档。 */
  function looksLikeHtmlDoc(text) { return /^\s*<!doctype\s+html|^\s*<html[\s>]/i.test(text); }
  /**
   * 把解出来的整份 HTML 塞进 iframe.srcdoc 渲染，保住它自己的样式与交互。
   * 这些正文都是自己写的笔记、并且已经在本地解过密，所以放开 same-origin
   * 只为了能读到文档高度做自适应；代价是 iframe 里的脚本能碰到本站 DOM。
   */
  function paintHtmlDoc(host, doc) {
    host.replaceChildren();
    const shell = el('div', 'html-doc');
    const frame = document.createElement('iframe');
    frame.className = 'html-doc-frame';
    frame.setAttribute('title', '可视化正文');
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox');
    /* 只量 body：documentElement.scrollHeight 永远不小于 iframe 自身高度，
     * 拿它回写高度会形成「量一次涨一点」的反馈环。 */
    const measure = () => {
      const d = frame.contentDocument;
      if (!d) return 0;
      if (!d.body) return (d.documentElement && d.documentElement.scrollHeight) || 0;
      return Math.max(d.body.scrollHeight, Math.ceil(d.body.getBoundingClientRect().height));
    };
    const fit = () => {
      try {
        const height = Math.max(560, measure() + 8);
        if (Math.abs((parseFloat(frame.style.height) || 0) - height) <= 8) return;
        frame.style.height = height + 'px';
      } catch { /* 读不到就退回默认高度。 */ }
    };
    frame.addEventListener('load', () => {
      fit();
      try { new ResizeObserver(fit).observe(frame.contentDocument.documentElement); } catch { /* 老浏览器没有就算了。 */ }
      try { frame.contentWindow.addEventListener('resize', fit); } catch { /* 同上。 */ }
    });
    frame.srcdoc = doc;
    shell.append(frame);
    host.append(shell);
  }
  /** 加密笔记的阅读页：已解锁就直接渲染，否则先要口令。 */
  function openSecretEntry(entry) {
    const host = $('#articleBody');
    const paint = content => {
      if (looksLikeHtmlDoc(content)) { paintHtmlDoc(host, content); return; }
      host.innerHTML = markdown(content);
      renderMermaid(host);
    };
    if (!window.SecretNotes) { host.textContent = '这篇加密档案需要在站内页面里打开。'; return; }

    window.SecretNotes.content(entry.id).then(content => {
      if (content !== null) { paint(content); return; }

      host.replaceChildren();
      const panel = el('div', 'lock-panel');
      panel.append(el('p', 'lock-eyebrow', 'SEALED FILE · 封存档案'));
      panel.append(el('h2', 'lock-title', '这篇的正文是加密的'));
      panel.append(el('p', 'lock-lede', '列表里的标题和摘要可以公开看，正文只有输入口令才解得开。解密全部在你本机浏览器里完成，密钥不落地也不上传。'));

      const form = document.createElement('form');
      form.className = 'lock-form';
      const input = document.createElement('input');
      input.className = 'lock-input';
      input.type = 'password';
      input.placeholder = '输入口令';
      input.autocomplete = 'current-password';
      input.spellcheck = false;
      input.setAttribute('aria-label', '封存档案口令');
      const submit = el('button', 'lock-submit', '解封 ↗');
      submit.type = 'submit';
      const error = el('p', 'lock-error', '');
      error.setAttribute('role', 'alert');
      form.append(input, submit);
      const rememberLabel = document.createElement('label');
      rememberLabel.className = 'lock-remember';
      const rememberBox = document.createElement('input');
      rememberBox.type = 'checkbox';
      rememberLabel.append(rememberBox, document.createTextNode(' 在这台设备记住 30 天（存的是密钥，公用电脑别勾）'));
      panel.append(form, rememberLabel, error);
      host.append(panel);
      input.focus();

      form.addEventListener('submit', async event => {
        event.preventDefault();
        if (!input.value) return;
        submit.disabled = true;
        error.textContent = '正在解封…';
        const content2 = await window.SecretNotes.unlockWith(entry.id, input.value, rememberBox.checked);
        submit.disabled = false;
        if (content2 === null) {
          error.textContent = '口令不对，这份档案解不开。';
          input.select();
          return;
        }
        paint(content2);
      });
    });
  }

  function initReader() {
    if (page !== 'entry') return;
    const id = new URLSearchParams(location.search).get('id');
    const entry = entries.find(item => item.id === id);
    if (!entry) {
      $('#articleTitle').textContent = '找不到这一页';
      $('#articleSummary').textContent = '这篇记录可能已更名或尚未发布。可以从日历或分类笔记重新寻找。';
      $('#articleBody').textContent = '';
      document.title = '找不到记录 · Isaac’s life';
      return;
    }
    // 整份 HTML 当正文的加密笔记，统一走不带站点页头的独立阅读页；
    // 这样卡片墙、分类笔记、日历点进来看到的都是同一个样子。
    if (entry.secret && entry.format === 'html') {
      location.replace('./read.html?id=' + encodeURIComponent(entry.id));
      return;
    }
    $('#articleKind').textContent = entry.type === 'note' ? `${entry.category || '未分类'} · 学习笔记` : '生活记录 · 写给日子的信';
    $('#articleDate').textContent = fmt(entry.date);
    $('#articleTitle').textContent = entry.title;
    $('#articleSummary').textContent = entry.summary || '';
    if (entry.secret) openSecretEntry(entry);
    else { $('#articleBody').innerHTML = markdown(entry.content); renderMermaid($('#articleBody')); }
    const tags = $('#articleTags'); tags.replaceChildren();
    for (const tag of entry.tags || []) tags.append(el('span','',`# ${tag}`));
    const back = $('#readerBack'); back.replaceChildren();
    const link = el('a','',entry.type === 'note' ? '← 返回分类笔记' : '← 返回日历');
    link.href = entry.type === 'note' ? `./notes.html?category=${encodeURIComponent(entry.category || '未分类')}` : `./calendar.html?date=${entry.date}#month-view`;
    back.append(link);
    const editor = $('#readerEdit');
    if (editor) editor.href = `./admin.html?edit=${encodeURIComponent(entry.id)}`;
    document.title = `${entry.title} · Isaac’s life`;
  }

  initShared();
  if (page === 'home') {
    $('#heroDate').textContent = `${today.getMonth() + 1} / ${String(today.getDate()).padStart(2, '0')}`;
    $('#heroWeekday').textContent = `${new Intl.DateTimeFormat('zh-CN', {weekday:'long'}).format(today)} · ${today.getFullYear()} 年`;
    $('#heroEntryHint').textContent = itemsOn(todayKey).length ? `今天有 ${itemsOn(todayKey).length} 篇记录` : '今天，还可以写下一页。';
    renderQuote(); initDogSprite(); renderRecent(); renderDue();
  }
  if (page === 'calendar') {
    const requested = new URLSearchParams(location.search).get('date');
    if (validDate(requested)) {
      state.selected = requested;
      const d = dateOf(requested);
      state.year = d.getFullYear(); state.month = d.getMonth(); state.heatYear = state.year;
    }
  }
  initMonth(); initYear(); initNotes(); initReader();
})();
