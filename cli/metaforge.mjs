#!/usr/bin/env node
// Metaforge CLI — touch-down, smoke, classify, memory from terminal. No browser picker needed.
import { readFileSync, writeFileSync, mkdirSync, existsSync, lstatSync, renameSync, unlinkSync, openSync, fsyncSync, closeSync, chmodSync } from "fs";
import { join, dirname, basename, resolve } from "path";
const [cmd, ...args] = process.argv.slice(2);
const home = args[0] || "./metaforge-home";
const files = ["agent.md","memories.md","user.md","rules.md","worklog.md"];
// Cred param names, defined before the early touchdown/smoke/classify/
// memory dispatch — classify calls credInUrl there, and a const defined
// with the adopt code below was still in its TDZ (classify always threw).
// Cred-compound trust: enumerated names missed the compound forms real
// providers use — oauth_token/bearer_token/csrf_token, webhook_secret/
// consumer_secret, signing_key/master_key/encryption_key/ssh_key,
// db_password, aws_secret_access_key, bare jwt/oauth — and adopt even
// tried to clone a ?oauth_token= URL with the secret in the repo path.
// A cred word (token/secret/key/password/…) with up to three separated
// prefix segments and up to two suffix segments is a cred param; the
// separator requirement keeps monkey/keyboard/author/api-version benign.
// Cred-presigned trust: presigned-URL params (X-Amz-Credential,
// X-Goog-Signature/Credential, AWSAccessKeyId, GoogleAccessId) and OAuth
// code/assertion params (auth_code, verification_code, client_assertion)
// matched no alternative — config/gate/lock echoed them and adopt tried
// cloning a ?X-Amz-Credential=… URL. Prefixed credential/signature, the
// access-key-id forms, and code/assertion with a cred prefix now count;
// bare code/monkey/keyboard stay benign.
// Cred-federation trust: federation/PKCE/device-flow params matched no
// alternative — SAMLResponse/saml_response/SAMLart, code_verifier,
// device_code/user_code, bare otp/passcode/csrf/xsrf, CAS ticket, bare
// assertion — config/gate/lock echoed them and adopt cloned a
// ?SAMLResponse=… URL with the secret in the clone dirname. They now
// strip/refuse; ticket_id/monkey/keyboard stay benign.
const CRED_PARAM="(?:[a-z]+[-_.+ ]){0,3}(?:token|secret|key|password|passwd|pwd|passphrase)(?:[-_.+ ][a-z]+){0,2}|(?:x-(?:[a-z]+-)?)?api[-_.+ ]?key|(?:access|refresh|id|auth|private|oauth|bearer|csrf)?[-_.+ ]?token|(?:client|api|consumer|app|shared|webhook)?[-_.+ ]?secret|auth|authorization|bearer|oauth|jwt|session(?:[-_.+ ]?id)?|cookie|(?:[a-z]+[-_.+ ]){0,3}(?:credentials?|signature)|sig|(?:aws|google)?[-_.+ ]?access[-_.+ ]?(?:key[-_.+ ]?)?id|(?:auth|verification|one[-_.+ ]?time|otp|totp|mfa|login|security|confirmation|reset|device|user)[-_.+ ]?code|client[-_.+ ]?assertion|(?:access|refresh|id|auth|private|oauth|bearer|csrf|client|api|consumer|app|shared|webhook|signing|master|encryption|ssh|db)(?:Token|Secret|Key|Password)|accessKeyId|authCode|verificationCode|clientAssertion|saml[-_.+ ]?(?:response|art|assertion)|code[-_.+ ]?verifier|otp|totp|passcode|csrf|xsrf|ticket|assertion";
// Home trust: a planted symlink in the touch-down folder must not turn
// brief/config/remind/watch into writes outside the home, or memory/
// chat//api/files into reads of outside files. Core home files are
// regular files: writes refuse a symlinked (or non-regular) target,
// reads treat one as absent. Same rule manifests/panels already follow.
function isSymlink(p){try{return lstatSync(p).isSymbolicLink();}catch{return false;}}
// Hardlink trust: a hardlink is a symlink the lstat type cannot see —
// nlink>1 means another name (possibly outside the home) shares the
// inode, so reads leak that file and appends write through to it.
// Core/plugin/app files must be single-link regular files, exactly as
// they must not be symlinks; a hardlinked entry reads as absent and
// writes refuse (rename would silently unlink, append would corrupt
// the other name's file).
const isHardlinked=st=>st.isFile()&&st.nlink>1;
function assertHomeFile(dir,name){const p=join(dir,name);let st;try{st=lstatSync(p);}catch{return p;}
  if(st.isSymbolicLink())throw new Error("refused: "+name+" is a symlink — core home files must be regular files in the folder; replace the link with the real file");
  if(isHardlinked(st))throw new Error("refused: "+name+" is a hardlink (nlink "+st.nlink+") — core home files must be single-link files in the folder; replace the link with a copy");
  if(!st.isFile())throw new Error("refused: "+name+" is not a regular file");
  return p;}
// Home-size trust: core home files are proposer/plugin-adjacent writable,
// so reads are bounded like manifests/panels — a giant memories.md/config/
// reminders must not be slurped whole by memory/brief/gate or served whole
// from /api/files, and an oversize state file is never silently overwritten
// with defaults on the next save (save* refuse; shrink it by hand first).
const HOME_MAX=5_000_000;
function readHome(dir,name){try{const p=join(dir,name);const st=lstatSync(p);
  if(st.isSymbolicLink()||!st.isFile()||isHardlinked(st)||st.size>HOME_MAX)return "";return readFileSync(p,"utf8");}catch{return "";}}
function assertHomeNotOversize(dir,name){try{if(lstatSync(join(dir,name)).size>HOME_MAX)
  throw new Error("refused: "+name+" is over "+HOME_MAX+" bytes — not overwritten; shrink or move it by hand first");}catch(e){if(e.message.startsWith("refused:"))throw e;}}
// Atomic-write trust: state files are never truncated in place — a crash
// or power loss mid-write would leave torn JSON the sanitizers read as
// empty (config/reminders/lock silently reset), and a torn metaforge.html
// copy would never be re-copied. Write a temp file in the same folder,
// fsync it, rename over the target, fsync the folder. Existing mode is
// preserved; a read-only target still refuses (rename alone would bypass
// it where the folder is writable); a symlinked target still refuses —
// and even if swapped in after the check, rename replaces the link
// itself, never its victim. Note: rename breaks hardlinks to the old
// file (the other link keeps the old content) — the standard atomic
// tradeoff, and these are state files, not shared documents.
function writeAtomic(path,data){
  let st=null; try{st=lstatSync(path);}catch{}
  if(st&&(st.isSymbolicLink()||!st.isFile()||isHardlinked(st)))
    throw new Error("refused: "+basename(path)+" is not a single-link regular file (symlink/hardlink refused)");
  if(st&&!(st.mode&0o200))
    throw new Error("refused: "+basename(path)+" is read-only — not overwritten");
  const dir=dirname(path);
  const tmp=join(dir,".mf-tmp-"+process.pid+"-"+Math.random().toString(36).slice(2,10));
  try{
    const fd=openSync(tmp,"wx",st?(st.mode&0o777):0o666);
    try{writeFileSync(fd,data); fsyncSync(fd);}finally{closeSync(fd);}
    if(st)chmodSync(tmp,st.mode&0o777); // umask may have stripped bits
    renameSync(tmp,path);
    try{const dfd=openSync(dir,"r"); try{fsyncSync(dfd);}finally{closeSync(dfd);}}catch{}
  }catch(e){ try{unlinkSync(tmp);}catch{} throw e; }
}
// Append trust: worklog.md/roadmap.md/log.jsonl are append targets, so
// they carry the home size bound at append time too — a flooded file
// (readHome already reads it as absent past HOME_MAX) must not keep
// growing one watcher/reminder/approve line at a time. Callers that
// mutate state before appending preflight with assertHomeNotOversize
// so a refusal leaves the mutation unmade and retryable.
function appendDurable(path,data){
  let st=null; try{st=lstatSync(path);}catch{}
  if(st&&(st.isSymbolicLink()||!st.isFile()||isHardlinked(st)))
    throw new Error("refused: "+basename(path)+" is not a single-link regular file (symlink/hardlink refused) — not appended");
  if(st&&st.size>HOME_MAX)
    throw new Error("refused: "+basename(path)+" is over "+HOME_MAX+" bytes — not appended; rotate or shrink it by hand first");
  if(st&&!(st.mode&0o200))
    throw new Error("refused: "+basename(path)+" is read-only — not appended");
  const fd=openSync(path,"a");
  try{writeFileSync(fd,data); fsyncSync(fd);}finally{closeSync(fd);}
}
function writeHome(dir,name,data){writeAtomic(assertHomeFile(dir,name),data);}
function appendHome(dir,name,data){appendDurable(assertHomeFile(dir,name),data);}
// Concurrency trust: CLI, serve2, watcher, and the reminder scheduler
// share one home, and atomic rename only stops torn files — two writers
// that both load-then-save still lose one update (24 parallel reminder
// adds kept 13). Every read-modify-write of home state runs under an
// exclusive .mf-lock file (O_EXCL create, token-checked release).
// Reentrant within a process (brief inside a locked tick); a lock older
// than 30s is a crashed writer's and is broken; a fresh planted lock
// fails closed after 15s rather than writing unlocked. Never held
// across an await or a git clone.
const heldLocks=new Set();
function withHomeLock(dir,fn){
  const key=join(dir,".mf-lock");
  if(heldLocks.has(key))return fn();
  mkdirSync(dir,{recursive:true});
  const token=process.pid+"-"+Math.random().toString(36).slice(2,10);
  const deadline=Date.now()+15000;
  for(;;){
    try{const fd=openSync(key,"wx",0o600);
      try{writeFileSync(fd,token);}finally{closeSync(fd);} break;}
    catch(e){
      if(e.code!=="EEXIST")throw e;
      try{const st=lstatSync(key);
        if(Date.now()-st.mtimeMs>30000){unlinkSync(key);continue;}}catch{continue;}
      if(Date.now()>deadline)
        throw new Error("home is busy: another Metaforge writer holds .mf-lock in "+dir+" — retry in a moment (a lock over 30s old is broken automatically)");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,15);
    }
  }
  heldLocks.add(key);
  try{return fn();}
  finally{heldLocks.delete(key);
    try{if(readFileSync(key,"utf8")===token)unlinkSync(key);}catch{}}
}
const randId=()=>Math.random().toString(36).slice(2,8);
function oneLineHome(t){return String(t??"").replace(/[\r\n]+/g," ").trim();}
// Output trust: core home files are proposer/plugin-adjacent writable, so
// anything echoed to a terminal or brief.md is bounded and stripped of
// control/escape sequences — a flooded or escape-laden file must not dump
// unbounded hits or drive the reader's terminal (OSC links, clear-screen).
function cleanOut(t,cap=500){const c=String(t??"").replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g,"");
  return c.length>cap?c.slice(0,cap)+"…":c;}
// Network-response trust: every outbound fetch (classify, router, gitea,
// /v1 proxy) is time- and size-bounded — a slow endpoint must not hang
// the harness forever and a giant body must not be read/printed whole.
// Redirects stay manual: a key or prompt never follows one.
async function fetchBounded(url,opts={},timeoutMs=10000,maxBytes=1_000_000){
  const ctl=new AbortController(); const to=setTimeout(()=>ctl.abort(),timeoutMs);
  try{
    const r=await fetch(url,{...opts,signal:ctl.signal,redirect:"manual"});
    let text="";
    if(r.body){ const reader=r.body.getReader(); const dec=new TextDecoder(); let n=0;
      for(;;){ const {done,value}=await reader.read(); if(done)break;
        n+=value.length;
        if(n>maxBytes){ try{await reader.cancel();}catch{}
          throw new Error("response too large (>"+maxBytes+" bytes) — refused"); }
        text+=dec.decode(value,{stream:true}); }
      text+=dec.decode();
    } else text=await r.text();
    return {status:r.status,ok:r.ok,text};
  }catch(e){
    if(e?.name==="AbortError")throw new Error("timed out after "+Math.round(timeoutMs/1000)+"s: "+scrubCreds(url));
    // fetch errors echo the request URL verbatim — a credential-bearing
    // URL must not ride that echo to the terminal/log.
    if(e&&typeof e.message==="string")e.message=scrubCreds(e.message);
    throw e;
  }finally{clearTimeout(to);}
}
// State subtrees (improvements/, repos/, plugins/) get the same rule as
// core files: every component must be a real folder in the home, never a
// symlink out of it. assertHomeDir creates missing components; homeDirOk
// is the read/listing form (a linked subtree reads as absent).
function assertHomeDir(dir,...parts){mkdirSync(dir,{recursive:true});let cur=dir;
  for(const part of parts){cur=join(cur,part);let st;
    try{st=lstatSync(cur);}catch{mkdirSync(cur);continue;}
    if(st.isSymbolicLink())throw new Error("refused: "+parts.join("/")+" is a symlink — core home folders must be real folders in the folder; replace the link with the real folder");
    if(!st.isDirectory())throw new Error("refused: "+parts.join("/")+" is not a folder");}
  return cur;}
