import { APP_NAME, VERSE, INTRO } from './config.js';
import { createApi, isConfigured } from './api.js';
import { DAYS, prayerWeekday, churchWeekday, today, serviceDay, rotationNumbers } from './day.js';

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
let openPart = null;          // in a long book such as the psalms: which 30 are shown; null = just arrived
let openTexts = null;         // prayers open in the list; null = just arrived on this page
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
// Everyone may add; what a member adds waits until an editor or admin approves it. The database enforces this.
const newStatus = () => ({ status: isEditor() ? 'approved' : 'pending' });
const reviewNote = () => (isEditor() ? null : 'የሚያስገቡት ከተገመገመ በኋላ ለሁሉም ይታያል።');
// Words for a prayer or song that is listed but still empty arrive as a separate addition with the same name;
// approving that fills the empty one. These find the one that belongs to the other.
const sameText = (a) => (b) => a.book_id === b.book_id && a.title === b.title;
const sameSong = (a) => (b) => a.title_am === b.title_am && a.title_latin === b.title_latin && a.singer === b.singer;
const waitingLink = () => h('a', { class: 'btn gold back', href: '#/review' }, isEditor() ? 'ለግምገማ የቀረበ ጽሑፍ አለ ›' : 'ያስገቡት በግምገማ ላይ ነው ›');
const sentText = () => (isEditor() ? null : 'ተልኳል። ከተገመገመ በኋላ ለሁሉም ይታያል።');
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
// onSave may throw an Error with .userText to show a message inside the form, or return a text for the toast.
function openSheet({ title, note, fields, onSave, extra }) {
  closeSheet();
  const error = h('p', { class: 'error', role: 'alert' });
  const saveBtn = h('button', { class: 'btn main' }, 'አስቀምጥ');
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    error.textContent = '';
    saveBtn.disabled = true;
    try {
      const done = await onSave(formValues(form));
      closeSheet();
      toast(done || 'ተቀምጧል');
      render();
    } catch (err) {
      console.error(err);
      error.textContent = err.userText || FAILED;
      saveBtn.disabled = false;
    }
  } },
  h('h2', {}, title), note && h('p', { class: 'muted' }, note), fields.map(field), error,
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
  const tab = Object.hasOwn(SCREENS, first) ? first : 'tselot';
  const main = h('main', {}, loading());
  // The main page opens with the picture, which has the name in it; every other page has the name in a bar.
  const home = tab === 'tselot' && !args.length;
  root.replaceChildren(
    h('header', { class: home && 'home' }, h('h1', {}, home
      ? h('div', { class: 'church' }, h('img', { src: 'bg/church.jpg', alt: group.name }))
      : group.name)),
    main,
    h('nav', {}, TABS.map(([k, label]) => h('a', { href: '#/' + k, class: k === tab && 'on', 'aria-current': k === tab && 'page' }, label))));
  try {
    const [content, notice] = await Promise.all([SCREENS[tab](...args),
      ['mezmur', 'sene'].includes(tab) && !args.length && reviewNotice().catch(console.error)]);
    if (mine === screenNo) main.replaceChildren(...[notice, content].flat().filter(Boolean));
  } catch (err) {
    console.error(err);
    if (mine === screenNo) main.replaceChildren(empty(FAILED), h('button', { class: 'btn main wide', onclick: render }, 'እንደገና ሞክር'));
  }
}

window.addEventListener('hashchange', () => { closeSheet(); openTexts = openPart = null; delete cache.pending; window.scrollTo(0, 0); render(); });

// ---------------------------------------------------------------- ፀሎት

const textHref = (t) => `#/tselot/${t.book_id}/${t.id}`;

async function tselotScreen(bookId, textId) {
  const [allBooks, texts] = await Promise.all([get('books'), get('texts')]);
  const books = allBooks.filter((b) => !HIDDEN_BOOKS.includes(b.name));
  const book = books.find((b) => b.id === bookId);
  if (!book) return tselotHome(books);
  const inBook = texts.filter((t) => t.book_id === book.id);
  // A book with a single prayer shows it directly.
  return inBook.length === 1 ? singleScreen(book, inBook[0]) : bookScreen(book, inBook, textId);
}

