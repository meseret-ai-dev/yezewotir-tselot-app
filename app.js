import { APP_NAME, VERSE, INTRO } from './config.js';
import { createApi, isConfigured } from './api.js';
import { DAYS, weekday, today, serviceDay, rotationNumbers } from './day.js';

const TABS = [['tselot', 'ፀሎት'], ['drsha', 'የዛሬ ጸሎት'], ['mezmur', 'መዝሙረ'], ['sene', 'ስነ ፅሑፍ'], ['about', 'ስለ እኛ']];
const FAILED = 'አልተሳካም። ኢንተርኔትዎን ያረጋግጡና እንደገና ይሞክሩ።';

// Cards without a cover picture: a big letter on a coloured tile.
// Books not listed here use the first letter of their name.
const TILE_COLORS = ['#8a5a12', '#6e1726', '#3b3a7a', '#4a2a6a', '#1f4e5f', '#2e6b40', '#7a1b4f', '#6e1726', '#1f4e5f', '#2e6b40', '#2e6b40'];
const TILE_LETTERS = { 'የዘወትር ፀሎት': 'ፀ', 'ጸሎተ ኪዳን': 'ኪ', 'ፀሎት ለልጆች': 'ል', 'ጸሎተ ምሕላ': 'ም' };

// Cards hidden for now. They stay in the database; to show one again, put // in front of its line.
const HIDDEN_BOOKS = [
  'መልክአ ማርያም',
  'ጸሎተ ምሕላ',
];

const root = document.getElementById('app');
let api, me, group;
let cache = {};              // data already loaded, by name
let currentUser;             // undefined = not known yet, null = signed out
let screenNo = 0;            // rises on every navigation, so a slow old screen never replaces a newer one
let stopWatching = () => {};  // ends the live updates of the sign-up screen
let showLatin = false;
const mz = { q: '', singer: '', favOnly: false, open: null, size: Number(localStorage.getItem('lyricsSize')) || 18 };

// ---------------------------------------------------------------- helpers

// h('div', { class: 'x', onclick: fn }, child, ...) — text is always added as text, never as HTML.
function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat().filter((c) => c != null && c !== false));
  return el;
}

const isEditor = () => me.role !== 'member';
const isAdmin = () => me.role === 'admin';
const safeUrl = (u) => (/^https:\/\//i.test(u || '') ? u : null);
const loading = () => h('p', { class: 'loading' }, 'በመጫን ላይ…');
const empty = (text) => h('p', { class: 'empty' }, text);
const backLink = (href, text = '‹ ተመለስ') => h('a', { class: 'btn red back', href }, text);
const outLink = (href, text, cls = 'btn red') => h('a', { class: cls, href, target: '_blank', rel: 'noopener noreferrer' }, text);

let toastTimer;
function toast(text) {
  const el = document.getElementById('toast');
  el.textContent = text;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), 3500);
}
function failed(err, text = FAILED) {
  console.error(err);
  toast(text);
}

// Load once and remember; a failed load is forgotten so it can be tried again.
function get(name) {
  if (!cache[name]) {
    const store = cache;
    store[name] = api[name]();
    store[name].catch(() => delete store[name]);
  }
  return cache[name];
}

function cross() {
  const box = h('div', { 'aria-hidden': 'true' });
  box.innerHTML = '<svg width="52" height="64" viewBox="0 0 58 72"><g fill="none" stroke="#d4a637" stroke-width="3" stroke-linejoin="round"><path d="M29 4v64M9 26h40"/><path d="M29 4l-6 7 6 7 6-7zM29 54l-6 7 6 7 6-7zM9 26l7-6 7 6-7 6zM49 26l-7-6-7 6 7 6z" fill="#d4a637"/><circle cx="29" cy="26" r="9"/></g></svg>';
  return box;
}

// Needs a second tap within 4 seconds before it does anything.
function deleteButton(label, action) {
  let armed = false;
  const btn = h('button', { type: 'button', class: 'btn red', onclick: async () => {
    if (!armed) {
      armed = true;
      btn.textContent = 'እንደገና ይንኩ — ይጠፋል';
      setTimeout(() => { armed = false; btn.textContent = label; }, 4000);
      return;
    }
    btn.disabled = true;
    try { await action(); } catch (e) { failed(e); btn.disabled = false; }
  } }, label);
  return btn;
}

function field(f) {
  const { label, name, options, rows, ...attrs } = f;
  const input = options
    ? h('select', { name }, options.map(([v, text]) => h('option', { value: v }, text)))
    : h(rows ? 'textarea' : 'input', { name, rows, ...attrs });
  if (options && attrs.value != null) input.value = attrs.value;
  return h('label', { class: 'field' }, label, input);
}