function homeDirOk(dir,...parts){let cur=dir;
  for(const part of parts){cur=join(cur,part);
    try{const st=lstatSync(cur);if(st.isSymbolicLink()||!st.isDirectory())return false;}catch{return false;}}
  return true;}
function homeFileOk(dir,name){try{const st=lstatSync(join(dir,name));
  return !st.isSymbolicLink()&&st.isFile()&&!isHardlinked(st);}catch{return false;}}
// Non-regular trust: metaforge.html/panel.html are home/plugin-controlled
// entries — a directory or FIFO wearing that name must not brick the
// servers at startup, crash a handler, or hang a sync read forever.
// Only a regular file is ever read as app/panel; anything else reads as
// absent (placeholder / no panel) while gate/smoke stay honest.
function isRegularFile(p){try{const st=lstatSync(p);
  return !st.isSymbolicLink()&&st.isFile()&&!isHardlinked(st);}catch{return false;}}
// Size trust: plugin/adopted-repo files are attacker-adjacent (a cloned
// repo, a dropped-in plugin folder), so manifests, panels, and improve
// candidates are size-checked before any read — a giant SKILL.md or
// metaforge.json must not be slurped into memory, the lock, or list
// output, and a giant panel/candidate is refused, never served/copied
// whole. Oversize manifest = unclear (enable refused), not a verdict.
const MANIFEST_MAX=1_000_000,PANEL_MAX=5_000_000,CANDIDATE_MAX=5_000_000;
function fileTooBig(path,max){try{return lstatSync(path).size>max;}catch{return false;}}
function readBoundedText(path,max){ // null when oversize/unreadable
  try{const st=lstatSync(path); if(st.isSymbolicLink()||!st.isFile()||isHardlinked(st)||st.size>max)return null;
    return readFileSync(path,"utf8");}catch{return null;}}
// Listing trust: adopted repos and plugin folders are attacker-adjacent,
// so directory scans are capped WHILE scanning (streamed opendir), not
// after readdirSync slurps every name — one flat flooded folder must not
// allocate unbounded names or push past walkFiles' cap. Manifest names
// are checked explicitly at the root so the cap can never hide the
// classification evidence.
function listNamesCapped(path,cap){const out=[];let d;try{d=opendirSync(path);}catch{return out;}
  try{let e;while(out.length<cap&&(e=d.readSync())!==null)out.push(e.name);}catch{}
  try{d.closeSync();}catch{} return out;}
function sanePermissions(v){return Array.isArray(v)?
  v.filter(x=>typeof x==="string").slice(0,20).map(x=>cleanOut(oneLineHome(x),60)):[];}
// Collection trust: lock/config/plugin collections are proposer/plugin-
// adjacent writable, so counts and member sizes are bounded at load —
// a flooded lock/config/plugins folder must not dump megabytes from
// list/config, hang gate/chat on thousands of entries, or carry
// escape-laden names into terminal errors. Manifests keep only the
// fields the harness acts on (type/permissions/network + bounded
// identity), never an arbitrary blob copied into the lock.
function saneManifest(m){if(!m||typeof m!=="object"||Array.isArray(m))return null;
  const out={};
  for(const k of ["type","name","version","title"])
    if(typeof m[k]==="string")out[k]=cleanOut(oneLineHome(m[k]),200);
  if(typeof m.frontmatter==="string")out.frontmatter=cleanOut(m.frontmatter,4000);
  if(typeof m.bin==="string")out.bin=cleanOut(oneLineHome(m.bin),200);
  else if(m.bin)out.bin=true;
  if(Array.isArray(m.scripts))out.scripts=m.scripts.filter(x=>typeof x==="string")
    .slice(0,50).map(x=>cleanOut(oneLineHome(x),100));
  if(typeof m.parseError==="string")out.parseError=cleanOut(oneLineHome(m.parseError),200);
  out.permissions=sanePermissions(m.permissions);
  out.network=m.network===true;
  return out;}
