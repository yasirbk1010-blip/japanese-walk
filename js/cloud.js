/* الحساب، المزامنة، الترتيب، الأصدقاء، التحديات، الإشعارات */
const Cloud = (() => {
  const $ = id => document.getElementById(id);
  const t = (ar, en) => document.documentElement.lang === 'en' ? en : ar;
  const db = window.supabase ? window.supabase.createClient(CONFIG.url, CONFIG.key) : null;
  let user = null, me = null, providers = {}, channel = null, recovering = false;
  let view = 'rank', filter = { period:'week', metric:'steps', scope:'global' };
  let authMode = 'in', openChallenge = null, notes = [], badges = [], msg = '', msgAt = null;
  const flags = {};

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k.startsWith('on')) el[k] = v;
      else if (v !== false && v !== null && v !== undefined) el.setAttribute(k, v === true ? '' : v);
    }
    el.append(...kids.flat().filter(x => x !== null && x !== undefined && x !== false));
    return el;
  }
  const btn = (label, onclick, cls = 'ghost') => h('button', { class:cls, type:'button', onclick }, label);
  const field = (label, input) => h('label', { class:'field' }, h('span', {}, label), input);
  const options = (list, value, onchange, label) => {
    const s = h('select', { 'aria-label':label, onchange:e => onchange(e.target.value) },
      list.map(([v, text]) => h('option', { value:v }, text)));
    s.value = value; return s;
  };
  function say(where, text) { msg = text; msgAt = where; const el = $(where); if (el) el.textContent = text; }
  const status = where => h('div', { id:where, class:'status', role:'status' }, msgAt === where ? msg : '');

  function explain(e) {
    const m = (e && e.message) || '';
    if (/Invalid login/i.test(m)) return t('البريد أو كلمة المرور غير صحيحة.', 'Wrong email or password.');
    if (/Email not confirmed/i.test(m)) return t('أكّد بريدك من الرسالة التي وصلتك أولاً.', 'Confirm your email from the message we sent first.');
    if (/already registered/i.test(m)) return t('هذا البريد مسجل. سجّل الدخول.', 'This email is already registered. Sign in.');
    if (/rate limit|too many/i.test(m)) return t('محاولات كثيرة. انتظر قليلاً ثم أعد المحاولة.', 'Too many attempts. Wait a while and try again.');
    if (/not authorized|sending/i.test(m)) return t('تعذّر إرسال رسالة البريد من الخادم.', 'The server could not send the email.');
    if (/Password should/i.test(m)) return t('كلمة المرور قصيرة (8 أحرف على الأقل).', 'Password too short (8 characters minimum).');
    if (/challenge not found/i.test(m)) return t('لا يوجد تحدٍّ بهذا الرمز.', 'No challenge with that code.');
    if (/challenge ended/i.test(m)) return t('انتهى هذا التحدي.', 'This challenge has ended.');
    if (/fetch|network/i.test(m)) return t('تعذّر الاتصال. تأكد من الإنترنت.', 'Could not connect. Check your internet.');
    return t('حدث خطأ: ', 'Something went wrong: ') + m;
  }
  const must = async q => { const { data, error } = await q; if (error) throw error; return data; };

  /* ---------- مزامنة المشيات ---------- */
  const FIELDS = r => [r.sec, r.fast, r.steps, r.dist, r.msec, r.effort || 0, r.done ? 1 : 0, r.edited ? 1 : 0].join('|');

  async function pushOne(id) {
    const r = pending[id];
    if (!r || !user || (r.owner && r.owner !== user.id)) return;
    const sig = FIELDS(r);
    if (r.synced === sig) return;
    const clamp = (n, max) => Math.max(0, Math.min(max, Math.round(n)));
    const data = await must(db.rpc('save_walk', {
      p_client_id: r.at, p_sec: clamp(r.sec, 21600), p_fast: clamp(r.fast || 0, 21600),
      p_steps: r.edited || !Number.isFinite(r.steps) ? null : clamp(r.steps, 60000),
      p_distance: r.edited || !Number.isFinite(r.dist) ? null : clamp(r.dist, 60000),
      p_measured: clamp(r.msec || 0, 21600), p_kcal: calories(r) === null ? null : clamp(calories(r), 10000),
      p_done: !!r.done, p_effort: r.effort || null
    }));
    if (pending[id]) {
      pending[id] = { ...pending[id], owner:user.id, synced:sig, verified:data[0].verified, flag:data[0].flag };
      keepPending();
    }
  }

  let syncing = null;
  function sync() {
    if (!user || syncing) return syncing;
    syncing = (async () => {
      try {
        const dead = JSON.parse(localStorage.getItem('walk-deleted') || '[]');
        if (dead.length) {
          await must(db.from('walks').delete().in('client_id', dead));
          localStorage.setItem('walk-deleted', '[]');
        }
        for (const id of Object.keys(pending)) await pushOne(id);
        const rows = await must(db.from('walks').select('*').order('client_id', { ascending:false }).limit(1000));
        for (const w of rows) {
          const old = pending[w.client_id];
          if (old && old.synced !== FIELDS(old)) continue;
          const rec = { ...old, at:w.client_id, sec:w.sec, fast:w.fast_sec, done:w.done, owner:user.id, verified:w.verified, flag:w.flag };
          if (w.steps !== null) rec.steps = w.steps;
          if (w.distance_m !== null) rec.dist = w.distance_m;
          if (w.measured_sec !== null) rec.msec = w.measured_sec;
          if (w.effort) rec.effort = w.effort;
          rec.synced = FIELDS(rec);
          pending[w.client_id] = rec;
        }
        keepPending(); showHistory(); showProfile();
      } catch (e) { say('sync-msg', explain(e)); }
      finally { syncing = null; }
    })();
    return syncing;
  }

  let pushTimer = null;
  function onSaved() { if (user) { clearTimeout(pushTimer); pushTimer = setTimeout(sync, 800); } }
  function onStart(id) { if (user && id) db.rpc('start_walk', { p_client_id:id }).then(() => {}, () => {}); }
  function onDelete(ids) {
    if (!user) return;
    try {
      const dead = JSON.parse(localStorage.getItem('walk-deleted') || '[]');
      localStorage.setItem('walk-deleted', JSON.stringify([...dead, ...ids.map(Number)]));
    } catch (e) {}
    onSaved();
  }

  /* ---------- الملف الشخصي ---------- */
  async function loadMe() {
    me = await must(db.from('profiles').select('*').eq('id', user.id).single());
    if (!me.name && profile.name) {
      await must(db.from('profiles').update({ name:profile.name, avatar:profile.avatar }).eq('id', user.id));
      me.name = profile.name; me.avatar = profile.avatar;
    }
    profile = { name:me.name, avatar:me.avatar }; chosen = me.avatar;
    try { localStorage.setItem('walk-profile', JSON.stringify(profile)); } catch (e) {}
    $('p-name').value = me.name; showProfile();
  }

  /* يتغير الاسم والرمز من بطاقة "ملفي" الأصلية */
  async function onProfile(next) {
    if (!user) return;
    try { await must(db.from('profiles').update(next).eq('id', user.id)); Object.assign(me, next); }
    catch (e) { say('sync-msg', explain(e)); }
  }

  /* صحتي: تُزامن فقط إن وافق صاحبها */
  const healthOn = () => localStorage.getItem('walk-sync-health') === '1';
  async function syncHealth(pull) {
    if (!user) return;
    try {
      if (pull) {
        const row = await must(db.from('private_data').select('data').eq('user_id', user.id).maybeSingle());
        const remote = row && row.data.health;
        if (remote) {
          localStorage.setItem('walk-sync-health', '1');
          health = { ...remote, entries:{ ...health.entries, ...remote.entries } };
          localStorage.setItem('walk-health', JSON.stringify(health));
          showHealth();
        }
      }
      if (healthOn()) await must(db.from('private_data').upsert({ user_id:user.id, data:{ health }, updated_at:new Date().toISOString() }));
    } catch (e) { say('sync-msg', explain(e)); }
  }
  async function toggleHealth(on) {
    localStorage.setItem('walk-sync-health', on ? '1' : '0');
    try {
      if (on) await syncHealth(false);
      else await must(db.from('private_data').delete().eq('user_id', user.id));
    } catch (e) { say('sync-msg', explain(e)); }
  }

  async function uploadPhoto(file) {
    try {
      const img = await createImageBitmap(file), side = Math.min(img.width, img.height);
      const c = document.createElement('canvas'); c.width = c.height = 256;
      c.getContext('2d').drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 256, 256);
      const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.85));
      const path = user.id + '/avatar.jpg';
      await must(db.storage.from('avatars').upload(path, blob, { upsert:true, contentType:'image/jpeg' }));
      const url = db.storage.from('avatars').getPublicUrl(path).data.publicUrl + '?v=' + Date.now();
      await must(db.from('profiles').update({ avatar_url:url }).eq('id', user.id));
      me.avatar_url = url; renderAccount();
    } catch (e) { say('account-msg', explain(e)); }
  }

  const COUNTRIES = 'SA AE QA KW BH OM YE IQ JO PS LB SY EG SD LY TN DZ MA MR SO DJ KM TR IR PK IN BD ID MY SG PH TH VN CN JP KR AU NZ GB IE FR DE IT ES PT NL BE CH AT SE NO DK FI PL CZ GR RO HU UA RU US CA MX BR AR CL CO PE ZA NG KE ET GH SN'.split(' ');
  const countryName = c => { try { return new Intl.DisplayNames([document.documentElement.lang], { type:'region' }).of(c); } catch (e) { return c; } };

  const face = (row, cls = 'face') => row.avatar_url
    ? h('img', { class:cls, src:row.avatar_url, alt:'', loading:'lazy' })
    : h('span', { class:cls, 'aria-hidden':'true' }, row.avatar || '🗻');

  /* ---------- الدخول ---------- */
  async function submitAuth(e) {
    e.preventDefault();
    const email = $('a-email').value.trim(), password = $('a-pass') ? $('a-pass').value : '';
    const back = location.origin + location.pathname;
    say('auth-msg', t('لحظة…', 'One moment…'));
    try {
      if (authMode === 'up') {
        const data = await must(db.auth.signUp({ email, password, options:{ data:{ name:$('a-name').value.trim() }, emailRedirectTo:back } }));
        if (!data.session) say('auth-msg', t('أرسلنا رابط تأكيد إلى بريدك. افتحه ثم سجّل الدخول.', 'We sent a confirmation link to your email. Open it, then sign in.'));
      } else if (authMode === 'reset') {
        await must(db.auth.resetPasswordForEmail(email, { redirectTo:back }));
        say('auth-msg', t('إن كان البريد مسجلاً فستصلك رسالة لتغيير كلمة المرور.', 'If the email is registered you will get a password reset message.'));
      } else await must(db.auth.signInWithPassword({ email, password }));
    } catch (err) { say('auth-msg', explain(err)); }
  }

  function authCard() {
    const mode = m => () => { authMode = m; msgAt = null; renderAccount(); renderBoard(); };
    const title = { in:t('تسجيل الدخول', 'Sign in'), up:t('حساب جديد', 'Create account'), reset:t('استعادة كلمة المرور', 'Reset password') }[authMode];
    return h('div', { class:'card' }, h('h2', {}, title),
      h('form', { onsubmit:submitAuth },
        authMode === 'up' && field(t('اسمك', 'Your name'), h('input', { id:'a-name', maxlength:30, required:true, autocomplete:'nickname' })),
        field(t('البريد الإلكتروني', 'Email'), h('input', { id:'a-email', type:'email', required:true, autocomplete:'email', dir:'ltr' })),
        authMode !== 'reset' && field(t('كلمة المرور', 'Password'), h('input', { id:'a-pass', type:'password', minlength:8, required:true, autocomplete:authMode === 'up' ? 'new-password' : 'current-password', dir:'ltr' })),
        authMode === 'up' && h('p', {}, t('اسمك وصورتك وبلدك وخطواتك ومسافتك تظهر للمسجلين في الترتيب. يمكنك إخفاء نفسك من «حسابي». وزنك وصحتك لا يراها أحد.',
          'Your name, picture, country, steps and distance are shown to signed-in members on the leaderboard. You can hide yourself under “Me”. Nobody sees your weight or health data.')),
        h('button', { class:'primary', type:'submit' }, title)),
      ['google', 'apple'].filter(p => providers[p]).map(p => btn(p === 'google' ? t('المتابعة بحساب Google', 'Continue with Google') : t('المتابعة بحساب Apple', 'Continue with Apple'),
        () => db.auth.signInWithOAuth({ provider:p, options:{ redirectTo:location.origin + location.pathname } }))),
      status('auth-msg'),
      authMode !== 'in' ? btn(t('لدي حساب', 'I have an account'), mode('in')) : [btn(t('إنشاء حساب جديد', 'Create a new account'), mode('up')), btn(t('نسيت كلمة المرور', 'Forgot password'), mode('reset'))]);
  }

  function recoveryCard() {
    return h('div', { class:'card' }, h('h2', {}, t('كلمة مرور جديدة', 'New password')),
      h('form', { onsubmit:async e => {
        e.preventDefault();
        try { await must(db.auth.updateUser({ password:$('a-new').value })); recovering = false; renderAccount(); say('account-msg', t('تم تغيير كلمة المرور ✓', 'Password changed ✓')); }
        catch (err) { say('auth-msg', explain(err)); }
      } },
        field(t('كلمة المرور', 'Password'), h('input', { id:'a-new', type:'password', minlength:8, required:true, autocomplete:'new-password', dir:'ltr' })),
        h('button', { class:'primary', type:'submit' }, t('حفظ', 'Save'))),
      status('auth-msg'));
  }

  async function signOut() {
    await sync();
    const unsynced = Object.values(pending).some(r => r.owner === user.id && r.synced !== FIELDS(r));
    if (unsynced) return say('account-msg', t('لم تُرفع كل مشياتك بعد. اتصل بالإنترنت ثم أعد المحاولة.', 'Not all walks are uploaded yet. Connect and try again.'));
    await db.auth.signOut();
    clearDevice();
  }
  /* لا يبقى على الجهاز شيء من بيانات الحساب بعد الخروج */
  function clearDevice() {
    for (const k of ['walk-pending', 'walk-profile', 'walk-health', 'walk-sync-health', 'walk-deleted', 'walk-active']) localStorage.removeItem(k);
    location.reload();
  }

  let deleteArmed = false;
  async function deleteAccount(e) {
    if (!deleteArmed) { deleteArmed = true; e.target.textContent = t('اضغط مرة ثانية: حذف نهائي لحسابك وكل بياناتك', 'Press again: permanently delete your account and all data'); return; }
    try {
      await db.storage.from('avatars').remove([user.id + '/avatar.jpg']);
      await must(db.rpc('delete_account'));
      await db.auth.signOut({ scope:'local' });
      clearDevice();
    } catch (err) { say('account-msg', explain(err)); }
  }

  function renderAccount() {
    const box = $('account-box');
    if (!box) return;
    if (!db) return box.replaceChildren(h('div', { class:'card' }, t('الحسابات تحتاج إلى اتصال بالإنترنت.', 'Accounts need an internet connection.')));
    if (recovering) return box.replaceChildren(recoveryCard());
    if (!user) return box.replaceChildren(authCard());
    if (!me) return box.replaceChildren(h('div', { class:'card' }, t('جارٍ تحميل حسابك…', 'Loading your account…'), status('sync-msg')));
    const country = options([['', t('— اختياري —', '— optional —')], ...COUNTRIES.map(c => [c, countryName(c)]).sort((a, b) => a[1].localeCompare(b[1]))], me.country || '', () => {}, t('الدولة', 'Country'));
    const city = h('input', { maxlength:40, value:me.city || '' });
    const show = h('input', { type:'checkbox', checked:me.show_in_board });
    const hs = h('input', { type:'checkbox', checked:healthOn(), onchange:e => toggleHealth(e.target.checked) });
    box.replaceChildren(h('div', { class:'card' },
      h('h2', {}, t('حسابي السحابي', 'Cloud account')),
      h('div', { class:'who' }, face(me, 'face big'), h('span', { dir:'ltr' }, user.email)),
      field(t('صورة شخصية', 'Profile photo'), h('input', { type:'file', accept:'image/*', onchange:e => e.target.files[0] && uploadPhoto(e.target.files[0]) })),
      field(t('الدولة', 'Country'), country),
      field(t('المدينة', 'City'), city),
      field(t('أظهرني في الترتيب', 'Show me on the leaderboard'), show),
      field(t('زامن بيانات صحتي بين أجهزتي', 'Sync my health data between my devices'), hs),
      btn(t('حفظ', 'Save'), async () => {
        const next = { country:country.value || null, city:city.value.trim() || null, show_in_board:show.checked };
        try { await must(db.from('profiles').update(next).eq('id', user.id)); Object.assign(me, next); say('account-msg', t('تم الحفظ ✓', 'Saved ✓')); }
        catch (e) { say('account-msg', explain(e)); }
      }, 'primary'),
      btn(t('زامن الآن', 'Sync now'), async () => { await sync(); say('account-msg', t('تمت المزامنة ✓', 'Synced ✓')); }),
      btn(t('تسجيل الخروج', 'Sign out'), signOut),
      btn(t('حذف حسابي', 'Delete my account'), deleteAccount),
      status('account-msg'), status('sync-msg')));
  }

  /* ---------- لوحة المنافسة ---------- */
  const km = m => (m / 1000).toFixed(2);
  const num = n => Number(n).toLocaleString('en-US');
  const BADGES = {
    first_walk:['👟', 'أول مشية موثقة', 'First verified walk'], walks_10:['🔟', '10 مشيات', '10 walks'], walks_50:['🎖️', '50 مشية', '50 walks'],
    steps_10k:['🥉', '10 آلاف خطوة', '10k steps'], steps_100k:['🥈', '100 ألف خطوة', '100k steps'], steps_1m:['🥇', 'مليون خطوة', '1M steps'],
    full_plan:['🏔️', 'أكملت 30 دقيقة', 'Completed 30 minutes']
  };

  let paint = 0;
  async function renderBoard() {
    const box = $('board-box');
    if (!box || $('board').hidden) return;
    const turn = ++paint;
    const fail = text => box.replaceChildren(h('div', { class:'card' }, text, btn(t('أعد المحاولة', 'Retry'), renderBoard)));
    if (!db) return fail(t('المنافسة تحتاج إلى اتصال بالإنترنت.', 'Competing needs an internet connection.'));
    if (!user) return box.replaceChildren(h('div', { class:'card' }, h('h2', {}, t('نافس العالم 🌍', 'Compete worldwide 🌍')),
      h('p', {}, t('أنشئ حساباً لتظهر في الترتيب وتنشئ تحديات مع أصدقائك.', 'Create an account to join the leaderboard and challenge your friends.')),
      btn(t('سجّل الدخول', 'Sign in'), () => showTab('me'), 'primary')));
    const tabs = h('div', { class:'chips' }, [['rank', t('الترتيب', 'Ranking')], ['ch', t('التحديات', 'Challenges')], ['new', t('التنبيهات', 'Alerts') + (notes.some(n => !n.read) ? ' ●' : '')]]
      .map(([v, label]) => h('button', { type:'button', 'aria-pressed':String(view === v), onclick:() => { view = v; openChallenge = null; renderBoard(); } }, label)));
    try {
      const body = view === 'rank' ? await rankView() : view === 'ch' ? await challengesView() : await alertsView();
      if (turn === paint) box.replaceChildren(tabs, ...body, status('board-msg'));
    } catch (e) { if (turn === paint) fail(explain(e)); }
  }

  async function rankView() {
    const rows = await must(db.rpc('leaderboard', { p_period:filter.period, p_metric:filter.metric, p_scope:filter.scope }));
    const set = k => v => { filter[k] = v; renderBoard(); };
    const value = r => filter.metric === 'distance' ? km(r.distance_m) + t(' كم', ' km') : filter.metric === 'minutes' ? Math.round(r.sec / 60) + t(' د', ' min') : num(r.steps) + t(' خطوة', ' steps');
    const other = r => filter.metric === 'steps' ? km(r.distance_m) + t(' كم', ' km') : num(r.steps) + t(' خطوة', ' steps');
    const mine = rows.find(r => r.me);
    const need = (filter.scope === 'country' && !me?.country) || (filter.scope === 'city' && !(me?.country && me?.city));
    return [h('div', { class:'card' },
      h('div', { class:'filters' },
        options([['day', t('اليوم', 'Today')], ['week', t('الأسبوع', 'Week')], ['month', t('الشهر', 'Month')], ['all', t('الكل', 'All time')]], filter.period, set('period'), t('الفترة', 'Period')),
        options([['steps', t('الخطوات', 'Steps')], ['distance', t('المسافة', 'Distance')], ['minutes', t('الدقائق', 'Minutes')]], filter.metric, set('metric'), t('المقياس', 'Metric')),
        options([['global', t('العالم', 'Global')], ['country', t('دولتي', 'My country')], ['city', t('مدينتي', 'My city')], ['friends', t('من أتابع', 'Following')]], filter.scope, set('scope'), t('النطاق', 'Scope'))),
      h('div', { class:'mine' }, mine ? t('مركزك: ', 'Your rank: ') + '#' + mine.rank + ' · ' + value(mine) : t('لا مشيات موثقة لك في هذه الفترة بعد.', 'No verified walks for you in this period yet.')),
      need && h('p', {}, t('حدد دولتك ومدينتك من «حسابي» أولاً.', 'Set your country and city under “Me” first.')),
      h('ol', { class:'board' }, rows.map(r => h('li', { class:r.me ? 'me' : null },
        h('b', {}, r.rank <= 3 ? ['🥇', '🥈', '🥉'][r.rank - 1] : String(r.rank)), face(r),
        h('span', { class:'n' }, r.name || t('مشّاء', 'Walker'), h('small', {}, [r.city, r.country && countryName(r.country), other(r)].filter(Boolean).join(' · '))),
        h('strong', {}, value(r)),
        !r.me && h('button', { type:'button', class:'mini', 'aria-pressed':String(r.following), onclick:async () => {
          try {
            if (r.following) await must(db.from('follows').delete().eq('follower', user.id).eq('followee', r.user_id));
            else await must(db.from('follows').insert({ follower:user.id, followee:r.user_id }));
            renderBoard();
          } catch (e) { say('board-msg', explain(e)); }
        } }, r.following ? t('تتابعه', 'Following') : t('تابِع', 'Follow'))))),
      !rows.length && h('p', {}, t('لا أحد هنا بعد. كن أول من يمشي!', 'Nobody here yet. Be the first to walk!')),
      h('p', { class:'fine' }, t('تُحتسب المشيات المقيسة بحساس الجوال فقط. الفترات بتوقيت UTC، والأسبوع يبدأ الاثنين.', 'Only walks measured by the phone sensor count. Periods use UTC; weeks start Monday.')))];
  }

  async function challengesView() {
    if (openChallenge) return challengeDetail(openChallenge);
    const [list, mine] = await Promise.all([
      must(db.from('challenges').select('*').gt('ends_at', new Date().toISOString()).order('ends_at').limit(50)),
      must(db.from('challenge_members').select('challenge_id').eq('user_id', user.id))]);
    const joined = new Set(mine.map(m => m.challenge_id));
    const title = h('input', { maxlength:60, required:true });
    const metric = options([['steps', t('خطوات', 'Steps')], ['distance', t('أمتار', 'Metres')], ['minutes', t('دقائق', 'Minutes')]], 'steps', () => {}, t('المقياس', 'Metric'));
    const days = options([['1', t('يوم', '1 day')], ['7', t('أسبوع', '1 week')], ['30', t('30 يوماً', '30 days')]], '7', () => {}, t('المدة', 'Duration'));
    const goal = h('input', { inputmode:'numeric', dir:'ltr' });
    const open = h('input', { type:'checkbox' });
    const code = h('input', { maxlength:8, dir:'ltr', autocapitalize:'characters' });
    const join = async args => {
      try { openChallenge = await must(db.rpc('join_challenge', args)); renderBoard(); }
      catch (e) { say('board-msg', explain(e)); }
    };
    return [
      h('div', { class:'card' }, h('h2', {}, t('التحديات الجارية', 'Active challenges')),
        h('ul', { class:'list' }, list.map(c => h('li', {},
          h('span', {}, (c.is_public ? '🌍 ' : '🔒 ') + c.title, h('small', {}, t(' · ينتهي ', ' · ends ') + new Date(c.ends_at).toLocaleDateString(LOCALE()))),
          joined.has(c.id) ? btn(t('افتح', 'Open'), () => { openChallenge = c.id; renderBoard(); }, 'mini')
            : btn(t('انضم', 'Join'), () => join({ p_id:c.id }), 'mini')))),
        !list.length && h('p', {}, t('لا توجد تحديات بعد.', 'No challenges yet.')),
        field(t('رمز دعوة من صديق', 'Invite code from a friend'), code),
        btn(t('انضم بالرمز', 'Join with code'), () => code.value.trim() && join({ p_code:code.value }))),
      h('div', { class:'card' }, h('h2', {}, t('تحدٍّ جديد', 'New challenge')),
        field(t('العنوان', 'Title'), title), field(t('المقياس', 'Metric'), metric), field(t('المدة', 'Duration'), days),
        field(t('الهدف (اختياري)', 'Goal (optional)'), goal), field(t('تحدٍّ جماعي عام', 'Public group challenge'), open),
        btn(t('أنشئ التحدي', 'Create challenge'), async () => {
          if (!title.value.trim()) return say('board-msg', t('اكتب عنوان التحدي.', 'Enter a title.'));
          try {
            const data = await must(db.rpc('create_challenge', { p_title:title.value, p_metric:metric.value, p_goal:parseInt(goal.value, 10) || null, p_days:+days.value, p_public:open.checked }));
            openChallenge = data[0].id; renderBoard();
          } catch (e) { say('board-msg', explain(e)); }
        }, 'primary'))];
  }

  async function challengeDetail(id) {
    const [c, rows] = await Promise.all([
      must(db.from('challenges').select('*').eq('id', id).single()),
      must(db.rpc('challenge_board', { p_id:id }))]);
    const unit = { steps:t(' خطوة', ' steps'), distance:t(' م', ' m'), minutes:t(' د', ' min') }[c.metric];
    return [h('div', { class:'card' }, h('h2', {}, c.title),
      h('p', {}, t('ينتهي ', 'Ends ') + new Date(c.ends_at).toLocaleString(LOCALE())),
      h('p', {}, t('رمز الدعوة: ', 'Invite code: '), h('b', { dir:'ltr', class:'code' }, c.code)),
      btn(t('انسخ الدعوة', 'Copy invite'), () => navigator.clipboard.writeText(t('انضم لتحدي المشي «', 'Join my walking challenge “') + c.title + t('» بالرمز ', '” with code ') + c.code + ' ' + location.origin + location.pathname)
        .then(() => say('board-msg', t('تم النسخ ✓', 'Copied ✓')), () => say('board-msg', c.code))),
      h('ol', { class:'board' }, rows.map(r => h('li', { class:r.me ? 'me' : null }, h('b', {}, String(r.rank)), face(r),
        h('span', { class:'n' }, r.name || t('مشّاء', 'Walker'), c.goal && h('span', { class:'meter' }, h('i', { style:'width:' + Math.min(100, r.value / c.goal * 100) + '%' }))),
        h('strong', {}, num(r.value) + unit)))),
      btn(t('رجوع', 'Back'), () => { openChallenge = null; renderBoard(); }),
      c.owner === user.id
        ? btn(t('احذف التحدي', 'Delete challenge'), async () => { if (!confirm(t('حذف التحدي للجميع؟', 'Delete this challenge for everyone?'))) return; await db.from('challenges').delete().eq('id', id); openChallenge = null; renderBoard(); })
        : btn(t('غادر التحدي', 'Leave challenge'), async () => { await db.from('challenge_members').delete().eq('challenge_id', id).eq('user_id', user.id); openChallenge = null; renderBoard(); }))];
  }

  const noteText = n => {
    const who = n.actor_name || t('أحدهم', 'Someone');
    return n.kind === 'passed' ? who + t(' تجاوزك في خطوات هذا الأسبوع 🏃', ' passed you in this week’s steps 🏃') : who + t(' بدأ يتابعك', ' started following you');
  };
  async function loadNotes() {
    const data = await must(db.from('notifications').select('id,kind,created_at,read,profiles!notifications_actor_fkey(name)').order('created_at', { ascending:false }).limit(30));
    notes = data.map(n => ({ ...n, actor_name:n.profiles && n.profiles.name }));
    badges = await must(db.from('achievements').select('code'));
  }
  async function alertsView() {
    await loadNotes();
    const unread = notes.filter(n => !n.read).map(n => n.id);
    if (unread.length) db.from('notifications').update({ read:true }).in('id', unread).then(() => {});
    const have = new Set(badges.map(b => b.code));
    const out = [
      h('div', { class:'card' }, h('h2', {}, t('التنبيهات', 'Alerts')),
        h('ul', { class:'list' }, notes.map(n => h('li', {}, h('span', {}, noteText(n)), h('small', {}, new Date(n.created_at).toLocaleDateString(LOCALE()))))),
        !notes.length && h('p', {}, t('لا تنبيهات بعد.', 'No alerts yet.')),
        'Notification' in window && Notification.permission === 'default' && btn(t('فعّل إشعارات الجهاز', 'Enable device notifications'), () => Notification.requestPermission().then(renderBoard)),
        h('p', { class:'fine' }, t('إشعارات الجهاز تصل والتطبيق مفتوح أو في الخلفية، لا بعد إغلاقه.', 'Device notifications arrive while the app is open or in the background, not after it is closed.'))),
      h('div', { class:'card' }, h('h2', {}, t('ميدالياتي الموثقة', 'My verified medals')),
        h('div', { class:'badges' }, Object.entries(BADGES).map(([code, [icon, ar, en]]) =>
          h('div', { class:have.has(code) ? 'earned' : null }, h('b', {}, icon), h('span', {}, t(ar, en) + (have.has(code) ? ' ✓' : ''))))))];
    notes = notes.map(n => ({ ...n, read:true }));
    return out;
  }

  function toast(text) {
    const el = h('div', { class:'toast', role:'status' }, text);
    document.body.append(el); setTimeout(() => el.remove(), 5000);
    try { if (document.hidden && Notification.permission === 'granted') navigator.serviceWorker.ready.then(r => r.showNotification(t('المشي الياباني', 'Japanese Walking'), { body:text, icon:'icon-192.png' })); } catch (e) {}
  }

  let refreshTimer = null;
  function listen() {
    if (channel) db.removeChannel(channel);
    channel = db.channel('live')
      .on('postgres_changes', { event:'UPDATE', schema:'public', table:'board_tick' }, () => {
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(() => { if (view === 'rank' || openChallenge) renderBoard(); }, 1500);
      })
      .on('postgres_changes', { event:'INSERT', schema:'public', table:'notifications', filter:'user_id=eq.' + user.id }, async () => {
        try { await loadNotes(); if (notes[0]) toast(noteText(notes[0])); renderBoard(); } catch (e) {}
      })
      .subscribe();
  }

  async function enter(session) {
    const next = session ? session.user : null;
    if ((next && next.id) === (user && user.id)) return;
    user = next; me = null;
    renderAccount(); renderBoard();
    if (!user) return;
    try {
      /* سجل حساب آخر على هذا الجهاز لا يُنسب إلى هذا الحساب */
      let foreign = false;
      for (const [id, r] of Object.entries(pending)) if (r.owner && r.owner !== user.id) { delete pending[id]; foreign = true; }
      if (foreign) { keepPending(); localStorage.removeItem('walk-health'); health = { height:null, entries:{} }; }
      await loadMe(); listen(); await syncHealth(true); await sync(); await loadNotes();
      renderAccount(); renderBoard();
    } catch (e) { say('sync-msg', explain(e)); renderAccount(); }
  }

  function init() {
    if (db) {
      db.auth.onAuthStateChange((event, session) => {
        if (event === 'PASSWORD_RECOVERY') { recovering = true; showTab('me'); }
        /* لا نستدعي Supabase من داخل المستمع نفسه */
        setTimeout(() => { enter(session); if (recovering) renderAccount(); }, 0);
      });
      fetch(CONFIG.url + '/auth/v1/settings', { headers:{ apikey:CONFIG.key } }).then(r => r.json())
        .then(s => { providers = s.external || {}; renderAccount(); }).catch(() => {});
      window.addEventListener('online', sync);
    }
    new MutationObserver(() => { renderAccount(); renderBoard(); }).observe(document.documentElement, { attributes:true, attributeFilter:['lang'] });
    renderAccount();
  }

  return { init, renderBoard, renderAccount, onStart, onSaved, onDelete, onProfile, onHealth: () => syncHealth(false), get user() { return user; } };
})();
window.Cloud = Cloud; // يصل إليه index.html عبر window.Cloud
Cloud.init();
