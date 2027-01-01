-- المشي الياباني: الحسابات، السجل، الترتيب، المتابعة، التحديات، الأوسمة، الإشعارات
create schema if not exists private;

create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  name text not null default '' check (char_length(name) <= 30),
  avatar text not null default '🗻' check (char_length(avatar) <= 8),
  avatar_url text check (avatar_url is null or (char_length(avatar_url) <= 300 and avatar_url like 'https://%.supabase.co/storage/v1/object/public/avatars/%')),
  country text check (country is null or country ~ '^[A-Z]{2}$'),
  city text check (city is null or char_length(city) <= 40),
  show_in_board boolean not null default true,
  created_at timestamptz not null default now()
);

-- بيانات خاصة لا يراها غير صاحبها (الصحة والإعدادات، اختيارية)
create table public.private_data (
  user_id uuid primary key references auth.users on delete cascade,
  data jsonb not null default '{}' check (pg_column_size(data) < 200000),
  updated_at timestamptz not null default now()
);

-- وقت بدء المشية بساعة الخادم
create table public.walk_starts (
  user_id uuid not null references auth.users on delete cascade,
  client_id bigint not null,
  started_at timestamptz not null default clock_timestamp(),
  primary key (user_id, client_id)
);

create table public.walks (
  user_id uuid not null references auth.users on delete cascade,
  client_id bigint not null,
  walked_at timestamptz not null,
  sec int not null check (sec between 60 and 21600),
  fast_sec int not null default 0 check (fast_sec >= 0),
  steps int check (steps between 0 and 60000),
  distance_m int check (distance_m between 0 and 60000),
  measured_sec int check (measured_sec >= 0),
  kcal int check (kcal between 0 and 10000),
  done boolean not null default false,
  effort smallint check (effort between 1 and 3),
  verified boolean not null default false,
  flag text,
  updated_at timestamptz not null default now(),
  primary key (user_id, client_id)
);
create index walks_board on public.walks (walked_at) where verified;

create table public.follows (
  follower uuid not null references public.profiles on delete cascade,
  followee uuid not null references public.profiles on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower, followee),
  check (follower <> followee)
);
create index follows_followee on public.follows (followee);

create table public.challenges (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references public.profiles on delete cascade,
  title text not null check (char_length(title) between 1 and 60),
  metric text not null default 'steps' check (metric in ('steps','distance','minutes')),
  goal int check (goal > 0),
  starts_at timestamptz not null default now(),
  ends_at timestamptz not null,
  is_public boolean not null default false,
  code text not null unique default upper(substr(replace(gen_random_uuid()::text,'-',''),1,8)),
  created_at timestamptz not null default now(),
  check (ends_at > starts_at and ends_at <= starts_at + interval '92 days')
);
create index challenges_owner on public.challenges (owner);

create table public.challenge_members (
  challenge_id uuid not null references public.challenges on delete cascade,
  user_id uuid not null references public.profiles on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (challenge_id, user_id)
);
create index challenge_members_user on public.challenge_members (user_id);

create table public.achievements (
  user_id uuid not null references public.profiles on delete cascade,
  code text not null,
  earned_at timestamptz not null default now(),
  primary key (user_id, code)
);

create table public.notifications (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles on delete cascade,
  actor uuid references public.profiles on delete cascade,
  kind text not null,
  created_at timestamptz not null default now(),
  read boolean not null default false
);
create index notifications_user on public.notifications (user_id, created_at desc);
create index notifications_actor on public.notifications (actor);

-- صف واحد يتغير مع كل مشية موثقة، لتحديث لوحات الترتيب لحظياً دون كشف سجلات الآخرين
create table public.board_tick (id int primary key check (id = 1), at timestamptz not null default now());
insert into public.board_tick (id) values (1);

-- ملف شخصي تلقائي عند التسجيل
create function private.new_user() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, name)
  values (new.id, left(coalesce(new.raw_user_meta_data->>'name', new.raw_user_meta_data->>'full_name', ''), 30));
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function private.new_user();

-- الصلاحيات
alter table public.profiles enable row level security;
alter table public.private_data enable row level security;
alter table public.walk_starts enable row level security;
alter table public.walks enable row level security;
alter table public.follows enable row level security;
alter table public.challenges enable row level security;
alter table public.challenge_members enable row level security;
alter table public.achievements enable row level security;
alter table public.notifications enable row level security;
alter table public.board_tick enable row level security;