function touchdownInner(dir){
  assertHomeDir(dir,"plugins");
  // A crashed atomic write leaves its temp behind; clean stale ones
  // (over an hour old — a fresh one may be a concurrent writer's).
  try{for(const n of listNamesCapped(dir,5000)){ if(!n.startsWith(".mf-tmp-"))continue;
    try{const st=lstatSync(join(dir,n));
      if(st.isFile()&&!st.isSymbolicLink()&&Date.now()-st.mtimeMs>3600_000)
        unlinkSync(join(dir,n));}catch{} }}catch{}
  for(const f of [...files,"metaforge-state.json","ui.json"])assertHomeFile(dir,f);
  const templates={
    "agent.md":"# Metaforge\n\nSingle file that grows into a harness. Local first.\n",
    "memories.md":"# Memories\n","user.md":"# User\n","rules.md":"# Rules\n\n- Local first.\n","worklog.md":"# Worklog\n"};
  for(const f of files){ const p=join(dir,f); if(!existsSync(p)) writeAtomic(p,templates[f]); }
  const state=join(dir,"metaforge-state.json");
  if(!existsSync(state)) writeAtomic(state,JSON.stringify({version:1,touchedDown:new Date().toISOString()},null,2));
  const ui=join(dir,"ui.json");
  if(!existsSync(ui)) writeAtomic(ui,JSON.stringify({theme:"dark",accent:"",layout:"command-center",chatTab:true},null,2));
  // The app itself lands in the folder (gate 1) — copy of the repo seed
  // beside this CLI. Never overwrite: the folder copy is the user's,
  // evolved UI and all. CLI copied away from the seed = say so, don't
  // claim a complete touch-down the gate would fail.
  const app=join(dir,"metaforge.html");
  let appNote="metaforge.html (existing copy kept)";
  if(isRegularFile(app)){}
  else if(existsSync(app)||isSymlink(app))
    appNote="metaforge.html NOT a single-link regular file (kept untouched — replace it with the real file; gate 1 will fail until then)";
  else{
    const seed=new URL("../metaforge.html",import.meta.url).pathname;
    if(isRegularFile(seed)&&!fileTooBig(seed,PANEL_MAX*2)){ writeAtomic(app,readFileSync(seed)); appNote="metaforge.html (copied from seed)"; }
    else appNote="metaforge.html MISSING (no seed beside CLI — place metaforge.html in the folder)";
  }
  console.log("touch-down complete:",dir,files.join(", "),"metaforge-state.json",appNote);
}
function touchdown(dir){return withHomeLock(dir,()=>touchdownInner(dir));}
function smoke(dir){
  // Smoke is the proof surface: PASS means a real regular file in the
  // folder — a directory/FIFO/symlink named agent.md is not a touch-down,
  // and state json must be an object, not any parseable scalar.
  let pass=0,total=0;
  for(const f of [...files,"metaforge-state.json"]){ total++; const ok=homeFileOk(dir,f); console.log(ok?"PASS":"FAIL",f); if(ok)pass++; }
  total++; try{const st=JSON.parse(readHome(dir,"metaforge-state.json"));
    if(!st||typeof st!=="object"||Array.isArray(st))throw 0;
    console.log("PASS state json");pass++;}catch{console.log("FAIL state json");}
  console.log(pass+"/"+total+" passed"); process.exit(pass===total?0:1);
}
async function classify(url){
  const m=String(url||"").match(/github\.com\/([^/]+)\/([^/\s]+)/); if(!m){console.error("GitHub URL needed");process.exit(1);}
  if(credInUrl(url)){console.error("classify refused: URL carries embedded credentials — use a plain https://github.com/owner/repo URL");process.exit(1);}
  const owner=m[1],repo=m[2].replace(/\.git$/,"");
  // Owner/repo go into an api.github.com path: a traversal-shaped segment
  // must be refused, not encoded into a different endpoint.
  if(!/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(owner)||!/^[A-Za-z0-9._-]+$/.test(repo)||repo.includes("..")){
    console.error("classify refused: invalid owner/repo");process.exit(1);}
  const r=await fetchBounded(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/HEAD?recursive=1`,{headers:{"user-agent":"metaforge/2"}},15000,5_000_000);
  if(!r.ok){console.error("classify failed: GitHub HTTP "+r.status);process.exit(1);}
  let parsed; try{parsed=JSON.parse(r.text);}catch{console.error("classify failed: GitHub response not JSON");process.exit(1);}
  const tree=(Array.isArray(parsed.tree)?parsed.tree:[]).map(x=>typeof x?.path==="string"?x.path:"").filter(Boolean);
  const has=p=>tree.some(x=>x.toLowerCase().includes(p));
  let verdict="unclear";
  if(has("metaforge.json"))verdict="backend-plugin";
  else if(has("skill.md"))verdict="skill";
  else if(has("dockerfile")||has("docker-compose")||has(".service"))verdict="separate-install";
  console.log(JSON.stringify({url:`https://github.com/${owner}/${repo}`,verdict,files:tree.length},null,2));
}
function memory(dir,query){
  if(!String(query||"").trim())throw new Error("usage: memory <dir> <query>");
  const q=(query||"").toLowerCase(); let hits=0,shown=0;
  for(const f of files){ const text=readHome(dir,f); if(!text)continue;
    text.split("\n").forEach((line,i)=>{ if(q&&line.toLowerCase().includes(q)){hits++;
      if(shown<50){console.log(`[${f} · line ${i+1}] ${cleanOut(line)}`);shown++;}} }); }
  if(!hits)console.log("No cited memory matches that. Nothing invented.");
  else if(hits>shown)console.log(`…and ${hits-shown} more matches (narrow the query)`);
}
// Dispatch trust: unknown/missing commands and subcommands fail
// nonzero — usage printed with exit 0 reads as success to any wrapper
// or script driving the CLI. --help is the only usage-with-0 path,
// and a successful command never trails a usage line.
const USAGE="usage: metaforge <touchdown|smoke|classify|memory|config|chat|watch|brief|remind|plugin|gitea|improve|serve|serve2|adopt|gate> [dir] ...";
const ALL_CMDS=["touchdown","smoke","classify","memory","config","chat","watch","brief","remind","plugin","gitea","improve","serve","serve2","adopt","gate"];
if(cmd==="--help"||cmd==="-h"||cmd==="help"){console.log(USAGE);process.exit(0);}
if(!ALL_CMDS.includes(cmd)){console.error(USAGE);process.exit(2);}
function validPort(v){const port=v===undefined?8765:Number(v);
  if(!Number.isInteger(port)||port<1||port>65535)throw new Error("usage: port must be an integer 1-65535");
  return port;}
try{
if(cmd==="touchdown")touchdown(home);
else if(cmd==="smoke")smoke(home);
else if(cmd==="classify")await classify(args[0]);
else if(cmd==="memory")memory(home,args.slice(1).join(" "));
}catch(e){console.error("ERROR:",cleanOut(e.message,1000));process.exit(1);}
// serve: bridge local file to any browser (incl. restricted panels) over http, touch-down via API
import { createServer } from "http";
// Loopback bind is not a trust boundary: any website can simple-POST to
// 127.0.0.1, and DNS rebinding makes an attacker origin same-origin.
// Refuse non-loopback Host (rebinding), non-loopback Origin, and
// Sec-Fetch-Site: cross-site on every route of both servers.
function localTrust(req){
  const host=String(req.headers.host||"").replace(/:\d+$/,"").replace(/^\[|\]$/g,"").toLowerCase();
  if(!["127.0.0.1","localhost","::1"].includes(host))return false;
  const origin=req.headers.origin;
  if(origin){ try{ const h=new URL(origin).hostname.toLowerCase();
    if(!["127.0.0.1","localhost","::1"].includes(h))return false; }catch{return false;} }
  if(String(req.headers["sec-fetch-site"]||"").toLowerCase()==="cross-site")return false;
  return true;
}
// Response-header trust: private home data (/api/files, /api/brief) and
// plugin panels ride a loopback origin — nosniff so HTML-shaped home
// content is never sniffed into a same-origin scriptable document,
// no-store so it never lands in a browser/proxy cache, no-referrer so
// the loopback URL never leaks outbound. Non-app bodies also get a
// sandbox CSP; the app itself gets none (its inline scripts/models are
// the product), and the panel keeps its opaque-origin sandbox.
function secHeaders(type,extra={}){
  const h={"x-content-type-options":"nosniff","cache-control":"no-store",
    "referrer-policy":"no-referrer",...extra};
  if(type!=="text/html"&&!h["content-security-policy"])
    h["content-security-policy"]="default-src 'none'; sandbox";
  return h;}
// Request trust: the state-changing routes (/api/chat, POST /v1/*)
// require a JSON content-type — text/plain/form/multipart is the
// simple-request shape any website can POST to 127.0.0.1 with no
// preflight. And request receipt is time-bounded: slow headers and
// slow-drip bodies are cut off instead of holding a connection (and
// a slot) forever; both servers cap connections too.
function isJsonReq(req){
  return String(req.headers["content-type"]||"").split(";")[0].trim().toLowerCase()==="application/json";
}
function hardenServer(srv){
  srv.headersTimeout=10_000; srv.requestTimeout=30_000;
  srv.keepAliveTimeout=5_000; srv.maxConnections=128;
  // headersTimeout alone does not cut a partial-header drip on this
  // Node, so enforce it on the socket: 10s to finish headers, cleared
  // while a request runs (body idle + upstream waits have own bounds),
  // re-armed for the next keep-alive request.
  const arm=sock=>sock.setTimeout(10_000,()=>sock.destroy());
  srv.on("connection",arm);
  srv.on("request",(req,res)=>{ req.socket.setTimeout(0);
    res.on("finish",()=>{ if(!req.socket.destroyed)arm(req.socket); }); });
  srv.on("clientError",(e,sock)=>{ try{sock.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");}catch{} });
  return srv;
}
async function readBody(req,limit=1_000_000){
  return await new Promise((resolve,reject)=>{
    let b="",n=0,done=false,timer=null;
    const fail=e=>{ if(done)return; done=true; clearTimeout(timer);
      try{req.pause();}catch{} reject(e); }; // handler still sends 408/413
    const arm=()=>{ clearTimeout(timer); timer=setTimeout(()=>{
      const e=new Error("request body stalled — refused"); e.status=408; fail(e); },10_000);
      if(timer.unref)timer.unref(); };
    req.setEncoding("utf8"); arm();
    req.on("data",ch=>{ arm(); n+=Buffer.byteLength(ch);
      if(n>limit){ const e=new Error("body too large"); e.status=413; return fail(e); } b+=ch; });
    req.on("end",()=>{ if(done)return; done=true; clearTimeout(timer); resolve(b); });
    req.on("error",fail);
    req.on("aborted",()=>{ const e=new Error("request aborted"); e.status=400; fail(e); });
  });
}
if (cmd === "serve") {
  const dir = home; let port; try{port=validPort(args[1]);}catch(e){console.error("ERROR:",cleanOut(e.message,1000));process.exit(1);}
  touchdown(dir);
  hardenServer(createServer((req, res) => {
    if(!localTrust(req)){ res.writeHead(403,{"content-type":"text/plain",...secHeaders("text/plain")}); return res.end("forbidden: local only"); }
    // Route trust (both servers): loopback is not a method boundary.
    // Read routes are GET-only, unknown /api/* is a JSON 404 (never the
    // app HTML with 200), the app fallback is GET-only, and the app is
    // size-capped here exactly as in serve2.
    const path=String(req.url||"").split("?")[0];
    const sendJson=(code,obj,extra={})=>{res.writeHead(code,{"content-type":"application/json",...secHeaders("application/json",extra)});res.end(JSON.stringify(obj));};
    if(path.startsWith("/api/")&&!["/api/smoke","/api/files"].includes(path))
      return sendJson(404,{error:"unknown route: "+path});
    if(req.method!=="GET")
      return sendJson(405,{error:"method not allowed: "+req.method+" "+path},{allow:"GET"});
    if (path === "/api/smoke") { res.writeHead(200,{"content-type":"application/json",...secHeaders("application/json")});
      const ok = [...files,"metaforge-state.json"].every(f=>homeFileOk(dir,f));
      return res.end(JSON.stringify({ok, dir})); }
    if (path === "/api/files") { const big=files.find(f=>fileTooBig(join(dir,f),HOME_MAX));
      if(big)return sendJson(413,{error:big+" too large (>"+HOME_MAX+" bytes) — refused"});
      res.writeHead(200,{"content-type":"application/json",...secHeaders("application/json")});
      return res.end(JSON.stringify(Object.fromEntries(files.map(f=>[f, readHome(dir,f)])))); }
    if(fileTooBig(join(dir,"metaforge.html"),PANEL_MAX*2)){ res.writeHead(413,{"content-type":"text/plain",...secHeaders("text/plain")}); return res.end("metaforge.html too large — refused"); }
    const html = homeFileOk(dir,"metaforge.html") ? readFileSync(join(dir,"metaforge.html")) : "<h1>Metaforge home</h1><p>Place metaforge.html here, or use touchdown/smoke/memory via CLI.</p>";
    res.writeHead(200,{"content-type":"text/html",...secHeaders("text/html")}); res.end(html);
  })).listen(port, "127.0.0.1", () => console.log("Metaforge serving", dir, "at http://127.0.0.1:"+port,"(loopback only)"));
}
// Universal local-model bridge: serve proxies /v1/* to user's local model server,
// so browser (file:// or https) talks same-origin, no CORS wall. Works Ollama,
// LM Studio, llama.cpp, Swift/inferzero — anything OpenAI-compatible.
// --- Harness runtime (Phase 2-6): router, watcher, brief, reminders, plugins, gitea, gated improvement ---
import { watch as fsWatch, statSync, opendirSync } from "fs";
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
    const parsed=JSON.parse(readHome(dir,"metaforge.json"));
    // Config trust: metaforge.json is writable by proposer/plugin-adjacent
    // paths, so shapes are sanitized, not trusted — a string where a list
    // belongs degrades to the default instead of crashing brief/plugin
    // or corrupting plugins.enabled on the next save.
    const obj=v=>(v&&typeof v==="object"&&!Array.isArray(v))?v:{};
    const str=v=>typeof v==="string"?v:"";
    const strList=v=>Array.isArray(v)?v.filter(x=>typeof x==="string"):null;
    const capStr=(v,n)=>typeof v==="string"?cleanOut(oneLineHome(v),n):"";
    // Cred-config trust: a credential embedded in a baseUrl/gitea url is
    // stripped at load — config print, init re-save, gate detail, gitea
    // check and fetch errors all echoed it, and fetch refuses such URLs
    // anyway. Keys belong in the named env var, never in the URL.
    const ep=v=>{const o=obj(v);return {name:capStr(o.name,100),baseUrl:stripCredUrl(capStr(o.baseUrl,500)),model:capStr(o.model,200),apiKeyEnv:capStr(o.apiKeyEnv,100)};};
    const user=obj(parsed);
    // Only known sections survive: unknown top-level keys are dropped,
    // not carried into every config print/save.
    const merged={...def};
    // Existing homes keep their router order; new default providers are
    // appended by name so an old config gains the fallback chain too.
    const userCloud=(Array.isArray(user.router?.cloud)?user.router.cloud:[]).slice(0,20).map(ep).filter(x=>x.name||x.baseUrl);
    const localIn=obj(user.router?.local), local={...def.router.local};
    for(const [k,n] of [["baseUrl",500],["model",200],["apiKeyEnv",100]])
      if(typeof localIn[k]==="string")local[k]=k==="baseUrl"?stripCredUrl(capStr(localIn[k],n)):capStr(localIn[k],n);
    merged.router={local,
      cloud:[...userCloud,...DEFAULT_CLOUD.filter(d=>!userCloud.some(u=>u.name===d.name))]};
    const brief=obj(user.brief);
    merged.brief={sections:(strList(brief.sections)??def.brief.sections).slice(0,20).map(t=>capStr(t,50)),
      topics:(strList(brief.topics)??[]).slice(0,200).map(t=>capStr(t,200))};
    const gitea=obj(user.gitea);
    merged.gitea={url:stripCredUrl(capStr(gitea.url,500))||def.gitea.url,tokenEnv:capStr(gitea.tokenEnv,100)||def.gitea.tokenEnv,repo:capStr(gitea.repo,200)};
    merged.plugins={enabled:(strList(obj(user.plugins).enabled)??[]).slice(0,500).map(t=>capStr(t,200))};
    const budget=Number(obj(user.improve).maxAdmittedPerDay);
    // Budget trust: metaforge.json is proposer/plugin-adjacent writable,
    // so the recursion budget it names is clamped — an unbounded value
    // would let a tampered config admit unlimited self-improvements.
    merged.improve={maxAdmittedPerDay:Number.isFinite(budget)&&budget>=0?Math.min(10,Math.floor(budget)):3};
    return merged;
  }catch{return def;}
}
function saveCfg(dir,c){assertHomeNotOversize(dir,"metaforge.json");writeHome(dir,"metaforge.json",JSON.stringify(c,null,2));}
// Egress trust: metaforge.json pairs any apiKeyEnv with any baseUrl, so a
// tampered config would send a provider key to an attacker host. The
// credential decides the destination: known provider keys are pinned to
// their provider host over https; any keyed or cloud endpoint must be
// https-or-loopback (a keyless local LAN model server stays allowed).
// Redirects are never followed with a key or a prompt attached.
const KEY_HOSTS={GROQ_API_KEY:"api.groq.com",OPENROUTER_API_KEY:"openrouter.ai",
  GEMINI_API_KEY:"generativelanguage.googleapis.com",OPENAI_API_KEY:"api.openai.com",
  ANTHROPIC_API_KEY:"api.anthropic.com"};
function isLoopbackHost(h){h=String(h||"").toLowerCase().replace(/^\[|\]$/g,"");
  return h==="localhost"||h==="::1"||/^127\.\d+\.\d+\.\d+$/.test(h);}
function checkEgress(ep,isLocal,credName){
  // The env var NAME is config-controlled too: without this, a tampered
  // config names GITHUB_TOKEN/AWS_SECRET_ACCESS_KEY as apiKeyEnv and the
  // router mails that secret to the paired host. Model keys are *_API_KEY;
  // the gitea credential must be a *GITEA_TOKEN name.
  const credOk=credName==="gitea"?/(^|_)GITEA_TOKEN$/: /_API_KEY$/;
  if(ep.apiKeyEnv&&!credOk.test(ep.apiKeyEnv))
    throw new Error("refused: credential env "+ep.apiKeyEnv+" is not a "+(credName==="gitea"?"*GITEA_TOKEN":"*_API_KEY")+" name — arbitrary env vars are never sent as credentials");
  let u; try{u=new URL(ep.baseUrl);}catch{throw new Error("refused: invalid baseUrl "+stripCredUrl(ep.baseUrl));}
  if(!["https:","http:"].includes(u.protocol))throw new Error("refused: baseUrl must be http(s), got "+u.protocol);
  const pinned=KEY_HOSTS[ep.apiKeyEnv||""];
  if(pinned&&(u.protocol!=="https:"||u.hostname.toLowerCase()!==pinned))
    throw new Error("refused: "+(ep.name||ep.apiKeyEnv)+" key ("+ep.apiKeyEnv+") is pinned to https://"+pinned+", not "+u.origin);
  if((ep.apiKeyEnv||!isLocal)&&u.protocol!=="https:"&&!isLoopbackHost(u.hostname))
    throw new Error("refused: "+(ep.name||"endpoint")+" must use https (or loopback), not plaintext "+u.origin);
  return u;
}
function sane(t){if(!t)return "";t=String(t).trim();if(/[\u4e00-\u9fff\u0400-\u04ff\u0600-\u06ff\ufffd]/.test(t))return "";const bad=(t.match(/[^a-zA-Z0-9 .,!?"'()\-\:\/\n]/g)||[]).length;return bad>t.length*0.12?"":t;}
async function resolveModel(ep,headers,timeoutMs){
  if(ep.model)return ep.model;
  const r=await fetchBounded(ep.baseUrl.replace(/\/$/,"")+"/models",{headers},timeoutMs);
  if(!r.ok)throw new Error("model list HTTP "+r.status);
  const ids=(JSON.parse(r.text)?.data||[]).map(x=>x.id).filter(Boolean)
    .filter(id=>!/embed|whisper|tts|image|audio|moderation/i.test(id));
  const pick=ids.find(id=>/:free$/.test(id))||ids[0];
  if(!pick)throw new Error("provider offered no chat model");
  return pick;
}
async function tryEndpoint(ep,messages,timeoutMs=15000,isLocal=false){
  // Egress-name trust: cloud entry names are config-controlled, so the
  // local-slot plaintext allowance comes from slot position (routeChat
  // passes it for router.local only), never from an entry naming
  // itself "local" — that name would mail the prompt over plaintext
  // http to any host a tampered config pairs with it.
  checkEgress(ep,isLocal);
  if(ep.apiKeyEnv&&!process.env[ep.apiKeyEnv])throw new Error("skipped: set "+ep.apiKeyEnv+" to enable");
  const url=ep.baseUrl.replace(/\/$/,"")+( /\/chat\/completions$/.test(ep.baseUrl)?"":"/chat/completions");
  const headers={"content-type":"application/json","user-agent":"metaforge/2"};
  const key=ep.apiKeyEnv?process.env[ep.apiKeyEnv]:""; if(key)headers.authorization="Bearer "+key;
  const model=await resolveModel(ep,headers,timeoutMs);
  const r=await fetchBounded(url,{method:"POST",headers,body:JSON.stringify({model,messages,max_tokens:256})},timeoutMs);
  if(!r.ok)throw new Error("HTTP "+r.status+" "+cleanOut(r.text,200));
  const d=JSON.parse(r.text);
  // Reply trust: endpoint output is untrusted — strip control/escape
  // sequences BEFORE the gibberish check (an OSC-laden legit reply was
  // rejected by sane()'s bad-char ratio in CLI yet passed via /api/chat
  // at a different length, and raw ESC reached the JSON), and cap the
  // reply: max_tokens=256 is requested, but a hostile/broken endpoint
  // can ignore it up to the 1MB fetch bound and flood terminal/browser.
  const raw=typeof d?.choices?.[0]?.message?.content==="string"?d.choices[0].message.content:"";
  const t=sane(cleanOut(raw,8000));
  if(!t)throw new Error("empty/gibberish reply");
  return t;
}
// Chat trust: /api/chat and CLI chat input is caller-controlled, so
// what reaches a router endpoint (local model or keyed cloud) is
// validated first — role allowlist, count/size caps, string content,
// extra fields (tool_calls, name, ...) stripped. Malformed or flooded
// input is refused before any endpoint is hit, never forwarded as-is.
function saneMessages(messages){
  const bad=m=>{const e=new Error("refused chat input: "+m);e.status=400;throw e;};
  if(!Array.isArray(messages)||!messages.length)bad("messages must be a non-empty array");
  if(messages.length>50)bad("too many messages ("+messages.length+" > 50)");
  let total=0,hasUser=false;
  const out=messages.map(m=>{
    if(!m||typeof m!=="object"||Array.isArray(m))bad("each message must be an object");
    if(!["system","user","assistant"].includes(m.role))bad("role must be system|user|assistant");
    if(typeof m.content!=="string")bad("message content must be a string");
    if(m.content.length>16000)bad("message content too large (>16000 chars)");
    total+=m.content.length;
    if(m.role==="user"&&m.content.trim())hasUser=true;
    return {role:m.role,content:m.content};
  });
  if(total>64000)bad("messages too large in total (>64000 chars)");
  if(!hasUser)bad("at least one non-empty user message is required");
  return out;
}
async function routeChat(dir,messages){
  messages=saneMessages(messages);
  const c=loadCfg(dir); const chain=[];
  if(c.router?.local?.baseUrl)chain.push({ep:{name:"local",...c.router.local},isLocal:true});
  for(const x of (c.router?.cloud||[]))chain.push({ep:x,isLocal:false});
  const errs=[];
  for(const {ep,isLocal} of chain){ try{const t=await tryEndpoint(ep,messages,15000,isLocal); return {reply:t,via:ep.name||ep.baseUrl};}catch(e){errs.push(cleanOut(ep.name||ep.baseUrl,100)+": "+cleanOut(e.message,200));} }
  throw new Error(cleanOut("all router endpoints failed: "+errs.slice(0,10).join("; ")
    +(errs.length>10?"; \u2026and "+(errs.length-10)+" more":""),2000));
}
function briefInner(dir,quiet){
  const c=loadCfg(dir); const read=f=>readHome(dir,f);
  const rems=loadReminders(dir).filter(r=>!r.fired);
  const lines=["# Brief — "+new Date().toISOString().slice(0,10),""];
  for(const s of [...new Set((c.brief?.sections||["focus"]).filter(x=>["focus","reminders","worklog","topics"].includes(x)))]){
    if(s==="focus"){lines.push("## Focus"); const u=read("user.md").split("\n").filter(l=>/^- /.test(l)).slice(0,10).map(l=>cleanOut(l)); lines.push(...(u.length?u:["- (no wants recorded in user.md)"]));}
    if(s==="reminders"){lines.push("## Reminders"); const soon=[...rems].sort((a,b)=>a.at<b.at?-1:1).slice(0,50);
      lines.push(...(soon.length?soon.map(r=>"- "+cleanOut(oneLineHome(r.at),40)+" "+cleanOut(oneLineHome(r.text))):["- none pending"]));
      if(rems.length>soon.length)lines.push("- …and "+(rems.length-soon.length)+" more pending");}
    if(s==="worklog"){lines.push("## Recent work"); lines.push(...read("worklog.md").split("\n").filter(l=>l.trim()).slice(-8).map(l=>cleanOut(l)));}
    if(s==="topics"){lines.push("## Topics"); const topics=c.brief.topics||[]; lines.push(...topics.slice(0,50).map(t=>"- "+cleanOut(oneLineHome(t))));
      if(topics.length>50)lines.push("- …and "+(topics.length-50)+" more topics");
      if(!topics.length)lines.push("- (none configured — set brief.topics in metaforge.json)");}
    lines.push("");
  }
  const out=lines.join("\n"); writeHome(dir,"brief.md",out); if(!quiet)console.log(out); return out;
}
function brief(dir,quiet){return withHomeLock(dir,()=>briefInner(dir,quiet));}
function remPath(dir){return join(dir,"reminders.json");}
// Escape trust (Dec 19): reminder text was the missed output surface —
// oneLineHome strips newlines only, so OSC/ANSI in reminders.json reached
// brief/brief.md, the scheduler console, and worklog raw; error messages
// likewise reflected escape-laden names. Text is cleanOut-sanitized at
// load and at add, and every ERROR/HTTP error body is cleaned centrally.
// Reminder trust: reminders.json is proposer/plugin-adjacent writable, so
// entries are sanitized, not trusted — fired:"false" must not suppress a
// due reminder, newline text must not forge console/worklog lines, and a
// malformed or flooded file must not crash or bloat brief/list/run.
function loadReminders(dir){try{const d=JSON.parse(readHome(dir,"reminders.json"));
  if(!Array.isArray(d))return[];
  const out=[],seen=new Set();
  for(const x of d.slice(0,1000)){
    if(!x||typeof x!=="object"||Array.isArray(x))continue;
    const at=typeof x.at==="string"?new Date(x.at):new Date(NaN);
    const text=typeof x.text==="string"?cleanOut(oneLineHome(x.text),500).slice(0,500):"";
    if(isNaN(at)||!text)continue;
    const id=typeof x.id==="string"&&/^[A-Za-z0-9_-]{1,64}$/.test(x.id)?x.id:"r"+out.length;
    if(seen.has(id))continue; seen.add(id);
    out.push({id,at:at.toISOString(),text,fired:x.fired===true});
  }
  return out;}catch{return[];}}
function saveReminders(dir,r){assertHomeNotOversize(dir,"reminders.json");writeHome(dir,"reminders.json",JSON.stringify(r,null,2));}
function parseWhen(s){
  const m=String(s||"").match(/^in\s+(\d+)(s|m|h|d)$/i);
  const max=Date.now()+10*365*864e5;
  if(m){const t=Date.now()+Number(m[1])*({s:1e3,m:6e4,h:36e5,d:864e5}[m[2].toLowerCase()]);
    if(!Number.isFinite(t)||t>max)throw new Error("when is too far out (max ~10 years)");
    return new Date(t).toISOString();}
  const d=new Date(s); if(!isNaN(d)&&d.getTime()<=max)return d.toISOString();
  throw new Error("when must be 'in 5s|10m|2h|1d' or ISO date within ~10 years");
}
function pluginList(dir){
  // One enable authority: adopted repos answer to plugins.lock (SHA-pinned,
  // classified at adopt time); local plugins/ folders answer to config, and
  // only a manifest-declared backend-plugin may be enabled at all. A name in
  // neither place is a ghost and can never be enabled.
  const c=loadCfg(dir); const out=[]; const seen=new Set();
  for(const e of loadLock(dir)){
    const p=join(dir,"repos",e.name);
    const repoOk=homeDirOk(dir,"repos",e.name);
    seen.add(e.name);
    out.push({name:e.name,source:"adopted",verdict:e.verdict,sha:e.sha,enabled:!!e.enabled,
      panel:repoOk&&isRegularFile(join(p,"panel.html")),permissions:sanePermissions(e.manifest?.permissions),network:e.manifest?.network===true});
  }
  const base=join(dir,"plugins"); let names=[];
  if(homeDirOk(dir,"plugins"))names=listNamesCapped(base,2000);
  for(const n of names.sort().slice(0,500)){ if(seen.has(n))continue; const p=join(base,n); try{if(isSymlink(p)||!statSync(p).isDirectory())continue;}catch{continue;}
    let manifest=null,manifestOversize=false;
    try{const mp=join(p,"metaforge.json");
      if(isRegularFile(mp)){
        if(fileTooBig(mp,MANIFEST_MAX))manifestOversize=true;
        else manifest=JSON.parse(readFileSync(mp,"utf8"));}}catch{}
    const files=listNamesCapped(p,2000);
    if(!files.includes("SKILL.md")&&isRegularFile(join(p,"SKILL.md")))files.push("SKILL.md");
    let verdict="unclear";
    if(manifestOversize)verdict="unclear";
    else if(manifest)verdict=["backend-plugin","skill","separate-install"].includes(manifest.type)?manifest.type:(manifest.type?"unclear":"backend-plugin");
    else if(files.includes("SKILL.md"))verdict="skill";
    else if(files.some(f=>/dockerfile|docker-compose|\.service/i.test(f)))verdict="separate-install";
    out.push({name:n,source:"local",verdict,enabled:verdict==="backend-plugin"&&(c.plugins?.enabled||[]).includes(n),panel:isRegularFile(join(p,"panel.html")),permissions:sanePermissions(manifest?.permissions),network:manifest?.network===true});
  }
  return out;
}
function setPluginEnabledInner(dir,name,on){
  const p=pluginList(dir).find(x=>x.name===name);
  if(!p)throw new Error("not a plugin: "+name+" (plugin "+dir+" list) — adopt it or place it in plugins/ with a metaforge.json manifest first");
  if(on&&p.verdict==="unclear")throw new Error("refusing to enable "+name+": classified unclear (missing or unparseable manifest) — classification comes before enable, fix the manifest and re-adopt");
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
function setPluginEnabled(dir,name,on){return withHomeLock(dir,()=>setPluginEnabledInner(dir,name,on));}
async function gitea(dir,sub){
  if(!["check","list","push-state"].includes(sub))throw new Error("usage: gitea <dir> <check|list|push-state>");
  const c=loadCfg(dir); const base=(c.gitea?.url||"http://localhost:3000").replace(/\/$/,"");
  const token=c.gitea?.tokenEnv?process.env[c.gitea.tokenEnv]:"";
  checkEgress({name:"gitea",baseUrl:base,apiKeyEnv:token?c.gitea.tokenEnv:""},!token,"gitea");
  const headers=token?{authorization:"token "+token}:{};
  if(sub==="check"){const r=await fetchBounded(base+"/api/v1/version",{headers}); console.log("gitea",base,r.status,cleanOut(r.text,500)); if(!r.ok)process.exit(1);}
  else if(sub==="list"){const r=await fetchBounded(base+"/api/v1/repos/search?limit=20",{headers}); if(!r.ok)throw new Error("gitea list HTTP "+r.status); let d; try{d=JSON.parse(r.text);}catch{throw new Error("gitea list: response not JSON");}
    const rows=Array.isArray(d?.data)?d.data:(Array.isArray(d)?d:[]);
    console.log(JSON.stringify(rows.slice(0,100).map(x=>cleanOut(oneLineHome(x?.full_name||x?.name||""),200)).filter(Boolean),null,2));}
  else if(sub==="push-state"){
    if(!c.gitea?.repo)throw new Error("set gitea.repo owner/name in metaforge.json");
    if(!token)throw new Error("set token env "+c.gitea.tokenEnv);
    if(fileTooBig(join(dir,"metaforge-state.json"),CANDIDATE_MAX))throw new Error("metaforge-state.json too large to push (>"+CANDIDATE_MAX+" bytes)");
    const content=Buffer.from(readFileSync(assertHomeFile(dir,"metaforge-state.json"))).toString("base64");
    const [owner,repo]=c.gitea.repo.split("/");
    if(!/^[A-Za-z0-9._-]+$/.test(owner||"")||!/^[A-Za-z0-9._-]+$/.test(repo||"")||owner.includes("..")||repo.includes(".."))throw new Error("set gitea.repo owner/name in metaforge.json");
    const get=await fetchBounded(`${base}/api/v1/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/metaforge-state.json`,{headers});
    const sha=get.ok?JSON.parse(get.text).sha:undefined;
    const r=await fetchBounded(`${base}/api/v1/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/metaforge-state.json`,{method:sha?"PUT":"POST",headers:{...headers,"content-type":"application/json"},body:JSON.stringify({content,message:"metaforge state push",sha})});
    console.log("push-state",r.status); if(!r.ok){console.log(cleanOut(r.text,500));process.exit(1);}
  }
}
// Proposals trust: proposals.json is proposer-writable and its records
// drive the gate (approve writes roadmap/targets, list/gate print them),
// so entries are sanitized, not trusted — malformed or flooded records
// must not crash gate/improve or dump unbounded/escape-laden output,
// duplicate ids collapse first-wins, unknown statuses and non-allowlist
// targets drop, and title/reason are one clean bounded line everywhere.
function loadProposals(dir){try{const d=JSON.parse(readHome(dir,"proposals.json"));
  if(!Array.isArray(d))return[];
  const targets=[...files,"roadmap.md","brief.md"],seen=new Set(),out=[];
  for(const x of d.slice(0,1000)){
    if(!x||typeof x!=="object"||Array.isArray(x))continue;
    if(typeof x.id!=="string"||!/^[A-Za-z0-9_-]{1,64}$/.test(x.id)||seen.has(x.id))continue;
    if(!["proposed","approved","denied","rolled-back"].includes(x.status))continue;
    const title=typeof x.title==="string"?cleanOut(oneLineHome(x.title)): "";
    if(!title)continue;
    const rec={id:x.id,title,
      reason:typeof x.reason==="string"?cleanOut(oneLineHome(x.reason)):"",
      status:x.status};
    if(x.target!==undefined&&x.target!==null){
      if(!targets.includes(x.target))continue;
      if(!/^[0-9a-f]{64}$/.test(x.candidateHash||"")||!/^[0-9a-f]{64}$/.test(x.baseHash||""))continue;
      rec.target=x.target; rec.candidateHash=x.candidateHash; rec.baseHash=x.baseHash;
      if(typeof x.backup==="string"&&x.backup.length<=200)rec.backup=x.backup;
    }
    for(const k of ["proposedAt","admittedAt"])
      if(typeof x[k]==="string"&&x[k].length<=40)rec[k]=x[k];
    seen.add(x.id); out.push(rec);
  }
  return out;}catch{return[];}}
function saveProposals(dir,list){assertHomeNotOversize(dir,"proposals.json");writeHome(dir,"proposals.json",JSON.stringify(list,null,2));}
function proposalsInner(dir){
  const list=loadProposals(dir); // admission records are never overwritten
  const add=(title,reason)=>{if(!list.some(x=>x.title===title&&x.status==="proposed"))list.push({id:"p"+Date.now().toString(36)+randId()+list.length,title,reason,status:"proposed"});};
  for(const f of [...files,"metaforge-state.json"].filter(f=>!existsSync(join(dir,f))))add("Restore missing "+f,"smoke failure: "+f+" missing");
  if(!existsSync(cfgPath(dir)))add("Initialize metaforge.json router/brief/gitea config","no harness config");
  if(!pluginList(dir).some(p=>p.enabled))add("Enable a reviewed plugin","no plugins enabled");
  if(!loadCfg(dir).brief?.topics?.length)add("Configure brief topics","brief.topics empty — brief has no user-chosen contents");
  saveProposals(dir,list); return list;
}
function proposals(dir){return withHomeLock(dir,()=>proposalsInner(dir));}
// --- Phase 6 gated self-improvement (#262): proposer != gate, deny-first ---
// Candidate is stored + hash-pinned; nothing applies until approve re-verifies
// the hash and a smoke check. Prior version kept by hash; rollback restores it.
// Gate files (proposals.json, improvements/, metaforge.json) are never targets.
const improveTargets=[...files,"roadmap.md","brief.md"];
// proposals.json is proposer-writable: the gate revalidates every field it
// acts on (target allowlist, id shape, exact backup path) and refuses
// symlinks, so a tampered record cannot write outside the home.
function assertRegular(path,label){ let st; try{st=lstatSync(path);}catch{return;}
  if(st.isSymbolicLink()||!st.isFile()||isHardlinked(st))throw new Error(label+" is not a single-link regular file (symlink/hardlink refused): "+path); }
function assertImproveTarget(dir,target){
  if(!improveTargets.includes(target))throw new Error("deny-first: target not improvable: "+target+" (allowed: "+improveTargets.join(", ")+")");
  assertRegular(join(dir,target),"improve target"); }
const sha256=b=>createHash("sha256").update(b).digest("hex");
// Log trust: improvements/log.jsonl is proposer-adjacent writable and
// append-only, so it gets the home size bound too — a giant log must
// not be slurped whole by the budget count or gate 6, must not zero
// the admission budget, and is never appended to past the cap (rotate
// or shrink it by hand). Preflighted before any proposal mutation, so
// a refusal leaves proposals and targets untouched.
function assertLogBounded(dir){
  if(fileTooBig(join(dir,"improvements","log.jsonl"),HOME_MAX))
    throw new Error("refused: improvements/log.jsonl is over "+HOME_MAX+" bytes — not read or appended; rotate or shrink it by hand first");}
// Log-preflight trust: every decide branch mutates state (status,
// roadmap, target) before improveLog appends, so a symlinked/oversize
// log or linked improvements/ folder must refuse BEFORE any mutation —
// otherwise approve/deny/rollback half-applies and can never retry.
function assertLogWritable(dir){
  if(existsSync(join(dir,"improvements"))&&!homeDirOk(dir,"improvements"))
    throw new Error("refused: improvements is a symlink or not a real folder in the home — replace the link with the real folder");
  assertRegular(join(dir,"improvements","log.jsonl"),"improve log");
  assertLogBounded(dir);}
function improveLog(dir,ev){assertHomeDir(dir,"improvements");
  assertRegular(join(dir,"improvements","log.jsonl"),"improve log");
  assertLogBounded(dir);
  appendDurable(join(dir,"improvements","log.jsonl"),JSON.stringify({at:new Date().toISOString(),...ev})+"\n");}
function admittedToday(dir){assertLogBounded(dir);
  if(!homeDirOk(dir,"improvements")||!homeFileOk(dir,join("improvements","log.jsonl")))return 0;
  // Per-line parse: one malformed log line must not zero the count and
  // bypass the daily admission budget.
  try{const today=new Date().toISOString().slice(0,10); let n=0;
    for(const l of readBoundedText(join(dir,"improvements","log.jsonl"),HOME_MAX).split("\n")){
      if(!l.trim())continue; let e; try{e=JSON.parse(l);}catch{continue;}
      if(e&&e.event==="admitted"&&typeof e.at==="string"&&e.at.slice(0,10)===today)n++;}
    return n;}catch{return 0;}}
function improveProposeFileInner(dir,target,candidatePath,reason){
  assertLogWritable(dir);
  assertImproveTarget(dir,target);
  if(!candidatePath)throw new Error("usage: improve <dir> propose-file <target> <candidatePath> [reason]");
  assertRegular(candidatePath,"candidate");
  if(fileTooBig(candidatePath,CANDIDATE_MAX))throw new Error("candidate too large (>"+CANDIDATE_MAX+" bytes) — denied");
  if(fileTooBig(join(dir,target),CANDIDATE_MAX))throw new Error(target+" too large to improve safely (>"+CANDIDATE_MAX+" bytes) — denied");
  const cand=readFileSync(candidatePath);
  if(!cand.length)throw new Error("candidate empty — denied");
  const base=existsSync(join(dir,target))?readFileSync(join(dir,target)):Buffer.alloc(0);
  const id="i"+Date.now().toString(36)+randId();
  assertHomeDir(dir,"improvements","candidates");
  assertRegular(join(dir,"improvements","log.jsonl"),"improve log");
  writeAtomic(join(dir,"improvements","candidates",id+".candidate"),cand);
  const rec={id,title:"Improve "+target,reason:cleanOut(oneLineHome(reason||"candidate proposed")),status:"proposed",target,
    candidateHash:sha256(cand),baseHash:sha256(base),proposedAt:new Date().toISOString()};
  const list=loadProposals(dir); list.push(rec); saveProposals(dir,list);
  improveLog(dir,{event:"proposed",id,target,candidateHash:rec.candidateHash,baseHash:rec.baseHash});
  console.log(JSON.stringify(rec,null,2)); return rec;
}
function improveDecideInner(dir,id,decision){
  assertLogWritable(dir);
  const list=loadProposals(dir); const p=list.find(x=>x.id===id);
  if(!p)throw new Error("no proposal "+id);
  if(decision==="deny"){ if(p.status!=="proposed")throw new Error(id+" is "+p.status+", not proposed");
    p.status="denied"; saveProposals(dir,list); improveLog(dir,{event:"denied",id,target:p.target||null});
    console.log("denied (target untouched):",id,p.title); return; }
  if(decision==="rollback"){ if(p.status!=="approved"||!p.target||!p.backup)throw new Error(id+" has no admitted backup to roll back");
    assertImproveTarget(dir,p.target);
    const expectedBackup="improvements/versions/"+p.target+"."+String(p.baseHash||"").slice(0,12)+".bak";
    if(p.backup!==expectedBackup)throw new Error("backup path not the admitted one — refusing rollback: "+p.backup);
    assertHomeDir(dir,"improvements","versions");
    assertRegular(join(dir,p.backup),"backup");
    if(fileTooBig(join(dir,p.backup),CANDIDATE_MAX))throw new Error("backup too large — refusing rollback");
    const bak=readFileSync(join(dir,p.backup));
    if(sha256(bak)!==p.baseHash)throw new Error("backup hash mismatch — refusing rollback");
    writeAtomic(join(dir,p.target),bak); p.status="rolled-back"; saveProposals(dir,list);
    improveLog(dir,{event:"rolled-back",id,target:p.target,restoredHash:p.baseHash});
    console.log("rolled back",p.target,"to",p.baseHash.slice(0,12)); return; }
  // approve = gate admission
  if(p.status!=="proposed")throw new Error(id+" is "+p.status+", not proposed");
  if(!p.target){assertHomeNotOversize(dir,"roadmap.md"); // preflight: refusal leaves proposal proposed
    p.status="approved";saveProposals(dir,list);
    appendHome(dir,"roadmap.md",`\n- [approved] ${cleanOut(oneLineHome(p.title))} — ${cleanOut(oneLineHome(p.reason))}\n`);
    improveLog(dir,{event:"admitted",id,target:null}); console.log("approved -> roadmap.md only:",p.title); return;}
  if(!/^i[a-z0-9]+$/.test(id))throw new Error("bad proposal id: "+id);
  assertImproveTarget(dir,p.target);
  assertHomeDir(dir,"improvements","candidates");
  assertHomeDir(dir,"improvements","versions");
  assertRegular(join(dir,"improvements","log.jsonl"),"improve log");
  assertRegular(join(dir,"improvements","candidates",id+".candidate"),"candidate");
  if(fileTooBig(join(dir,"improvements","candidates",id+".candidate"),CANDIDATE_MAX))throw new Error("candidate too large — denied, target untouched");
  if(fileTooBig(join(dir,p.target),CANDIDATE_MAX))throw new Error(p.target+" too large to improve safely — denied");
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
  p.backup="improvements/versions/"+p.target+"."+p.baseHash.slice(0,12)+".bak";
  writeAtomic(join(dir,p.backup),cur);
  writeAtomic(join(dir,p.target),cand);
  p.status="approved"; p.admittedAt=new Date().toISOString(); saveProposals(dir,list);
  improveLog(dir,{event:"admitted",id,target:p.target,candidateHash:p.candidateHash,baseHash:p.baseHash,backup:p.backup});
  console.log("admitted",p.target,p.baseHash.slice(0,12),"->",p.candidateHash.slice(0,12),"backup",p.backup);
}

function improveProposeFile(dir,target,candidatePath,reason){return withHomeLock(dir,()=>improveProposeFileInner(dir,target,candidatePath,reason));}
function improveDecide(dir,id,decision){return withHomeLock(dir,()=>improveDecideInner(dir,id,decision));}
// --- Literal repo adoption (Phase 4): clone is install, nothing executes ---
import { execFileSync } from "child_process";
function lockPath(dir){return join(dir,"plugins.lock");}
// Credential-URL trust: an adopt URL can carry a token/password in its
// userinfo (https://user:token@host, https://token@host). That secret
// must never reach the terminal, git's argv/error echo, the clone's
// .git/config, or plugins.lock — adopt refuses it before git runs
// (use a credential helper / ssh key instead), and a tampered lock's
// credential URL is stripped on load so list/re-save cannot leak it.
// A bare ssh/git user (ssh://git@host, git@host:path) is not a secret.
// Query-cred trust: userinfo is not the only place a URL carries a
// secret — ?api_key=/?token=/#access_token= echoed through config
// print/init, gate detail, lock list, and adopt (which even baked it
// into the clone dirname). Credential-named query/fragment params are
// stripped at load and refused at adopt/classify; benign params
// (?api-version=) survive. Keys belong in the named env var.
// Cred-param-variant trust: the first list missed the names providers
// actually use — x-api-key / x-goog-api-key (header-style), refresh_token
// and id_token (OAuth), session/session_id, bearer, private_key — and
// the ;-separator some servers parse like &. All echoed through config
// print/init, gate detail and lock list, and adopt accepted them.
// Cred-fragment trust: OAuth implicit flow puts the token in a
// slash-fragment (#/access_token=...), so the param name arrived as
// "/access_token" and never matched; dotted names (api.key=) likewise
// echoed through config/gate/lock and adopt baked the secret into the
// clone dirname. Names are normalized (decoded, trimmed, leading
// slashes dropped) and dots count as separators like - and _.
// Cred-suffix trust: secret_key/access_key/private_token/api_secret/
// auth_key are real credential param names the bare key/token/secret
// alternatives never matched; a password containing @ left its tail
// after the first-@ strip; and a backslash authority (https:\\user:pw@)
// is a URL to browsers but matched no // regex. Userinfo now runs to
// the LAST @ in the authority and backslash authorities normalize.
function normAuthority(s){return String(s||"").replace(/^([A-Za-z][A-Za-z0-9+.-]*:)?[\\/]{2}/,"$1//");}
// Cred-encoded trust: an encoded separator (token%3DSECRET, x-api-key%3A…)
// or a double-encoded name (%2561ccess_token) decoded once still was not
// a cred name and echoed whole; a path segment (/token/SECRET/v1,
// /api_key=SECRET/, #access_token/SECRET) carried the secret outside the
// query entirely. Names decode until stable (bounded), any slash segment
// of a separator-less part counts, and path segments naming a cred drop
// with their value segment.
function credParam(name){
  let n=String(name||"");
  for(let i=0;i<3;i++){try{const d=decodeURIComponent(n);if(d===n)break;n=d;}catch{break;}}
  n=n.trim().split("?").pop();
  const re=new RegExp("^(?:"+CRED_PARAM+")$","i");
  return n.split("/").some(seg=>re.test(seg.trim().split(/[=:]/)[0].trim()));
}
function stripCredParams(url){
  const s=String(url||"");
  const cleanPart=part=>part.split(/[&;]/).filter(kv=>kv&&!credParam(kv.split("=")[0])).join("&");
  const [beforeHash,...hashParts]=s.split("#");
  const [base,...queryParts]=beforeHash.split("?");
  const segs=base.split("/"),kept=[];
  for(let i=0;i<segs.length;i++){
    if(credParam(segs[i])&&/[=:]/.test(segs[i]))continue;
    if(credParam(segs[i])&&i+1<segs.length&&segs[i+1]){i++;continue;}
    kept.push(segs[i]);
  }
  const query=queryParts.length?cleanPart(queryParts.join("?")):"";
  const frag=hashParts.length?cleanPart(hashParts.join("#")):"";
  return kept.join("/")+(query?"?"+query:"")+(frag?"#"+frag:"");
}
function credInUrl(url){
  const s=normAuthority(url);
  const m=s.match(/^(?:([A-Za-z][A-Za-z0-9+.-]*):)?\/\/([^/?#]*)@/);
  if(m&&(m[2].includes(":")||!m[1]||["http","https"].includes(m[1].toLowerCase())))return true;
  if(!/^(?:[A-Za-z][A-Za-z0-9+.-]*:)?\/\//.test(s))return false;
  return stripCredParams(s)!==s;
}
function scrubCreds(t){return String(t??"")
  .replace(/((?:[A-Za-z][A-Za-z0-9+.-]*:)?[\\\/]{2})[^/?#\s]*@/g,"$1")
  .replace(new RegExp("([?&#;]\\/?(?:"+CRED_PARAM+")(?:=|%3d|%3a|:))[^&;\\s#]*","gi"),"$1")
  .replace(new RegExp("(/)(?:"+CRED_PARAM+")/[^/\\s?#]+","gi"),"$1");}
function stripCredUrl(url){
  return stripCredParams(normAuthority(url).replace(/^(?:([A-Za-z][A-Za-z0-9+.-]*):)?\/\/([^/?#]*)@/,
    (m,scheme,user)=>!scheme||["http","https"].includes(scheme.toLowerCase())
      ? (scheme?scheme+":":"")+"//" : scheme+"://"+user.split(":")[0]+"@"));
}
// Lock trust: plugins.lock is proposer/plugin-adjacent writable, and its
// entries drive path joins (repos/<name>), enable, and panel serving — so
// entries are sanitized, not trusted. A name must be one safe path
// component (no slash, never "." or "..": a traversal name would list,
// enable, and serve a panel outside repos/); malformed entries, duplicate
// names (first wins), non-boolean enabled, unknown verdicts, and
// non-40hex shas degrade instead of crashing list/gate or enabling.
function loadLock(dir){try{const d=JSON.parse(readHome(dir,"plugins.lock"));
  const raw=Array.isArray(d)?d:(Array.isArray(d?.plugins)?d.plugins:[]);
  const seen=new Set(),out=[];
  for(const e of raw.slice(0,200)){ if(!e||typeof e!=="object"||Array.isArray(e))continue;
    if(typeof e.name!=="string"||!/^[A-Za-z0-9._-]+$/.test(e.name)||e.name==="."||e.name===".."||seen.has(e.name))continue;
    seen.add(e.name);
    // Explicit fields only: a tampered entry's extra/giant members are
    // dropped here, never spread into list output or the next save.
    out.push({name:e.name,
      url:typeof e.url==="string"?cleanOut(oneLineHome(stripCredUrl(e.url)),500):"",
      sha:/^[0-9a-f]{40}$/.test(e.sha||"")?e.sha:"",
      verdict:["backend-plugin","skill","separate-install","unclear"].includes(e.verdict)?e.verdict:"unclear",
      enabled:e.enabled===true,
      manifestFile:typeof e.manifestFile==="string"?cleanOut(oneLineHome(e.manifestFile),200):null,
      manifest:saneManifest(e.manifest),
      evidence:Array.isArray(e.evidence)?e.evidence.filter(x=>typeof x==="string")
        .slice(0,10).map(x=>cleanOut(oneLineHome(x),120)):[],
      files:Number.isFinite(e.files)&&e.files>=0?Math.floor(e.files):0,
      adoptedAt:typeof e.adoptedAt==="string"?cleanOut(oneLineHome(e.adoptedAt),40):""}); }
  return out;}catch{return[];}}
function saveLock(dir,list){assertHomeNotOversize(dir,"plugins.lock");writeHome(dir,"plugins.lock",JSON.stringify(list,null,2)+"\n");}
function repoName(url){
  const clean=url.replace(/\/+$/,"").replace(/\.git$/,"");
  const base=clean.split(/[\/:]/).filter(Boolean).pop()||"";
  const name=base.replace(/[^A-Za-z0-9._-]/g,"-").replace(/^\.+/,"");
  if(!name||name==="."||name==="..")throw new Error("cannot derive repo name from URL");
  return name;
}
function walkFiles(root,rel="",out=[],depth=0){
  if(depth>4||out.length>=2000)return out;
  let d; try{d=opendirSync(join(root,rel));}catch{return out;}
  try{let e;while(out.length<2000&&(e=d.readSync())!==null){
    if(e.name===".git"||e.name==="node_modules")continue;
    const r=rel?rel+"/"+e.name:e.name;
    if(e.isDirectory())walkFiles(root,r,out,depth+1); else out.push(r);
  }}catch{} try{d.closeSync();}catch{}
  return out;
}
function readManifest(dest,all){
  const has=f=>all.some(x=>x.toLowerCase()===f.toLowerCase());
  const find=f=>all.find(x=>x.toLowerCase()===f.toLowerCase());
  const evidence=[]; let manifest=null, manifestFile=null;
  const symlinked=f=>!isRegularFile(join(dest,find(f))); // symlink OR hardlink
  if(has("metaforge.json")){manifestFile=find("metaforge.json");evidence.push("metaforge.json present");
    // Manifest-regular trust: this branch checked isSymlink only, unlike
    // SKILL/package/pyproject — a FIFO metaforge.json hung adopt on a
    // sync read and a hardlinked one classified from an outside file.
    if(symlinked("metaforge.json")){evidence.push("metaforge.json is not a single-link regular file — refused, manifest must be a real file in the repo");manifest={parseError:"linked manifest refused"};}
    else if(fileTooBig(join(dest,manifestFile),MANIFEST_MAX)){evidence.push("metaforge.json too large (>"+MANIFEST_MAX+" bytes) — refused");manifest={parseError:"manifest too large"};}
    else try{manifest=JSON.parse(readFileSync(join(dest,manifestFile),"utf8"));}catch(e){manifest={parseError:e.message};}}
  else if(has("SKILL.md")){manifestFile=find("SKILL.md");evidence.push("SKILL.md present");
    if(symlinked("SKILL.md")){evidence.push("SKILL.md is a symlink/hardlink — refused");manifest={parseError:"linked manifest refused"};}
    else if(fileTooBig(join(dest,manifestFile),MANIFEST_MAX)){evidence.push("SKILL.md too large (>"+MANIFEST_MAX+" bytes) — refused");manifest={parseError:"manifest too large"};}
    else{const text=readFileSync(join(dest,manifestFile),"utf8");
    const fm=text.match(/^---\n([\s\S]*?)\n---/);
    manifest={frontmatter:fm?cleanOut(fm[1].trim(),4000):"",title:cleanOut(oneLineHome((text.match(/^#\s+(.+)$/m)||[])[1]||""),200)};}}
  else if(has("package.json")){manifestFile=find("package.json");evidence.push("package.json present");
    if(symlinked("package.json")){evidence.push("package.json is a symlink/hardlink — refused");manifest={parseError:"linked manifest refused"};}
    else if(fileTooBig(join(dest,manifestFile),MANIFEST_MAX)){evidence.push("package.json too large (>"+MANIFEST_MAX+" bytes) — refused");manifest={parseError:"manifest too large"};}
    else try{const d=JSON.parse(readFileSync(join(dest,manifestFile),"utf8"));
      manifest={name:cleanOut(oneLineHome(d.name||""),200),version:cleanOut(oneLineHome(d.version||""),100),bin:typeof d.bin==="string"?cleanOut(oneLineHome(d.bin),200):(d.bin?true:null),scripts:Object.keys(d.scripts||{}).slice(0,50).map(x=>cleanOut(oneLineHome(x),100))};
      if(d.bin)evidence.push("package.json bin (CLI entry)");
      if(d.scripts?.start)evidence.push("package.json start script (own process)");
    }catch(e){manifest={parseError:e.message};}}
  else if(has("pyproject.toml")){manifestFile=find("pyproject.toml");evidence.push("pyproject.toml present");
    if(symlinked("pyproject.toml")){evidence.push("pyproject.toml is a symlink/hardlink — refused");manifest={parseError:"linked manifest refused"};}
    else if(fileTooBig(join(dest,manifestFile),MANIFEST_MAX)){evidence.push("pyproject.toml too large (>"+MANIFEST_MAX+" bytes) — refused");manifest={parseError:"manifest too large"};}
    else{const text=readFileSync(join(dest,manifestFile),"utf8");
    manifest={name:cleanOut(oneLineHome((text.match(/^name\s*=\s*"([^"]+)"/m)||[])[1]||""),200),
      scripts:/\[project\.scripts\]/.test(text)};
    if(manifest.scripts)evidence.push("pyproject [project.scripts] (CLI entry)");}}
  for(const pat of [/^dockerfile$/i,/docker-compose.*\.ya?ml$/i,/\.service$/i])
    if(all.some(x=>pat.test(x.split("/").pop())))evidence.push("separate-install signal: "+cleanOut(oneLineHome(all.find(x=>pat.test(x.split("/").pop()))),200));
  let verdict="unclear";
  if(manifest?.parseError){evidence.push("manifest unparseable: "+manifest.parseError); verdict="unclear";}
  else if(manifestFile&&/metaforge\.json$/i.test(manifestFile))verdict="backend-plugin";
  else if(manifestFile&&/SKILL\.md$/i.test(manifestFile))verdict="skill";
  else if(manifestFile||evidence.some(e=>e.startsWith("separate-install")))verdict="separate-install";
  return {verdict,manifestFile,manifest,evidence};
}
function adoptRepo(dir,url){
  if(!url||url.startsWith("-"))throw new Error("usage: adopt <dir> <git-url>");
  if(credInUrl(url))throw new Error("refusing adopt URL with embedded credentials ("+stripCredUrl(url)+") — the secret would land in the terminal, .git/config, and plugins.lock; use a git credential helper or ssh key and adopt the clean URL");
  // Clone is install, nothing executes — so the transport itself is gated.
  // git's ext::/fd:: are commands/file descriptors, not URLs; any scheme
  // outside the allowlist is refused before git ever sees it. Local paths
  // and scp-like git@host:path stay allowed (the honest local-repo route).
  if(/[\s\x00-\x1f]/.test(url)||url.includes("::"))
    throw new Error("refusing adopt transport: "+stripCredUrl(url)+" (allowed: https/http/git/ssh/file URL, git@host:path, or local path)");
  const scheme=url.match(/^([A-Za-z][A-Za-z0-9+.-]*):\/\//);
  if(scheme&&!["https","http","git","ssh","file"].includes(scheme[1].toLowerCase()))
    throw new Error("refusing adopt scheme "+scheme[1]+": (allowed: https/http/git/ssh/file, git@host:path, or local path)");
  if(!scheme&&/^[A-Za-z][A-Za-z0-9+.-]*:/.test(url)&&!/^[^/@:]+@[^/:]+:/.test(url))
    throw new Error("refusing adopt transport: "+stripCredUrl(url)+" (allowed: https/http/git/ssh/file URL, git@host:path, or local path)");
  const name=repoName(url);
  const reposDir=assertHomeDir(dir,"repos"), dest=join(reposDir,name);
  if(isSymlink(dest))throw new Error("refused: repos/"+name+" is a symlink — adopted clones must be real folders in the home");
  if(isSymlink(join(dest,".git")))throw new Error("refused: repos/"+name+"/.git is a symlink — adopted clones must be real folders in the home");
  const lock=loadLock(dir); const prior=lock.find(x=>x.name===name);
  // Provenance is pinned at first adopt: same name from a different URL is a
  // different repo wearing a trusted name — refuse, lock untouched.
  if(prior&&prior.url!==url)throw new Error(name+" already adopted from "+prior.url+" — refusing re-adopt from different URL "+url+" (remove repos/"+name+" and its plugins.lock entry first if this swap is intended)");
  if(existsSync(join(dest,".git"))){
    console.log("already cloned:",dest,"(no re-clone, nothing executed)");
  } else if(existsSync(dest)){
    throw new Error(dest+" exists and is not a git clone; refusing to overwrite");
  } else {
    console.log("cloning (depth 1, no execution, no deps):",url,"->",dest);
    execFileSync("git",["clone","--depth","1","--",url,dest],
      {stdio:"inherit",env:{...process.env,GIT_TERMINAL_PROMPT:"0",GIT_ALLOW_PROTOCOL:"https:http:git:ssh:file"}});
  }
  const sha=execFileSync("git",["-C",dest,"rev-parse","HEAD"],{encoding:"utf8"}).trim();
  const all=walkFiles(dest); const fileCount=all.length;
  for(const f of ["metaforge.json","SKILL.md","package.json","pyproject.toml","Dockerfile","docker-compose.yml","docker-compose.yaml"])
    if(!all.includes(f)&&existsSync(join(dest,f)))all.push(f);
  const {verdict,manifestFile,manifest,evidence}=readManifest(dest,all);
  // Enable was granted to a pinned SHA. A moved HEAD is unreviewed code:
  // re-adopt records the new pin but resets enabled until re-enabled.
  // Clone ran unlocked (it can take minutes); the lock/config update
  // re-reads prior inside the home lock so a concurrent enable/adopt
  // is not overwritten by this process's stale snapshot.
  const entry=withHomeLock(dir,()=>{
    const fresh=loadLock(dir); const cur=fresh.find(x=>x.name===name);
    if(cur&&cur.url!==url)throw new Error(name+" already adopted from "+cur.url+" — refusing re-adopt from different URL "+url);
    const drifted=!!(cur&&cur.sha&&cur.sha!==sha);
    if(drifted)console.log("sha drift:",name,cur.sha.slice(0,12),"->",sha.slice(0,12),"— enabled reset, re-review then: adopt "+dir+" enable "+name);
    const e={name,url:cleanOut(oneLineHome(url),500),sha,verdict,enabled:drifted?false:(cur?!!cur.enabled:false),
      manifestFile,manifest:saneManifest(manifest),
      evidence:evidence.slice(0,10).map(x=>cleanOut(oneLineHome(x),120)),
      files:fileCount,adoptedAt:new Date().toISOString()};
    if(drifted){const c=loadCfg(dir); if(c.plugins?.enabled?.includes(name)){c.plugins.enabled=c.plugins.enabled.filter(x=>x!==name); saveCfg(dir,c);}}
    const next=fresh.filter(x=>x.name!==name); next.push(e);
    next.sort((a,b)=>a.name.localeCompare(b.name)); saveLock(dir,next);
    return e;
  });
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
  // Gate trust: every name/detail below is home-file-controlled (ui.json,
  // memories, config, lock, proposals), so checks are cleaned/bounded at
  // record time and printing is capped — counts stay honest in the
  // summary, but a flooded home cannot drive the terminal or dump MBs.
  const checks=[]; const ck=(name,ok,detail="")=>checks.push({name:cleanOut(name,120),ok:!!ok,detail:cleanOut(detail,200)});
  const readJson=f=>{try{return JSON.parse(readHome(dir,f));}catch{return null;}};
  if(phase==="1"||phase==="phase1"){
    for(const f of [...files,"metaforge-state.json","ui.json"])ck("exists "+f,homeFileOk(dir,f));
    ck("state json parses",!!readJson("metaforge-state.json"));
    const ui=readJson("ui.json"); ck("ui.json theme/layout",!!(ui&&ui.theme&&ui.layout),ui?JSON.stringify(ui):"missing");
    ck("metaforge.html app in folder",homeFileOk(dir,"metaforge.html"));
  } else if(phase==="2"||phase==="phase2"){
    let hitCount=0,firstHit=""; const q="morning";
    for(const f of files){try{readHome(dir,f).split("\n").forEach((line,i)=>{if(line.toLowerCase().includes(q)){hitCount++;if(!firstHit)firstHit=`[${f} \u00b7 line ${i+1}] ${line.trim()}`;}});}catch{}}
    ck("memory recall hits",hitCount>0,hitCount+" hits for '"+q+"'");
    ck("recall cited [file \u00b7 line]",!firstHit||/^\[.+\.md \u00b7 line \d+\]/.test(firstHit),firstHit||"none");
    ck("memories.md non-empty",readHome(dir,"memories.md").trim().length>20);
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
    // Precompute once: pluginList/loadCfg per entry made a flooded lock
    // quadratic (3,000 entries hung gate 4 past 60s).
    const listedByName=new Map(pluginList(dir).map(p=>[p.name,p]));
    const cfgEnabled=new Set(loadCfg(dir).plugins?.enabled||[]);
    for(const e of lock){
      ck(e.name+" sha pinned 40hex",/^[0-9a-f]{40}$/.test(e.sha||""),e.sha||"");
      ck(e.name+" verdict classified",!!e.verdict,e.verdict||"");
      ck(e.name+" enabled explicit boolean",typeof e.enabled==="boolean",String(e.enabled));
      // Gate4-regular trust: "clone exists" means a real .git folder
      // (or single-link gitfile) — a FIFO/symlink wearing the name
      // passed existsSync and made gate 4 certify a non-clone.
      const gitEntry=(()=>{try{const st=lstatSync(join(dir,"repos",e.name,".git"));
        return !st.isSymbolicLink()&&(st.isDirectory()||(st.isFile()&&!isHardlinked(st)));}catch{return false;}})();
      ck(e.name+" clone exists repos/",homeDirOk(dir,"repos",e.name)&&gitEntry);
      const listed=listedByName.get(e.name);
      ck(e.name+" plugin list agrees with lock",!!listed&&listed.enabled===!!e.enabled&&listed.source==="adopted");
      ck(e.name+" config mirror agrees with lock",cfgEnabled.has(e.name)===!!e.enabled);
    }
  } else if(phase==="5"||phase==="phase5"){
    // Native shell lives in the repo (app/), state lives in dir. Repo root
    // defaults to this CLI's parent-of-parent; override: gate <dir> 5 <repo>
    const repo=args[2]||new URL("../",import.meta.url).pathname;
    // Gate5-regular trust: gate 5 is a proof surface, so repo evidence
    // follows the manifest/panel rule — only a single-link regular file,
    // size-bounded, counts. A FIFO metaforge.html hung gate on a sync
    // read, a symlinked tauri.conf.json passed from an outside file,
    // and a giant main.rs was slurped whole to pass handler checks.
    const rd=f=>readBoundedText(join(repo,f),10_000_000)??"";
    const rj=f=>{try{return JSON.parse(rd(f));}catch{return null;}};
    for(const f of ["app/package.json","app/src/index.html","app/src-tauri/Cargo.toml","app/src-tauri/tauri.conf.json","app/src-tauri/src/main.rs","app/src-tauri/capabilities/default.json","app/src-tauri/icons/icon.png"])ck("exists "+f,isRegularFile(join(repo,f)));
    const conf=rj("app/src-tauri/tauri.conf.json");
    ck("tauri.conf identifier+frontendDist",!!(conf?.identifier&&conf?.build?.frontendDist),conf?conf.identifier+" "+conf.build?.frontendDist:"unparseable");
    const distTarget=conf?.build?.frontendDist?resolve(repo,"app/src-tauri",conf.build.frontendDist,"index.html"):"";
    ck("frontendDist target exists",!!distTarget&&distTarget.startsWith(resolve(repo)+"/")&&isRegularFile(distTarget));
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
    const bin=["app/src-tauri/target/release/metaforge-app","app/src-tauri/target/debug/metaforge-app"].find(f=>isRegularFile(join(repo,f)));
    ck("native binary compiled",!!bin,bin||"no target/ binary — build on a machine with cargo+Tauri deps");
  } else if(phase==="6"||phase==="phase6"){
    const rawList=readJson("proposals.json"); ck("proposals.json parses",Array.isArray(rawList));
    const list=loadProposals(dir);
    if(Array.isArray(rawList)){
      ck("proposal ids unique",new Set(list.map(x=>x.id)).size===list.length);
      ck("statuses gated proposed/approved/denied/rolled-back",list.every(x=>["proposed","approved","denied","rolled-back"].includes(x.status)),list.map(x=>x.id+":"+x.status).join(","));
      const road=readHome(dir,"roadmap.md");
      ck("approved roadmap proposals in roadmap",list.filter(x=>x.status==="approved"&&!x.target).every(x=>road.includes(x.title)));
      ck("proposed not auto-applied to roadmap",list.filter(x=>x.status==="proposed").every(x=>!road.includes("[approved] "+x.title)));
      const fileRecs=list.filter(x=>x.target);
      ck("file proposals hash-pinned",fileRecs.every(x=>/^[0-9a-f]{64}$/.test(x.candidateHash||"")&&/^[0-9a-f]{64}$/.test(x.baseHash||"")),fileRecs.length+" file proposals");
      ck("targets outside gate files",fileRecs.every(x=>improveTargets.includes(x.target)));
      for(const x of fileRecs.filter(x=>x.status==="approved")){
        // Gate6-regular trust: hash reads are bounded at the candidate
        // cap — an admitted file can never legitimately exceed it, so
        // a giant target/backup fails instead of being slurped whole.
        let cur=""; try{cur=(homeFileOk(dir,x.target)&&!fileTooBig(join(dir,x.target),CANDIDATE_MAX))?sha256(readFileSync(join(dir,x.target))):"";}catch{}
        ck(x.id+" admitted content hash matches record",cur===x.candidateHash);
        let bak=""; try{bak=(homeDirOk(dir,"improvements","versions")&&homeFileOk(dir,x.backup)&&!fileTooBig(join(dir,x.backup),CANDIDATE_MAX))?sha256(readFileSync(join(dir,x.backup))):"";}catch{}
        ck(x.id+" backup hash = baseHash (rollbackable)",bak===x.baseHash);
      }
      // A present-but-oversize/unparseable log FAILS here — never a
      // silent "0 events" pass. Only a genuinely absent log is 0.
      let logLines=[],logOk=true,logDetail="";
      if(homeDirOk(dir,"improvements")&&existsSync(join(dir,"improvements","log.jsonl"))){
        const logText=homeFileOk(dir,join("improvements","log.jsonl"))?readBoundedText(join(dir,"improvements","log.jsonl"),HOME_MAX):null;
        if(logText===null){logOk=false;logDetail="oversize or not a single-link regular file";}
        else try{logLines=logText.trim().split("\n").filter(Boolean).map(l=>JSON.parse(l));}
          catch{logOk=false;logDetail="unparseable line";}
      }
      ck("append-only log parses",logOk,logOk?logLines.length+" events":logDetail);
      ck("every admitted file proposal in log",fileRecs.filter(x=>x.status==="approved").every(x=>logLines.some(e=>e.event==="admitted"&&e.id===x.id)));
    }
  } else { console.error("usage: gate <dir> <1|2|3|4|5|6> [repoRoot]"); process.exit(2); }
  let pass=0; for(const c of checks)if(c.ok)pass++;
  for(const c of checks.slice(0,50))console.log(c.ok?"PASS":"FAIL",c.name,c.detail?"— "+c.detail:"");
  if(checks.length>50)console.log("…and "+(checks.length-50)+" more checks ("+(checks.length-pass)+" failing total)");
  console.log("gate phase "+phase+": "+pass+"/"+checks.length+" passed");
  process.exit(pass===checks.length?0:1);
}
// dispatch for harness commands (existing commands above unchanged)
const harnessCmds=["gate","config","chat","watch","brief","remind","plugin","gitea","improve","serve2","adopt"];
if(harnessCmds.includes(cmd)){
  const dir=home;
  try{
    if(cmd==="gate") gate(dir,args[1]);
    else if(cmd==="config"){ if(args[1]!==undefined&&args[1]!=="init")throw new Error("usage: config <dir> [init]");
      if(args[1]==="init"){withHomeLock(dir,()=>saveCfg(dir,loadCfg(dir)));console.log("wrote",cfgPath(dir));} console.log(JSON.stringify(loadCfg(dir),null,2)); }
    else if(cmd==="chat"){ const msg=args.slice(1).join(" ");
      if(!msg.trim())throw new Error("usage: chat <dir> <message>"); const ctx=["agent.md","user.md","rules.md"].map(f=>readHome(dir,f).replace(/<!--[\s\S]*?-->/g,"").slice(0,400)).join("\n");
      const r=await routeChat(dir,[{role:"system",content:"You are Metaforge.\n"+ctx},{role:"user",content:msg}]); console.log("["+r.via+"] "+r.reply); }
    else if(cmd==="brief") brief(dir);
    else if(cmd==="watch"){ const secs=args[1]===undefined?0:Number(args[1]);
      if(!Number.isFinite(secs)||secs<0||secs>86400)throw new Error("usage: watch <dir> [secs 0-86400]");
      console.log("watching",dir,secs?secs+"s":"(Ctrl-C to stop)");
      // Watch trust: filenames are home-controlled, so they are cleaned
      // before terminal/worklog; churn coalesces to one log+brief per
      // 2s window (counted, not dropped); a symlinked brief.md fails
      // soft instead of crashing the watcher; smoke uses the regular-
      // file rule, never existsSync through a symlink.
      let deb=null,lastFlush=0,pending=new Map();
      const flush=()=>{ deb=null; if(!pending.size)return; lastFlush=Date.now();
        const names=[...pending.keys()]; const total=[...pending.values()].reduce((a,b)=>a+b,0); pending.clear();
        const shown=names.slice(0,5).join(", ")+(names.length>5?", …and "+(names.length-5)+" more files":"");
        const line=`- ${new Date().toISOString()} external edit: ${shown}${total>1?" ("+total+" changes)":""}`;
        console.log(line); try{appendHome(dir,"worklog.md","\n"+line+"\n");}catch(e){console.error("worklog append failed:",cleanOut(e.message,200));}
        const ok=[...files,"metaforge-state.json"].every(f=>homeFileOk(dir,f)); console.log("smoke",ok?"PASS":"FAIL");
        try{brief(dir,true); console.log("brief regenerated");}catch(e){console.error("brief regen failed:",cleanOut(e.message,200));} };
      const w=fsWatch(dir,{recursive:false},(ev,name)=>{ if(!name||name==="worklog.md"||name==="brief.md"||name.startsWith(".mf-tmp-")||name===".mf-lock")return;
        const clean=cleanOut(oneLineHome(name),200)||"(unnamed)";
        pending.set(clean,(pending.get(clean)||0)+1);
        if(deb)return;
        deb=setTimeout(flush,Math.max(300,lastFlush+2000-Date.now())); });
      if(secs)setTimeout(()=>{if(deb)clearTimeout(deb); flush(); w.close();console.log("watch done");},secs*1000); }
    else if(cmd==="remind"){ const sub=args[1]; let r=loadReminders(dir);
      if(sub==="add"){ const text=cleanOut(oneLineHome(args.slice(3).join(" ")),500).slice(0,500);
        if(!text)throw new Error("usage: remind <dir> add 'in 5s' <text>");
        const item=withHomeLock(dir,()=>{const cur=loadReminders(dir);
          const it={id:Date.now().toString(36)+randId(),at:parseWhen(args[2]),text,fired:false};
          cur.push(it); saveReminders(dir,cur); return it;});
        console.log(JSON.stringify(item)); }
      else if(sub==="list")console.log(JSON.stringify(r,null,2));
      else if(sub==="run"){ const secs=args[2]===undefined?5:Number(args[2]);
        if(!Number.isFinite(secs)||secs<0||secs>86400)throw new Error("usage: remind <dir> run [secs 0-86400]");
        console.log("reminder scheduler",secs+"s");
        const tick=()=>{ let fired=[];
          // Reload inside the lock each tick: this process lives for
          // the whole run, and saving its startup snapshot would erase
          // reminders added meanwhile. fired is saved before printing,
          // so a failed brief logs once instead of refiring.
          try{fired=withHomeLock(dir,()=>{const cur=loadReminders(dir); const due=[];
            for(const x of cur)if(!x.fired&&Date.parse(x.at)<=Date.now()){x.fired=true;due.push(x);}
            if(due.length)saveReminders(dir,cur); return due;});}
          catch(e){console.error("reminder tick failed:",cleanOut(e.message,200));return;}
          for(const x of fired){console.log("REMINDER:",cleanOut(oneLineHome(x.text)));
            try{appendHome(dir,"worklog.md",`\n- reminder fired: ${cleanOut(oneLineHome(x.text))}\n`);}
            catch(e){console.error("worklog append failed:",cleanOut(e.message,200));}}
          if(fired.length){try{brief(dir,true); console.log("brief regenerated");}catch(e){console.error("reminder brief failed:",cleanOut(e.message,200));}} };
        tick(); const iv=setInterval(tick,500); setTimeout(()=>{clearInterval(iv);console.log("scheduler done");},secs*1000); }
      else throw new Error("usage: remind <dir> add 'in 5s' text | list | run [secs]"); }
    else if(cmd==="plugin"){ const sub=args[1]; const c=loadCfg(dir);
      if(sub==="list")console.log(JSON.stringify(pluginList(dir),null,2));
      else if(sub==="enable"||sub==="disable"){ const n=args[2];
        if(!n)throw new Error("usage: plugin <dir> "+sub+" <name>");
        const p=setPluginEnabled(dir,n,sub==="enable");
        console.log(sub,cleanOut(oneLineHome(n),200),p.source,p.verdict,"enabled:",p.enabled); }
      else if(sub==="classify"){ if(!args[2])throw new Error("usage: plugin <dir> classify <name>");
        const p=pluginList(dir).find(x=>x.name===args[2]);
        if(!p)throw new Error("plugin not found: "+args[2]);
        console.log(JSON.stringify(p,null,2)); }
      else throw new Error("usage: plugin <dir> list|classify <name>|enable <name>|disable <name>"); }
    else if(cmd==="adopt") adoptCmd(dir,args[1],args[2]);
    else if(cmd==="gitea") await gitea(dir,args[1]);
    else if(cmd==="improve"){ const sub=args[1];
      if(sub==="propose"||sub==="list")console.log(JSON.stringify(sub==="propose"?proposals(dir):loadProposals(dir),null,2));
      else if(sub==="propose-file")improveProposeFile(dir,args[2],args[3],args.slice(4).join(" "));
      else if(sub==="approve"||sub==="deny"||sub==="rollback")improveDecide(dir,args[2],sub);
      else throw new Error("usage: improve <dir> propose|list|propose-file <target> <candidate> [reason]|approve <id>|deny <id>|rollback <id>"); }
    else if(cmd==="serve2"){ const port=validPort(args[1]); touchdown(dir);
      hardenServer(createServer(async(req,res)=>{ const send=(code,type,body,extra={})=>{res.writeHead(code,{"content-type":type,...secHeaders(type,extra)});res.end(body);};
        try{
          if(!localTrust(req))return send(403,"text/plain","forbidden: local only");
          // Route trust: read routes GET-only (POST/DELETE on /api/brief
          // must not write brief.md), /api/chat POST-only, unknown
          // /api/* JSON 404, plugin panel + app fallback GET-only.
          // /v1/* keeps its own GET/POST allowlist below.
          const path=String(req.url||"").split("?")[0];
          const readRoutes=["/api/smoke","/api/files","/api/brief","/api/reminders","/api/plugins"];
          const method405=allow=>send(405,"application/json",JSON.stringify({error:"method not allowed: "+req.method+" "+path}),{allow});
          if(readRoutes.includes(path)&&req.method!=="GET")return method405("GET");
          if(path==="/api/chat"&&req.method!=="POST")return method405("POST");
          if(path.startsWith("/plugins/")&&req.method!=="GET")return method405("GET");
          if(path.startsWith("/api/")&&!readRoutes.includes(path)&&path!=="/api/chat")
            return send(404,"application/json",JSON.stringify({error:"unknown route: "+path}));
          if(!path.startsWith("/v1/")&&!readRoutes.includes(path)&&path!=="/api/chat"&&!path.startsWith("/plugins/")&&req.method!=="GET")
            return method405("GET");
          if((path==="/api/chat"||(path.startsWith("/v1/")&&req.method==="POST"))&&!isJsonReq(req))
            return send(415,"application/json",JSON.stringify({error:"content-type must be application/json"}));
          if(path==="/api/smoke")return send(200,"application/json",JSON.stringify({ok:[...files,"metaforge-state.json"].every(f=>homeFileOk(dir,f)),dir}));
          if(path==="/api/files"){const big=files.find(f=>fileTooBig(join(dir,f),HOME_MAX));
            if(big)return send(413,"application/json",JSON.stringify({error:big+" too large (>"+HOME_MAX+" bytes) — refused"}));
            return send(200,"application/json",JSON.stringify(Object.fromEntries(files.map(f=>[f,readHome(dir,f)]))));}
          if(path==="/api/brief")return send(200,"text/markdown",brief(dir));
          if(path==="/api/reminders")return send(200,"application/json",JSON.stringify(loadReminders(dir)));
          if(path==="/api/plugins")return send(200,"application/json",JSON.stringify(pluginList(dir)));
          if(path.startsWith("/plugins/")){ const parts=path.split("/"); const p=pluginList(dir).find(x=>x.name===parts[2]);
            if(!p||!p.enabled)return send(403,"text/plain","plugin not enabled");
            if(!p.panel)return send(404,"text/plain","plugin has no panel.html");
            if(!homeDirOk(dir,p.source==="adopted"?"repos":"plugins",parts[2]))
              return send(403,"text/plain","plugin folder is a symlink — refused");
            if(!isRegularFile(join(dir,p.source==="adopted"?"repos":"plugins",parts[2],"panel.html")))
              return send(403,"text/plain","panel.html is not a regular file — refused");
            if(fileTooBig(join(dir,p.source==="adopted"?"repos":"plugins",parts[2],"panel.html"),PANEL_MAX))
              return send(413,"text/plain","panel.html too large (>"+PANEL_MAX+" bytes) — refused");
            // Panel is plugin code: sandbox to an opaque origin (no
            // allow-same-origin) so its scripts cannot fetch /api/*.
            return send(200,"text/html",readFileSync(join(dir,p.source==="adopted"?"repos":"plugins",parts[2],"panel.html")),
              {"content-security-policy":"sandbox allow-scripts"}); }
          if(path==="/api/chat"&&req.method==="POST"){ const b=await readBody(req);
            let parsed; try{parsed=JSON.parse(b||"{}");}catch{const e=new Error("refused chat input: body is not JSON");e.status=400;throw e;}
            if(!parsed||typeof parsed!=="object"||Array.isArray(parsed)){const e=new Error("refused chat input: body must be an object");e.status=400;throw e;}
            const {messages,message}=parsed;
            const r=await routeChat(dir,messages!==undefined?messages:[{role:"user",content:message}]);
            return send(200,"application/json",JSON.stringify(r)); }
          if(req.url.startsWith("/v1/")){
            if(!["/v1/chat/completions","/v1/models","/v1/embeddings"].includes(req.url.split("?")[0]))
              return send(404,"application/json",JSON.stringify({error:"not proxied: "+req.url}));
            if(!["GET","POST"].includes(req.method))
              return send(405,"application/json",JSON.stringify({error:"method not proxied: "+req.method}));
            const c=loadCfg(dir); const b=await readBody(req);
            checkEgress({name:"local",baseUrl:c.router.local.baseUrl,apiKeyEnv:""},true);
            const up=await fetchBounded(c.router.local.baseUrl.replace(/\/v1$/,"")+req.url,{method:req.method,headers:{"content-type":"application/json"},body:req.method==="GET"?undefined:b},120000,5_000_000);
            return send(up.status,"application/json",up.text); }
          if(fileTooBig(join(dir,"metaforge.html"),PANEL_MAX*2))return send(413,"text/plain","metaforge.html too large — refused");
          const html=homeFileOk(dir,"metaforge.html")?readFileSync(join(dir,"metaforge.html")):"<h1>Metaforge</h1>";
          return send(200,"text/html",html);
        }catch(e){return send(e.status||500,"application/json",JSON.stringify({error:cleanOut(e.message,1000)}));}
      })).listen(port,"127.0.0.1",()=>console.log("Metaforge harness serving",dir,"http://127.0.0.1:"+port,"(loopback only) /api/chat /api/brief /api/plugins /v1/*"));
    }
  }catch(e){console.error("ERROR:",cleanOut(e.message,1000));process.exit(1);}
}
