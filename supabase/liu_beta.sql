-- LIU private beta. Additive only; no changes to existing personal sessions or authentication settings.
begin;
create schema if not exists wedge_beta_private;
revoke all on schema wedge_beta_private from public, anon, authenticated;
grant usage on schema wedge_beta_private to authenticated, service_role;
create table wedge_beta_private.members (
 user_id uuid primary key references auth.users(id) on delete cascade,
 display_name text not null check (length(btrim(display_name)) between 2 and 60),
 joined_at timestamptz not null default now(),
 active boolean not null default true
);
create table wedge_beta_private.invites (
 code_hash text primary key check(length(code_hash)=64),
 expires_at timestamptz not null,
 reservation uuid,
 reserved_at timestamptz,
 redeemed_at timestamptz,
 redeemed_by uuid
);
alter table wedge_beta_private.members enable row level security;
alter table wedge_beta_private.invites enable row level security;
revoke all on all tables in schema wedge_beta_private from public, anon, authenticated;
grant select,insert,update on all tables in schema wedge_beta_private to service_role;
-- Invites are single-use, high-entropy, and verified on the server. Reserve before creating an auth account.
create function public.wedge_beta_reserve(p_hash text,p_reservation uuid)
returns boolean language sql volatile security invoker set search_path=''
as $$ with taken as (
 update wedge_beta_private.invites set reservation=p_reservation,reserved_at=now()
 where code_hash=p_hash and expires_at>now() and redeemed_at is null
 and (reservation is null or reserved_at<now()-interval '10 minutes') returning 1
) select exists(select 1 from taken) $$;
create function public.wedge_beta_finish(p_hash text,p_reservation uuid,p_user uuid,p_name text)
returns boolean language plpgsql volatile security invoker set search_path=''
as $$ begin
 if not exists (select 1 from wedge_beta_private.invites where code_hash=p_hash and reservation=p_reservation and redeemed_at is null and expires_at>now() for update) then return false; end if;
 insert into wedge_beta_private.members(user_id,display_name) values(p_user,btrim(p_name)) on conflict(user_id) do nothing;
 update wedge_beta_private.invites set redeemed_at=now(),redeemed_by=p_user where code_hash=p_hash and reservation=p_reservation;
 return true;
end $$;
create function public.wedge_beta_release(p_hash text,p_reservation uuid)
returns void language sql volatile security invoker set search_path=''
as $$ update wedge_beta_private.invites set reservation=null,reserved_at=null where code_hash=p_hash and reservation=p_reservation and redeemed_at is null $$;
revoke all on function public.wedge_beta_reserve(text,uuid),public.wedge_beta_finish(text,uuid,uuid,text),public.wedge_beta_release(text,uuid) from public, anon, authenticated;
grant execute on function public.wedge_beta_reserve(text,uuid),public.wedge_beta_finish(text,uuid,uuid,text),public.wedge_beta_release(text,uuid) to service_role;
create function wedge_beta_private.safe_time(v text) returns timestamptz language plpgsql stable set search_path='' as $$
begin return v::timestamptz; exception when others then return null; end $$;
create function wedge_beta_private.score(p jsonb) returns double precision language plpgsql immutable set search_path='' as $$
declare sh jsonb; k text; v numeric; lo numeric; hi numeric; result double precision;
begin
 if jsonb_typeof(p->'shots') is distinct from 'array' or jsonb_array_length(p->'shots')<>20 then return null; end if;
 if jsonb_typeof(p->'min') is distinct from 'number' or jsonb_typeof(p->'max') is distinct from 'number' then return null; end if;
 lo=(p->>'min')::numeric; hi=(p->>'max')::numeric;
 if lo<10 or hi>250 or lo>=hi then return null; end if;
 for sh in select value from jsonb_array_elements(p->'shots') loop
  foreach k in array array['target','left','right','long','short'] loop
   if jsonb_typeof(sh->k) is distinct from 'number' then return null; end if;
   v=(sh->>k)::numeric;
   if k='target' then if v<lo or v>hi or v<>trunc(v) then return null; end if;
   elsif v<0 or v>100 then return null; end if;
  end loop;
  if (sh->>'left')::numeric*(sh->>'right')::numeric>0 or (sh->>'short')::numeric*(sh->>'long')::numeric>0 then return null; end if;
 end loop;
 select sum(miss) into result from (
  select sqrt(power((x->>'right')::double precision-(x->>'left')::double precision,2)+power((x->>'long')::double precision-(x->>'short')::double precision,2)) miss
  from jsonb_array_elements(p->'shots') x order by miss limit 17
 ) a;
 return result;
 exception when others then return null;
end $$;
revoke all on function wedge_beta_private.safe_time(text),wedge_beta_private.score(jsonb) from public,anon,authenticated;
-- This is the sole shared score endpoint. It never returns individual shots, dates, email or private notes.
create function wedge_beta_private.snapshot()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare caller uuid:=auth.uid(); result jsonb;
begin
 if caller is null or not exists(select 1 from wedge_beta_private.members where user_id=caller and active) then
  return jsonb_build_object('member',false);
 end if;
 with members as (
  select user_id,display_name,joined_at from wedge_beta_private.members where active
 ), eligible as (
  select m.user_id, s.session_id, s.payload, wedge_beta_private.safe_time(s.payload->>'completedAt') played,
    wedge_beta_private.score(s.payload) score,
    case when (s.payload->>'preset',s.payload->>'min',s.payload->>'max') in (('30-75','30','75'),('50-90','50','90'),('90-135','90','135'),('120-155','120','155')) then s.payload->>'preset' else null end as range
  from members m join public.wedge_personal_sessions s on s.owner_id=m.user_id
  where wedge_beta_private.safe_time(s.payload->>'createdAt')>=m.joined_at
    and wedge_beta_private.safe_time(s.payload->>'completedAt')>=m.joined_at
    and wedge_beta_private.safe_time(s.payload->>'completedAt')<=now()+interval '5 minutes'
 ), valid as (select * from eligible where score is not null),
 ranked as (
  select *,row_number() over(partition by user_id,range order by played desc,session_id desc) as rn from valid where range is not null
 ), board as (
  select user_id,range,min(score) best,avg(score) filter(where rn<=5) average,count(*) count from ranked group by user_id,range
 ), weekly as (
  select user_id,count(*) count from valid where played>=date_trunc('week',now() at time zone 'America/New_York') at time zone 'America/New_York' group by user_id
 )
 select jsonb_build_object(
  'member',true,
  'name',(select display_name from members where user_id=caller),
  'joinedAt',(select joined_at from members where user_id=caller),
  'players',coalesce((select jsonb_agg(jsonb_build_object('name',m.display_name,'you',m.user_id=caller,'week',coalesce(w.count,0),'ranges',coalesce((select jsonb_object_agg(b.range,jsonb_build_object('best',b.best,'average',b.average,'count',b.count)) from board b where b.user_id=m.user_id),'{}'::jsonb)) order by m.display_name,m.user_id) from members m left join weekly w using(user_id)),'[]'::jsonb)
 ) into result;
 return result;
end $$;
revoke all on function wedge_beta_private.snapshot() from public,anon,authenticated;
grant execute on function wedge_beta_private.snapshot() to authenticated;
create function public.wedge_beta_snapshot() returns jsonb language sql stable security invoker set search_path='' as $$ select wedge_beta_private.snapshot() $$;
revoke all on function public.wedge_beta_snapshot() from public,anon,authenticated;
grant execute on function public.wedge_beta_snapshot() to authenticated;
commit;