// Made to fit one screen: what waits for review takes the place of the heading instead of a row of its own.
async function tselotHome(books) {
  const notice = await reviewNotice().catch(console.error);
  return h('div', { class: 'stack' },
    topRow(notice || h('span', { class: 'section' }, 'የፀሎት መጻሕፍት'), () => editPrayer()),
    h('div', { class: 'grid' }, books.map((b) => h('a', { class: 'card', href: '#/tselot/' + b.id },
      b.cover_url
        ? h('img', { src: b.cover_url, alt: '', loading: 'lazy' })
        : h('span', { class: 'tile', 'aria-hidden': 'true', style: `background:${TILE_COLORS[Math.max(0, b.sort_order - 1) % TILE_COLORS.length]}` }, TILE_LETTERS[b.name] || [...b.name][0]),
      h('span', { class: 'name' }, b.name)))));
}

// All prayers of a book in one list. A tap opens a prayer in its place and the rest stay below it,
// so people can read on without going back. An address with a prayer in it arrives with that one open.
async function bookScreen(book, texts, textId) {
  const arriving = !openTexts;
  openTexts ??= new Set(texts.some((t) => t.id === textId) ? [textId] : []);
  const day = churchWeekday(group);
  // A long book is shown 30 at a time, starting with the part that holds the prayer that was asked for.
  const size = texts.length > 40 ? 30 : texts.length || 1, asked = texts.findIndex((t) => t.id === textId);
  openPart ??= Math.floor(Math.max(0, asked) / size);
  const from = openPart * size;
  const items = await Promise.all(texts.slice(from, from + size).map((t) => prayerItem(book, t, t.weekday === day)));
  const first = items[asked - from];
  const parts = texts.length > size && h('div', { class: 'parts' }, Array.from({ length: Math.ceil(texts.length / size) }, (_, i) => {
    const a = i * size + 1, b = Math.min(texts.length, a + size - 1);
    return h('button', { type: 'button', class: 'btn' + (i === openPart ? ' gold' : ''), 'aria-pressed': String(i === openPart),
      onclick: () => { openPart = i; render(); } }, a === b ? String(a) : `${a}–${b}`);
  }));
  if (arriving && first && first !== items[0]) setTimeout(() => first.scrollIntoView());
  return h('div', { class: 'stack' },
    topRow(backLink('#/tselot', '‹ ሁሉም ፀሎቶች'), () => editPrayer(book)),
    h('h2', { class: 'title' }, book.name),
    parts,
    texts.length ? items : empty('ገና ምንም አልገባም።'));
}

async function prayerItem(book, text, isToday) {
  const body = h('div', { class: 'body', id: 'text-' + text.id, hidden: true });
  const btn = h('button', { type: 'button', 'aria-expanded': 'false', 'aria-controls': body.id, onclick: () => {
    if (openTexts.delete(text.id)) return show(false);
    openTexts.add(text.id);
    open().catch((e) => { openTexts.delete(text.id); show(false); failed(e); });
  } }, h('span', { class: 't' }, text.title), isToday && h('span', { class: 'badge' }, 'ዛሬ'), h('span', { class: 'chev', 'aria-hidden': 'true' }, '›'));
  const show = (on) => { body.hidden = !on; btn.setAttribute('aria-expanded', on); };
  const open = async () => {
    if (!body.childElementCount) body.replaceChildren(loading());
    show(true);
    if (!body.dataset.ready) {
      try {
        body.replaceChildren(...await prayerText(book, text));
        body.dataset.ready = '1';
      } catch (e) { body.replaceChildren(); throw e; }
    }
  };
  if (openTexts.has(text.id)) await open();
  return h('section', { class: 'prayer' + (isToday ? ' now' : '') }, h('h3', {}, btn), body);
}

async function singleScreen(book, text) {
  return h('div', { class: 'stack' },
    topRow(backLink('#/tselot', '‹ ሁሉም ፀሎቶች'), () => editPrayer(book)),
    h('h2', { class: 'title' }, text.title),
    text.title !== book.name && h('span', { class: 'muted' }, book.name),
    await prayerText(book, text));
}

