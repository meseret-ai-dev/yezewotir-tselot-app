// Practice mode for testing on your own computer: http://localhost:8000/?demo=admin
// (also ?demo=editor, ?demo=member, ?demo=login). Nothing is saved; a reload starts over.
// It reads the group's starting content from the seed file, so it needs the tselot-bet folder.
const unquote = (s) => (s === 'null' ? null : s.slice(1, -1).replaceAll("''", "'"));
const S = "'(?:[^']|'')*'"; // one SQL text

export async function createDemoApi(mode) {
  const [sql, songList] = await Promise.all([
    fetch('tselot-bet/supabase/02_seed.sql').then((r) => r.text()),
    fetch('tselot-bet/data/songs.json').then((r) => r.json()),
  ]);
  const role = ['admin', 'editor', 'member'].includes(mode) ? mode : 'admin';
  const ME = { user_id: 'me', display_name: 'እርስዎ', role };
  const members = [ME, { user_id: 'a', display_name: 'አባል ሀ', role: 'editor' }, { user_id: 'b', display_name: 'አባል ለ', role: 'member' }];

  const about = sql.match(new RegExp(`into groups .*? values \\(${S}, ${S}, (${S})\\)`))[1];
  let group = { name: 'የፀሎት ቤታችን', about: unquote(about), meeting_info: null, timezone: 'Europe/Amsterdam', day_switch_time: '00:00:00', is_public: false };
  const books = [], texts = [], polls = [], options = [];
  for (const line of sql.split('\n')) {
    let m;
    if ((m = line.match(new RegExp(`into prayer_books .*? values \\(g, (${S}), (\\d+), (true|false)\\)`)))) {
      books.push({ id: 'b' + m[2], name: unquote(m[1]), sort_order: +m[2], for_kids: m[3] === 'true', cover_url: null });
    } else if ((m = line.match(new RegExp(`into prayer_texts .*? values \\(g, b, (${S}), (null|\\d), (\\d+), \\$j\\$(.*)\\$j\\$::jsonb`)))) {
      const book_id = books.at(-1).id;
      texts.push({ id: `${book_id}-${m[3]}`, book_id, title: unquote(m[1]), weekday: m[2] === 'null' ? null : +m[2], sort_order: +m[3], lines: JSON.parse(m[4]) });
    } else if ((m = line.match(new RegExp(`into polls .*? values \\(g, (\\d+), (${S}), (null|${S}), (true|false), (?:null|\\$j\\$(.*)\\$j\\$::jsonb), (?:null|polls\\[(\\d)\\])\\)`)))) {
      polls.push({ id: 'p' + m[1], title: unquote(m[2]), note: unquote(m[3]), one_choice: m[4] === 'true', rotation: m[5] ? JSON.parse(m[5]) : null, exclude_from_poll: m[6] ? 'p' + m[6] : null });
    } else if ((m = line.match(new RegExp(`into poll_options .*? values \\(g, p, \\d+, (${S}), (${S}), (null|\\d+)\\)`)))) {
      options.push({ poll_id: polls.at(-1).id, option_key: unquote(m[1]), label: unquote(m[2]), max_takers: m[3] === 'null' ? null : +m[3] });
    }
  }
  // As tselot-bet/supabase/05_psalms.sql does: one entry for every psalm instead of five groups.
  const psalms = books.find((b) => b.name === 'መዝሙረ ዳዊት');
  texts.splice(0, texts.length, ...texts.filter((t) => t.book_id !== psalms.id),
    ...Array.from({ length: 150 }, (_, i) => ({ id: `ps-${i + 1}`, book_id: psalms.id, title: `መዝሙረ ዳዊት ${i + 1}`, weekday: null, sort_order: i + 1, lines: [] })));
  let songs = songList.map((s, i) => ({ ...s, id: 's' + i }));
  let teachings = [{ id: 't1', title: 'ስለ ጾመ ነቢያት', kind: 'ትምህርት', presenter: 'አባል ሀ', presented_on: '2026-12-20', notes: 'የናሙና ማስታወሻ', source_url: 'https://example.com' }];
  let claims = [['p1', 'listen', 'a'], ['p2', '1', 'a'], ['p2', '2', 'b'], ['p4', '1', 'b']].map(([poll_id, option_key, user_id]) => ({ poll_id, option_key, user_id }));
  const favs = new Set();
  let notify = () => {}, nextId = 1;
  // Type demoOther('p2', '5') in the browser console to see another member take or give back a part.
  const watchers = new Set();
  window.demoWatchers = watchers;
  window.demoOther = (poll_id, option_key) => {
    const i = claims.findIndex((c) => c.poll_id === poll_id && c.option_key === option_key && c.user_id === 'b');
    i < 0 ? claims.push({ poll_id, option_key, user_id: 'b' }) : claims.splice(i, 1);
    watchers.forEach((w) => w());
  };

  const approved = (x) => x.status !== 'pending';
  // Two additions by another member, waiting for review.
  songs.push({ id: 'ps1', title_am: 'የሙከራ መዝሙር', title_latin: '', singer: 'ዘማሪ', lyrics: 'የመጀመሪያ መስመር\nሁለተኛ መስመር', link: null, created_by: 'b', status: 'pending' });
  texts.push({ id: 'pt1', book_id: books[0].id, title: 'የሙከራ ፀሎት', weekday: null, sort_order: 99, lines: [{ am: 'የፀሎት መስመር', ph: '' }], created_by: 'b', status: 'pending' });
  texts.push({ id: 'pt3', book_id: null, title: 'አዲስ የፀሎት ካርድ', weekday: null, sort_order: 0, lines: [{ am: 'የአዲሱ ካርድ ጽሑፍ', ph: '' }], created_by: 'b', status: 'pending' });
  const emptyText = texts.find((t) => !t.lines.length), emptySong = songs.find((s) => !s.lyrics);
  texts.push({ ...emptyText, id: 'pt2', lines: [{ am: 'ለባዶው ፀሎት የቀረበ', ph: '' }], created_by: 'b', status: 'pending' });
  songs.push({ ...emptySong, id: 'ps2', lyrics: 'ለባዶው መዝሙር የቀረበ', created_by: 'b', status: 'pending' });
  const copy = async (x) => structuredClone(x);
  const upsert = (list, row) => {
    const old = list.find((x) => x.id === row.id);
    if (old) return copy(Object.assign(old, row));
    const made = { created_by: 'me', ...row, id: 'n' + nextId++ };
    list.push(made);
    return copy(made);
  };
  const user = { id: 'me', email: 'demo@example.com' };
  return {
    user: async () => (mode === 'login' ? null : user),
    onUser: (cb) => { notify = cb; },
    sendLink: async () => {},
    signOut: async () => notify(null),
    membership: () => copy({ me: ME, group }),
    members: () => copy(members),
    saveGroup: (row) => copy(group = { ...group, ...row }),
    saveMyName: (display_name) => copy(Object.assign(ME, { display_name })),
    books: () => copy(books),
    saveBook: (row) => upsert(books, row),
    deleteBook: async (id) => { books.splice(books.findIndex((b) => b.id === id), 1); },
    texts: () => copy(texts.filter(approved).map(({ lines, ...t }) => t)),
    lines: (id) => copy(texts.find((t) => t.id === id).lines),
    saveText: (row) => upsert(texts, row),
    deleteText: async (id) => { texts.splice(texts.findIndex((t) => t.id === id), 1); },
    pending: () => copy(Object.fromEntries(Object.entries({ texts, songs, teachings })
      .map(([k, list]) => [k, list.filter((x) => !approved(x) && (role !== 'member' || x.created_by === 'me'))]))),
    songs: () => copy(songs.filter(approved)),
    favorites: async () => [...favs],
    setFavorite: async (id, on) => { on ? favs.add(id) : favs.delete(id); },
    saveSong: (row) => upsert(songs, row),
    deleteSong: async (id) => { songs = songs.filter((s) => s.id !== id); },
    teachings: () => copy(teachings.filter(approved)),
    saveTeaching: (row) => upsert(teachings, row),
    deleteTeaching: async (id) => { teachings = teachings.filter((t) => t.id !== id); },
    polls: () => copy(polls),
    pollOptions: () => copy(options),
    claims: () => copy(claims),
    take: async (_day, poll_id, option_key) => {
      const opt = options.find((o) => o.poll_id === poll_id && o.option_key === option_key);
      const max = opt ? opt.max_takers : 1;
      if (max && claims.filter((c) => c.poll_id === poll_id && c.option_key === option_key).length >= max) {
        throw Object.assign(new Error('already taken'), { code: 'P0001' });
      }
      if (polls.find((p) => p.id === poll_id).one_choice) claims = claims.filter((c) => c.poll_id !== poll_id || c.user_id !== 'me');
      claims.push({ poll_id, option_key, user_id: 'me' });
    },
    watchClaims: (onChange) => { watchers.add(onChange); return () => watchers.delete(onChange); },
    giveBack: async (_day, poll_id, option_key) => {
      claims = claims.filter((c) => !(c.poll_id === poll_id && c.option_key === option_key && c.user_id === 'me'));
    },
  };
}