revoke all on all tables in schema public from anon, authenticated;

grant select on public.profiles to authenticated;
grant update (name, avatar, avatar_url, country, city, show_in_board) on public.profiles to authenticated;
create policy p_read on public.profiles for select to authenticated using (show_in_board or id = (select auth.uid()));
create policy p_update on public.profiles for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));

grant select, insert, update, delete on public.private_data to authenticated;
create policy d_own on public.private_data for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- المشيات: قراءة وحذف لصاحبها فقط؛ الكتابة عبر save_walk وحدها
grant select, delete on public.walks to authenticated;
create policy w_read on public.walks for select to authenticated using (user_id = (select auth.uid()));
create policy w_del on public.walks for delete to authenticated using (user_id = (select auth.uid()));

grant select, insert, delete on public.follows to authenticated;
create policy f_read on public.follows for select to authenticated using ((select auth.uid()) in (follower, followee));
create policy f_add on public.follows for insert to authenticated with check (follower = (select auth.uid()));
create policy f_del on public.follows for delete to authenticated using (follower = (select auth.uid()));

create function private.is_member(c uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.challenge_members where challenge_id = c and user_id = auth.uid())
$$;
grant usage on schema private to authenticated;
grant execute on function private.is_member(uuid) to authenticated;

grant select, delete on public.challenges to authenticated;
create policy c_read on public.challenges for select to authenticated using (is_public or owner = (select auth.uid()) or private.is_member(id));
create policy c_del on public.challenges for delete to authenticated using (owner = (select auth.uid()));

grant select, delete on public.challenge_members to authenticated;
create policy m_read on public.challenge_members for select to authenticated using (user_id = (select auth.uid()) or private.is_member(challenge_id));
create policy m_del on public.challenge_members for delete to authenticated using (user_id = (select auth.uid()));

grant select on public.achievements to authenticated;
create policy a_read on public.achievements for select to authenticated using (user_id = (select auth.uid()));

grant select on public.notifications to authenticated;
grant update (read) on public.notifications to authenticated;
create policy n_read on public.notifications for select to authenticated using (user_id = (select auth.uid()));
create policy n_upd on public.notifications for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

grant select on public.board_tick to authenticated;
create policy t_read on public.board_tick for select to authenticated using (true);

create function private.on_follow() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.notifications where user_id = new.followee and actor = new.follower and kind = 'follow' and created_at > now() - interval '1 day') then
    insert into public.notifications (user_id, actor, kind) values (new.followee, new.follower, 'follow');
  end if;
  return new;
end $$;
create trigger on_follow after insert on public.follows for each row execute function private.on_follow();

create function private.week_steps(u uuid) returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce(sum(steps), 0)::bigint from public.walks
  where user_id = u and verified and walked_at >= date_trunc('week', now() at time zone 'utc') at time zone 'utc'
$$;

create function public.start_walk(p_client_id bigint) returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  delete from public.walk_starts where user_id = auth.uid() and started_at < now() - interval '2 days';
  if (select count(*) from public.walk_starts where user_id = auth.uid()) >= 20 then raise exception 'too many open walks'; end if;
  insert into public.walk_starts (user_id, client_id) values (auth.uid(), p_client_id) on conflict do nothing;
end $$;

create function public.save_walk(
  p_client_id bigint, p_sec int, p_fast int, p_steps int, p_distance int, p_measured int,
  p_kcal int, p_done boolean, p_effort int
) returns table (verified boolean, flag text) language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  me uuid := auth.uid();
  t0 timestamptz;
  old public.walks;
  why text;
  ok boolean;
  before bigint;
  after bigint;
  measured int := least(coalesce(p_measured, 0), p_sec);
  total_walks int;
  total_steps bigint;