// The words of one prayer. Latin letters are shown only in the children's books.
async function prayerText(book, text) {
  const lines = await api.lines(text.id);
  const latin = book.for_kids && lines.some((l) => l.ph);
  const edit = () => editPrayer(book, text, lines);
  if (!lines.length) {
    const waiting = (await get('pending')).texts.some(sameText(text));
    return [h('div', { class: 'panel' }, h('p', { class: 'muted' }, 'የፀሎቱ ጽሑፍ ገና አልገባም።')),
      waiting && waitingLink(),
      (isEditor() || !waiting) && h('button', { type: 'button', class: 'btn main back', onclick: edit }, '+ ጽሑፍ ጨምር')].filter(Boolean);
  }
  return [
    h('div', { class: 'panel' + (latin ? ' both' : '') },
      lines.map((l) => h('div', { class: 'line' }, h('div', { class: 'am' }, l.am), latin && l.ph && h('div', { class: 'ph', lang: 'am-Latn' }, l.ph)))),
    isEditor() && h('button', { type: 'button', class: 'btn red back', onclick: edit }, 'አስተካክል'),
  ].filter(Boolean);
}

const lastOrder = (rows) => Math.max(0, ...rows.map((x) => x.sort_order));
const NAME_TAKEN = 'ይህ ስም ያለው ፀሎት ቀድሞ አለ። ሌላ ርዕስ ይስጡት ወይም በዚያው ውስጥ ይጨምሩ።';

// Makes a new card on the ፀሎት page and puts its first prayer in it.
async function saveNewCard(row) {
  const books = await api.books();
  if (books.some((b) => b.name === row.title)) throw Object.assign(new Error('name taken'), { userText: NAME_TAKEN });
  const book = await api.saveBook({ name: row.title, sort_order: lastOrder(books) + 1 });
  try {
    await api.saveText({ ...row, book_id: book.id, sort_order: 1, status: 'approved' });
  } catch (e) { // no empty card is left behind
    await api.deleteBook(book.id).catch(console.error);
    throw e;
  }
}

// With a text: change it. With only a book: add a prayer to that book. With neither: a new prayer with its own card.
// One line of Latin letters belongs to one line of Amharic, so both boxes are matched line by line.
function editPrayer(book, text, lines = []) {
  const latin = lines.some((l) => l.ph) ? lines.map((l) => l.ph || '').join('\n') : '';
  const suggest = text && !isEditor(); // a member sends the words for an empty prayer
  openSheet({
    title: !text ? (book ? `${book.name} — አዲስ ፀሎት` : 'አዲስ ፀሎት') : lines.length ? 'ፀሎቱን አስተካክል' : text.title,
    note: (!text || suggest) && reviewNote(),
    fields: [
      !suggest && { label: 'የፀሎቱ ርዕስ', name: 'title', required: true, value: text?.title },
      { label: 'የፀሎቱ ጽሑፍ', name: 'am', rows: 8, required: suggest, value: lines.map((l) => l.am).join('\n') },
      (book?.for_kids || latin) && { label: 'በላቲን ፊደል (ካለ) — ከአማርኛው ጋር መስመር በመስመር', name: 'ph', rows: 5, value: latin },
    ].filter(Boolean),
    async onSave({ title, am: amText, ph: phText = '' }) {
      const am = amText.trimEnd() ? amText.trimEnd().split('\n') : [], ph = phText.trim() ? phText.split('\n') : [];
      while (ph.length > am.length && !ph.at(-1).trim()) ph.pop();
      if (ph.length && ph.length !== am.length) {
        throw Object.assign(new Error('line count'), { userText: `የመስመሮቹ ቁጥር እኩል አይደለም፦ አማርኛ ${am.length}፣ ላቲን ${ph.length}።` });
      }
      if (!suggest && !title) throw Object.assign(new Error('title'), { userText: 'እባክዎ ርዕስ ያስገቡ።' });
      const row = { title, lines: am.map((a, i) => ({ am: a.trim(), ph: (ph[i] || '').trim() })) };
      if (suggest) {
        if (!am.length) throw Object.assign(new Error('empty'), { userText: 'እባክዎ ጽሑፉን ያስገቡ።' });
        await api.saveText({ ...row, title: text.title, book_id: book.id, weekday: text.weekday, sort_order: text.sort_order, ...newStatus() });
      } else if (text) {
        await api.saveText({ ...row, id: text.id });
      } else if (book) {
        const inBook = (await get('texts')).filter((t) => t.book_id === book.id);
        await api.saveText({ ...row, book_id: book.id, sort_order: lastOrder(inBook) + 1, ...newStatus() });
      } else if (isEditor()) {
        await saveNewCard(row);
      } else {
        if ((await get('books')).some((b) => b.name === title)) throw Object.assign(new Error('name taken'), { userText: NAME_TAKEN });
        await api.saveText({ ...row, ...newStatus() }); // belongs to no book until it is approved
      }
      for (const k of ['books', 'texts', 'pending']) delete cache[k];
      return text && !suggest ? null : sentText();
    },
  });
}

