/* LIU beta — unified auth and server-side aggregate-only team standings. */
(function(){
'use strict';
const ranges=[['30-75','30–75 yd'],['50-90','50–90 yd'],['90-135','90–135 yd'],['120-155','120–155 yd']];
const state={owner:null,snapshot:null,ranking:'top',error:'',notice:'',busy:false,selected:null};
const h=v=>esc(v);
const auth=()=>WedgeCloud.account();
const member=()=>state.owner===auth()?.user_id&&state.snapshot?.member===true;
const input=id=>String(document.getElementById(id)?.value||'');
function paint(){if(typeof ui!=='undefined'&&ui.view==='team'&&typeof window.render==='function')window.render();}
function reset(){state.owner=null;state.snapshot=null;state.error='';state.notice='';state.selected=null;state.busy=false;}
function startNotice(){
 if(member())return '<div class="notice" style="margin-bottom:16px"><b>🦈 LIU leaderboard:</b> '+(ui.preset==='ladder'||ui.preset==='custom'?'This training session counts toward weekly practice activity only.':'This standard combine automatically counts toward the team leaderboard when synced.')+' Your shot data and personal analytics stay private.</div>';
 if(auth())return '<div class="notice" style="margin-bottom:16px">For LIU members, new standard combines automatically count toward the leaderboard after syncing. Custom and ladder sessions count toward practice activity only.</div>';
 return '';
}
async function refresh(){
 const a=auth();if(!a){reset();paint();return}
 const uid=a.user_id;if(state.owner!==uid){reset();state.owner=uid;}
 if(state.busy)return;
 state.busy=true;state.error='';paint();
 try{
  const result=await WedgeCloud.request('/rest/v1/rpc/wedge_beta_snapshot','POST',{});
  if(auth()?.user_id!==uid)return;
  if(!result||typeof result.member!=='boolean')throw Error('Team response was not available.');
  state.snapshot=result;
  if(result.member&&!WedgeCloud.isEnabled())await WedgeCloud.enableTeamSync();
 }catch(e){if(auth()?.user_id===uid)state.error='Could not refresh team scores. Your personal practice remains saved. '+e.message}
 finally{if(auth()?.user_id===uid){state.busy=false;paint();}}
}
function fmt(v){return v==null?'—':Number(v).toFixed(1);}
function render(){
 const a=auth();
 const notice=(state.error?'<div class="notice error" role="alert">'+h(state.error)+'</div>':'')+(state.notice?'<div class="notice" role="status">'+h(state.notice)+'</div>':'');
 const busy=state.busy?' disabled':'';
 if(!a)return '<div class="eyebrow">LIU SHARKS · PRIVATE BETA</div><h1>Join the team. 🦈</h1><p class="sub">One account for your private analytics and LIU rankings.</p>'+notice+'<div class="columns"><section class="panel"><h2>Create account</h2><p class="hint">Use a single-use invitation from the organizer. Choose a username and password; no email is needed for this pilot. Save your password securely: automatic email recovery is not available yet.</p><div class="field"><label>Display name (visible to teammates)</label><input id="beta-name" maxlength="60" autocomplete="name"></div><div class="field"><label>Username (3–24 letters, numbers, _ or -)</label><input id="beta-username" maxlength="24" autocomplete="username" autocapitalize="none" spellcheck="false"></div><div class="field"><label>Password (12+ characters)</label><input id="beta-password" type="password" autocomplete="new-password" minlength="12"></div><div class="field"><label>Private invitation code</label><input id="beta-code" maxlength="32" autocomplete="off" autocapitalize="none" spellcheck="false"></div><label class="hint" style="display:block;margin:12px 0"><input type="checkbox" id="beta-consent"> I agree that all new completed standard combines count toward team rankings. My individual shots and analytics remain private.</label><button class="btn dark" data-team-action="register"'+busy+'>Create account & join</button></section><section class="panel"><h2>Already have an account?</h2><div class="field"><label>Username or existing email</label><input id="beta-login" autocomplete="username" autocapitalize="none" spellcheck="false"></div><div class="field"><label>Password</label><input id="beta-login-password" type="password" autocomplete="current-password"></div><button class="btn dark" style="margin-top:12px" data-team-action="login"'+busy+'>Sign in</button><p class="footnote">Use the same account on every device. Existing email/password accounts work here too.</p></section></div>';
 if(!member())return '<div class="eyebrow">LIU SHARKS · PRIVATE BETA</div><h1>Join the team. 🦈</h1>'+notice+'<section class="panel" style="max-width:620px"><h2>Join with your existing account</h2><p class="hint">Your existing combines stay private. Only sessions created and completed after joining count toward team activity or rankings.</p><div class="field"><label>Display name</label><input id="beta-name" maxlength="60" autocomplete="name"></div><div class="field"><label>Single-use invitation code</label><input id="beta-code" maxlength="32" autocomplete="off" autocapitalize="none" spellcheck="false"></div><label class="hint" style="display:block;margin:12px 0"><input type="checkbox" id="beta-consent"> I agree that all new completed standard combines count toward the team leaderboard.</label><button class="btn dark" data-team-action="join"'+busy+'>Join LIU</button> <button class="btn ghost" data-team-action="refresh"'+busy+'>Check membership</button></section>';
 const p=state.snapshot.players||[];
 const count=p.reduce((n,x)=>n+Number(x.week||0),0);
 const boards=ranges.map(([key,label])=>{
 if(state.ranking==='top'){
  const available=state.snapshot.topScores;
  const entries=Array.isArray(available?.[key])?available[key].slice(0,5):[];
  const table=entries.map((x,i)=>'<tr><td>'+(i+1)+'</td><td><b>'+h(x.name)+(x.you?' (you)':'')+'</b></td><td class="r">'+fmt(x.score)+'</td></tr>').join('');
  const empty=available==null?'<tr><td colspan="3">Top scores unavailable. Refresh to try again.</td></tr>':Array.from({length:5-entries.length},(_,i)=>'<tr><td class="hint">'+(entries.length+i+1)+'</td><td class="hint">—</td><td class="r hint">—</td></tr>').join('');
  return '<section class="panel team-board"><h3>'+label+'</h3><div class="tablewrap"><table class="tinytable"><thead><tr><th>Rank</th><th>Player</th><th class="r">Score</th></tr></thead><tbody>'+table+empty+'</tbody></table></div></section>';
 }
 const rows=p.map((x,i)=>({...x,i,range:x.ranges?.[key]||null})).sort((a,b)=>{
  const value=x=>x.range&&(state.ranking==='best'||x.range.count>=5)?Number(x.range[state.ranking]):Infinity;
  return value(a)-value(b)||a.name.localeCompare(b.name);
 });
 let rank=0;
 const table=rows.map(x=>{const ranked=x.range&&(state.ranking==='best'||x.range.count>=5),v=ranked?fmt(x.range[state.ranking]):'—';
  return '<tr><td>'+(ranked?++rank:'—')+'</td><td><b>'+h(x.name)+(x.you?' (you)':'')+'</b></td><td class="r">'+v+'</td><td class="r">'+(x.range?.count||0)+'</td></tr>';}).join('');
 return '<section class="panel team-board"><h3>'+label+'</h3><div class="tablewrap"><table class="tinytable"><thead><tr><th>Rank</th><th>Player</th><th class="r">Score</th><th class="r">Combines</th></tr></thead><tbody>'+table+'</tbody></table></div></section>';}).join('');
 const week=p.slice().sort((a,b)=>b.week-a.week||a.name.localeCompare(b.name)).map(x=>'<div class="listrow"><b>'+h(x.name)+(x.you?' (you)':'')+'</b><strong>'+Number(x.week||0)+'</strong></div>').join('');
 return '<div class="eyebrow">LIU SHARKS · PRIVATE BETA</div><div class="panelhead"><div><h1>Chase the leaderboard. 🏆</h1><p class="sub">Playing as '+h(state.snapshot.name)+' · only leaderboard scores and activity counts are shared.</p></div><button class="btn ghost tinybtn" data-team-action="refresh"'+busy+'>↻ Refresh</button></div>'+notice+'<div class="inline" style="margin-bottom:18px"><button class="btn dark" data-go="start">Start practice →</button><button class="btn ghost" data-go="analytics">My private analytics</button></div><div class="panelhead"><h2>LIU leaderboards</h2><span class="tag">Lower is better</span></div><div class="field" style="max-width:320px;margin-bottom:16px"><label>Ranking (all four ranges)</label><select id="team-ranking"><option value="top" '+(state.ranking==='top'?'selected':'')+'>Top 5 scores</option><option value="best" '+(state.ranking==='best'?'selected':'')+'>Personal best</option><option value="average" '+(state.ranking==='average'?'selected':'')+'>Last five average</option></select></div><div class="team-board-grid">'+boards+'</div><p class="footnote">Top 5 scores ranks individual combines, so one golfer can hold multiple places. Personal best ranks each golfer once; five completed combines in a range qualify for last-five average rankings. New sessions count automatically after joining; earlier scores are included only with explicit approval. Scores are self-reported and recalculated by the server using the best 17 of 20 shots.</p><section class="panel" style="margin-top:18px"><h2>This week at LIU</h2><p class="hint">Monday–Sunday · Eastern time · includes custom and ladder practice</p><div class="cards">'+statCard('Combines',count,'Completed since Monday')+statCard('Shots',count*20,'20 per completed session')+statCard('Active players',p.filter(x=>x.week>0).length+'/'+p.length,'Team members')+'</div>'+week+'</section><p class="footnote">Only member names, rankings and practice counts are visible. Individual shots, session reports, email and analytics are private.</p>';
}
async function action(name){
 if(name==='refresh'){await WedgeCloud.sync();return refresh()}
 if(state.busy)return;
 const a=auth(),display=input('beta-name').trim(),code=input('beta-code').trim().toLowerCase(),username=input('beta-username').trim().toLowerCase(),password=input('beta-password'),login=input('beta-login').trim(),loginPassword=input('beta-login-password');
 if(name==='register'||name==='join'){
  if(!document.getElementById('beta-consent')?.checked){state.error='Please acknowledge the leaderboard sharing rules.';paint();return;}
  if(display.length<2||display.length>60||!/^[a-f0-9]{32}$/.test(code)){state.error='Enter your display name and valid invitation code.';paint();return;}
  if(name==='register'&&(!/^[a-z0-9][a-z0-9_-]{2,23}$/.test(username)||password.length<12||new TextEncoder().encode(password).length>72)){state.error='Use a valid username and a unique password of at least 12 characters (maximum 72 bytes).';paint();return;}
 }
 state.busy=true;state.error='';state.notice='';paint();
 try{
  if(name==='register'){
   await WedgeCloud.enroll({action:'register',name:display,code,username,password},false);
   await WedgeCloud.login(username,password);
   state.notice='Welcome to LIU! Save your username and password securely.';
  }else if(name==='join'){
   await WedgeCloud.enroll({action:'join',name:display,code},true);
   state.notice='You joined LIU. Your existing historical combines stay private.';
  }else if(name==='login')await WedgeCloud.login(login,loginPassword);
  else return;
 }catch(e){state.error=e.message;state.busy=false;paint();return;}
 state.busy=false;await refresh();
}
function onChange(e){if(e.id==='team-ranking'){state.ranking=e.value;paint()}}
function enter(){refresh()}
function onFinished(){/* Personal cloud sync is the sole upload path. */}
function onEdited(){/* Edits use existing conflict-aware personal cloud sync. */}
async function deleteTeamSession(){alert('Legacy team records cannot be removed in the beta. Your record is preserved.')}
window.WedgeTeam={init:()=>{},render,action,onChange,enter,refresh,reset,startNotice,onFinished,onEdited,deleteTeamSession,member:()=>member()?{display_name:state.snapshot.name}:null,configured:()=>true};
if(typeof window.setInterval==='function')window.setInterval(()=>{if(typeof ui!=='undefined'&&ui.view==='team'&&!document.hidden)refresh()},60000);
})();