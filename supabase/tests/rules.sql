-- اختبار قواعد قاعدة البيانات. ينتهي دائماً بخطأ مقصود يلغي كل ما كتبه؛ النجاح = "ALL PASSED"
do $$
declare
  a uuid := gen_random_uuid(); b uuid := gen_random_uuid();
  t bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint - 100000;
  r record; n int; c record; failed text := '';
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data) values
    (a, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'a-' || a || '@example.test', '{"name":"A"}'),
    (b, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'b-' || b || '@example.test', '{"name":"B"}');
  if (select count(*) from public.profiles where id in (a, b)) <> 2 then failed := failed || ' profile_trigger'; end if;

  -- B: مشية بدأت قبل 20 دقيقة بساعة الخادم
  insert into public.walk_starts values (b, t, clock_timestamp() - interval '20 minutes');
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select * into r from public.save_walk(t, 600, 300, 900, 700, 600, 40, false, null);
  if r.verified is not true then failed := failed || ' valid_walk:' || coalesce(r.flag, ''); end if;
  insert into public.follows values (b, a);

  -- A يتابع B ثم يتجاوزه
  reset role;
  insert into public.walk_starts values (a, t + 1, clock_timestamp() - interval '40 minutes');
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select * into r from public.save_walk(t + 2, 600, 0, 900, null, 600, 40, false, null);
  if r.verified or r.flag <> 'no_server_start' then failed := failed || ' no_start'; end if;
  select * into r from public.save_walk(t + 1, 7200, 0, 900, null, 600, 40, false, null);
  if r.verified or r.flag <> 'longer_than_clock' then failed := failed || ' clock'; end if;
  select * into r from public.save_walk(t + 1, 600, 0, 30000, null, 600, 40, false, null);
  if r.verified or r.flag <> 'cadence' then failed := failed || ' cadence'; end if;
  select * into r from public.save_walk(t + 1, 600, 0, 900, 30000, 600, 40, false, null);
  if r.verified or r.flag <> 'speed' then failed := failed || ' speed'; end if;
  select * into r from public.save_walk(t + 1, 1800, 900, 2500, 2000, 1800, 120, true, 2);
  if r.verified is not true then failed := failed || ' valid_a:' || coalesce(r.flag, ''); end if;

  -- مشية ثانية متزامنة معها لا تُحتسب
  reset role;
  insert into public.walk_starts values (a, t + 3, clock_timestamp() - interval '39 minutes');
  set local role authenticated;
  select * into r from public.save_walk(t + 3, 600, 0, 900, null, 600, 40, false, null);
  if r.verified or r.flag <> 'overlap' then failed := failed || ' overlap:' || coalesce(r.flag, 'ok'); end if;

  -- لا كتابة مباشرة، ولا قراءة سجل غيرك
  begin update public.walks set steps = 60000 where user_id = a; failed := failed || ' direct_update';
  exception when insufficient_privilege then null; end;
  begin insert into public.walks (user_id, client_id, walked_at, sec, verified) values (a, 5, now(), 600, true); failed := failed || ' direct_insert';
  exception when insufficient_privilege then null; end;
  if exists (select 1 from public.walks where user_id = b) then failed := failed || ' reads_other_walks'; end if;
  update public.profiles set name = 'hacked' where id = b; get diagnostics n = row_count;
  if n <> 0 then failed := failed || ' edits_other_profile'; end if;
  begin insert into public.achievements values (a, 'steps_1m'); failed := failed || ' fake_badge';
  exception when insufficient_privilege then null; end;

  select * into r from public.leaderboard('week') where me;
  if r.rank is null or r.steps <> 2500 then failed := failed || ' leaderboard'; end if;
  if not exists (select 1 from public.leaderboard('week') where user_id = b and steps = 900) then failed := failed || ' board_other'; end if;

  select * into c from public.create_challenge('test', 'steps', 1000, 7, false);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  set local role authenticated;
  if exists (select 1 from public.challenges where id = c.id) then failed := failed || ' private_challenge_visible'; end if;
  if exists (select 1 from public.challenge_board(c.id)) then failed := failed || ' private_board_visible'; end if;
  perform public.join_challenge(c.code);
  select count(*) into n from public.challenge_board(c.id);
  if n <> 2 then failed := failed || ' challenge_board:' || n; end if;
  if not exists (select 1 from public.notifications where kind = 'passed' and actor = a) then failed := failed || ' passed_notification'; end if;

  perform public.delete_account();
  reset role;
  if exists (select 1 from public.profiles where id = b) or exists (select 1 from public.walks where user_id = b) then failed := failed || ' delete_account'; end if;

  set local role anon;
  begin perform public.leaderboard('week'); failed := failed || ' anon_rpc';
  exception when insufficient_privilege then null; end;
  begin perform 1 from public.profiles; failed := failed || ' anon_read';
  exception when insufficient_privilege then null; end;
  reset role;

  if failed = '' then raise exception 'ALL PASSED (rolled back)'; else raise exception 'FAILED:%', failed; end if;
end $$;
