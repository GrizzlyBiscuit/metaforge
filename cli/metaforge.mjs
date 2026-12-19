#!/usr/bin/env node
// Metaforge CLI — touch-down, smoke, classify, memory from terminal. No browser picker needed.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "fs";
import { join } from "path";
const [cmd, ...args] = process.argv.slice(2);
const home = args[0] || "./metaforge-home";
const files = ["agent.md","memories.md","user.md","rules.md","worklog.md"];
function touchdown(dir){
  mkdirSync(join(dir,"plugins"),{recursive:true});
  const templates={
    "agent.md":"# Metaforge\n\nSingle file that grows into a harness. Local first.\n",
    "memories.md":"# Memories\n","user.md":"# User\n","rules.md":"# Rules\n\n- Local first.\n","worklog.md":"# Worklog\n"};
  for(const f of files){ const p=join(dir,f); if(!existsSync(p)) writeFileSync(p,templates[f]); }
  const state=join(dir,"metaforge-state.json");
  if(!existsSync(state)) writeFileSync(state,JSON.stringify({version:1,touchedDown:new Date().toISOString()},null,2));
  console.log("touch-down complete:",dir,files.join(", "),"metaforge-state.json");
}
function smoke(dir){
  let pass=0,total=0;
  for(const f of [...files,"metaforge-state.json"]){ total++; const ok=existsSync(join(dir,f)); console.log(ok?"PASS":"FAIL",f); if(ok)pass++; }
  total++; try{JSON.parse(readFileSync(join(dir,"metaforge-state.json"),"utf8"));console.log("PASS state json");pass++;}catch{console.log("FAIL state json");}
  console.log(pass+"/"+total+" passed"); process.exit(pass===total?0:1);
}
async function classify(url){
  const m=url.match(/github\.com\/([^/]+)\/([^/\s]+)/); if(!m){console.error("GitHub URL needed");process.exit(1);}
  const r=await fetch(`https://api.github.com/repos/${m[1]}/${m[2].replace(/\.git$/,"")}/git/trees/HEAD?recursive=1`);
  const tree=((await r.json()).tree||[]).map(x=>x.path);
  const has=p=>tree.some(x=>x.toLowerCase().includes(p));
  let verdict="unclear";
  if(has("metaforge.json"))verdict="backend-plugin";
  else if(has("skill.md"))verdict="skill";
  else if(has("dockerfile")||has("docker-compose")||has(".service"))verdict="separate-install";
  console.log(JSON.stringify({url,verdict,files:tree.length},null,2));
}
function memory(dir,query){
  const q=(query||"").toLowerCase(); let hits=0;
  for(const f of files){ const text=readFileSync(join(dir,f),"utf8");
    text.split("\n").forEach((line,i)=>{ if(q&&line.toLowerCase().includes(q)){console.log(`[${f} · line ${i+1}] ${line}`);hits++;} }); }
  if(!hits)console.log("No cited memory matches that. Nothing invented.");
}
if(cmd==="touchdown")touchdown(home);
else if(cmd==="smoke")smoke(home);
else if(cmd==="classify")await classify(args[0]);
else if(cmd==="memory")memory(home,args.slice(1).join(" "));
else if(!["config","chat","watch","brief","remind","plugin","gitea","improve","serve2","serve"].includes(cmd)) console.log("usage: metaforge <touchdown|smoke|classify|memory|config|chat|watch|brief|remind|plugin|gitea|improve|serve|serve2> [dir] ...");
// serve: bridge local file to any browser (incl. restricted panels) over http, touch-down via API
import { createServer } from "http";
if (cmd === "serve") {
  const dir = home, port = Number(args[1] || 8765);
  touchdown(dir);
  createServer((req, res) => {
    if (req.url === "/api/smoke") { res.setHeader("content-type","application/json");
      const ok = [...files,"metaforge-state.json"].every(f=>existsSync(join(dir,f)));
      return res.end(JSON.stringify({ok, dir})); }
    if (req.url === "/api/files") { res.setHeader("content-type","application/json");
      return res.end(JSON.stringify(Object.fromEntries(files.map(f=>[f, readFileSync(join(dir,f),"utf8")])))); }
    const html = existsSync(join(dir,"metaforge.html")) ? readFileSync(join(dir,"metaforge.html")) : "<h1>Metaforge home</h1><p>Place metaforge.html here, or use touchdown/smoke/memory via CLI.</p>";
    res.setHeader("content-type","text/html"); res.end(html);
  }).listen(port, () => console.log("Metaforge serving", dir, "at http://localhost:"+port));
}
// Universal local-model bridge: serve proxies /v1/* to user's local model server,
// so browser (file:// or https) talks same-origin, no CORS wall. Works Ollama,
// LM Studio, llama.cpp, Swift/inferzero — anything OpenAI-compatible.
// --- Harness runtime (Phase 2-6): router, watcher, brief, reminders, plugins, gitea, gated improvement ---
import { watch as fsWatch, readdirSync, appendFileSync, statSync } from "fs";
function cfgPath(dir){return join(dir,"metaforge.json");}
function loadCfg(dir){
  const def={router:{local:{baseUrl:"http://127.0.0.1:11434/v1",model:"",apiKeyEnv:""},cloud:[{name:"pollinations",baseUrl:"https://text.pollinations.ai/openai",model:"openai-fast",apiKeyEnv:""}]},brief:{sections:["focus","reminders","worklog"],topics:[]},gitea:{url:"http://localhost:3000",tokenEnv:"GITEA_TOKEN",repo:""},plugins:{enabled:[]}};
  try{return {...def,...JSON.parse(readFileSync(cfgPath(dir),"utf8"))};}catch{return def;}
}
function saveCfg(dir,c){writeFileSync(cfgPath(dir),JSON.stringify(c,null,2));}
function sane(t){if(!t)return "";t=String(t).trim();if(/[\u4e00-\u9fff\u0400-\u04ff\u0600-\u06ff\ufffd]/.test(t))return "";const bad=(t.match(/[^a-zA-Z0-9 .,!?"'()\-\:\/\n]/g)||[]).length;return bad>t.length*0.12?"":t;}
async function tryEndpoint(ep,messages,timeoutMs=15000){
  const url=/pollinations\.ai/.test(ep.baseUrl)?ep.baseUrl:ep.baseUrl.replace(/\/$/,"")+"/chat/completions";
  const headers={"content-type":"application/json","user-agent":"metaforge/2"};
  const key=ep.apiKeyEnv?process.env[ep.apiKeyEnv]:""; if(key)headers.authorization="Bearer "+key;
  const ctl=new AbortController(); const to=setTimeout(()=>ctl.abort(),timeoutMs);
  try{
    const r=await fetch(url,{method:"POST",headers,signal:ctl.signal,body:JSON.stringify({model:ep.model||"default",messages,max_tokens:256})});
    if(!r.ok)throw new Error("HTTP "+r.status+" "+(await r.text()).slice(0,200));
    const d=await r.json(); const t=sane(d?.choices?.[0]?.message?.content||"");
    if(!t)throw new Error("empty/gibberish reply");
    return t;
  }finally{clearTimeout(to);}
}
async function routeChat(dir,messages){
  const c=loadCfg(dir); const chain=[];
  if(c.router?.local?.baseUrl)chain.push({name:"local",...c.router.local});
  for(const x of (c.router?.cloud||[]))chain.push(x);
  const errs=[];
  for(const ep of chain){ try{const t=await tryEndpoint(ep,messages); return {reply:t,via:ep.name||ep.baseUrl};}catch(e){errs.push((ep.name||ep.baseUrl)+": "+e.message);} }
  throw new Error("all router endpoints failed: "+errs.join("; "));
}
function brief(dir){
  const c=loadCfg(dir); const read=f=>{try{return readFileSync(join(dir,f),"utf8");}catch{return "";}};
  const rems=loadReminders(dir).filter(r=>!r.fired);
  const lines=["# Brief — "+new Date().toISOString().slice(0,10),""];
  for(const s of (c.brief?.sections||["focus"])){
    if(s==="focus"){lines.push("## Focus"); const u=read("user.md").split("\n").filter(l=>/^- /.test(l)).slice(0,10); lines.push(...(u.length?u:["- (no wants recorded in user.md)"]));}
    if(s==="reminders"){lines.push("## Reminders"); lines.push(...(rems.length?rems.map(r=>"- "+r.at+" "+r.text):["- none pending"]));}
    if(s==="worklog"){lines.push("## Recent work"); lines.push(...read("worklog.md").split("\n").filter(l=>l.trim()).slice(-8));}
    if(s==="topics"){lines.push("## Topics"); lines.push(...((c.brief.topics||[]).map(t=>"- "+t))); if(!c.brief.topics?.length)lines.push("- (none configured — set brief.topics in metaforge.json)");}
    lines.push("");
  }
  const out=lines.join("\n"); writeFileSync(join(dir,"brief.md"),out); console.log(out); return out;
}
function remPath(dir){return join(dir,"reminders.json");}
function loadReminders(dir){try{return JSON.parse(readFileSync(remPath(dir),"utf8"));}catch{return[];}}
function saveReminders(dir,r){writeFileSync(remPath(dir),JSON.stringify(r,null,2));}
function parseWhen(s){
  const m=s.match(/^in\s+(\d+)(s|m|h|d)$/i);
  if(m)return new Date(Date.now()+Number(m[1])*({s:1e3,m:6e4,h:36e5,d:864e5}[m[2].toLowerCase()])).toISOString();
  const d=new Date(s); if(!isNaN(d))return d.toISOString(); throw new Error("when must be 'in 5s|10m|2h|1d' or ISO date");
}
function pluginList(dir){
  const c=loadCfg(dir); const base=join(dir,"plugins"); const out=[];
  let names=[]; try{names=readdirSync(base);}catch{}
  for(const n of names){ const p=join(base,n); try{if(!statSync(p).isDirectory())continue;}catch{continue;}
    let manifest=null; try{manifest=JSON.parse(readFileSync(join(p,"metaforge.json"),"utf8"));}catch{}
    const files=[]; try{for(const f of readdirSync(p))files.push(f);}catch{}
    let verdict="unclear";
    if(manifest)verdict=manifest.type||"backend-plugin";
    else if(files.includes("SKILL.md"))verdict="skill";
    else if(files.some(f=>/dockerfile|docker-compose|\.service/i.test(f)))verdict="separate-install";
    out.push({name:n,verdict,enabled:(c.plugins?.enabled||[]).includes(n),panel:files.includes("panel.html"),permissions:manifest?.permissions||[],network:manifest?.network||false});
  }
  return out;
}
async function gitea(dir,sub){
  const c=loadCfg(dir); const base=(c.gitea?.url||"http://localhost:3000").replace(/\/$/,"");
  const token=c.gitea?.tokenEnv?process.env[c.gitea.tokenEnv]:"";
  const headers=token?{authorization:"token "+token}:{};
  if(sub==="check"){const r=await fetch(base+"/api/v1/version",{headers}); console.log("gitea",base,r.status,await r.text()); if(!r.ok)process.exit(1);}
  else if(sub==="list"){const r=await fetch(base+"/api/v1/repos/search?limit=20",{headers}); const d=await r.json(); console.log(JSON.stringify((d.data||d||[]).map(x=>x.full_name||x.name),null,2));}
  else if(sub==="push-state"){
    if(!c.gitea?.repo)throw new Error("set gitea.repo owner/name in metaforge.json");
    if(!token)throw new Error("set token env "+c.gitea.tokenEnv);
    const content=Buffer.from(readFileSync(join(dir,"metaforge-state.json"))).toString("base64");
    const [owner,repo]=c.gitea.repo.split("/");
    const get=await fetch(`${base}/api/v1/repos/${owner}/${repo}/contents/metaforge-state.json`,{headers});
    const sha=get.ok?(await get.json()).sha:undefined;
    const r=await fetch(`${base}/api/v1/repos/${owner}/${repo}/contents/metaforge-state.json`,{method:sha?"PUT":"POST",headers:{...headers,"content-type":"application/json"},body:JSON.stringify({content,message:"metaforge state push",sha})});
    console.log("push-state",r.status); if(!r.ok){console.log(await r.text());process.exit(1);}
  } else console.log("usage: gitea <dir> <check|list|push-state>");
}
function proposals(dir){
  const fails=[...files,"metaforge-state.json"].filter(f=>!existsSync(join(dir,f)));
  const list=fails.map((f,i)=>({id:"p"+(i+1),title:"Restore missing "+f,reason:"smoke failure: "+f+" missing",status:"proposed"}));
  if(!existsSync(cfgPath(dir)))list.push({id:"p"+(list.length+1),title:"Initialize metaforge.json router/brief/gitea config",reason:"no harness config",status:"proposed"});
  if(!pluginList(dir).some(p=>p.enabled))list.push({id:"p"+(list.length+1),title:"Enable a reviewed plugin",reason:"no plugins enabled",status:"proposed"});
  if(!loadCfg(dir).brief?.topics?.length)list.push({id:"p"+(list.length+1),title:"Configure brief topics",reason:"brief.topics empty — brief has no user-chosen contents",status:"proposed"});
  writeFileSync(join(dir,"proposals.json"),JSON.stringify(list,null,2)); return list;
}
// dispatch for harness commands (existing commands above unchanged)
const harnessCmds=["config","chat","watch","brief","remind","plugin","gitea","improve","serve2"];
if(harnessCmds.includes(cmd)){
  const dir=home;
  try{
    if(cmd==="config"){ if(args[1]==="init"){saveCfg(dir,loadCfg(dir));console.log("wrote",cfgPath(dir));} console.log(JSON.stringify(loadCfg(dir),null,2)); }
    else if(cmd==="chat"){ const msg=args.slice(1).join(" "); const ctx=["agent.md","user.md","rules.md"].map(f=>{try{return readFileSync(join(dir,f),"utf8").replace(/<!--[\s\S]*?-->/g,"").slice(0,400);}catch{return "";}}).join("\n");
      const r=await routeChat(dir,[{role:"system",content:"You are Metaforge.\n"+ctx},{role:"user",content:msg}]); console.log("["+r.via+"] "+r.reply); }
    else if(cmd==="brief") brief(dir);
    else if(cmd==="watch"){ const secs=Number(args[1]||0); console.log("watching",dir,secs?secs+"s":"(Ctrl-C to stop)");
      let deb=null; const w=fsWatch(dir,{recursive:false},(ev,name)=>{ if(!name||name==="worklog.md"||name==="brief.md")return;
        clearTimeout(deb); deb=setTimeout(()=>{ const line=`- ${new Date().toISOString()} external edit: ${name} (${ev})`;
          console.log(line); try{appendFileSync(join(dir,"worklog.md"),"\n"+line+"\n");}catch{}
          const ok=[...files,"metaforge-state.json"].every(f=>existsSync(join(dir,f))); console.log("smoke",ok?"PASS":"FAIL"); },300); });
      if(secs)setTimeout(()=>{w.close();console.log("watch done");},secs*1000); }
    else if(cmd==="remind"){ const sub=args[1]; let r=loadReminders(dir);
      if(sub==="add"){ const item={id:Date.now().toString(36),at:parseWhen(args[2]),text:args.slice(3).join(" "),fired:false}; r.push(item); saveReminders(dir,r); console.log(JSON.stringify(item)); }
      else if(sub==="list")console.log(JSON.stringify(r,null,2));
      else if(sub==="run"){ const secs=Number(args[2]||5); console.log("reminder scheduler",secs+"s");
        const tick=()=>{ let ch=false; for(const x of r){ if(!x.fired&&Date.parse(x.at)<=Date.now()){x.fired=true;ch=true;console.log("REMINDER:",x.text); try{appendFileSync(join(dir,"worklog.md"),`\n- reminder fired: ${x.text}\n`);}catch{}} } if(ch)saveReminders(dir,r); };
        tick(); const iv=setInterval(tick,500); setTimeout(()=>{clearInterval(iv);console.log("scheduler done");},secs*1000); }
      else console.log("usage: remind <dir> add 'in 5s' text | list | run [secs]"); }
    else if(cmd==="plugin"){ const sub=args[1]; const c=loadCfg(dir);
      if(sub==="list")console.log(JSON.stringify(pluginList(dir),null,2));
      else if(sub==="enable"||sub==="disable"){ const n=args[2]; c.plugins=c.plugins||{enabled:[]};
        c.plugins.enabled=sub==="enable"?[...new Set([...c.plugins.enabled,n])]:c.plugins.enabled.filter(x=>x!==n);
        saveCfg(dir,c); console.log(sub,n,JSON.stringify(c.plugins.enabled)); }
      else if(sub==="classify"){ console.log(JSON.stringify(pluginList(dir).find(p=>p.name===args[2])||{error:"not found"},null,2)); }
      else console.log("usage: plugin <dir> list|classify <name>|enable <name>|disable <name>"); }
    else if(cmd==="gitea") await gitea(dir,args[1]);
    else if(cmd==="improve"){ const sub=args[1];
      if(sub==="propose"||sub==="list")console.log(JSON.stringify(sub==="propose"?proposals(dir):JSON.parse(readFileSync(join(dir,"proposals.json"),"utf8")),null,2));
      else if(sub==="approve"){ const list=JSON.parse(readFileSync(join(dir,"proposals.json"),"utf8")); const p=list.find(x=>x.id===args[2]);
        if(!p)throw new Error("no proposal "+args[2]); p.status="approved"; writeFileSync(join(dir,"proposals.json"),JSON.stringify(list,null,2));
        appendFileSync(join(dir,"roadmap.md"),`\n- [approved] ${p.title} — ${p.reason}\n`); console.log("approved -> roadmap.md only:",p.title); }
      else console.log("usage: improve <dir> propose|list|approve <id>"); }
    else if(cmd==="serve2"){ const port=Number(args[1]||8765); touchdown(dir);
      createServer(async(req,res)=>{ const send=(code,type,body)=>{res.writeHead(code,{"content-type":type});res.end(body);};
        try{
          if(req.url==="/api/smoke")return send(200,"application/json",JSON.stringify({ok:[...files,"metaforge-state.json"].every(f=>existsSync(join(dir,f))),dir}));
          if(req.url==="/api/files")return send(200,"application/json",JSON.stringify(Object.fromEntries(files.map(f=>[f,readFileSync(join(dir,f),"utf8")]))));
          if(req.url==="/api/brief")return send(200,"text/markdown",brief(dir));
          if(req.url==="/api/reminders")return send(200,"application/json",JSON.stringify(loadReminders(dir)));
          if(req.url==="/api/plugins")return send(200,"application/json",JSON.stringify(pluginList(dir)));
          if(req.url.startsWith("/plugins/")){ const parts=req.url.split("/"); const p=pluginList(dir).find(x=>x.name===parts[2]);
            if(!p||!p.enabled)return send(403,"text/plain","plugin not enabled");
            return send(200,"text/html",readFileSync(join(dir,"plugins",parts[2],"panel.html"))); }
          if(req.url==="/api/chat"&&req.method==="POST"){ let b=""; for await(const ch of req)b+=ch;
            const {messages,message}=JSON.parse(b||"{}"); const r=await routeChat(dir,messages||[{role:"user",content:message||""}]);
            return send(200,"application/json",JSON.stringify(r)); }
          if(req.url.startsWith("/v1/")){ const c=loadCfg(dir); let b=""; for await(const ch of req)b+=ch;
            const up=await fetch(c.router.local.baseUrl.replace(/\/v1$/,"")+req.url,{method:req.method,headers:{"content-type":"application/json"},body:req.method==="GET"?undefined:b});
            return send(up.status,"application/json",await up.text()); }
          const html=existsSync(join(dir,"metaforge.html"))?readFileSync(join(dir,"metaforge.html")):"<h1>Metaforge</h1>";
          return send(200,"text/html",html);
        }catch(e){return send(500,"application/json",JSON.stringify({error:e.message}));}
      }).listen(port,()=>console.log("Metaforge harness serving",dir,"http://localhost:"+port,"/api/chat /api/brief /api/plugins /v1/*"));
    }
  }catch(e){console.error("ERROR:",e.message);process.exit(1);}
}
