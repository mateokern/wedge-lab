-- Extends the aggregate snapshot with at most five individual scores per standard range.
-- Preserves explicit historical-sharing consent, membership checks, weekly counts, and player aggregates.
CREATE OR REPLACE FUNCTION wedge_beta_private.snapshot()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  where ((wedge_beta_private.safe_time(s.payload->>'createdAt')>=m.joined_at
    and wedge_beta_private.safe_time(s.payload->>'completedAt')>=m.joined_at)
    or exists(select 1 from wedge_beta_private.historical_shares h where h.user_id=m.user_id and h.session_id=s.session_id))
    and wedge_beta_private.safe_time(s.payload->>'completedAt')<=now()+interval '5 minutes'
 ), valid as (select * from eligible where score is not null),
 ranked as (
  select *,row_number() over(partition by user_id,range order by played desc,session_id desc) as rn from valid where range is not null
 ), board as (
  select user_id,range,min(score) best,avg(score) filter(where rn<=5) average,count(*) count from ranked group by user_id,range
 ), top_ranked as (
  select user_id,range,score,row_number() over(partition by range order by score asc,played asc nulls last,session_id asc,user_id asc) as position
  from valid where range is not null
 ), top_boards as (
  select t.range,jsonb_agg(jsonb_build_object('name',m.display_name,'you',t.user_id=caller,'score',t.score) order by t.position) scores
  from top_ranked t join members m on m.user_id=t.user_id where t.position<=5 group by t.range
 ), weekly as (
  select v.user_id,count(*) count from valid v join members m on m.user_id=v.user_id where v.played>=m.joined_at and v.played>=date_trunc('week',now() at time zone 'America/New_York') at time zone 'America/New_York' group by v.user_id
 )
 select jsonb_build_object(
  'member',true,
  'topScores',coalesce((select jsonb_object_agg(range,scores) from top_boards),'{}'::jsonb),
  'name',(select display_name from members where user_id=caller),
  'joinedAt',(select joined_at from members where user_id=caller),
  'players',coalesce((select jsonb_agg(jsonb_build_object('name',m.display_name,'you',m.user_id=caller,'week',coalesce(w.count,0),'ranges',coalesce((select jsonb_object_agg(b.range,jsonb_build_object('best',b.best,'average',b.average,'count',b.count)) from board b where b.user_id=m.user_id),'{}'::jsonb)) order by m.display_name,m.user_id) from members m left join weekly w using(user_id)),'[]'::jsonb)
 ) into result;
 return result;
end $function$;
