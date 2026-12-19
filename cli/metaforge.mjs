#!/usr/bin/env node
// Metaforge CLI — touch-down, smoke, classify, memory from terminal. No browser picker needed.
import { readFileSync, writeFileSync, mkdirSync, existsSync, copyFileSync } from "fs";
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
  const ui=join(dir,"ui.json");
  if(!existsSync(ui)) writeFileSync(ui,JSON.stringify({theme:"dark",accent:"",layout:"command-center",chatTab:true},null,2));
  // The app itself lands in the folder (gate 1) — copy of the repo seed
  // beside this CLI. Never overwrite: the folder copy is the user's,
  // evolved UI and all. CLI copied away from the seed = say so, don't
  // claim a complete touch-down the gate would fail.
  const app=join(dir,"metaforge.html");
  let appNote="metaforge.html (existing copy kept)";
  if(!existsSync(app)){
    const seed=new URL("../metaforge.html",import.meta.url).pathname;
    if(existsSync(seed)){ copyFileSync(seed,app); appNote="metaforge.html (copied from seed)"; }
    else appNote="metaforge.html MISSING (no seed beside CLI — place metaforge.html in the folder)";
  }
  console.log("touch-down complete:",dir,files.join(", "),"metaforge-state.json",appNote);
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
else if(!["config","chat","watch","brief","remind","plugin","gitea","improve","serve2","serve","adopt","gate"].includes(cmd)) console.log("usage: metaforge <touchdown|smoke|classify|memory|config|chat|watch|brief|remind|plugin|gitea|improve|serve|serve2|adopt|gate> [dir] ...");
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
import { createHash } from "crypto";
function cfgPath(dir){return join(dir,"metaforge.json");}
// Potato router: local first, then free-no-key, then keyed free tiers.
// Keyed entries carry no hardcoded model (rosters rotate) — the model is
// resolved live from the provider /models list at chat time. An entry
// whose key env var is unset is skipped by name, never sent keyless.
const DEFAULT_CLOUD=[
  {name:"pollinations",baseUrl:"https://text.pollinations.ai/openai",model:"openai-fast",apiKeyEnv:""},
  {name:"groq",baseUrl:"https://api.groq.com/openai/v1",model:"",apiKeyEnv:"GROQ_API_KEY"},
  {name:"openrouter",baseUrl:"https://openrouter.ai/api/v1",model:"",apiKeyEnv:"OPENROUTER_API_KEY"},
  {name:"gemini",baseUrl:"https://generativelanguage.googleapis.com/v1beta/openai",model:"",apiKeyEnv:"GEMINI_API_KEY"}];