begin
  if me is null then raise exception 'not signed in'; end if;
  if p_client_id > (extract(epoch from now()) + 600) * 1000 then raise exception 'walk is in the future'; end if;
  -- يمنع حفظين متزامنين لنفس المستخدم من تجاوز فحص التداخل
  perform pg_advisory_xact_lock(hashtextextended(me::text, 0));
  select started_at into t0 from public.walk_starts s where s.user_id = me and s.client_id = p_client_id;
  select * into old from public.walks w where w.user_id = me and w.client_id = p_client_id;

  if t0 is null then why := 'no_server_start';
  elsif p_sec > extract(epoch from clock_timestamp() - t0) + 90 then why := 'longer_than_clock';
  elsif p_steps is null then why := 'no_step_sensor';
  elsif p_steps > measured / 60.0 * 200 + 30 then why := 'cadence';
  elsif p_distance is not null and p_distance > p_sec * 2.8 + 100 then why := 'speed';
  elsif p_distance is not null and p_steps > 200 and p_distance > p_steps * 1.6 + 200 then why := 'stride';
  elsif exists (select 1 from public.walks w where w.user_id = me and w.client_id <> p_client_id and w.verified
                and w.walked_at < t0 + make_interval(secs => p_sec)
                and w.walked_at + make_interval(secs => w.sec) > t0) then why := 'overlap';
  elsif (select coalesce(sum(w.sec), 0) from public.walks w where w.user_id = me and w.client_id <> p_client_id and w.verified
         and w.walked_at > t0 - interval '24 hours') + p_sec > 21600 then why := 'daily_limit';
  end if;
  ok := why is null;
  before := private.week_steps(me);

  insert into public.walks (user_id, client_id, walked_at, sec, fast_sec, steps, distance_m, measured_sec, kcal, done, effort, verified, flag)
  values (me, p_client_id, coalesce(t0, to_timestamp(p_client_id / 1000.0)), p_sec, least(greatest(p_fast, 0), p_sec),
          p_steps, p_distance, measured, p_kcal, coalesce(p_done, false), p_effort, ok, why)
  on conflict (user_id, client_id) do update set
    sec = excluded.sec, fast_sec = excluded.fast_sec, steps = excluded.steps, distance_m = excluded.distance_m,
    measured_sec = excluded.measured_sec, kcal = excluded.kcal, done = excluded.done,
    effort = coalesce(excluded.effort, public.walks.effort), verified = excluded.verified, flag = excluded.flag, updated_at = now();

  if ok then
    select count(*), coalesce(sum(w.steps), 0) into total_walks, total_steps from public.walks w where w.user_id = me and w.verified;
    insert into public.achievements (user_id, code)
    select me, b.code from (values
      ('first_walk', total_walks >= 1), ('walks_10', total_walks >= 10), ('walks_50', total_walks >= 50),
      ('steps_10k', total_steps >= 10000), ('steps_100k', total_steps >= 100000), ('steps_1m', total_steps >= 1000000),
      ('full_plan', coalesce(p_done, false) and p_sec >= 1800)
    ) b(code, hit) where b.hit on conflict do nothing;

    -- إشعار من تجاوزتَه هذا الأسبوع (من تتابعهم أو يتابعونك)
    after := private.week_steps(me);
    if after > before and (select show_in_board from public.profiles where id = me) then
      insert into public.notifications (user_id, actor, kind)
      select r.u, me, 'passed' from (
        select followee as u from public.follows where follower = me
        union select follower from public.follows where followee = me
      ) r where private.week_steps(r.u) > 0 and private.week_steps(r.u) >= before and private.week_steps(r.u) < after;
    end if;
  end if;

  if ok or coalesce(old.verified, false) then update public.board_tick set at = clock_timestamp() where id = 1; end if;
  return query select ok, why;
end $$;

-- الترتيب: يعيد أعلى p_limit ومعه صف المستخدم الحالي
create function public.leaderboard(p_period text, p_metric text default 'steps', p_scope text default 'global', p_limit int default 50)
returns table (rank bigint, user_id uuid, name text, avatar text, avatar_url text, country text, city text,
               steps bigint, distance_m bigint, sec bigint, me boolean, following boolean)