// The two prayer boxes keep their empty lines, because they are matched line by line.
const formValues = (form) => Object.fromEntries([...new FormData(form)].map(([k, v]) => {
  const text = v.replace(/\r\n/g, '\n');
  return [k, k === 'am' || k === 'ph' ? text : text.trim()];
}));

// The bottom sheet used for every add/edit form except songs, which open inline.
// onSave may throw an Error with .userText to show a message inside the form.
function openSheet({ title, fields, onSave, extra }) {
  closeSheet();
  const error = h('p', { class: 'error', role: 'alert' });
  const saveBtn = h('button', { class: 'btn main' }, 'አስቀምጥ');
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    error.textContent = '';
    saveBtn.disabled = true;
    try {
      await onSave(formValues(form));
      closeSheet();
      toast('ተቀምጧል');
      render();
    } catch (err) {
      console.error(err);
      error.textContent = err.userText || FAILED;
      saveBtn.disabled = false;
    }
  } },
  h('h2', {}, title), fields.map(field), error,
  h('div', { class: 'pair' }, h('button', { type: 'button', class: 'btn', onclick: closeSheet }, 'ሰርዝ'), saveBtn),
  extra);
  document.body.append(h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, form));
  form.querySelector('input, textarea, select')?.focus();
}
function closeSheet() { document.querySelector('.sheet')?.remove(); }
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });

// ---------------------------------------------------------------- sign-in

function showLogin(notice) {
  const status = h('p', { class: 'notice', role: 'status', hidden: !notice }, notice || '');
  const say = (text) => { status.textContent = text; status.hidden = false; };
  const btn = h('button', {}, 'የመግቢያ ሊንክ ላክልኝ');
  const email = h('input', { type: 'email', name: 'email', required: true, autocomplete: 'email', placeholder: 'you@example.com' });
  root.replaceChildren(h('div', { class: 'login' },
    cross(),
    h('h1', {}, APP_NAME),
    h('span', { class: 'verse' }, VERSE),
    h('p', {}, INTRO),
    h('form', { onsubmit: async (e) => {
      e.preventDefault();
      btn.disabled = true;
      try {
        await api.sendLink(email.value.trim().toLowerCase());
        say('የመግቢያ ሊንኩ ወደ ኢሜይልዎ ተልኳል። ኢሜይልዎን ከፍተው ሊንኩን ይንኩ።');
      } catch (err) {
        console.error(err);
        say(err.status === 429 ? 'ብዙ ሙከራ ተደርጓል። ጥቂት ቆይተው እንደገና ይሞክሩ።' : FAILED);
      }
      btn.disabled = false;
    } }, h('label', {}, 'ኢሜይል', email), btn),
    status,
    h('p', { class: 'small' }, 'አዲስ አባል ነዎት? የቡድኑን አስተዳዳሪ ይጠይቁ — ኢሜይልዎን ወደ አባላት ዝርዝር ያስገባሉ።')));
}

function showMessage(text, button, action) {
  root.replaceChildren(h('div', { class: 'login' }, cross(), h('h1', {}, APP_NAME), h('p', {}, text),
    button && h('button', { onclick: action }, button)));
}

async function signOut() {
  try { await api.signOut(); } catch (e) { failed(e); }
}

// ---------------------------------------------------------------- navigation
// Addresses look like #/tselot/<book>/<text>, so the phone's back button works.

const route = () => location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);

async function render() {
  if (!me) return;
  stopWatching();
  stopWatching = () => {};
  const mine = ++screenNo;
  const [first, ...args] = route();
  const tab = TABS.some(([k]) => k === first) ? first : 'tselot';
  const main = h('main', {}, loading());
  const role = isAdmin() ? 'አስተዳዳሪ' : isEditor() ? 'ኤዲተር' : null;
  root.replaceChildren(
    h('header', {},
      h('div', {}, h('h1', {}, TABS.find(([k]) => k === tab)[1]), h('div', { class: 'group' }, group.name)),
      role && h('span', { class: 'badge' }, role)),
    main,
    h('nav', {}, TABS.map(([k, label]) => h('a', { href: '#/' + k, class: k === tab && 'on', 'aria-current': k === tab && 'page' }, label))));
  try {
    const content = await SCREENS[tab](...args);
    if (mine === screenNo) main.replaceChildren(...[content].flat().filter(Boolean));
  } catch (err) {
    console.error(err);
    if (mine === screenNo) main.replaceChildren(empty(FAILED), h('button', { class: 'btn main wide', onclick: render }, 'እንደገና ሞክር'));
  }
}

window.addEventListener('hashchange', () => { closeSheet(); window.scrollTo(0, 0); render(); });

// ---------------------------------------------------------------- ፀሎት

const textHref = (t) => `#/tselot/${t.book_id}/${t.id}`;