// The first row of a page: what is on the left, and the add button on the right.
const topRow = (left, onAdd) => h('div', { class: 'top' }, left, h('button', { type: 'button', class: 'btn main', onclick: onAdd }, '+ ጨምር'));

// ---------------------------------------------------------------- የዛሬ ጸሎት

// Letters that sound the same are written both ways (ፀ/ጸ, ዕ/እ …); this makes such spellings equal.
const SAME_SOUND = [[0x1210, 0x1200], [0x1280, 0x1200], [0x1220, 0x1230], [0x12D0, 0x12A0], [0x1340, 0x1338]];
const fold = (text) => [...text].map((ch) => {
  const c = ch.codePointAt(0), pair = SAME_SOUND.find(([from]) => c >= from && c < from + 7);
  return pair ? String.fromCodePoint(c - pair[0] + pair[1]) : ch;
}).join('');

// Where the words of a chosen part are: the prayer with the same name as the option (መዝሙረ ዳዊት 34), else the
// book named in the poll's title, at that weekday's prayer if it has one. Songs and writings have their own tab.
function partHref(poll, option, date, books, texts) {
  const tab = { mezmur: 'mezmur', closing: 'mezmur', sene: 'sene' }[option.option_key];
  if (tab) return '#/' + tab;
  const exact = texts.find((t) => t.title === option.label && books.some((b) => b.id === t.book_id));
  if (exact) return textHref(exact);
  const book = books.find((b) => fold(poll.title).includes(fold(b.name)));
  const ofDay = book && texts.find((t) => t.book_id === book.id && t.weekday === prayerWeekday(date));
  return ofDay ? textHref(ofDay) : book ? '#/tselot/' + book.id : null;
}