language sql stable security definer set search_path = '' as $$
  with my as (select * from public.profiles where id = auth.uid()),
  totals as (
    select w.user_id, coalesce(sum(w.steps), 0)::bigint steps, coalesce(sum(w.distance_m), 0)::bigint distance_m, sum(w.sec)::bigint sec
    from public.walks w
    where w.verified and auth.uid() is not null
      and w.walked_at >= case p_period
        when 'day' then date_trunc('day', now() at time zone 'utc') at time zone 'utc'
        when 'week' then date_trunc('week', now() at time zone 'utc') at time zone 'utc'
        when 'month' then date_trunc('month', now() at time zone 'utc') at time zone 'utc'
        else '-infinity'::timestamptz end
    group by w.user_id
  ),
  ranked as (
    select rank() over (order by case p_metric when 'distance' then t.distance_m when 'minutes' then t.sec else t.steps end desc) r,
           p.id, p.name, p.avatar, p.avatar_url, p.country, p.city, t.steps, t.distance_m, t.sec
    from totals t join public.profiles p on p.id = t.user_id, my
    where (p.show_in_board or p.id = my.id)
      and case p_scope
        when 'country' then p.country = my.country
        when 'city' then p.country = my.country and lower(btrim(p.city)) = lower(btrim(my.city))
        when 'friends' then p.id = my.id or exists (select 1 from public.follows f where f.follower = my.id and f.followee = p.id)
        else true end
  )
  select r, id, name, avatar, avatar_url, country, city, steps, distance_m, sec, id = auth.uid(),
         exists (select 1 from public.follows f where f.follower = auth.uid() and f.followee = ranked.id)
  from ranked where r <= least(greatest(p_limit, 1), 100) or id = auth.uid()
  order by r, name limit 101
$$;

create function public.create_challenge(p_title text, p_metric text, p_goal int, p_days int, p_public boolean)
returns table (id uuid, code text) language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare c public.challenges;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if (select count(*) from public.challenges x where x.owner = auth.uid() and x.ends_at > now()) >= 10 then raise exception 'too many challenges'; end if;
  insert into public.challenges (owner, title, metric, goal, ends_at, is_public)
  values (auth.uid(), btrim(p_title), p_metric, p_goal, now() + make_interval(days => least(greatest(p_days, 1), 90)), p_public)
  returning * into c;
  insert into public.challenge_members (challenge_id, user_id) values (c.id, auth.uid());
  return query select c.id, c.code;
end $$;

create function public.join_challenge(p_code text default null, p_id uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare c public.challenges;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select * into c from public.challenges
   where (p_code is not null and code = upper(btrim(p_code))) or (p_id is not null and id = p_id and is_public);
  if c.id is null then raise exception 'challenge not found'; end if;
  if c.ends_at <= now() then raise exception 'challenge ended'; end if;
  insert into public.challenge_members (challenge_id, user_id) values (c.id, auth.uid()) on conflict do nothing;
  return c.id;
end $$;

create function public.challenge_board(p_id uuid)
returns table (rank bigint, user_id uuid, name text, avatar text, value bigint, me boolean)
language sql stable security definer set search_path = '' as $$
  with c as (select * from public.challenges where id = p_id and (is_public or private.is_member(p_id)))
  select rank() over (order by coalesce(sum(case c.metric when 'distance' then w.distance_m when 'minutes' then w.sec / 60 else w.steps end), 0) desc),
         p.id, p.name, p.avatar,
         coalesce(sum(case c.metric when 'distance' then w.distance_m when 'minutes' then w.sec / 60 else w.steps end), 0)::bigint,
         p.id = auth.uid()
  from c
  join public.challenge_members m on m.challenge_id = c.id
  join public.profiles p on p.id = m.user_id
  left join public.walks w on w.user_id = p.id and w.verified and w.walked_at >= c.starts_at and w.walked_at < c.ends_at
  group by p.id, p.name, p.avatar
  order by 1, 3 limit 200
$$;

create function public.delete_account() returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  delete from auth.users where id = auth.uid();
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on function public.start_walk, public.save_walk, public.leaderboard, public.create_challenge,
  public.join_challenge, public.challenge_board, public.delete_account to authenticated;
revoke execute on function private.week_steps(uuid), private.new_user(), private.on_follow() from public;

alter publication supabase_realtime add table public.board_tick, public.notifications;

-- صور الملفات الشخصية: كل مستخدم يكتب في مجلده فقط
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 1048576, array['image/jpeg','image/png','image/webp']);
create policy avatar_insert on storage.objects for insert to authenticated with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy avatar_update on storage.objects for update to authenticated using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy avatar_select on storage.objects for select to authenticated using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy avatar_delete on storage.objects for delete to authenticated using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