async function tselotScreen(bookId, textId) {
  const [allBooks, texts] = await Promise.all([get('books'), get('texts')]);
  const books = allBooks.filter((b) => !HIDDEN_BOOKS.includes(b.name));
  const book = books.find((b) => b.id === bookId);
  if (!book) return tselotHome(books, texts);
  const inBook = texts.filter((t) => t.book_id === book.id);
  // A book with a single prayer opens it directly.
  const text = inBook.find((t) => t.id === textId) || (inBook.length === 1 ? inBook[0] : null);
  return text ? prayerScreen(book, text, inBook.length === 1) : bookScreen(book, inBook, books);
}

function tselotHome(books, texts) {
  const day = weekday(today(group));
  const now = books.flatMap((b) => texts.filter((t) => t.book_id === b.id && t.weekday === day))[0];
  return [h('div', { class: 'stack' },
    now && h('span', { class: 'section' }, 'የዕለቱ ፀሎት'),
    now && h('a', { class: 'today', href: textHref(now) }, h('b', {}, now.title), h('span', {}, `የ${DAYS[day - 1]} ፀሎት · ይክፈቱ`)),
    h('span', { class: 'section' }, 'የፀሎት መጻሕፍት'),
    h('div', { class: 'grid' }, books.map((b) => h('a', { class: 'card', href: '#/tselot/' + b.id },
      b.cover_url
        ? h('img', { src: b.cover_url, alt: '', loading: 'lazy' })
        : h('span', { class: 'tile', 'aria-hidden': 'true', style: `background:${TILE_COLORS[Math.max(0, b.sort_order - 1) % TILE_COLORS.length]}` }, TILE_LETTERS[b.name] || [...b.name][0]),
      h('span', { class: 'name' }, b.name))))),
  addButton(() => editPrayer(books))];
}

function bookScreen(book, texts, books) {
  const day = weekday(today(group));
  return [h('div', { class: 'stack' },
    backLink('#/tselot', '‹ ሁሉም ፀሎቶች'),
    h('h2', { class: 'title' }, book.name),
    texts.length ? texts.map((t) => h('a', { class: 'item' + (t.weekday === day ? ' now' : ''), href: textHref(t) },
      t.title, t.weekday === day && h('span', { class: 'badge' }, 'ዛሬ'))) : empty('ገና ምንም አልገባም።')),
  addButton(() => editPrayer(books, book))];
}

async function prayerScreen(book, text, single) {
  const lines = await api.lines(text.id);
  const hasLatin = lines.some((l) => l.ph);
  const panel = h('div');
  const toggle = h('button', { class: 'btn pill', onclick: () => { showLatin = !showLatin; draw(); } });
  const draw = () => {
    const both = hasLatin && (book.for_kids || showLatin);
    toggle.textContent = showLatin ? 'የላቲን ፊደል ደብቅ' : 'በላቲን ፊደል አሳይ';
    toggle.classList.toggle('on', showLatin);
    panel.className = 'panel' + (both ? ' both' : '');
    panel.replaceChildren(...(lines.length
      ? lines.map((l) => h('div', { class: 'line' }, h('div', { class: 'am' }, l.am), both && l.ph && h('div', { class: 'ph', lang: 'am-Latn' }, l.ph)))
      : [h('p', { class: 'muted' }, 'የፀሎቱ ጽሑፍ እዚህ ይገባል — ኤዲተሮች ያስገቡታል')]));
  };
  draw();
  return h('div', { class: 'stack' },
    single ? backLink('#/tselot', '‹ ሁሉም ፀሎቶች') : backLink('#/tselot/' + book.id),
    h('h2', { class: 'title' }, text.title),
    text.title !== book.name && h('span', { class: 'muted' }, book.name),
    hasLatin && !book.for_kids && toggle,
    panel,
    isEditor() && h('button', { class: 'btn red back', onclick: () => editPrayer(null, book, text, lines) }, 'አስተካክል'));
}