async function drshaScreen() {
  const screen = screenNo;
  const { date, next } = serviceDay(group);
  const [polls, options, members, firstClaims, allBooks, texts] =
    await Promise.all([get('polls'), get('pollOptions'), get('members'), api.claims(date), get('books'), get('texts')]);
  const books = allBooks.filter((b) => !HIDDEN_BOOKS.includes(b.name));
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
        const href = isMine && partHref(p, o, date, books, texts);
        if (isMine) mine.push({ label: ['lead', 'listen'].includes(o.option_key) ? p.title : o.label, href }); // "I will lead" says little by itself
        const status = isMine ? '✓ የእርስዎ' + (others.length ? ` · +${others.length}` : '')
          : o.fixed ? 'በቋሚው ዝርዝር ውስጥ'
          : full ? 'ተይዟል · ' + others.map((c) => names[c.user_id] || '—').join('፣ ')
          : o.max_takers ? 'ክፍት ነው'
          : takers.length ? `${takers.length} ሰዎች` : 'ይቀላቀሉ';
        const btn = h('button', { class: 'opt' + (isMine ? ' mine' : full ? ' full' : ''), disabled: Boolean(full), 'aria-pressed': String(isMine),
          onclick: () => tap(p, o, isMine) }, h('b', {}, o.label), h('span', {}, status));
        return href ? h('div', { class: 'chosen' }, btn, h('a', { class: 'btn main', href }, 'ክፈት ›')) : btn;
      }))));
    box.replaceChildren(
      h('div', { class: 'day' },
        h('b', {}, `የ${DAYS[prayerWeekday(date) - 1]} ጸሎት`),
        h('span', { class: 'note' }, `${next ? 'ነገ' : 'ዛሬ'} ማታ የሚጸለይ። ዝርዝሩ በየቀኑ ከ${group.day_switch_time.slice(0, 5)} ጀምሮ ለቀጣዩ ቀን በራሱ ይዘጋጃል።`),
        h('span', { class: 'mine' }, mine.length ? 'የእርስዎ ድርሻ — ለማንበብ ይንኩ፦' : 'እስካሁን ምንም አልመረጡም — ከታች ይምረጡ።'),
        mine.length > 0 && h('div', { class: 'row' }, mine.map((m) => (m.href ? h('a', { class: 'btn gold', href: m.href }, m.label + ' ›') : h('span', {}, m.label))))),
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
  const [songs, favList, pending] = await Promise.all([get('songs'), get('favorites'), get('pending')]);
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
    const waiting = !s.lyrics && pending.songs.some(sameSong(s));
    return h('div', { class: 'body' },
      h('div', { class: 'panel lyrics' }, s.lyrics || h('span', { class: 'muted' }, 'ግጥሙ ገና አልገባም።')),
      waiting && waitingLink(),
      h('div', { class: 'row' },
        (isEditor() || (!s.lyrics && !waiting)) && h('button', { class: 'btn main', onclick: () => openForm(s) }, s.lyrics ? 'አስተካክል' : '+ ግጥም ጨምር'),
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
      delete cache.pending;
      mz.open = saved ? saved.id : null;
      toast(!saved ? 'ጠፍቷል' : saved.status === 'pending' ? sentText() : 'ተቀምጧል');
      render();
    }));
    formBox.scrollIntoView({ block: 'center' });
  };

  page.append(
    h('input', { class: 'search', type: 'search', value: mz.q, placeholder: 'ርዕስ፣ ዘማሪ ወይም ግጥም ይፈልጉ…', 'aria-label': 'ፈልግ',
      oninput: (e) => { mz.q = e.target.value; draw(); } }),
    h('div', { class: 'tools' }, singerSelect, favBtn,
      h('button', { class: 'btn main', onclick: () => (formBox.firstChild ? closeForm() : openForm(null)) }, '+ ጨምር')),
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
  const suggest = song && !isEditor(); // a member sends the words for a song that has none
  const error = h('p', { class: 'error', role: 'alert' });
  const saveBtn = h('button', { class: 'btn main' }, 'አስቀምጥ');
  const lyrics = field({ label: 'ግጥም', name: 'lyrics', rows: 7, value: song?.lyrics,
    placeholder: 'ግጥሙን ይጻፉ፣ ይለጥፉ ወይም በድምፅ ይናገሩ። የመስመር ክፍተቶች ይጠበቃሉ።' });
  const form = h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault();
    stopDictation();
    const v = formValues(form);
    if (!v.title_am && !v.title_latin) { error.textContent = 'እባክዎ ርዕስ ያስገቡ።'; return; }
    if (suggest && !v.lyrics) { error.textContent = 'እባክዎ ግጥሙን ያስገቡ።'; return; }
    if (v.link && !safeUrl(v.link)) { error.textContent = 'ሊንኩ በ https:// መጀመር አለበት።'; return; }
    error.textContent = '';
    saveBtn.disabled = true;
    try {
      onDone(await api.saveSong({ ...v, link: v.link || null, ...(song && !suggest ? { id: song.id } : newStatus()) }));
    } catch (err) { console.error(err); error.textContent = FAILED; saveBtn.disabled = false; }
  } },
  h('h2', {}, !song ? 'አዲስ መዝሙር ጨምር' : song.lyrics ? 'መዝሙሩን አስተካክል' : 'ግጥም ጨምር'),
  (!song || suggest) && reviewNote() && h('p', { class: 'muted' }, reviewNote()),
  field({ label: 'የመዝሙሩ ርዕስ (አማርኛ)', name: 'title_am', readonly: suggest, value: song?.title_am, placeholder: 'ለምሳሌ፦ አለው ነገር' }),
  field({ label: 'ርዕስ በላቲን ፊደል', name: 'title_latin', readonly: suggest, value: song?.title_latin, placeholder: 'e.g. Alew Neger' }),
  field({ label: 'ዘማሪ', name: 'singer', readonly: suggest, value: song?.singer, placeholder: 'ዘማሪ / ዘማሪት…' }),
  field({ label: 'የግጥም ሊንክ (ካለ)', name: 'link', type: 'url', value: song?.link, placeholder: 'https://… ግጥሙ ያለበት ገጽ ወይም ቪዲዮ' }),
  lyrics,
  dictation(lyrics.querySelector('textarea')),
  error,
  h('div', { class: 'row' }, saveBtn,
    h('button', { type: 'button', class: 'btn', onclick: onClose }, 'ሰርዝ'),
    h('span', { class: 'spacer' }),
    song && !suggest && deleteButton('መዝሙሩን አጥፋ', async () => { stopDictation(); await api.deleteSong(song.id); onDone(null); })));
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
    return h('div', { class: 'stack' }, topRow(h('span', { class: 'section' }, 'ትምህርቶች እና ጽሑፎች'), () => editTeaching()), list.length ? list.map((x) => h('a', { class: 'teach', href: '#/sene/' + x.id },
      h('span', { class: 'tag' }, x.kind), h('b', {}, x.title), h('span', { class: 'muted' }, teachMeta(x)))) : empty('ገና ምንም አልገባም።'));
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
    note: !t && reviewNote(),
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
      await api.saveTeaching({ ...row, ...(t ? { id: t.id } : newStatus()) });
      delete cache.teachings;
      delete cache.pending;
      return t ? null : sentText();
    },
    extra: t && deleteButton('አጥፋ', async () => {
      await api.deleteTeaching(t.id);
      delete cache.teachings;
      delete cache.pending;
      closeSheet();
      if (t.status === 'pending') render();
      else location.hash = '#/sene';
    }),
  });
}

