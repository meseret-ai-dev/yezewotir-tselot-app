// Everything that talks to Supabase. The screens in app.js only use these functions.
// The database rules (RLS) decide who may do what; hiding a button is only for convenience.
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

export const isConfigured = () => Boolean(SUPABASE_URL && SUPABASE_KEY);

export function createApi() {
  const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
  let gid = null, uid = null, channelNo = 0;

  const run = async (query) => {
    const { data, error } = await query;
    if (error) throw error;
    return data;
  };
  // .select().single() makes a change that the rules blocked an error, not a silent no-op.
  const save = (table, row) => {
    const { id, ...rest } = row;
    const q = id ? db.from(table).update(rest).eq('id', id) : db.from(table).insert({ ...rest, group_id: gid });
    return run(q.select().single());
  };
  const remove = (table, id) => run(db.from(table).delete().eq('id', id).select('id').single());

  return {
    async user() {
      const { data, error } = await db.auth.getSession();
      if (error) throw error;
      return data.session?.user ?? null;
    },
    onUser(callback) {
      // setTimeout: supabase-js must not be called from inside this callback.
      db.auth.onAuthStateChange((_event, session) => setTimeout(() => callback(session?.user ?? null), 0));
    },
    async sendLink(email) {
      const { error } = await db.auth.signInWithOtp({
        email, options: { emailRedirectTo: location.origin + location.pathname },
      });
      if (error) throw error;
    },
    async signOut() {
      const { error } = await db.auth.signOut({ scope: 'local' });
      if (error) throw error;
    },

    // Who am I, and in which group? Null when this email has not been invited.
    async membership(userId) {
      uid = userId;
      const rows = await run(db.from('members').select('*').eq('user_id', uid).order('joined_at').limit(1));
      if (!rows.length) return null;
      gid = rows[0].group_id;
      return { me: rows[0], group: await run(db.from('groups').select('*').eq('id', gid).single()) };
    },
    members: () => run(db.from('members').select('user_id, display_name, role').eq('group_id', gid).order('joined_at')),
    saveGroup: (row) => run(db.from('groups').update(row).eq('id', gid).select().single()),
    saveMyName: (display_name) => run(db.from('members').update({ display_name })
      .eq('group_id', gid).eq('user_id', uid).select().single()),

    books: () => run(db.from('prayer_books').select('*').eq('group_id', gid).order('sort_order')),
    saveBook: (row) => save('prayer_books', row),
    deleteBook: (id) => remove('prayer_books', id),
    // The list comes without the prayers themselves; one prayer's lines load when it is opened.
    texts: () => run(db.from('prayer_texts').select('id, book_id, title, weekday, sort_order').eq('group_id', gid).eq('status', 'approved').order('sort_order')),
    lines: async (id) => (await run(db.from('prayer_texts').select('lines').eq('id', id).single())).lines,
    saveText: (row) => save('prayer_texts', row),
    deleteText: (id) => remove('prayer_texts', id),

    songs: () => run(db.from('songs').select('*').eq('group_id', gid).eq('status', 'approved')),
    favorites: async () => (await run(db.from('song_favorites').select('song_id').eq('user_id', uid))).map((r) => r.song_id),
    setFavorite: (song_id, on) => run(on
      ? db.from('song_favorites').upsert({ user_id: uid, song_id }, { ignoreDuplicates: true })
      : db.from('song_favorites').delete().eq('user_id', uid).eq('song_id', song_id)),
    saveSong: (row) => save('songs', row),
    deleteSong: (id) => remove('songs', id),

    teachings: () => run(db.from('teachings').select('*').eq('group_id', gid).eq('status', 'approved')
      .order('presented_on', { ascending: false, nullsFirst: false })),
    saveTeaching: (row) => save('teachings', row),
    deleteTeaching: (id) => remove('teachings', id),

    // What members added and nobody has approved yet: everyone's for editors, only their own for members.
    async pending() {
      const [texts, songs, teachings] = await Promise.all(['prayer_texts', 'songs', 'teachings'].map((t) =>
        run(db.from(t).select('*').eq('group_id', gid).eq('status', 'pending'))));
      return { texts, songs, teachings };
    },

    polls: () => run(db.from('polls').select('*').eq('group_id', gid).eq('active', true).order('sort_order')),
    pollOptions: () => run(db.from('poll_options').select('*').eq('group_id', gid).order('sort_order')),
    claims: (day) => run(db.from('claims').select('poll_id, option_key, user_id').eq('group_id', gid).eq('service_day', day).order('created_at')),
    take: (service_day, poll_id, option_key) => run(db.from('claims').insert({ group_id: gid, service_day, poll_id, option_key, user_id: uid })),
    giveBack: (service_day, poll_id, option_key) => run(db.from('claims').delete()
      .eq('service_day', service_day).eq('poll_id', poll_id).eq('option_key', option_key).eq('user_id', uid)),
    // Live updates: calls onChange when anyone takes or gives back a part, and each time the
    // connection is (re)made, because changes may have been missed. Returns a function that stops it.
    // Needs once in Supabase: alter publication supabase_realtime add table public.claims;
    watchClaims(onChange) {
      const channel = db.channel('claims-' + ++channelNo)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'claims' }, () => onChange())
        .subscribe((status, err) => {
          if (status === 'SUBSCRIBED') onChange();
          else if (err) console.warn('live sign-up:', status, err);
        });
      return () => { db.removeChannel(channel); };
    },
  };
}