// One line of Latin letters belongs to one line of Amharic, so both boxes are matched line by line.
function editPrayer(books, book, text, lines = []) {
  const latin = lines.some((l) => l.ph) ? lines.map((l) => l.ph || '').join('\n') : '';
  openSheet({
    title: text ? 'ፀሎቱን አስተካክል' : 'አዲስ ፀሎት',
    fields: [
      ...(text ? [] : [{ label: 'የፀሎት መጽሐፍ', name: 'book_id', value: (book || books[0])?.id, options: books.map((b) => [b.id, b.name]) }]),
      { label: 'ርዕስ', name: 'title', required: true, value: text?.title },
      { label: 'የፀሎቱ ጽሑፍ', name: 'am', rows: 8, value: lines.map((l) => l.am).join('\n') },
      { label: 'በላቲን ፊደል (ካለ) — ከአማርኛው ጋር መስመር በመስመር', name: 'ph', rows: 5, value: latin },
    ],
    async onSave(v) {
      const am = v.am.trimEnd() ? v.am.trimEnd().split('\n') : [], ph = v.ph.trim() ? v.ph.split('\n') : [];
      while (ph.length > am.length && !ph.at(-1).trim()) ph.pop();
      if (ph.length && ph.length !== am.length) {
        throw Object.assign(new Error('line count'), { userText: `የመስመሮቹ ቁጥር እኩል አይደለም፦ አማርኛ ${am.length}፣ ላቲን ${ph.length}።` });
      }
      const row = { title: v.title, lines: am.map((a, i) => ({ am: a.trim(), ph: (ph[i] || '').trim() })) };
      if (text) row.id = text.id;
      else {
        const texts = await get('texts');
        row.book_id = v.book_id;
        row.sort_order = Math.max(0, ...texts.filter((t) => t.book_id === v.book_id).map((t) => t.sort_order)) + 1;
      }
      await api.saveText(row);
      delete cache.texts;
    },
  });
}

const addButton = (onclick) => isEditor() && h('button', { class: 'fab', onclick }, '+ አዲስ');

// ---------------------------------------------------------------- የዛሬ ጸሎት

async function drshaScreen() {
  const screen = screenNo;
  const { date, next } = serviceDay(group);
  const [polls, options, members, firstClaims] = await Promise.all([get('polls'), get('pollOptions'), get('members'), api.claims(date)]);
  const nameMap = (list) => Object.fromEntries(list.map((m) => [m.user_id, m.display_name]));
  let names = nameMap(members), claims = firstClaims, busy = false;
  const box = h('div', { class: 'stack', 'data-day': date });

  // Every poll with its options for this day; rotating polls make theirs from the date.
  const list = polls.map((p) => {
    const own = options.filter((o) => o.poll_id === p.id);
    if (!p.rotation) return { ...p, opts: own };
    const elsewhere = new Set(options.filter((o) => o.poll_id === p.exclude_from_poll).map((o) => o.option_key));
    const numbers = rotationNumbers(p.rotation, date);
    return { ...p, title: `${p.title} · ${numbers[0]}–${numbers.at(-1)}`,
      opts: numbers.map((n) => ({ option_key: String(n), label: p.rotation.label.replace('{n}', n), max_takers: p.rotation.max_takers || null, fixed: elsewhere.has(String(n)) })) };
  });

  // Fetch the sign-ups again. Several can run at once; an older answer never replaces a newer one.
  let asked = 0, shown = 0;
  const reload = async () => {
    const n = ++asked;
    const fresh = await api.claims(date);
    if (fresh.some((c) => !names[c.user_id])) { // someone who joined after this page was opened
      delete cache.members;
      names = nameMap(await get('members'));
    }
    if (n < shown) return;
    shown = n;
    if (JSON.stringify(fresh) === JSON.stringify(claims)) return;
    claims = fresh;
    draw();
  };

  const tap = async (p, o, isMine) => {
    if (busy) return;
    if (serviceDay(group).date !== date) return render(); // the day changed while the page was open
    busy = true;
    let problem;
    try {
      await (isMine ? api.giveBack : api.take)(date, p.id, o.option_key);
    } catch (e) { problem = e; }
    try { await reload(); } catch (e) { problem ||= e; }
    busy = false;
    if (problem) failed(problem, problem.code === 'P0001' && /already taken/.test(problem.message) ? 'ይህ ቀድሞ ተይዟል።' : FAILED);
  };

  function draw() {
    const mine = [];
    const cards = list.map((p, i) => h('section', { class: 'poll' },
      h('span', { class: 'num' }, `ምርጫ ${i + 1}`),
      h('h2', {}, p.title),
      p.note && h('p', { class: 'note' }, p.note),
      h('div', { class: 'opts' + (p.opts.length > 3 ? ' two' : '') }, p.opts.map((o) => {
        const takers = claims.filter((c) => c.poll_id === p.id && c.option_key === o.option_key);
        const others = takers.filter((c) => c.user_id !== me.user_id);
        const isMine = takers.length > others.length;
        const full = !isMine && (o.fixed || (o.max_takers && takers.length >= o.max_takers));
        if (isMine) mine.push(o.label);
        const status = isMine ? '✓ የእርስዎ' + (others.length ? ` · +${others.length}` : '')
          : o.fixed ? 'በቋሚው ዝርዝር ውስጥ'
          : full ? 'ተይዟል · ' + others.map((c) => names[c.user_id] || '—').join('፣ ')
          : o.max_takers ? 'ክፍት ነው'
          : takers.length ? `${takers.length} ሰዎች` : 'ይቀላቀሉ';
        return h('button', { class: 'opt' + (isMine ? ' mine' : full ? ' full' : ''), disabled: Boolean(full), 'aria-pressed': String(isMine),
          onclick: () => tap(p, o, isMine) }, h('b', {}, o.label), h('span', {}, status));
      }))));
    box.replaceChildren(
      h('div', { class: 'day' },
        h('b', {}, `የ${DAYS[weekday(date) - 1]} ጸሎት${next ? ' (ለነገ)' : ''}`),
        h('span', { class: 'note' }, `ዝርዝሩ ከ${group.day_switch_time.slice(0, 5)} በኋላ ለቀጣዩ ቀን በራሱ ይዘጋጃል — በየቀኑ መለጠፍ አያስፈልግም።`),
        h('span', { class: 'mine' }, mine.length ? 'የእርስዎ ድርሻ፦ ' + mine.join('፣ ') : 'እስካሁን ምንም አልመረጡም — ከታች ይምረጡ።')),
      ...cards);
  }
  draw();
  if (screen === screenNo) { // not when the user already went to another tab
    let timer;
    const stop = api.watchClaims(() => { // a short wait turns a burst of changes into one refresh
      clearTimeout(timer);
      timer = setTimeout(() => reload().catch(console.error), 200);
    });
    stopWatching = () => { clearTimeout(timer); stop(); };
  }
  return box;
}