// ---------------------------------------------------------------- review
// Editors and admins see everything that waits for approval; a member sees only their own additions.

const reviewTitle = () => (isEditor() ? 'ለግምገማ የቀረቡ' : 'ያቀረብኳቸው');

async function reviewNotice() {
  const { texts, songs, teachings } = await get('pending');
  const n = texts.length + songs.length + teachings.length;
  return n > 0 && h('a', { class: 'review', href: '#/review' }, h('span', {}, reviewTitle()), h('span', { class: 'badge' }, String(n)));
}

const FILLED = 'ቀድሞ ጽሑፍ ስላለው ሊጸድቅ አይችልም';

async function reviewScreen() {
  const [{ texts, songs, teachings }, books, members, allTexts, allSongs] =
    await Promise.all([get('pending'), get('books'), get('members'), get('texts'), get('songs')]);
  // For each waiting prayer: the listed prayer with the same name, and whether that one already has words.
  const targets = new Map(await Promise.all(texts.map(async (t) => {
    const target = t.book_id && allTexts.find(sameText(t));
    return [t.id, target && { id: target.id, filled: (await api.lines(target.id)).length > 0 }];
  })));
  const refresh = () => { for (const k of ['pending', 'books', 'texts', 'songs', 'teachings']) delete cache[k]; return render(); };

  const item = (row, { kind, title, meta, body, link, target, save, remove, edit }) => {
    const formBox = h('div');
    const approve = h('button', { type: 'button', class: 'btn main', onclick: async () => {
      approve.disabled = true;
      try { await save(); toast('ጸድቋል። አሁን ለሁሉም ይታያል።'); await refresh(); } catch (e) { failed(e, e.userText); approve.disabled = false; }
    } }, '✓ አጽድቅ');
    const author = members.find((m) => m.user_id === row.created_by)?.display_name;
    return h('section', { class: 'box' },
      h('span', { class: 'tag' }, kind),
      h('h2', {}, title),
      h('span', { class: 'muted' }, [meta, isEditor() && author && 'ያቀረበው፦ ' + author].filter(Boolean).join(' · ')),
      h('div', { class: 'panel notes' }, body || h('span', { class: 'muted' }, 'ጽሑፍ አልገባም።')),
      safeUrl(link) && outLink(safeUrl(link), 'ሊንኩን ይክፈቱ ↗'),
      !isEditor() && h('span', { class: 'muted' }, 'በግምገማ ላይ ነው'),
      isEditor() && target && h('span', { class: target.filled ? 'error' : 'muted' }, target.filled ? FILLED : 'ሲጸድቅ ባዶ የነበረውን ይሞላል'),
      h('div', { class: 'row' },
        isEditor() && !target?.filled && approve,
        isEditor() && h('button', { type: 'button', class: 'btn', onclick: () => edit(formBox) }, 'አስተካክል'),
        deleteButton(isEditor() ? 'አትቀበል' : 'መልሰህ ውሰድ', async () => { await remove(); toast('ጠፍቷል'); await refresh(); })),
      formBox);
  };

  const items = [
    ...texts.map((t) => {
      const book = books.find((b) => b.id === t.book_id);
      const target = targets.get(t.id);
      return item(t, { kind: 'ፀሎት', title: t.title, meta: book ? book.name : 'አዲስ ካርድ በፀሎት ገጽ ላይ', target,
        body: t.lines.map((l) => [l.am, l.ph].filter(Boolean).join('\n')).join('\n'),
        async save() { // fills the empty prayer with this name, or goes to the end of its book
          if (target) {
            if ((await api.lines(target.id)).length) throw Object.assign(new Error('filled'), { userText: FILLED });
            await api.saveText({ id: target.id, lines: t.lines });
            return api.deleteText(t.id);
          }
          if (!t.book_id) {
            await saveNewCard({ id: t.id, title: t.title });
            return;
          }
          const inBook = (await api.texts()).filter((x) => x.book_id === t.book_id);
          await api.saveText({ id: t.id, status: 'approved', sort_order: lastOrder(inBook) + 1 });
        },
        remove: () => api.deleteText(t.id), edit: () => editPrayer(book, t, t.lines) });
    }),
    ...songs.map((s) => {
      const listed = allSongs.find(sameSong(s)), target = listed && { filled: Boolean(listed.lyrics) };
      return item(s, { kind: 'መዝሙር', title: songTitle(s), meta: [s.title_am && s.title_latin, s.singer].filter(Boolean).join(' · '), body: s.lyrics, link: s.link, target,
      async save() {
        if (!target) return api.saveSong({ id: s.id, status: 'approved' });
        const now = (await api.songs()).find((x) => x.id === listed.id);
        if (!now || now.lyrics) throw Object.assign(new Error('filled'), { userText: FILLED });
        await api.saveSong({ id: now.id, lyrics: s.lyrics, link: now.link || s.link });
        return api.deleteSong(s.id);
      },
      remove: () => api.deleteSong(s.id),
      edit: (box) => {
        const close = () => { stopDictation(); box.replaceChildren(); };
        box.replaceChildren(songForm(s, close, (saved) => { close(); toast(saved ? 'ተቀምጧል' : 'ጠፍቷል'); refresh(); }));
        box.scrollIntoView({ block: 'center' });
      } });
    }),
    ...teachings.map((t) => item(t, { kind: t.kind, title: t.title, meta: teachMeta(t), body: t.notes, link: t.source_url,
      save: () => api.saveTeaching({ id: t.id, status: 'approved' }), remove: () => api.deleteTeaching(t.id), edit: () => editTeaching(t) })),
  ];
  return h('div', { class: 'stack' }, backLink('#/tselot'), h('h2', { class: 'title' }, reviewTitle()), items.length ? items : empty('የሚጠብቅ ነገር የለም።'));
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
      h('div', { class: 'row' }, h('span', {}, me.display_name),
        isEditor() && h('span', { class: 'badge' }, isAdmin() ? 'አስተዳዳሪ' : 'ኤዲተር')),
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

const SCREENS = { tselot: tselotScreen, drsha: drshaScreen, mezmur: mezmurScreen, sene: seneScreen, about: aboutScreen, review: reviewScreen };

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
// Move the sign-up to the next day at day_switch_time while the page stays open.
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
