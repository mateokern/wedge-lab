// Private single-use invitation enrollment. No real email address is claimed or verified.
const origin="https://mateokern.github.io";
const cors={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Headers":"authorization, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Cache-Control":"no-store","Content-Type":"application/json"};
const reply=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:cors});
const url=Deno.env.get("SUPABASE_URL")||"";
const secret=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";
const internalDomain="@wedge-lab.invalid";
async function request(path,body,method="POST",auth=secret){
 const r=await fetch(url+path,{method,headers:{apikey:secret,Authorization:"Bearer "+auth,"Content-Type":"application/json"},body:body===undefined?undefined:JSON.stringify(body)});
 const value=await r.json().catch(()=>null);
 if(!r.ok)throw Error("Request failed");
 return value;
}
const rpc=(name,body)=>request("/rest/v1/rpc/"+name,body);
const hash=async s=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,"0")).join("");
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
 if(req.method!=="POST"||req.headers.get("origin")!==origin)return reply({error:"Not allowed"},403);
 if(!url||!secret)return reply({error:"Enrollment unavailable"},503);
 let reserved=false,created=false,h="",reservation="";
 try{
  const raw=await req.text();if(raw.length>4096)return reply({error:"Request too large"},413);
  const b=JSON.parse(raw);
  const code=String(b.code||"").trim().toLowerCase(),name=String(b.name||"").trim();
  if(!/^[a-f0-9]{32}$/.test(code)||name.length<2||name.length>60||/[\x00-\x1f\x7f]/.test(name))return reply({error:"Enter a valid invitation code and display name."},400);
  let userId="",username="",password="";
  if(b.action==="join"){
   const token=(req.headers.get("Authorization")||"").replace(/^Bearer /i,"");
   if(!token)return reply({error:"Sign in first."},401);
   const u=await request("/auth/v1/user",undefined,"GET",token);userId=u?.id;
   if(!userId)return reply({error:"Sign in first."},401);
  }else if(b.action==="register"){
   username=String(b.username||"").trim().toLowerCase();password=String(b.password||"");
   if(!/^[a-z0-9][a-z0-9_-]{2,23}$/.test(username)||password.length<12||new TextEncoder().encode(password).length>72)return reply({error:"Use a 3–24 character username and a password of 12–72 bytes."},400);
  }else return reply({error:"Invalid action."},400);
  h=await hash(code);reservation=crypto.randomUUID();
  reserved=await rpc("wedge_beta_reserve",{p_hash:h,p_reservation:reservation});
  if(reserved!==true)return reply({error:"Invitation invalid, expired or already used."},403);
  if(b.action==="register"){
   // Synthetic address on a reserved, non-deliverable domain. The invite, not an email claim, authorizes enrollment.
   const u=await request("/auth/v1/admin/users",{email:username+internalDomain,password,email_confirm:true});
   userId=u?.id||u?.user?.id;created=true;
   if(!userId)throw Error("Account creation incomplete");
  }
  const ok=await rpc("wedge_beta_finish",{p_hash:h,p_reservation:reservation,p_user:userId,p_name:name});
  if(ok!==true)throw Error("Membership incomplete");
  return reply({ok:true});
 }catch(e){
  if(reserved&&!created)try{await rpc("wedge_beta_release",{p_hash:h,p_reservation:reservation});}catch{}
  return reply({error:created?"Account created, but membership could not finish. Contact your organizer before retrying.":"Unable to complete enrollment. Check the invitation and username, or ask your organizer for help."},400);
 }
});