// ---------------------------------------------------------------- መዝሙረ

const songTitle = (s) => s.title_am || s.title_latin;

async function mezmurScreen() {
  const [songs, favList] = await Promise.all([get('songs'), get('favorites')]);
  const favs = new Set(favList);
  const formBox = h('div'), listBox = h('div'), count = h('span');
  const page = h('div', { class: 'stack' });
  const setSize = (n) => {
    mz.size = Math.min(28, Math.max(14, n));
    localStorage.setItem('lyricsSize', mz.size);
    page.style.setProperty('--lyrics', mz.size + 'px');
  };
  setSize(mz.size);

  const singers = [...new Set(songs.map((s) => s.singer).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'am'));
  if (!singers.includes(mz.singer)) mz.singer = '';
  const singerSelect = h('select', { 'aria-label': 'ዘማሪ', onchange: (e) => { mz.singer = e.target.value; mz.open = null; draw(); } },
    h('option', { value: '' }, 'ሁሉም ዘማሪዎች'), singers.map((s) => h('option', { value: s }, s)));
  singerSelect.value = mz.singer;
  const favBtn = h('button', { onclick: () => { mz.favOnly = !mz.favOnly; draw(); } }, '★ ተወዳጅ');

  const toggleFav = async (s) => {
    const on = !favs.has(s.id);
    const apply = (v) => { v ? favs.add(s.id) : favs.delete(s.id); cache.favorites = Promise.resolve([...favs]); draw(); };
    apply(on);
    try { await api.setFavorite(s.id, on); } catch (e) { apply(!on); failed(e); }
  };

  const songBody = (s) => {
    const fav = favs.has(s.id), link = safeUrl(s.link);
    const search = 'https://www.youtube.com/results?search_query=' + encodeURIComponent(`${songTitle(s)} ${s.singer}`.trim());
    return h('div', { class: 'body' },
      h('div', { class: 'panel lyrics' }, s.lyrics || h('span', { class: 'muted' }, 'ግጥሙ ገና አልገባም።')),
      h('div', { class: 'row' },
        isEditor() && h('button', { class: 'btn main', onclick: () => openForm(s) }, 'አስተካክል'),
        h('button', { class: 'btn' + (fav ? ' gold' : ''), 'aria-pressed': String(fav), onclick: () => toggleFav(s) }, fav ? '★ ተወዳጅ' : '☆ ተወዳጅ አድርግ'),
        outLink(link || search, 'YouTube ↗')));
  };

  function draw() {
    const q = mz.q.trim().toLowerCase();
    const shown = songs
      .filter((s) => (!q || [s.title_am, s.title_latin, s.singer, s.lyrics].join('\n').toLowerCase().includes(q))
        && (!mz.singer || s.singer === mz.singer) && (!mz.favOnly || favs.has(s.id)))
      .sort((a, b) => a.singer.localeCompare(b.singer, 'am') || songTitle(a).localeCompare(songTitle(b), 'am'));
    favBtn.className = 'btn' + (mz.favOnly ? ' gold' : '');
    favBtn.setAttribute('aria-pressed', String(mz.favOnly));
    count.textContent = `${shown.length} / ${songs.length} መዝሙሮች`;
    listBox.replaceChildren(...(shown.length ? shown.map((s, i) => {
      const open = mz.open === s.id;
      return h('div', { class: 'song' },
        h('button', { 'aria-expanded': String(open), onclick: () => { mz.open = open ? null : s.id; draw(); } },
          h('span', { class: 'n' }, String(i + 1)),
          h('span', {},
            h('span', { class: 't' }, songTitle(s), favs.has(s.id) && h('i', {}, ' ★')),
            h('span', { class: 's' }, [s.title_am && s.title_latin, s.singer].filter(Boolean).join(' · '))),
          h('span', { class: 'chev', 'aria-hidden': 'true' }, '›')),
        open && songBody(s));
    }) : [empty('ምንም መዝሙር አልተገኘም።')]));
  }

  const closeForm = () => { stopDictation(); formBox.replaceChildren(); };
  const openForm = (song) => {
    closeForm();
    formBox.replaceChildren(songForm(song, closeForm, (saved) => {
      closeForm();
      delete cache.songs;
      mz.open = saved ? saved.id : null;
      toast(saved ? 'ተቀምጧል' : 'ጠፍቷል');
      render();
    }));
    formBox.scrollIntoView({ block: 'center' });
  };

  page.append(
    h('input', { class: 'search', type: 'search', value: mz.q, placeholder: 'ርዕስ፣ ዘማሪ ወይም ግጥም ይፈልጉ…', 'aria-label': 'ፈልግ',
      oninput: (e) => { mz.q = e.target.value; draw(); } }),
    h('div', { class: 'tools' }, singerSelect, favBtn,
      isEditor() && h('button', { class: 'btn main', onclick: () => (formBox.firstChild ? closeForm() : openForm(null)) }, '+ ጨምር')),
    formBox,
    h('div', { class: 'count' }, count,
      h('span', { class: 'row' }, 'የግጥም መጠን',
        h('button', { class: 'btn', 'aria-label': 'አሳንስ', onclick: () => setSize(mz.size - 2) }, 'A−'),
        h('button', { class: 'btn', 'aria-label': 'አሳድግ', onclick: () => setSize(mz.size + 2) }, 'A+'))),
    listBox);
  draw();
  return page;
}