function loadCfg(dir){
  const def={router:{local:{baseUrl:"http://127.0.0.1:11434/v1",model:"",apiKeyEnv:""},cloud:DEFAULT_CLOUD},brief:{sections:["focus","reminders","worklog"],topics:[]},gitea:{url:"http://localhost:3000",tokenEnv:"GITEA_TOKEN",repo:""},plugins:{enabled:[]}};
  try{
    const user=JSON.parse(readFileSync(cfgPath(dir),"utf8"));
    const merged={...def,...user};
    // Existing homes keep their router order; new default providers are
    // appended by name so an old config gains the fallback chain too.
    const userCloud=user.router?.cloud||[];
    merged.router={local:{...def.router.local,...(user.router?.local||{})},
      cloud:[...userCloud,...DEFAULT_CLOUD.filter(d=>!userCloud.some(u=>u.name===d.name))]};
    return merged;
  }catch{return def;}
}
function saveCfg(dir,c){writeFileSync(cfgPath(dir),JSON.stringify(c,null,2));}
function sane(t){if(!t)return "";t=String(t).trim();if(/[\u4e00-\u9fff\u0400-\u04ff\u0600-\u06ff\ufffd]/.test(t))return "";const bad=(t.match(/[^a-zA-Z0-9 .,!?"'()\-\:\/\n]/g)||[]).length;return bad>t.length*0.12?"":t;}
async function resolveModel(ep,headers,timeoutMs){
  if(ep.model)return ep.model;
  const ctl=new AbortController(); const to=setTimeout(()=>ctl.abort(),timeoutMs);
  try{
    const r=await fetch(ep.baseUrl.replace(/\/$/,"")+"/models",{headers,signal:ctl.signal});
    if(!r.ok)throw new Error("model list HTTP "+r.status);
    const ids=((await r.json())?.data||[]).map(x=>x.id).filter(Boolean)
      .filter(id=>!/embed|whisper|tts|image|audio|moderation/i.test(id));
    const pick=ids.find(id=>/:free$/.test(id))||ids[0];
    if(!pick)throw new Error("provider offered no chat model");
    return pick;
  }finally{clearTimeout(to);}
}
async function tryEndpoint(ep,messages,timeoutMs=15000){
  if(ep.apiKeyEnv&&!process.env[ep.apiKeyEnv])throw new Error("skipped: set "+ep.apiKeyEnv+" to enable");
  const url=ep.baseUrl.replace(/\/$/,"")+( /\/chat\/completions$/.test(ep.baseUrl)?"":"/chat/completions");
  const headers={"content-type":"application/json","user-agent":"metaforge/2"};
  const key=ep.apiKeyEnv?process.env[ep.apiKeyEnv]:""; if(key)headers.authorization="Bearer "+key;
  const model=await resolveModel(ep,headers,timeoutMs);
  const ctl=new AbortController(); const to=setTimeout(()=>ctl.abort(),timeoutMs);
  try{
    const r=await fetch(url,{method:"POST",headers,signal:ctl.signal,body:JSON.stringify({model,messages,max_tokens:256})});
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
function brief(dir,quiet){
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
  const out=lines.join("\n"); writeFileSync(join(dir,"brief.md"),out); if(!quiet)console.log(out); return out;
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
  // One enable authority: adopted repos answer to plugins.lock (SHA-pinned,
  // classified at adopt time); local plugins/ folders answer to config, and
  // only a manifest-declared backend-plugin may be enabled at all. A name in
  // neither place is a ghost and can never be enabled.
  const c=loadCfg(dir); const out=[]; const seen=new Set();
  for(const e of loadLock(dir)){
    const p=join(dir,"repos",e.name); let files=[]; try{files=readdirSync(p);}catch{}
    seen.add(e.name);
    out.push({name:e.name,source:"adopted",verdict:e.verdict,sha:e.sha,enabled:!!e.enabled,
      panel:files.includes("panel.html"),permissions:e.manifest?.permissions||[],network:e.manifest?.network||false});
  }
  const base=join(dir,"plugins"); let names=[]; try{names=readdirSync(base);}catch{}
  for(const n of names){ if(seen.has(n))continue; const p=join(base,n); try{if(!statSync(p).isDirectory())continue;}catch{continue;}
    let manifest=null; try{manifest=JSON.parse(readFileSync(join(p,"metaforge.json"),"utf8"));}catch{}
    const files=[]; try{for(const f of readdirSync(p))files.push(f);}catch{}
    let verdict="unclear";
    if(manifest)verdict=manifest.type||"backend-plugin";
    else if(files.includes("SKILL.md"))verdict="skill";
    else if(files.some(f=>/dockerfile|docker-compose|\.service/i.test(f)))verdict="separate-install";
    out.push({name:n,source:"local",verdict,enabled:verdict==="backend-plugin"&&(c.plugins?.enabled||[]).includes(n),panel:files.includes("panel.html"),permissions:manifest?.permissions||[],network:manifest?.network||false});
  }
  return out;
}
function setPluginEnabled(dir,name,on){
  const p=pluginList(dir).find(x=>x.name===name);
  if(!p)throw new Error("not a plugin: "+name+" (plugin "+dir+" list) — adopt it or place it in plugins/ with a metaforge.json manifest first");
  if(p.source==="adopted"){
    const lock=loadLock(dir); const e=lock.find(x=>x.name===name);
    e.enabled=on; saveLock(dir,lock);
  } else if(on&&p.verdict!=="backend-plugin"){
    throw new Error("refusing to enable "+name+": classified "+p.verdict+", not backend-plugin — only a manifest-declared backend plugin can be enabled; skills/separate installs run through their own route");
  }
  // config mirrors the lock for adopted, and is the record for local
  const c=loadCfg(dir); c.plugins=c.plugins||{enabled:[]};
  c.plugins.enabled=on?[...new Set([...c.plugins.enabled,name])]:c.plugins.enabled.filter(x=>x!==name);
  saveCfg(dir,c);
  return pluginList(dir).find(x=>x.name===name);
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
function loadProposals(dir){try{const d=JSON.parse(readFileSync(join(dir,"proposals.json"),"utf8"));return Array.isArray(d)?d:[];}catch{return[];}}
function saveProposals(dir,list){writeFileSync(join(dir,"proposals.json"),JSON.stringify(list,null,2));}
function proposals(dir){
  const list=loadProposals(dir); // admission records are never overwritten
  const add=(title,reason)=>{if(!list.some(x=>x.title===title&&x.status==="proposed"))list.push({id:"p"+Date.now().toString(36)+list.length,title,reason,status:"proposed"});};
  for(const f of [...files,"metaforge-state.json"].filter(f=>!existsSync(join(dir,f))))add("Restore missing "+f,"smoke failure: "+f+" missing");
  if(!existsSync(cfgPath(dir)))add("Initialize metaforge.json router/brief/gitea config","no harness config");
  if(!pluginList(dir).some(p=>p.enabled))add("Enable a reviewed plugin","no plugins enabled");
  if(!loadCfg(dir).brief?.topics?.length)add("Configure brief topics","brief.topics empty — brief has no user-chosen contents");
  saveProposals(dir,list); return list;
}
// --- Phase 6 gated self-improvement (#262): proposer != gate, deny-first ---
// Candidate is stored + hash-pinned; nothing applies until approve re-verifies
// the hash and a smoke check. Prior version kept by hash; rollback restores it.
// Gate files (proposals.json, improvements/, metaforge.json) are never targets.
const improveTargets=[...files,"roadmap.md","brief.md"];
const sha256=b=>createHash("sha256").update(b).digest("hex");
function improveLog(dir,ev){mkdirSync(join(dir,"improvements"),{recursive:true});
  appendFileSync(join(dir,"improvements","log.jsonl"),JSON.stringify({at:new Date().toISOString(),...ev})+"\n");}
function admittedToday(dir){try{return readFileSync(join(dir,"improvements","log.jsonl"),"utf8").trim().split("\n").filter(Boolean)
  .map(l=>JSON.parse(l)).filter(e=>e.event==="admitted"&&e.at.slice(0,10)===new Date().toISOString().slice(0,10)).length;}catch{return 0;}}
function improveProposeFile(dir,target,candidatePath,reason){
  if(!improveTargets.includes(target))throw new Error("deny-first: target not improvable: "+target+" (allowed: "+improveTargets.join(", ")+")");
  if(!candidatePath)throw new Error("usage: improve <dir> propose-file <target> <candidatePath> [reason]");
  const cand=readFileSync(candidatePath);
  if(!cand.length)throw new Error("candidate empty — denied");
  const base=existsSync(join(dir,target))?readFileSync(join(dir,target)):Buffer.alloc(0);
  const id="i"+Date.now().toString(36);
  mkdirSync(join(dir,"improvements","candidates"),{recursive:true});
  writeFileSync(join(dir,"improvements","candidates",id+".candidate"),cand);
  const rec={id,title:"Improve "+target,reason:reason||"candidate proposed",status:"proposed",target,
    candidateHash:sha256(cand),baseHash:sha256(base),proposedAt:new Date().toISOString()};
  const list=loadProposals(dir); list.push(rec); saveProposals(dir,list);
  improveLog(dir,{event:"proposed",id,target,candidateHash:rec.candidateHash,baseHash:rec.baseHash});
  console.log(JSON.stringify(rec,null,2)); return rec;
}
function improveDecide(dir,id,decision){
  const list=loadProposals(dir); const p=list.find(x=>x.id===id);
  if(!p)throw new Error("no proposal "+id);
  if(decision==="deny"){ if(p.status!=="proposed")throw new Error(id+" is "+p.status+", not proposed");
    p.status="denied"; saveProposals(dir,list); improveLog(dir,{event:"denied",id,target:p.target||null});
    console.log("denied (target untouched):",id,p.title); return; }
  if(decision==="rollback"){ if(p.status!=="approved"||!p.target||!p.backup)throw new Error(id+" has no admitted backup to roll back");
    const bak=readFileSync(join(dir,p.backup));
    if(sha256(bak)!==p.baseHash)throw new Error("backup hash mismatch — refusing rollback");
    writeFileSync(join(dir,p.target),bak); p.status="rolled-back"; saveProposals(dir,list);
    improveLog(dir,{event:"rolled-back",id,target:p.target,restoredHash:p.baseHash});
    console.log("rolled back",p.target,"to",p.baseHash.slice(0,12)); return; }
  // approve = gate admission
  if(p.status!=="proposed")throw new Error(id+" is "+p.status+", not proposed");
  if(!p.target){p.status="approved";saveProposals(dir,list);
    appendFileSync(join(dir,"roadmap.md"),`\n- [approved] ${p.title} — ${p.reason}\n`);
    improveLog(dir,{event:"admitted",id,target:null}); console.log("approved -> roadmap.md only:",p.title); return;}
  const cand=readFileSync(join(dir,"improvements","candidates",id+".candidate"));
  if(sha256(cand)!==p.candidateHash){p.status="denied";saveProposals(dir,list);
    improveLog(dir,{event:"denied-hash-mismatch",id,target:p.target});
    throw new Error("candidate hash mismatch (tampered since proposal) — denied, target untouched");}
  const budget=Number(loadCfg(dir).improve?.maxAdmittedPerDay??3);
  if(admittedToday(dir)>=budget){improveLog(dir,{event:"denied-budget",id,target:p.target,budget});
    throw new Error("recursion budget: "+budget+" admissions today already — denied");}
  const cur=existsSync(join(dir,p.target))?readFileSync(join(dir,p.target)):Buffer.alloc(0);
  if(sha256(cur)!==p.baseHash)throw new Error(p.target+" changed since proposal — re-propose against current version");
  if(p.target.endsWith(".json"))JSON.parse(cand.toString("utf8")); // smoke: parses
  mkdirSync(join(dir,"improvements","versions"),{recursive:true});
  p.backup="improvements/versions/"+p.target+"."+p.baseHash.slice(0,12)+".bak";
  writeFileSync(join(dir,p.backup),cur);
  writeFileSync(join(dir,p.target),cand);
  p.status="approved"; p.admittedAt=new Date().toISOString(); saveProposals(dir,list);
  improveLog(dir,{event:"admitted",id,target:p.target,candidateHash:p.candidateHash,baseHash:p.baseHash,backup:p.backup});
  console.log("admitted",p.target,p.baseHash.slice(0,12),"->",p.candidateHash.slice(0,12),"backup",p.backup);
}

// --- Literal repo adoption (Phase 4): clone is install, nothing executes ---
import { execFileSync } from "child_process";
function lockPath(dir){return join(dir,"plugins.lock");}
function loadLock(dir){try{const d=JSON.parse(readFileSync(lockPath(dir),"utf8"));return Array.isArray(d)?d:(d.plugins||[]);}catch{return[];}}
function saveLock(dir,list){writeFileSync(lockPath(dir),JSON.stringify(list,null,2)+"\n");}
function repoName(url){
  const clean=url.replace(/\/+$/,"").replace(/\.git$/,"");
  const base=clean.split(/[\/:]/).filter(Boolean).pop()||"";
  const name=base.replace(/[^A-Za-z0-9._-]/g,"-").replace(/^\.+/,"");
  if(!name||name==="."||name==="..")throw new Error("cannot derive repo name from URL");
  return name;
}
function walkFiles(root,rel="",out=[],depth=0){
  if(depth>4||out.length>2000)return out;
  let entries=[]; try{entries=readdirSync(join(root,rel),{withFileTypes:true});}catch{return out;}
  for(const e of entries){
    if(e.name===".git"||e.name==="node_modules")continue;
    const r=rel?rel+"/"+e.name:e.name;
    if(e.isDirectory())walkFiles(root,r,out,depth+1); else out.push(r);
  }
  return out;
}
function readManifest(dest,all){
  const has=f=>all.some(x=>x.toLowerCase()===f.toLowerCase());
  const find=f=>all.find(x=>x.toLowerCase()===f.toLowerCase());
  const evidence=[]; let manifest=null, manifestFile=null;
  if(has("metaforge.json")){manifestFile=find("metaforge.json");evidence.push("metaforge.json present");
    try{manifest=JSON.parse(readFileSync(join(dest,manifestFile),"utf8"));}catch(e){manifest={parseError:e.message};}}
  else if(has("SKILL.md")){manifestFile=find("SKILL.md");evidence.push("SKILL.md present");
    const text=readFileSync(join(dest,manifestFile),"utf8");
    const fm=text.match(/^---\n([\s\S]*?)\n---/);
    manifest={frontmatter:fm?fm[1].trim():"",title:(text.match(/^#\s+(.+)$/m)||[])[1]||""};}
  else if(has("package.json")){manifestFile=find("package.json");evidence.push("package.json present");
    try{const d=JSON.parse(readFileSync(join(dest,manifestFile),"utf8"));
      manifest={name:d.name||"",version:d.version||"",bin:d.bin||null,scripts:Object.keys(d.scripts||{})};
      if(d.bin)evidence.push("package.json bin (CLI entry)");
      if(d.scripts?.start)evidence.push("package.json start script (own process)");
    }catch(e){manifest={parseError:e.message};}}
  else if(has("pyproject.toml")){manifestFile=find("pyproject.toml");evidence.push("pyproject.toml present");
    const text=readFileSync(join(dest,manifestFile),"utf8");
    manifest={name:(text.match(/^name\s*=\s*"([^"]+)"/m)||[])[1]||"",
      scripts:/\[project\.scripts\]/.test(text)};
    if(manifest.scripts)evidence.push("pyproject [project.scripts] (CLI entry)");}
  for(const pat of [/^dockerfile$/i,/docker-compose.*\.ya?ml$/i,/\.service$/i])
    if(all.some(x=>pat.test(x.split("/").pop())))evidence.push("separate-install signal: "+all.find(x=>pat.test(x.split("/").pop())));
  let verdict="unclear";
  if(manifestFile&&/metaforge\.json$/i.test(manifestFile))verdict="backend-plugin";
  else if(manifestFile&&/SKILL\.md$/i.test(manifestFile))verdict="skill";
  else if(manifestFile||evidence.some(e=>e.startsWith("separate-install")))verdict="separate-install";
  return {verdict,manifestFile,manifest,evidence};
}
function adoptRepo(dir,url){
  if(!url||url.startsWith("-"))throw new Error("usage: adopt <dir> <git-url>");
  const name=repoName(url);
  const reposDir=join(dir,"repos"), dest=join(reposDir,name);
  mkdirSync(reposDir,{recursive:true});
  const lock=loadLock(dir); const prior=lock.find(x=>x.name===name);
  if(existsSync(join(dest,".git"))){
    console.log("already cloned:",dest,"(no re-clone, nothing executed)");
  } else if(existsSync(dest)){
    throw new Error(dest+" exists and is not a git clone; refusing to overwrite");
  } else {
    console.log("cloning (depth 1, no execution, no deps):",url,"->",dest);
    execFileSync("git",["clone","--depth","1","--",url,dest],
      {stdio:"inherit",env:{...process.env,GIT_TERMINAL_PROMPT:"0"}});
  }
  const sha=execFileSync("git",["-C",dest,"rev-parse","HEAD"],{encoding:"utf8"}).trim();
  const all=walkFiles(dest);
  const {verdict,manifestFile,manifest,evidence}=readManifest(dest,all);
  const entry={name,url,sha,verdict,enabled:prior?!!prior.enabled:false,
    manifestFile,manifest,evidence,files:all.length,adoptedAt:new Date().toISOString()};
  const next=lock.filter(x=>x.name!==name); next.push(entry);
  next.sort((a,b)=>a.name.localeCompare(b.name)); saveLock(dir,next);
  console.log(JSON.stringify(entry,null,2));
  console.log("plugins.lock:",lockPath(dir),"enabled:",entry.enabled,
    entry.enabled?"":"— enable explicitly: adopt "+dir+" enable "+name);
  return entry;
}
function adoptCmd(dir,sub,arg){
  if(sub==="list"){console.log(JSON.stringify(loadLock(dir),null,2));return;}
  if(sub==="enable"||sub==="disable"){
    if(!arg)throw new Error("usage: adopt <dir> "+sub+" <name>");
    const lock=loadLock(dir); const e=lock.find(x=>x.name===arg);
    if(!e)throw new Error("not adopted: "+arg+" (adopt <dir> list)");
    const p=setPluginEnabled(dir,arg,sub==="enable");
    console.log(sub==="enable"?"enabled":"disabled",e.name,e.sha,e.verdict);
    console.log(JSON.stringify(p,null,2)); return;
  }
  adoptRepo(dir,sub);
}

// --- Phase gates: exercised checks, PASS/FAIL each, exit 1 on any fail ---
function gate(dir,phase){
  const checks=[]; const ck=(name,ok,detail="")=>checks.push({name,ok:!!ok,detail});
  const readJson=f=>{try{return JSON.parse(readFileSync(join(dir,f),"utf8"));}catch{return null;}};
  if(phase==="1"||phase==="phase1"){
    for(const f of [...files,"metaforge-state.json","ui.json"])ck("exists "+f,existsSync(join(dir,f)));
    ck("state json parses",!!readJson("metaforge-state.json"));
    const ui=readJson("ui.json"); ck("ui.json theme/layout",!!(ui&&ui.theme&&ui.layout),ui?JSON.stringify(ui):"missing");
    ck("metaforge.html app in folder",existsSync(join(dir,"metaforge.html")));
  } else if(phase==="2"||phase==="phase2"){
    let hits=[]; const q="morning";
    for(const f of files){try{readFileSync(join(dir,f),"utf8").split("\n").forEach((line,i)=>{if(line.toLowerCase().includes(q))hits.push(`[${f} \u00b7 line ${i+1}] ${line.trim()}`);});}catch{}}
    ck("memory recall hits",hits.length>0,hits.length+" hits for '"+q+"'");
    ck("recall cited [file \u00b7 line]",hits.every(h=>/^\[.+\.md \u00b7 line \d+\]/.test(h)),hits[0]||"none");
    ck("memories.md non-empty",existsSync(join(dir,"memories.md"))&&readFileSync(join(dir,"memories.md"),"utf8").trim().length>20);
  } else if(phase==="3"||phase==="phase3"){
    const c=readJson("metaforge.json"); ck("metaforge.json parses",!!c);
    const merged=loadCfg(dir);
    const local=merged.router?.local, cloud=merged.router?.cloud||[];
    ck("router local baseUrl valid",!!(local?.baseUrl&&/^https?:\/\//.test(local.baseUrl)),local?.baseUrl||"");
    ck("router cloud fallback chain non-empty",cloud.length>0,cloud.map(x=>x.name).join(","));
    ck("cloud entries name+baseUrl+model-or-live-catalogue",cloud.every(x=>x.name&&/^https?:\/\//.test(x.baseUrl||"")&&(x.model||x.apiKeyEnv)));
    ck("keyed free-tier alternate in chain",cloud.some(x=>x.apiKeyEnv),cloud.filter(x=>x.apiKeyEnv).map(x=>x.name).join(","));
    ck("local first in chain",!!local);
  } else if(phase==="4"||phase==="phase4"){
    const lock=loadLock(dir); ck("plugins.lock entries",lock.length>0,lock.length+" entries");
    for(const e of lock){
      ck(e.name+" sha pinned 40hex",/^[0-9a-f]{40}$/.test(e.sha||""),e.sha||"");
      ck(e.name+" verdict classified",!!e.verdict,e.verdict||"");
      ck(e.name+" enabled explicit boolean",typeof e.enabled==="boolean",String(e.enabled));
      ck(e.name+" clone exists repos/",existsSync(join(dir,"repos",e.name,".git")));
      const listed=pluginList(dir).find(p=>p.name===e.name);
      ck(e.name+" plugin list agrees with lock",!!listed&&listed.enabled===!!e.enabled&&listed.source==="adopted");
      ck(e.name+" config mirror agrees with lock",(loadCfg(dir).plugins?.enabled||[]).includes(e.name)===!!e.enabled);
    }
  } else if(phase==="5"||phase==="phase5"){
    // Native shell lives in the repo (app/), state lives in dir. Repo root
    // defaults to this CLI's parent-of-parent; override: gate <dir> 5 <repo>
    const repo=args[2]||new URL("../",import.meta.url).pathname;
    const rd=f=>{try{return readFileSync(join(repo,f),"utf8");}catch{return "";}};
    const rj=f=>{try{return JSON.parse(rd(f));}catch{return null;}};
    for(const f of ["app/package.json","app/src/index.html","app/src-tauri/Cargo.toml","app/src-tauri/tauri.conf.json","app/src-tauri/src/main.rs","app/src-tauri/capabilities/default.json","app/src-tauri/icons/icon.png"])ck("exists "+f,existsSync(join(repo,f)));
    const conf=rj("app/src-tauri/tauri.conf.json");
    ck("tauri.conf identifier+frontendDist",!!(conf?.identifier&&conf?.build?.frontendDist),conf?conf.identifier+" "+conf.build?.frontendDist:"unparseable");
    ck("frontendDist target exists",!!conf&&existsSync(join(repo,"app/src-tauri",conf.build.frontendDist,"index.html")));
    const cargo=rd("app/src-tauri/Cargo.toml");
    ck("Cargo tauri v2 + dialog plugin",/tauri\s*=\s*\{\s*version\s*=\s*"2"/.test(cargo)&&cargo.includes("tauri-plugin-dialog"));
    const cap=rj("app/src-tauri/capabilities/default.json");
    ck("capabilities dialog:default on main",!!cap?.permissions?.includes("dialog:default")&&!!cap?.windows?.includes("main"));
    const main=rd("app/src-tauri/src/main.rs"), front=rd("app/src/index.html");
    const invoked=[...new Set([...front.matchAll(/invoke\("([a-z_]+)"/g)].map(m=>m[1]))];
    ck("frontend invokes commands",invoked.length>0,invoked.join(","));
    for(const c of invoked)ck("handler registered "+c,main.includes(c)&&/generate_handler!\[[\s\S]*\]/.test(main)&&main.slice(main.indexOf("generate_handler!")).includes(c));
    ck("bridge injected __METAFORGE_TAURI__",front.includes("__METAFORGE_TAURI__"));
    ck("seed consumes bridge (touchdownConnectNative)",rd("metaforge.html").includes("touchdownConnectNative"));
    ck("seed routes model calls via bridge modelProxy",rd("metaforge.html").includes("nativeModelFetch")&&rd("metaforge.html").includes("b.modelProxy(req)"));
    ck("path guard resolve_in_folder",main.includes("fn resolve_in_folder")&&main.includes("path escapes the touch-down folder"));
    const ui=readJson("ui.json"); ck("ui.json inherited theme/layout",!!(ui&&ui.theme&&ui.layout),ui?JSON.stringify(ui):"missing");
    const bin=["app/src-tauri/target/release/metaforge-app","app/src-tauri/target/debug/metaforge-app"].find(f=>existsSync(join(repo,f)));
    ck("native binary compiled",!!bin,bin||"no target/ binary — build on a machine with cargo+Tauri deps");
  } else if(phase==="6"||phase==="phase6"){
    const list=readJson("proposals.json"); ck("proposals.json parses",Array.isArray(list));
    if(Array.isArray(list)){
      ck("proposal ids unique",new Set(list.map(x=>x.id)).size===list.length);
      ck("statuses gated proposed/approved/denied/rolled-back",list.every(x=>["proposed","approved","denied","rolled-back"].includes(x.status)),list.map(x=>x.id+":"+x.status).join(","));
      let road=""; try{road=readFileSync(join(dir,"roadmap.md"),"utf8");}catch{}
      ck("approved roadmap proposals in roadmap",list.filter(x=>x.status==="approved"&&!x.target).every(x=>road.includes(x.title)));
      ck("proposed not auto-applied to roadmap",list.filter(x=>x.status==="proposed").every(x=>!road.includes("[approved] "+x.title)));
      const fileRecs=list.filter(x=>x.target);
      ck("file proposals hash-pinned",fileRecs.every(x=>/^[0-9a-f]{64}$/.test(x.candidateHash||"")&&/^[0-9a-f]{64}$/.test(x.baseHash||"")),fileRecs.length+" file proposals");
      ck("targets outside gate files",fileRecs.every(x=>improveTargets.includes(x.target)));
      for(const x of fileRecs.filter(x=>x.status==="approved")){
        let cur=""; try{cur=sha256(readFileSync(join(dir,x.target)));}catch{}
        ck(x.id+" admitted content hash matches record",cur===x.candidateHash);
        let bak=""; try{bak=sha256(readFileSync(join(dir,x.backup)));}catch{}
        ck(x.id+" backup hash = baseHash (rollbackable)",bak===x.baseHash);
      }
      let logLines=[]; try{logLines=readFileSync(join(dir,"improvements","log.jsonl"),"utf8").trim().split("\n").filter(Boolean).map(l=>JSON.parse(l));}catch{}
      ck("append-only log parses",Array.isArray(logLines),logLines.length+" events");
      ck("every admitted file proposal in log",fileRecs.filter(x=>x.status==="approved").every(x=>logLines.some(e=>e.event==="admitted"&&e.id===x.id)));
    }
  } else { console.error("usage: gate <dir> <1|2|3|4|5|6> [repoRoot]"); process.exit(2); }
  let pass=0; for(const c of checks){console.log(c.ok?"PASS":"FAIL",c.name,c.detail?"— "+c.detail:""); if(c.ok)pass++;}
  console.log("gate phase "+phase+": "+pass+"/"+checks.length+" passed");
  process.exit(pass===checks.length?0:1);
}
// dispatch for harness commands (existing commands above unchanged)
const harnessCmds=["gate","config","chat","watch","brief","remind","plugin","gitea","improve","serve2","adopt"];
if(harnessCmds.includes(cmd)){
  const dir=home;
  try{
    if(cmd==="gate") gate(dir,args[1]);
    else if(cmd==="config"){ if(args[1]==="init"){saveCfg(dir,loadCfg(dir));console.log("wrote",cfgPath(dir));} console.log(JSON.stringify(loadCfg(dir),null,2)); }
    else if(cmd==="chat"){ const msg=args.slice(1).join(" "); const ctx=["agent.md","user.md","rules.md"].map(f=>{try{return readFileSync(join(dir,f),"utf8").replace(/<!--[\s\S]*?-->/g,"").slice(0,400);}catch{return "";}}).join("\n");
      const r=await routeChat(dir,[{role:"system",content:"You are Metaforge.\n"+ctx},{role:"user",content:msg}]); console.log("["+r.via+"] "+r.reply); }
    else if(cmd==="brief") brief(dir);
    else if(cmd==="watch"){ const secs=Number(args[1]||0); console.log("watching",dir,secs?secs+"s":"(Ctrl-C to stop)");
      let deb=null; const w=fsWatch(dir,{recursive:false},(ev,name)=>{ if(!name||name==="worklog.md"||name==="brief.md")return;
        clearTimeout(deb); deb=setTimeout(()=>{ const line=`- ${new Date().toISOString()} external edit: ${name} (${ev})`;
          console.log(line); try{appendFileSync(join(dir,"worklog.md"),"\n"+line+"\n");}catch{}
          const ok=[...files,"metaforge-state.json"].every(f=>existsSync(join(dir,f))); console.log("smoke",ok?"PASS":"FAIL");
          brief(dir,true); console.log("brief regenerated"); },300); });
      if(secs)setTimeout(()=>{w.close();console.log("watch done");},secs*1000); }
    else if(cmd==="remind"){ const sub=args[1]; let r=loadReminders(dir);
      if(sub==="add"){ const item={id:Date.now().toString(36),at:parseWhen(args[2]),text:args.slice(3).join(" "),fired:false}; r.push(item); saveReminders(dir,r); console.log(JSON.stringify(item)); }
      else if(sub==="list")console.log(JSON.stringify(r,null,2));
      else if(sub==="run"){ const secs=Number(args[2]||5); console.log("reminder scheduler",secs+"s");
        const tick=()=>{ let ch=false; for(const x of r){ if(!x.fired&&Date.parse(x.at)<=Date.now()){x.fired=true;ch=true;console.log("REMINDER:",x.text); try{appendFileSync(join(dir,"worklog.md"),`\n- reminder fired: ${x.text}\n`);}catch{}} } if(ch){saveReminders(dir,r); brief(dir,true); console.log("brief regenerated");} };
        tick(); const iv=setInterval(tick,500); setTimeout(()=>{clearInterval(iv);console.log("scheduler done");},secs*1000); }
      else console.log("usage: remind <dir> add 'in 5s' text | list | run [secs]"); }
    else if(cmd==="plugin"){ const sub=args[1]; const c=loadCfg(dir);
      if(sub==="list")console.log(JSON.stringify(pluginList(dir),null,2));
      else if(sub==="enable"||sub==="disable"){ const n=args[2];
        if(!n)throw new Error("usage: plugin <dir> "+sub+" <name>");
        const p=setPluginEnabled(dir,n,sub==="enable");
        console.log(sub,n,p.source,p.verdict,"enabled:",p.enabled); }
      else if(sub==="classify"){ console.log(JSON.stringify(pluginList(dir).find(p=>p.name===args[2])||{error:"not found"},null,2)); }
      else console.log("usage: plugin <dir> list|classify <name>|enable <name>|disable <name>"); }
    else if(cmd==="adopt") adoptCmd(dir,args[1],args[2]);
    else if(cmd==="gitea") await gitea(dir,args[1]);
    else if(cmd==="improve"){ const sub=args[1];
      if(sub==="propose"||sub==="list")console.log(JSON.stringify(sub==="propose"?proposals(dir):loadProposals(dir),null,2));
      else if(sub==="propose-file")improveProposeFile(dir,args[2],args[3],args.slice(4).join(" "));
      else if(sub==="approve"||sub==="deny"||sub==="rollback")improveDecide(dir,args[2],sub);
      else console.log("usage: improve <dir> propose|list|propose-file <target> <candidate> [reason]|approve <id>|deny <id>|rollback <id>"); }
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
            if(!p.panel)return send(404,"text/plain","plugin has no panel.html");
            return send(200,"text/html",readFileSync(join(dir,p.source==="adopted"?"repos":"plugins",parts[2],"panel.html"))); }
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
