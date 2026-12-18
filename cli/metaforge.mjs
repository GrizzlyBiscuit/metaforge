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
else console.log("usage: metaforge <touchdown|smoke|classify|memory> [dir|url] [query]");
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