function songForm(song, onClose, onDone) {
  const error = h('p', { class: 'error', role: 'alert' });
  const saveBtn = h('button', { class: 'btn main' }, 'አስቀምጥ');
  const lyrics = field({ label: 'ግጥም', name: 'lyrics', rows: 7, value: song?.lyrics,
    placeholder: 'ግጥሙን ይጻፉ፣ ይለጥፉ ወይም በድምፅ ይናገሩ። የመስመር ክፍተቶች ይጠበቃሉ።' });
  const form = h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault();
    stopDictation();
    const v = formValues(form);
    if (!v.title_am && !v.title_latin) { error.textContent = 'እባክዎ ርዕስ ያስገቡ።'; return; }
    if (v.link && !safeUrl(v.link)) { error.textContent = 'ሊንኩ በ https:// መጀመር አለበት።'; return; }
    error.textContent = '';
    saveBtn.disabled = true;
    try {
      onDone(await api.saveSong({ ...v, link: v.link || null, ...(song && { id: song.id }) }));
    } catch (err) { console.error(err); error.textContent = FAILED; saveBtn.disabled = false; }
  } },
  h('h2', {}, song ? 'መዝሙሩን አስተካክል' : 'አዲስ መዝሙር ጨምር'),
  field({ label: 'የመዝሙሩ ርዕስ (አማርኛ)', name: 'title_am', value: song?.title_am, placeholder: 'ለምሳሌ፦ አለው ነገር' }),
  field({ label: 'ርዕስ በላቲን ፊደል', name: 'title_latin', value: song?.title_latin, placeholder: 'e.g. Alew Neger' }),
  field({ label: 'ዘማሪ', name: 'singer', value: song?.singer, placeholder: 'ዘማሪ / ዘማሪት…' }),
  field({ label: 'የግጥም ሊንክ (ካለ)', name: 'link', type: 'url', value: song?.link, placeholder: 'https://… ግጥሙ ያለበት ገጽ ወይም ቪዲዮ' }),
  lyrics,
  dictation(lyrics.querySelector('textarea')),
  error,
  h('div', { class: 'row' }, saveBtn,
    h('button', { type: 'button', class: 'btn', onclick: onClose }, 'ሰርዝ'),
    h('span', { class: 'spacer' }),
    song && deleteButton('መዝሙሩን አጥፋ', async () => { stopDictation(); await api.deleteSong(song.id); onDone(null); })));
  return form;
}

// Voice typing, only where the browser has it. Each phrase goes on its own line.
let recognition = null;
function stopDictation() { recognition?.stop(); }
function dictation(textarea) {
  const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Speech) return null;
  const hint = h('span', { class: 'muted' });
  const btn = h('button', { type: 'button', class: 'btn', onclick: () => {
    if (recognition) return stopDictation();
    const r = new Speech();
    r.lang = 'am-ET';
    r.continuous = true;
    r.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const said = e.results[i].isFinal && e.results[i][0].transcript.trim();
        if (said) textarea.value += (textarea.value && !textarea.value.endsWith('\n') ? '\n' : '') + said;
      }
    };
    r.onerror = (e) => { if (e.error !== 'aborted' && e.error !== 'no-speech') failed(e, 'የድምፅ መጻፊያው አልሰራም። የማይክሮፎን ፈቃድ ያረጋግጡ።'); };
    r.onend = () => { recognition = null; draw(); };
    try { r.start(); recognition = r; } catch (e) { failed(e); }
    draw();
  } });
  const draw = () => {
    btn.className = 'btn' + (recognition ? ' live' : '');
    btn.textContent = recognition ? '■ አቁም' : '🎤 በድምፅ ይናገሩ';
    hint.textContent = recognition ? 'እያዳመጥኩ ነው… እያንዳንዱ ሐረግ በአዲስ መስመር ይገባል' : '';
  };
  draw();
  return h('div', { class: 'row' }, btn, hint);
}

// ---------------------------------------------------------------- ስነ ፅሑፍ

const showDate = (iso) => iso && iso.split('-').reverse().join('/');
const teachMeta = (t) => [t.presenter, showDate(t.presented_on)].filter(Boolean).join(' · ');

async function seneScreen(id) {
  const list = await get('teachings');
  const t = list.find((x) => x.id === id);
  if (!t) {
    return [h('div', { class: 'stack' }, list.length ? list.map((x) => h('a', { class: 'teach', href: '#/sene/' + x.id },
      h('span', { class: 'tag' }, x.kind), h('b', {}, x.title), h('span', { class: 'muted' }, teachMeta(x)))) : empty('ገና ምንም አልገባም።')),
    addButton(() => editTeaching())];
  }
  const url = safeUrl(t.source_url);
  return h('div', { class: 'stack' },
    backLink('#/sene'),
    h('h2', { class: 'title' }, t.title),
    h('span', { class: 'muted' }, teachMeta(t)),
    h('span', { class: 'section' }, 'የቡድኑ ማስታወሻ'),
    h('div', { class: 'box soft notes' }, t.notes || h('span', { class: 'muted' }, 'ማስታወሻ ገና አልገባም።')),
    url && outLink(url, 'ሙሉውን ምንጭ ይክፈቱ ↗', 'btn red wide'),
    isEditor() && h('button', { class: 'btn red back', onclick: () => editTeaching(t) }, 'አስተካክል'));
}

function editTeaching(t) {
  openSheet({
    title: t ? 'አስተካክል' : 'አዲስ ትምህርት / ጽሑፍ',
    fields: [
      { label: 'ዓይነት', name: 'kind', value: t?.kind || 'ትምህርት', options: [...new Set(['ትምህርት', 'ጽሑፍ', t?.kind].filter(Boolean))].map((k) => [k, k]) },
      { label: 'ርዕስ', name: 'title', required: true, value: t?.title },
      { label: 'አቅራቢ', name: 'presenter', value: t?.presenter },
      { label: 'ቀን', name: 'presented_on', type: 'date', value: t ? t.presented_on : today(group) },
      { label: 'የቡድኑ ማስታወሻ ወይም ማጠቃለያ', name: 'notes', rows: 6, value: t?.notes },
      { label: 'ሊንክ (ካለ)', name: 'source_url', type: 'url', placeholder: 'https://', value: t?.source_url },
    ],
    async onSave(v) {
      if (v.source_url && !safeUrl(v.source_url)) throw Object.assign(new Error('link'), { userText: 'ሊንኩ በ https:// መጀመር አለበት።' });
      const row = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x || null]));
      await api.saveTeaching({ ...row, ...(t && { id: t.id }) });
      delete cache.teachings;
    },
    extra: t && deleteButton('አጥፋ', async () => {
      await api.deleteTeaching(t.id);
      delete cache.teachings;
      closeSheet();
      location.hash = '#/sene';
    }),
  });
}

// ---------------------------------------------------------------- ስለ እኛ

async function aboutScreen() {
  const members = await get('members');
  // In groups.about the last line, when there is more than one, is the verse.
  const lines = (group.about || '').trim().split('\n');
  const verse = lines.length > 1 ? lines.pop() : null;
  const editors = members.filter((m) => m.role !== 'member').map((m) => m.display_name).join('፣ ');
  return h('div', { class: 'stack' },
    h('div', { class: 'box soft' },
      h('h2', {}, 'ስለ ' + group.name),
      h('p', { class: 'notes' }, lines.join('\n')),
      verse && h('span', { class: 'muted' }, verse)),
    (group.meeting_info || isAdmin()) && h('div', { class: 'box' }, h('span', { class: 'section' }, 'መቼ እና የት'),
      h('span', { class: 'notes' }, group.meeting_info || '—')),
    h('div', { class: 'box' }, h('span', { class: 'section' }, 'ኤዲተሮች'), h('span', {}, editors || '—')),
    !group.is_public && h('div', { class: 'box gold' }, 'ለአሁኑ ለአባላት ብቻ። መድረኩ ሲጠናቀቅ ለሕዝብ ይከፈታል።'),
    isAdmin() && h('button', { class: 'btn red', onclick: editAbout }, 'ይህን ገጽ አስተካክል'),
    h('div', { class: 'box' }, h('span', { class: 'section' }, 'የእርስዎ ስም'),
      h('span', {}, me.display_name),
      h('div', { class: 'row' },
        h('button', { class: 'btn', onclick: editName }, 'ስም ቀይር'),
        h('button', { class: 'btn', onclick: signOut }, 'ውጣ'))));
}

function editAbout() {
  openSheet({
    title: 'ስለ እኛ',
    fields: [
      { label: 'ስለ ቡድኑ (የመጨረሻው መስመር ጥቅሱ ነው)', name: 'about', rows: 8, value: group.about },
      { label: 'መቼ እና የት', name: 'meeting_info', rows: 3, value: group.meeting_info },
    ],
    async onSave(v) { group = await api.saveGroup({ about: v.about || null, meeting_info: v.meeting_info || null }); },
  });
}

function editName() {
  openSheet({
    title: 'የእርስዎ ስም',
    fields: [{ label: 'ለአባላት የሚታይ ስም', name: 'display_name', required: true, maxlength: 60, value: me.display_name }],
    async onSave(v) {
      if (!v.display_name) throw Object.assign(new Error('name'), { userText: 'እባክዎ ስም ያስገቡ።' });
      me = await api.saveMyName(v.display_name);
      delete cache.members;
    },
  });
}

const SCREENS = { tselot: tselotScreen, drsha: drshaScreen, mezmur: mezmurScreen, sene: seneScreen, about: aboutScreen };

// ---------------------------------------------------------------- start

async function enter(user) {
  if (currentUser !== undefined && (user?.id ?? null) === currentUser) return; // same person, e.g. a token refresh
  currentUser = user?.id ?? null;
  const entering = currentUser;
  me = group = null;
  cache = {};
  screenNo++;
  stopWatching();
  stopWatching = () => {};
  closeSheet();
  if (!user) return showLogin();
  root.replaceChildren(loading());
  try {
    const found = await api.membership(user.id);
    if (currentUser !== entering) return;
    if (!found) return showMessage(`${user.email} በአባላት ዝርዝር ውስጥ የለም። እባክዎ የቡድኑን አስተዳዳሪ ይጠይቁ።`, 'ውጣ', signOut);
    ({ me, group } = found);
    render();
  } catch (err) {
    console.error(err);
    showMessage(FAILED, 'እንደገና ሞክር', () => { currentUser = undefined; enter(user); });
  }
}

// Coming back to the app: the sign-up list and, after a long break, everything else may be old.
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  if (Date.now() - hiddenAt > 10 * 60000) cache = {};
  if (route()[0] === 'drsha') render();
});
// Move the sign-up to the next day at 22:30 while the page stays open.
setInterval(() => {
  const shown = document.querySelector('[data-day]')?.dataset.day;
  if (group && shown && shown !== serviceDay(group).date) render();
}, 30000);

async function start() {
  const local = ['localhost', '127.0.0.1'].includes(location.hostname);
  const demo = local && new URLSearchParams(location.search).get('demo');
  // A sign-in link that is old or already used comes back with #error=… in the address.
  const linkFailed = /[#&]error=/.test(location.hash);
  if (demo) api = await (await import('./demo.js')).createDemoApi(demo);
  else if (!isConfigured()) return showMessage('ጣቢያው ገና አልተዘጋጀም (config.js)።');
  else api = createApi();

  const user = await api.user();
  if (linkFailed) history.replaceState(null, '', location.pathname + location.search);
  await enter(user);
  if (!user && linkFailed) showLogin('ሊንኩ ጊዜው አልፎበታል ወይም ቀድሞ ጥቅም ላይ ውሏል። አዲስ ሊንክ ይጠይቁ።');
  api.onUser(enter);
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(console.error);

start().catch((err) => { console.error(err); showMessage(FAILED, 'እንደገና ሞክር', () => location.reload()); });
