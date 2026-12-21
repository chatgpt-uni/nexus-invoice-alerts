// @ts-nocheck
// NEXUS — nexus-daily: automatic sending (Supabase Cron calls this every 30 minutes; 10:00 IST watchdog).
// Sends ONLY reminders/alerts whose date is today and whose client send time has been reached, using the dashboard's own rules and email text.
// Older items waiting in "Due now" (backlog) are never sent automatically.
// Respects: Email system switch, each client's alert switch, recipients, test/live mode in the Apps Script.
// Required secrets: NEXUS_SCRIPT_URL, NEXUS_SCRIPT_SECRET, NEXUS_CRON_SECRET.   Verify JWT: OFF (protected by NEXUS_CRON_SECRET).
// GENERATED from the NEXUS dashboard code (2026-12-21). Do not edit by hand: rebuild with build_daily.py.
import { createClient } from "npm:@supabase/supabase-js@2";

// ---------- the dashboard's own logic (copied unchanged from index.html) ----------
function makeEngine(window, document, localStorage) {
const render = () => {};   // screens only exist in the browser; on the server there is nothing to redraw
"use strict";
const CLOUD = window.NEXUS_CLOUD || null;   // set by cloud.js in the deployed version; null in the single-file prototype
// emails per server call: the website's forwarding address cuts calls after ~26 s, so the browser sends small batches (the 9:30 server run keeps 20)
const SEND_BATCH = (CLOUD && !CLOUD.serverSide) ? 8 : 20;
const D = CLOUD ? CLOUD.base : JSON.parse(document.getElementById("data").textContent);
const ORIG = JSON.parse(JSON.stringify({invoices:D.invoices, entities:D.entities}));   // the built-in Order Book (15 Nov 2026)
const OLD2NEW = Object.fromEntries(ORIG.invoices.filter(v=>v.old_id).map(v=>[v.old_id, v.id]));
let E = {}, INV = {}, REMOVED = [], DELETED = [];
// V1.7: the Order Book (base) is kept apart from manual changes, so an upload never overwrites a manual add / edit / delete
let BASE_INV = D.invoices, BASE_ENT = D.entities, OVL = {inv:{}, client:{}};
const SYS_START = (D.system_start||"2026-11").split("-").map(Number);
function isTracked(y,m){ return y*100+m >= SYS_START[0]*100+SYS_START[1]; }
function alertDateOf(y,m){ const ay=m>2?y:y-1, am=m>2?m-2:m+10; return `${ay}-${String(am).padStart(2,"0")}-01`; }
function applyOverlay(){
  const iv=OVL.inv||{}, cl=OVL.client||{};
  const baseIds=new Set(BASE_ENT.map(e=>e.id));
  D.entities=BASE_ENT.map(e=>cl[e.id]?{...e, ...cl[e.id], members:cl[e.id].members||e.members}:e)
    .concat(Object.values(cl).filter(c=>c&&c.manual&&!baseIds.has(c.id)));
  const invIds=new Set(BASE_INV.map(v=>v.id)); DELETED=[];
  const all=BASE_INV.map(v=>{ const o=iv[v.id]; if(!o) return v;
      const x={...v, ...o, obAmount:v.amount, obDate:v.invoice_date}; return x; })
    .concat(Object.values(iv).filter(x=>x&&x.manual&&!invIds.has(x.id)).map(x=>({...x})));
  all.forEach(v=>{ if(v.year&&v.month){ v.invoice_date=v.invoice_date||`${v.year}-${String(v.month).padStart(2,"0")}-01`; v.alert_date=alertDateOf(v.year,v.month); v.tracked=isTracked(v.year,v.month); v.col=`${MONTHS[v.month-1].slice(0,3)}'${String(v.year).slice(2)}`; } });
  D.invoices=all.filter(v=>!v.deleted); DELETED=all.filter(v=>v.deleted);
}
function reindex(removed){
  if(removed) REMOVED = removed;
  E = Object.fromEntries(D.entities.map(e=>[e.id,e]));
  INV = Object.fromEntries(D.invoices.concat(REMOVED).concat(DELETED).map(v=>[v.id,v]));
}
reindex([]);
function migrateIds(o){
  if(!o) return 0; let n=0; const m=k=>{ if(OLD2NEW[k]){ n++; return OLD2NEW[k]; } return k; };
  ["status","dates"].forEach(f=>{ if(o[f]&&typeof o[f]==="object"){ const x={}; Object.entries(o[f]).forEach(([k,v])=>{ x[m(k)]=v; }); o[f]=x; } });
  (o.sent||[]).forEach(s=>{ if(s.id) s.id=m(s.id); });
  (o.history||[]).forEach(h=>{ if(h.id) h.id=m(h.id); });
  (o.replies||[]).forEach(r=>{ if(r.invoice) r.invoice=m(r.invoice); });
  return n;
}
function loadDataFrom(o){   // put an uploaded Order Book (saved in state or a backup) in place of the built-in one, then the manual changes on top
  if(o && o.data && Array.isArray(o.data.invoices) && Array.isArray(o.data.entities)){ BASE_INV=o.data.invoices; BASE_ENT=o.data.entities; }
  else { BASE_INV=JSON.parse(JSON.stringify(ORIG.invoices)); BASE_ENT=JSON.parse(JSON.stringify(ORIG.entities)); }
  OVL={inv:(o&&o.inv)||{}, client:(o&&o.client)||{}};
  applyOverlay();
  reindex((o && o.removedInv) || []);
}
function refreshData(){ OVL={inv:S.inv||{}, client:S.client||{}}; applyOverlay(); reindex(); }
const isCurrent = e => !!e && e.current!==false;            // V1.7: Order Book clients not enabled as current stay "backend only"
const sendTimeOf = e => (S && S.sendTime && e && S.sendTime[e.id]) || "09:30";   // V1.7: per-client sending time (IST)
const STATUSES = ["Upcoming","Alert Sent","Invoice Raised","Paid / Collected","On Hold","Cancelled"];
const ST_ICON = {"Upcoming":"◷","Alert Sent":"✉","Invoice Raised":"✓","Paid / Collected":"✓✓","On Hold":"❚❚","Cancelled":"✕","Historical":"—"};
const OPEN = new Set(["Upcoming","Alert Sent","On Hold"]);
const NEEDS_DATE = new Set(["Invoice Raised","Paid / Collected"]);
const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const SUPER_ADMIN = "siddharth.gupta@univariety.com";
const ROLE_LABEL = {super:"Super admin", admin:"Admin"};
/* V1.7: two roles only. Admin = day-to-day work; Super admin = also the system controls (email switches, Gmail connection,
   change history, data checks, feedback inbox, users, usage & credits, API keys, restoring deleted invoices). */
const ADMIN_P = {templates:true, recipients:true, upload:true, people:true, reminders:true, invoices:true,
  feedbackInbox:false, connection:false, system:false, history:false, dataChecks:false, users:false, credits:false, apikeys:false, restore:false, resend:false};
const PERMS = {super:Object.fromEntries(Object.keys(ADMIN_P).map(k=>[k,true])), admin:ADMIN_P};
PERMS.member=ADMIN_P;   // any old Member account is treated as Admin (the database is updated by the V1.7 SQL)
const PLACEHOLDERS = ["{Client Name}","{Account Manager}","{Supporting Person}","{Amount}","{Invoice Month}","{Invoice Date}","{Alert Date}","{Due Date}","{Days Left}","{Days Overdue}","{Reminder Number}"];
const PAY_DAYS = 30;   // client has 30 days to pay; the raised date counts as day 1
const DEFAULT_TEMPLATE = {id:"std", name:"Standard alert", locked:true,
  subject:"Upcoming Invoice - {Client Name}",
  body:`Dear {Account Manager},

This email is to inform you that there is an upcoming invoice for {Client Name} amounting to {Amount} in {Invoice Month} (invoice date: {Invoice Date}).

Please review the account and initiate any client conversations required before the invoice is raised.

Regards,
NEXUS
Client Success Operations, Univariety

This is an automated alert from NEXUS.`};
const REMINDER_TEMPLATE = {id:"rem", name:"Standard reminder", locked:true,
  subject:"Reminder: Upcoming Invoice - {Client Name}",
  body:`Dear {Account Manager},

This is a reminder that there is an upcoming invoice for {Client Name} amounting to {Amount} in {Invoice Month} (invoice date: {Invoice Date}, {Days Left} days from today).

Please make sure any client conversations needed before the invoice is raised are complete.

Regards,
NEXUS
Client Success Operations, Univariety

This is an automated reminder from NEXUS.`};
const OVERDUE_TEMPLATE = {id:"od", name:"Standard overdue reminder", locked:true,
  subject:"Overdue Invoice - {Client Name}",
  body:`Dear {Account Manager},

The invoice for {Client Name} amounting to {Amount} for {Invoice Month} was due for payment on {Due Date} and is now {Days Overdue} days overdue.

Please follow up with the client to get the payment collected, and update the status in NEXUS once it is received.

Regards,
NEXUS
Client Success Operations, Univariety

This is an automated reminder from NEXUS.`};
const CONFIRM_TEMPLATE = {id:"cf", name:"Confirm invoice (25 days before)", locked:true, system:true,
  subject:"Action needed: confirm the {Invoice Month} invoice - {Client Name}",
  body:`Dear {Account Manager},

The invoice for {Client Name} amounting to {Amount} is due to be raised on {Invoice Date} ({Days Left} days from today).

Please confirm in NEXUS whether finance can go ahead and raise it:

Confirm — raise as planned: {Confirm Link}
Hold — do not raise yet: {Hold Link}

If anything has changed (amount, timing, the client's situation), choose Hold and add a note so the team knows why.

Regards,
NEXUS
Client Success Operations, Univariety

This is an automated request from NEXUS.`};
const RENEWAL_TEMPLATE = {id:"rn", name:"Renewal due (90 days before contract ends)", locked:true, system:true,
  subject:"Renewal due: contract ends {Contract End} - {Client Name}",
  body:`Dear {Account Manager},

The {Contract Type} contract with {Client Name} ends on {Contract End} ({Days Left} days from today).

Please start the renewal conversation now so there is enough time to agree terms, prepare the proposal and update the Order Book.

Once the renewal (or upsell) is signed, record it on the client page in NEXUS — invoices after {Contract End} stay "projected" and get no alerts until then.

Regards,
NEXUS
Client Success Operations, Univariety

This is an automated alert from NEXUS.`};
const LOCKED_TPL = {std:DEFAULT_TEMPLATE, rem:REMINDER_TEMPLATE, od:OVERDUE_TEMPLATE, cf:CONFIRM_TEMPLATE, rn:RENEWAL_TEMPLATE};
const NEXUS_URL = "https://nexus-invoicealerts.netlify.app";
/* V1.7 fixed alerts: not switchable, always To = Account Manager + Supporting person (no CC) */
const FIXED_STEPS = {C25:{id:"C25", kind:"pre", unit:"d", n:25, fixed:true, confirm:true, tpl:"cf", label:"Confirm invoice (25 days before)"},
                     RN90:{id:"RN90", kind:"renewal", unit:"d", n:90, fixed:true, renewal:true, tpl:"rn", label:"Renewal due (90 days before contract ends)"}};
/* reminder steps: R1 is the fixed 2-month alert; the rest are switched on per scope */
const DEFAULT_STEPS = [
  {id:"R1", kind:"pre", unit:"m", n:2, fixed:true},
  {id:"M3", kind:"pre", unit:"m", n:3},
  {id:"D30", kind:"pre", unit:"d", n:30},
  {id:"D7", kind:"pre", unit:"d", n:7},
  {id:"O1", kind:"post", unit:"d", n:1},
  {id:"O7", kind:"post", unit:"d", n:7},
  {id:"O15", kind:"post", unit:"d", n:15},
  {id:"O30", kind:"post", unit:"d", n:30}];
const stepLabel = st => st.label ? st.label : st.kind==="pre" ? (st.n+" "+(st.unit==="m"?(st.n===1?"month":"months"):(st.n===1?"day":"days"))+" before invoice"+(st.fixed?" (main alert)":"")) : (st.n+" "+(st.n===1?"day":"days")+" after due date");
const todayISO = ()=>{const d=new Date();return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0")};

/* ---------- SHA-256 (prototype password check) ---------- */
function sha256(ascii){function r(v,a){return(v>>>a)|(v<<(32-a))}const mp=Math.pow,mw=mp(2,32);let res="",words=[],bl=ascii.length*8,hash=[],k=[],pc=0,ic={};
 ascii=unescape(encodeURIComponent(ascii));bl=ascii.length*8;
 for(let c=2;pc<64;c++){if(!ic[c]){for(let i=0;i<313;i+=c)ic[i]=c;hash[pc]=(mp(c,.5)*mw)|0;k[pc++]=(mp(c,1/3)*mw)|0}}
 ascii+="\x80";while(ascii.length%64-56)ascii+="\x00";
 for(let i=0;i<ascii.length;i++){const j=ascii.charCodeAt(i);words[i>>2]|=j<<((3-i)%4)*8}
 words[words.length]=((bl/mw)|0);words[words.length]=bl;
 for(let j=0;j<words.length;){const w=words.slice(j,j+=16),oh=hash;hash=hash.slice(0,8);
  for(let i=0;i<64;i++){const w15=w[i-15],w2=w[i-2],a=hash[0],e=hash[4];
   const t1=hash[7]+(r(e,6)^r(e,11)^r(e,25))+((e&hash[5])^((~e)&hash[6]))+k[i]+(w[i]=(i<16)?w[i]:(w[i-16]+(r(w15,7)^r(w15,18)^(w15>>>3))+w[i-7]+(r(w2,17)^r(w2,19)^(w2>>>10)))|0);
   const t2=(r(a,2)^r(a,13)^r(a,22))+((a&hash[1])^(a&hash[2])^(hash[1]&hash[2]));
   hash=[(t1+t2)|0].concat(hash);hash[4]=(hash[4]+t1)|0;hash.length=8}
  for(let i=0;i<8;i++)hash[i]=(hash[i]+oh[i])|0}
 for(let i=0;i<8;i++)for(let j=3;j+1;j--){const b=(hash[i]>>(j*8))&255;res+=((b<16)?0:"")+b.toString(16)}return res}

/* ---------- state ---------- */
const KEY="hygieia_proto_v11";
function freshState(){return{
  user:null, tab:"overview", clientId:null, settingsTab:"account", asOf:todayISO(), master:false, testMode:true,
  entOn:Object.fromEntries(D.entities.map(e=>[e.id,false])),
  status:Object.fromEntries(D.invoices.map(v=>[v.id, v.tracked?"Upcoming":"Historical"])),
  dates:{}, history:[], sent:[], feedback:[], recip:{}, replies:[], logTab:"sent", conn:{url:"",secret:"",info:null}, lastBackup:null, changesSinceBackup:0,
  data:null, removedInv:[], nameMap:null, dataMeta:null, lastImport:null, ovTab:"overview",
  accounts:CLOUD?JSON.parse(JSON.stringify(CLOUD.accounts)):Object.fromEntries(D.accounts.map(a=>[a.email,{...a}])),
  templates:[DEFAULT_TEMPLATE, REMINDER_TEMPLATE, OVERDUE_TEMPLATE], defaultTpl:"std", entTpl:{},
  team:JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(D.team).map(([k,p])=>[k,{...p,active:true}])))), assign:{}, alwaysCc:[],
  steps:JSON.parse(JSON.stringify(DEFAULT_STEPS)), stepTpl:{}, rem:{all:{}, ent:{}, inv:{}}, period:"fy", remFilter:"all", mig16:true,
  sendTime:{}, usage:{}, inv:{}, client:{}, pay:{}, conf:{}, backend:{}, ignored:{}, contract:{}, ctab:"inv",
  f:{...BLANK_F}, cq:"", cfilter:"all", pq:""
};}
const BLANK_F = {q:"",status:"open",upcoming:"",from:"",to:"",overdue:"",am:"",sb:"",amt:"",bucket:"",period:"",kind:"",pay:"",mfrom:"",mto:""};
let S;
let storageOK=false;
const SCHEMA=1;
const KEEP=["master","testMode","entOn","status","dates","history","sent","feedback","recip","replies","conn","templates","defaultTpl","entTpl","lastBackup","changesSinceBackup","data","removedInv","nameMap","dataMeta","lastImport","team","assign","alwaysCc","steps","stepTpl","rem","mig16","sendTime","usage","inv","client","pay","conf","backend","ignored","contract","mig17","finMap","fin","finUnknown","branch"];
function mergeState(base, o, {keepAccounts=true}={}){
  const n={...base};
  KEEP.forEach(k=>{ if(o[k]===undefined) return;
    if(["entOn","status","dates","recip","entTpl"].includes(k)) n[k]={...base[k], ...Object.fromEntries(Object.entries(o[k]).filter(([id])=> k==="status"||k==="dates" ? (id in INV) : k==="entTpl"||k==="recip"||k==="entOn" ? (id in E) : true))};
    else n[k]=o[k]; });
  if(keepAccounts && o.accounts) n.accounts={...base.accounts, ...o.accounts};
  n.templates=(n.templates||[]).map(x=>LOCKED_TPL[x.id]||x);
  ["od","rem","std"].forEach(id=>{ if(!n.templates.some(x=>x.id===id)) n.templates.unshift(LOCKED_TPL[id]); });
  if(o.team) n.team={...base.team, ...o.team};
  if(o.steps) n.steps=DEFAULT_STEPS.filter(d=>!o.steps.some(x=>x.id===d.id)).concat(o.steps).map(x=>x.id==="R1"?{...DEFAULT_STEPS[0]}:x);
  n.rem={all:{},ent:{},inv:{},...(o.rem||{})};
  if(o.assign) n.assign=Object.fromEntries(Object.entries(o.assign).filter(([id])=>id in E));
  if(n.accounts&&n.accounts[SUPER_ADMIN]) n.accounts[SUPER_ADMIN]={...n.accounts[SUPER_ADMIN], role:"super", active:true};
  return n;
}
let orphanIds=[], migratedCount=0;
(function load(){
  let o=null;
  if(CLOUD){ o=CLOUD.state; storageOK=true; }
  else try{ const raw=localStorage.getItem(KEY); storageOK=true; if(raw) o=JSON.parse(raw); }catch(e){ o=null; }
  if(o){ migratedCount=migrateIds(o); loadDataFrom(o); }
  S=freshState();
  if(o){ orphanIds=Object.keys(o.status||{}).filter(id=>!(id in INV)); S=mergeState(S,o); }
  ensureRoles();
  if(o && !o.mig16){ migrate16(); }
  if(o && (migratedCount || !o.mig16)){ if(CLOUD) CLOUD.save(S); else try{ const x={...S}; delete x.user; localStorage.setItem(KEY,JSON.stringify(x)); }catch(e){} }
})();
function ensureRoles(){   // Siddharth is always the super admin; everyone else is admin or member
  Object.values(S.accounts).forEach(a=>{ if(a.email===SUPER_ADMIN) a.role="super"; else if(a.role==="super"||a.role==="member") a.role="admin"; if(a.active===undefined) a.active=true; });
}
function migrate16(){   // V1.6: Ashwini (finance) is no longer copied by default; remove her from custom lists that inherited her
  const fin=D.finance.email.toLowerCase(); const hit=[];
  Object.entries(S.recip).forEach(([id,o])=>{ if(!o) return;
    const inCc=o.cc.some(p=>p.email.toLowerCase()===fin), inTo=o.to.some(p=>p.email.toLowerCase()===fin);
    if(inCc){ o.cc=o.cc.filter(p=>p.email.toLowerCase()!==fin); hit.push(id); }
    if(inTo && o.to.length>1){ o.to=o.to.filter(p=>p.email.toLowerCase()!==fin); if(!hit.includes(id)) hit.push(id); }
  });
  const ts=new Date().toLocaleString("en-IN",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Kolkata"});
  hit.forEach(id=>S.history.unshift({ts,id:null,ent:id,from:"",to:"Removed "+D.finance.name+" (no longer copied by default — V1.6)",by:"NEXUS (update)"}));
  S.mig16=true; S.mig16Hits=hit;
}
function save(noCount){ if(!noCount) S.changesSinceBackup=(S.changesSinceBackup||0)+1; if(CLOUD){ CLOUD.save(S); return; } if(!storageOK) return;
  const o={...S}; delete o.user;
  try{localStorage.setItem(KEY,JSON.stringify(o))}catch(e){
    try{o.feedback=S.feedback.map(f=>({...f,shots:f.shots.map(s=>({name:s.name,dropped:true}))}));localStorage.setItem(KEY,JSON.stringify(o))}catch(e2){}
  }}

/* ---------- helpers ---------- */
const esc = s => String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const inr = n => n==null?"—":new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",minimumFractionDigits:0,maximumFractionDigits:(Math.round(n*100)%100? 2:0)}).format(n);
const monthYear = v => MONTHS[v.month-1]+" "+v.year;
const shortMY = v => MONTHS[v.month-1].slice(0,3)+" "+v.year;
const fmtDate = iso => {if(!iso) return "—"; const [y,m,d]=iso.split("-").map(Number);return d+" "+MONTHS[m-1].slice(0,3)+" "+y};
const dayNum = iso => {const [y,m,d]=iso.split("-").map(Number);return Date.UTC(y,m-1,d)/864e5};
const daysTo = iso => dayNum(iso)-dayNum(S.asOf);
const plus = (iso,n)=>{const d=new Date((dayNum(iso)+n)*864e5);return d.toISOString().slice(0,10)};
const person = k => (k && S.team[k]) || null;
const teamList = (all) => Object.entries(S.team).filter(([k,p])=>all||p.active!==false).map(([k,p])=>({key:k,...p})).sort((a,b)=>a.name.localeCompare(b.name));
const personByEmail = em => { em=String(em||"").toLowerCase(); return Object.values(S.team).find(p=>p.email.toLowerCase()===em) || null; };
const amKey = e => (S.assign[e.id] && "am" in S.assign[e.id]) ? S.assign[e.id].am : (e.am||"");
const sbKey = e => (S.assign[e.id] && "sb" in S.assign[e.id]) ? S.assign[e.id].sb : (e.sb||"");
const pName = k => person(k) ? person(k).name : (k||"");
const amName = e => pName(amKey(e)) || "No manager";
const sbName = e => pName(sbKey(e)) || "None";
const stCls = s => "st st-"+s.replace(/[^A-Za-z]/g,"");
const stChip = s => `<span class="${stCls(s)}"><i aria-hidden="true">${ST_ICON[s]}</i>${esc(s)}</span>`;
const nowStamp = () => new Date().toLocaleString("en-IN",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Kolkata"});
const me = () => S.accounts[S.user];
const can = p => !!(me() && PERMS[me().role] && PERMS[me().role][p]);
const sum = a => a.reduce((t,v)=>t+v.amount,0);
const plural = (n,w)=>n+" "+(n===1?w:(/y$/.test(w)&&!/[aeiou]y$/.test(w)?w.slice(0,-1)+"ies":/s$/.test(w)?w+"es":w+"s"));

function defaultRecipients(e){
  const am = person(amKey(e)), sb = person(sbKey(e));
  const to = am ? [am] : [], cc = [];
  const has = p => to.concat(cc).some(x=>x.email.toLowerCase()===p.email.toLowerCase());
  if (sb && !has(sb)) cc.push(sb);
  (S.alwaysCc||[]).map(person).filter(p=>p && p.active!==false).forEach(p=>{ if(!has(p)) cc.push(p); });
  return {to:to.map(p=>({name:p.name,email:p.email})), cc:cc.map(p=>({name:p.name,email:p.email})), missing: !am ? "No Account Manager assigned" : null};
}
function recipients(e){
  const o=S.recip[e.id];
  if(!o) return {...defaultRecipients(e), custom:false};
  return {to:o.to, cc:o.cc, custom:true, missing: o.to.length? null : "No one in the To line"};
}
const nameList = ps => ps.length<=1 ? (ps[0]?ps[0].name:"") : ps.slice(0,-1).map(p=>p.name).join(", ")+" and "+ps[ps.length-1].name;
function tplFor(entId){ const id = S.entTpl[entId] || S.defaultTpl; return S.templates.find(t=>t.id===id) || DEFAULT_TEMPLATE; }
function tplForStep(v, st){
  if(!st || st.id==="R1") return tplFor(v.entity);
  if(st.tpl) return LOCKED_TPL[st.tpl];
  const id=S.stepTpl[st.id] || (st.kind==="post"?"od":"rem");
  return S.templates.find(t=>t.id===id) || LOCKED_TPL[st.kind==="post"?"od":"rem"];
}
function fill(text, v, st){
  const e = E[v.entity], due = dueDateOf(v);
  let rn="1"; if(st){ const sc=schedule(v).filter(x=>x.st.kind===st.kind); const i=sc.findIndex(x=>x.st.id===st.id); if(i>=0) rn=String(i+1); }
  const map = {"{Client Name}":e.name,"{Account Manager}":nameList((st&&st.fixed&&st.tpl?fixedRecipients(e):recipients(e)).to)||amName(e),"{Supporting Person}":sbName(e),"{Amount}":inr(v.amount),
    "{Invoice Month}":monthYear(v),"{Invoice Date}":fmtDate(v.invoice_date),"{Alert Date}":fmtDate(v.alert_date),
    "{Due Date}":due?fmtDate(due):fmtDate(plus(v.invoice_date,PAY_DAYS-1)),"{Days Left}":String(Math.max(0,daysTo(v.invoice_date))),
    "{Days Overdue}":String(v.renewal?0:isOverdueInv(v)?overdueDays(v):0),"{Reminder Number}":rn,
    "{Confirm Link}":NEXUS_URL+"/#confirm="+encodeURIComponent(v.id),"{Hold Link}":NEXUS_URL+"/#hold="+encodeURIComponent(v.id),
    "{Contract End}":v.contract?fmtDate(v.contract.end):"","{Contract Type}":v.contract?(v.contract.type||"current"):""};
  return text.replace(/\{[^{}]+\}/g, m => m in map ? map[m] : m);
}
/* ---------- payment due date (30 days, raised date = day 1) ---------- */
function raisedInfo(v){
  const d=S.dates[v.id]||{}, s=S.status[v.id];
  if(d.raised) return {date:d.raised, confirmed:true};
  if(!v.tracked || s==="Cancelled" || s==="Paid / Collected") return null;
  if(v.invoice_date<=S.asOf) return {date:v.invoice_date, confirmed:false};   // rule: invoices are raised on the 1st
  return null;
}
const dueDateOf = v => { const r=raisedInfo(v); return r ? plus(r.date, PAY_DAYS-1) : null; };
const isOverdueInv = v => v.tracked && !["Paid / Collected","Cancelled","On Hold"].includes(S.status[v.id]) && !!dueDateOf(v) && dueDateOf(v) < S.asOf;
const overdueDays = v => -daysTo(dueDateOf(v));
function bucket(v){
  const s=S.status[v.id];
  if(s==="Cancelled") return "cancelled"; if(s==="On Hold") return "hold"; if(s==="Paid / Collected") return "collected";
  if(isOverdueInv(v)) return "overdue";
  if(s==="Invoice Raised") return "raised";
  if(v.invoice_date<=S.asOf) return "unconfirmed";
  return s==="Alert Sent" ? "alerted" : "upcoming";
}
const BUCKETS = [["upcoming","Upcoming, no alert yet","#6c757d"],["alerted","Alert sent, invoice not yet due","#2196f3"],["unconfirmed","Invoice month started, not marked raised","#ff9800"],
  ["raised","Raised, within 30 days","#403a81"],["overdue","Overdue (past 30 days)","#d42941"],["collected","Paid / Collected","#2e7d32"],["hold","On Hold","#8d6e63"],["cancelled","Cancelled","#adb5bd"]];
function payState(v){
  if(!v.tracked) return "";
  const b=bucket(v), due=dueDateOf(v), ri=raisedInfo(v), nc=ri&&!ri.confirmed?` <span class="flag warn">raised date not confirmed</span>`:"";
  if(b==="overdue") return `<span class="due">Overdue ${plural(overdueDays(v),"day")} (payment was due ${fmtDate(due)})</span>${nc}`;
  if(b==="raised"||b==="unconfirmed"){ const dl=daysTo(due); return `<span class="${dl<=7?"soon":""}">Payment due ${fmtDate(due)}${dl===0?" (today)":" · in "+plural(dl,"day")}</span>${nc}`; }
  return "";
}
/* ---------- V1.7 finance: names from finance's workbook → NEXUS client ---------- */
function finNorm(s){ return String(s==null?"":s).replace(/&amp;/g,"&").replace(/[\u2012\u2013\u2014]/g,"-").replace(/[\u2018\u2019\u201a`´]/g,"'").replace(/\s+/g," ").trim().toLowerCase(); }
function finClient(name){   // → client id, "__ignore" (not a client) or null (unknown)
  const n=finNorm(name); if(!n) return null;
  const fm=S.finMap||{}; if(fm[n]) return fm[n]==="__ignore"||E[fm[n]]?fm[n]:null;
  for(const k in fm){ if(k.startsWith("prefix:") && n.startsWith(k.slice(7))) return fm[k]==="__ignore"||E[fm[k]]?fm[k]:null; }   // e.g. every campus name starting with a group's name
  const ob=(typeof baseNameMap==="function"?baseNameMap():{})[n]; if(ob&&E[ob]) return ob;
  const hit=D.entities.find(e=>finNorm(e.name)===n||e.members.some(m=>finNorm(m)===n)); return hit?hit.id:null;
}
/* ---------- V1.7 payment engine: what finance received, applied to the Order Book (decided with Siddharth, 16–20 Dec 2026)
   • From Jan 2026, per client. Money billed beyond the Order Book (last year's balance, add-ons such as a signup fee) is settled FIRST.
   • The rest of the money received is applied to Order Book invoices oldest first → Paid / Part-paid / Not received.
   • TDS the client deducted counts as received; an invoice marked "GST included" is expected without its 18%.
   • Projected invoices (after the last contract ended) are not expected. Credit notes reduce what finance billed. ---------- */
const ALLOC_FROM="2026-01-01";
function netAmount(v){ const o=(S.inv&&S.inv[v.id])||{}; let a=v.amount; if(o.gst) a=Math.round(a/1.18*100)/100; return a; }
const ymKey=(y,m)=>y*100+m, ymOfDate=d=>+d.slice(0,4)*100+ +d.slice(5,7);
let ALLOC_CACHE=null;
function finAlloc(eid){
  if(!ALLOC_CACHE||ALLOC_CACHE.v!==allocVersion()) ALLOC_CACHE={v:allocVersion(), m:{}};
  if(ALLOC_CACHE.m[eid]) return ALLOC_CACHE.m[eid];
  const lines=((S.fin&&S.fin.lines)||[]).filter(l=>l.client===eid&&l.date>=ALLOC_FROM);
  const today=ymOfDate(S.asOf), lastInv=lines.reduce((a,l)=>Math.max(a,ymOfDate(l.date)),0);
  const ob=D.invoices.filter(v=>v.entity===eid&&ymKey(v.year,v.month)>=ymOfDate(ALLOC_FROM)&&invKind(v)!=="projected").sort((a,b)=>a.year-b.year||a.month-b.month);
  const expOf=v=>Math.max(0,netAmount(v)-((S.inv&&S.inv[v.id]&&S.inv[v.id].tds)||0));
  const billed=lines.reduce((a,l)=>a+l.amount,0);
  const obToDate=ob.filter(v=>ymKey(v.year,v.month)<=Math.max(today,lastInv)).reduce((a,v)=>a+netAmount(v),0);
  const outside=Math.max(0,Math.round((billed-obToDate)*100)/100);
  // payments in date order (month level)
  const pays=[]; lines.forEach(l=>l.pays.forEach(([y,m,a])=>pays.push({k:ymKey(y,m),a})));
  ob.forEach(v=>{ const t=(S.inv&&S.inv[v.id]&&S.inv[v.id].tds)||0; if(t) pays.push({k:ymKey(v.year,v.month),a:0,tds:t,id:v.id}); });
  pays.sort((a,b)=>a.k-b.k);
  const received=pays.reduce((a,p)=>a+p.a,0);
  const res={eid, outside, outsideLeft:outside, received, billed, inv:{}, advance:0};
  ob.forEach(v=>res.inv[v.id]={expected:expOf(v), got:0, paidMonth:null});
  let qi=0; const queue=ob.map(v=>v.id);
  pays.forEach(p=>{ let amt=p.a;
    if(p.tds){ const r=res.inv[p.id]; r.got+=p.tds; return; }    // TDS settles its own invoice
    const take=Math.min(amt,res.outsideLeft); res.outsideLeft-=take; amt-=take;
    while(amt>0.5&&qi<queue.length){ const r=res.inv[queue[qi]]; const need=r.expected-r.got; if(need<=0.5){ qi++; continue; }
      const t=Math.min(need,amt); r.got+=t; amt-=t; if(r.expected-r.got<=0.5){ const v=INV[queue[qi]]; r.paidMonth=Math.max(p.k, ymKey(v.year,v.month)); qi++; } }   // money that came before the invoice month was an advance
    res.advance+=Math.max(0,amt);
  });
  Object.entries(res.inv).forEach(([id,r])=>{ r.left=Math.max(0,Math.round((r.expected-r.got)*100)/100); r.state=r.left<=0.5?"paid":r.got>0.5?"part":"none"; });
  return ALLOC_CACHE.m[eid]=res;
}
function allocVersion(){ return (S.fin?S.fin.at:"")+"|"+(S.asOf||"")+"|"+D.invoices.length+"|"+JSON.stringify(S.inv||{}).length+"|"+JSON.stringify(S.contract||{}).length; }
const finInv = v => (S.fin ? (finAlloc(v.entity).inv[v.id]||null) : null);
/* ---------- V1.7 contracts: New / Renewal / Upsell, from the Order Book (Contract Period, Renewal Date, New/Renewal) + manual edits ---------- */
const MON_ANY={jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,agu:8,sep:9,sept:9,oct:10,nov:11,dec:12};
function parseDatePart(t, isEnd){   // "05 Jul'23", "Jul 2023", "31 Oct'25", "16 May'24"
  const m=String(t||"").match(/(\d{1,2})?\s*([A-Za-z]{3,4})[a-z]*[\s'’.\-]*(\d{4}|\d{2})\b/);
  if(!m) return null; const mo=MON_ANY[m[2].toLowerCase()]||MON_ANY[m[2].slice(0,3).toLowerCase()]; if(!mo) return null;
  let y=+m[3]; if(y<100) y+=2000;
  const last=new Date(Date.UTC(y,mo,0)).getUTCDate(); const d=m[1]?Math.min(+m[1],last):(isEnd?last:1);
  return `${y}-${String(mo).padStart(2,"0")}-${String(d).padStart(2,"0")}`;
}
function parseContract(str){
  if(!str) return null; const parts=String(str).split(/\s*[-–]\s*(?=\d{1,2}\s*[A-Za-z]|[A-Za-z]{3})|\s+to\s+/i).map(x=>x.trim()).filter(Boolean);
  const start=parseDatePart(parts[0],false), end=parts[1]?parseDatePart(parts[1],true):null;
  return start?{start,end}:null;
}
function normType(t){ t=String(t||"").toLowerCase(); return /upsell/.test(t)?"Upsell":/renew/.test(t)&&!/new\s*\//.test(t)?"Renewal":/renew/.test(t)?"Renewal":/new/.test(t)?"New":null; }
function contractsOf(eid){   // manual list (S.contract) wins over the Order Book; each contract closes when the next one starts
  const e=E[eid]; if(!e) return [];
  const man=S.contract&&S.contract[eid];
  const list=(man&&Array.isArray(man.list)?man.list:(e.ob_contracts||[])).filter(c=>c&&c.start).map(c=>({...c})).sort((a,b)=>a.start.localeCompare(b.start));
  list.forEach((c,i)=>{ const nx=list[i+1]; c.effEnd=c.end||null; if(nx && (!c.effEnd || c.effEnd>=nx.start)){ c.effEnd=plus(nx.start,-1); c.replacedBy=nx.type||"next"; } });
  return list;
}
const contractLost = eid => !!(S.contract&&S.contract[eid]&&S.contract[eid].lost);
function invKind(v){   // contracted | projected | nocontract
  const o=S.inv&&S.inv[v.id]; if(o&&o.kind) return o.kind;
  const cs=contractsOf(v.entity); if(!cs.length) return contractLost(v.entity)?"projected":"nocontract";
  const ym=v.year*100+v.month, Y=d=>+d.slice(0,4)*100+ +d.slice(5,7);
  if(ym<Y(cs[0].start)) return "contracted";
  // within a contract, or in the gap just before the next one starts (advance billing for a renewal) = contracted;
  // only months after the LAST contract has ended are projected
  const last=cs[cs.length-1];
  return (last.effEnd && ym>Y(last.effEnd)) ? "projected" : "contracted";
}
/* ---------- reminder engine ---------- */
const stepById = id => FIXED_STEPS[id] || S.steps.find(x=>x.id===id);
const remSet = v => S.rem.inv[v.id] ? {set:S.rem.inv[v.id], source:"invoice"} : S.rem.ent[v.entity] ? {set:S.rem.ent[v.entity], source:"client"} : {set:S.rem.all, source:"default"};
const entRemSet = id => S.rem.ent[id] ? {set:S.rem.ent[id], source:"client"} : {set:S.rem.all, source:"default"};
function stepDate(v, st){
  if(st.id==="R1") return v.alert_date;
  if(st.renewal) return plus(v.invoice_date,-st.n);
  if(st.kind==="pre"){
    if(st.unit==="m"){ let y=v.year, m=v.month-st.n; while(m<1){m+=12;y--;} return `${y}-${String(m).padStart(2,"0")}-01`; }
    return plus(v.invoice_date,-st.n);
  }
  const due=dueDateOf(v); return due ? plus(due, st.n) : null;
}
function schedule(v){   // every reminder that applies to this invoice, in date order
  if(v.renewal) return [{st:FIXED_STEPS.RN90, on:null, date:stepDate(v,FIXED_STEPS.RN90)}];
  const list=[{st:stepById("R1"), on:null},{st:FIXED_STEPS.C25, on:null}].concat(Object.entries(remSet(v).set).map(([id,on])=>({st:stepById(id), on})).filter(x=>x.st));
  return list.map(x=>({...x, date:stepDate(v,x.st)})).sort((a,b)=>(a.st.kind===b.st.kind?0:a.st.kind==="pre"?-1:1)||(a.date||"9999").localeCompare(b.date||"9999"));
}
const sentFor = (v, st) => S.sent.find(s=>s.id===v.id && (s.step||"R1")===st.id && !s.dupe) || S.sent.find(s=>s.id===v.id && (s.step||"R1")===st.id) || null;
function stepState(v, x){   // sent | due | scheduled | skipped | missed | stopped | na
  const st=x.st, s=S.status[v.id];
  if(!v.tracked) return "na";
  if(st.renewal){ if(sentFor(v,st)) return "sent"; if(x.date>S.asOf) return "scheduled"; return v.invoice_date<S.asOf ? "missed" : "due"; }
  if(invKind(v)==="projected" && !sentFor(v,st)) return "projected";   // V1.7: no alerts for invoices outside a signed contract
  if(st.confirm){
    if(sentFor(v,st)) return "sent";
    if(!["Upcoming","Alert Sent"].includes(s) || (S.conf&&S.conf[v.id])) return "stopped";
    if(x.date>S.asOf) return "scheduled";
    return v.invoice_date<=S.asOf ? "missed" : "due"; }
  if(st.id==="R1"){   // main alert keeps the V1.5 rule: status Upcoming + date reached = due (re-opened alerts become due again)
    if(s==="Upcoming") return v.alert_date<=S.asOf ? "due" : "scheduled";
    return sentFor(v,st) ? "sent" : "stopped"; }
  if(sentFor(v,st)) return "sent";
  const later = schedule(v).some(y=>y.st.kind===st.kind && y.st.id!==st.id && y.date && x.date && y.date>x.date && y.date<=S.asOf);
  if(st.kind==="pre"){
    if(!["Upcoming","Alert Sent"].includes(s)) return "stopped";
    if(x.on && x.date<x.on) return "skipped";
    if(x.date>S.asOf) return "scheduled";
    if(v.invoice_date<=S.asOf || later) return "missed";
    return "due";
  }
  if(["Paid / Collected","Cancelled","On Hold"].includes(s)) return "stopped";
  if(!x.date) return "scheduled";
  if(x.on && x.date<x.on) return "skipped";
  if(x.date>S.asOf) return "scheduled";
  if(later) return "missed";
  return "due";
}
const STATE_LABEL = {projected:"Not sent — projected (outside a signed contract)",sent:"Sent",due:"Due",scheduled:"Scheduled",skipped:"Skipped (date was before it was switched on)",missed:"Missed (a later reminder or the invoice date came first)",stopped:"Stopped (status changed)",na:"—"};
function renewalItems(){   // one pseudo-item per current client whose latest contract has an end date
  const out=[];
  D.entities.forEach(e=>{ if(!isCurrent(e) || contractLost(e.id)) return; const cs=contractsOf(e.id); const c=cs[cs.length-1];
    if(!c || !c.end) return; const end=c.end, y=+end.slice(0,4), m=+end.slice(5,7);
    out.push({id:"RN-"+e.id+"-"+end, entity:e.id, year:y, month:m, invoice_date:end, alert_date:plus(end,-90), amount:0, tracked:true, renewal:true, contract:c}); });
  return out;
}
function dueItems(){
  const out=[]; D.invoices.forEach(v=>{ if(!v.tracked) return; schedule(v).forEach(x=>{ if(stepState(v,x)==="due") out.push({v, st:x.st, date:x.date}); }); });
  renewalItems().forEach(v=>{ const x=schedule(v)[0]; if(stepState(v,x)==="due") out.push({v, st:x.st, date:x.date}); });
  return out.sort((a,b)=>a.v.invoice_date.localeCompare(b.v.invoice_date)||E[a.v.entity].name.localeCompare(E[b.v.entity].name)||a.date.localeCompare(b.date));
}
const remCount = set => ({pre:1+Object.keys(set).filter(id=>stepById(id)&&stepById(id).kind==="pre").length, post:Object.keys(set).filter(id=>stepById(id)&&stepById(id).kind==="post").length});
/* ---------- Gmail connection (Apps Script web app) ---------- */
const connected = () => CLOUD ? !!(S.conn && S.conn.info && S.conn.info.ok) : !!(S.conn && S.conn.url && S.conn.secret && S.conn.info && S.conn.info.ok);
const effTest = () => connected() ? S.conn.info.testMode : S.testMode;
const testTo = () => connected() ? S.conn.info.testRecipient : D.test_recipient;
async function api(action, payload){
  if(CLOUD) return CLOUD.mail(action, payload);   // the script address and secret stay on the server
  let res, txt;
  try{
    res = await fetch(S.conn.url, {method:"POST", body:JSON.stringify({...(payload||{}), action, secret:S.conn.secret, user:S.user}), redirect:"follow"});
    txt = await res.text();
  }catch(e){ return {ok:false, error:"Couldn’t reach the email service. Check the Web App URL, that it is deployed with access “Anyone”, and that you opened NEXUS as a downloaded file (not inside a preview)."}; }
  try{ return JSON.parse(txt); }
  catch(e){ return {ok:false, error:"The email service didn’t return a valid answer (HTTP "+res.status+"). Usually the deployment’s access isn’t set to “Anyone”, or the URL isn’t the one ending in /exec."}; }
}
function fixedRecipients(e){   // Confirm & renewal emails: everyone on the client's alert list (To + CC), all in To, no CC — except "always CC" people (finance)
  const r=recipients(e), fin=new Set((S.alwaysCc||[]).map(person).filter(Boolean).map(p=>p.email.toLowerCase())), seen=new Set(), to=[];
  r.to.concat(r.cc).forEach((p,i)=>{ const k=p.email.toLowerCase(); if(i>=r.to.length && fin.has(k)) return; if(!seen.has(k)){ seen.add(k); to.push({name:p.name,email:p.email}); } });
  return {to, cc:[], missing: to.length?null:"No one in the client’s alert recipients"};
}
function buildEmail(v, tpl, st){
  const e = E[v.entity], r = st&&st.fixed&&st.tpl ? fixedRecipients(e) : recipients(e), t = tpl || tplForStep(v, st), tm = effTest();
  const from = connected() ? {name:"NEXUS", email:S.conn.info.account, note:"until nexus@univariety.com is set up"} : D.sender;
  const actualTo = tm ? [{name:"Test recipient", email:testTo()}] : r.to;
  return {from, subject:(tm&&connected()?"[TEST] ":"")+fill(t.subject,v,st), body:fill(t.body,v,st), template:t.name, step:st?st.id:"R1",
          to:r.to, cc:r.cc, actualTo, actualCc:tm?[]:r.cc, missing:r.missing};
}
function blockReason(v, st){
  const s = S.status[v.id];
  if (!v.tracked) return "Before system start (Nov 2026)";
  if (v.renewal){ const x=schedule(v)[0], state=stepState(v,x); if(state!=="due") return state==="scheduled"?"Not due yet ("+fmtDate(x.date)+")":STATE_LABEL[state];
    if (!S.master) return "Email system is OFF"; if (!S.entOn[v.entity]) return "Alerts are OFF for this client"; return fixedRecipients(E[v.entity]).missing; }
  if (invKind(v)==="projected") return "Projected — outside a signed contract (record the renewal to enable alerts)";
  if (CLOUD && !connected()) return "Gmail not connected — see Settings → Email connection";
  if (!st || st.id==="R1"){
    if (s!=="Upcoming") return s==="Alert Sent" ? "Alert already sent" : "Status is "+s;
    if (v.alert_date > S.asOf) return "Alert date not reached ("+fmtDate(v.alert_date)+")";
  } else {
    const x=schedule(v).find(y=>y.st.id===st.id), state=x?stepState(v,x):"na";
    if (state!=="due") return state==="scheduled"&&x.date ? "Not due yet ("+fmtDate(x.date)+")" : STATE_LABEL[state]==="—"?"Not set for this invoice":STATE_LABEL[state];
  }
  if (!S.master) return "Email system is OFF";
  if (!S.entOn[v.entity]) return "Alerts are OFF for this client";
  if (st && st.fixed && st.tpl){ if(fixedRecipients(E[v.entity]).missing) return fixedRecipients(E[v.entity]).missing; }
  else if (recipients(E[v.entity]).missing) return recipients(E[v.entity]).missing;
  return null;
}
const isDue = v => v.tracked && S.status[v.id]==="Upcoming" && v.alert_date<=S.asOf;   // the main (2-month) alert
const invOf = id => D.invoices.filter(v=>v.entity===id).sort((a,b)=>a.invoice_date.localeCompare(b.invoice_date));
const nextOpen = id => invOf(id).find(v=>v.tracked && OPEN.has(S.status[v.id])) || null;
const nextAlert = id => invOf(id).find(v=>v.tracked && S.status[v.id]==="Upcoming") || null;
const lastSent = id => S.sent.find(s=>s.id===id && (s.step||"R1")==="R1") || null;
function countdown(v){
  const d = daysTo(v.alert_date);
  if (d<0) return `<span class="due">Alert overdue by ${plural(-d,"day")}</span>`;
  if (d===0) return `<span class="due">Alert due today</span>`;
  if (d<=14) return `<span class="soon">Alert in ${plural(d,"day")}</span>`;
  return `Alert in ${d} days`;
}
function cycleDays(id){ const d=S.dates[id]||{}; if(!d.raised||!d.paid) return null; return dayNum(d.paid)-dayNum(d.raised); }

/* ---------- success popup (10 s, animated tick) ---------- */
let popTimer;
function success(msg, undo){
  const root=document.getElementById("popRoot");
  root.innerHTML=`<div id="pop" role="status" aria-live="polite"><svg class="tick" viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="16"/><path d="M11 18.5l4.5 4.5L25 13.5"/></svg>
   <div class="msg">${esc(msg)}</div>${undo?`<button class="u" id="popUndo">Undo</button>`:""}<button class="x" id="popX" aria-label="Close">✕</button><div class="bar"></div></div>`;
  const close=()=>{root.innerHTML=""};
  document.getElementById("popX").onclick=close;
  if(undo) document.getElementById("popUndo").onclick=()=>{undo();close();};
  clearTimeout(popTimer); popTimer=setTimeout(close,10000);
}
function modal(html, onMount){
  const root = document.getElementById("modalRoot");
  root.innerHTML = `<div class="scrim" role="dialog" aria-modal="true"><div class="sheet">${html}</div></div>`;
  const close = ()=>{root.innerHTML=""; render();};
  root.querySelector(".scrim").addEventListener("click", e=>{ if(e.target.classList.contains("scrim")) close(); });
  root.querySelectorAll("[data-close]").forEach(b=>b.onclick=close);
  onMount && onMount(root, close);
}

/* ---------- actions ---------- */
function applyStatus(id, to, date, by){
  const from=S.status[id], prevDates={...(S.dates[id]||{})};
  S.status[id]=to;
  const d={...(S.dates[id]||{})};
  if (to==="Invoice Raised") d.raised=date;
  if (to==="Paid / Collected") d.paid=date;
  S.dates[id]=d;
  S.history.unshift({ts:nowStamp(), id, from, to, date:date||null, by:by||S.user});
  save(); render();
  return ()=>{ S.status[id]=from; S.dates[id]=prevDates; S.history.unshift({ts:nowStamp(),id,from:to,to:from,by:S.user+" (undo)"}); save(); render(); success("Status restored to "+from); };
}
function requestStatus(id, to){
  const v=INV[id], from=S.status[id]; if(from===to) return;
  const done = date => { const undo=applyStatus(id,to,date); success(`Status changed: ${E[v.entity].name} · ${shortMY(v)} → ${to}`, undo); };
  if (!NEEDS_DATE.has(to)) return done(null);
  const d=S.dates[id]||{};
  const def = to==="Paid / Collected" ? (d.paid||S.asOf) : (d.raised||S.asOf);
  modal(`<h3>${to==="Invoice Raised"?"When was the invoice raised?":"When was the payment collected?"}</h3>
    <p class="sub" style="margin:0 0 6px">${esc(E[v.entity].name)} · ${shortMY(v)} · ${inr(v.amount)}</p>
    ${to==="Paid / Collected"&&!d.raised?`<p class="why">No “Invoice Raised” date is recorded for this invoice, so collection time can’t be calculated. You can still mark it collected.</p>`:""}
    <label class="fld" for="stDate">Date</label><input class="inp" type="date" id="stDate" value="${def}" max="${S.asOf}">
    ${to==="Paid / Collected"?(()=>{ const got=payGot(id), left=Math.max(0,Math.round((netAmount(v)-got)*100)/100);
      return `${got?`<p class="why">Already recorded: ${inr(got)} received.</p>`:""}
      <label class="fld" for="stAmt">Amount received now (₹, without GST)</label><input class="inp" id="stAmt" inputmode="decimal" value="${left}">
      <label class="fld" for="stRef">Payment reference <span class="why">(UTR / cheque / receipt no. — optional)</span></label><input class="inp" id="stRef" maxlength="60">
      <div id="stPart" class="hidden"><label class="fld" for="stExp">Balance expected by <span class="why">(as finance expects)</span></label><input class="inp" type="date" id="stExp" min="${S.asOf}"></div>
      <p class="why" id="stHint"></p>`; })():""}
    <div class="err" id="stErr"></div>
    <div class="foot"><button class="btn" data-close>Cancel</button><button class="btn primary" id="stOk">Save</button></div>`,
  (root,close)=>{ const amtEl=root.querySelector("#stAmt");
   if(amtEl){ const hint=()=>{ const a=parseAmt(amtEl.value), left=netAmount(v)-payGot(id)-(a||0); const part=a!=null&&left>0.5;
     root.querySelector("#stPart").classList.toggle("hidden",!part);
     root.querySelector("#stHint").textContent = a==null?"":part?`Part payment — ${inr(left)} will still be open; the invoice stays as Invoice Raised.`:"Paid in full — the invoice becomes Paid / Collected."; };
     amtEl.oninput=hint; hint(); }
   root.querySelector("#stOk").onclick=()=>{
    const val=root.querySelector("#stDate").value;
    if(!val){root.querySelector("#stErr").textContent="Pick a date.";return;}
    if(val>S.asOf){root.querySelector("#stErr").textContent="Date can’t be in the future.";return;}
    if(to==="Paid / Collected"&&d.raised&&val<d.raised){root.querySelector("#stErr").textContent="Collection date can’t be before the raised date ("+fmtDate(d.raised)+").";return;}
    if(amtEl){ const a=parseAmt(amtEl.value); if(a==null||a<=0){ root.querySelector("#stErr").textContent="Enter the amount received."; return; }
      const left=netAmount(v)-payGot(id)-a, ref=root.querySelector("#stRef").value.trim(), exp=root.querySelector("#stExp").value||null;
      S.pay=S.pay||{}; const pr=S.pay[id]||{parts:[]}; pr.parts=(pr.parts||[]).concat([{date:val, amount:a, ref:ref||null, by:S.user, at:nowStamp()}]); pr.expectedBy=left>0.5?exp:null; S.pay[id]=pr;
      if(left>0.5){ root.innerHTML=""; S.history.unshift({ts:nowStamp(),id,from:"",to:`Part payment ${inr(a)} received${ref?" (ref "+ref+")":""} · ${inr(left)} open${exp?" · expected by "+fmtDate(exp):""}`,date:val,by:S.user});
        if(["Upcoming","Alert Sent"].includes(S.status[id])) applyStatus(id,"Invoice Raised",d.raised||val); else { save(); render(); }
        close(); success(`Part payment recorded: ${E[v.entity].name} · ${shortMY(v)}`); return; } }
    root.innerHTML=""; done(val);
  }; });
}
function toggleEnt(id,on){ S.entOn[id]=on; S.history.unshift({ts:nowStamp(),id:null,ent:id,from:on?"Alerts OFF":"Alerts ON",to:on?"Alerts ON":"Alerts OFF",by:S.user}); save(); render(); success(`Alerts ${on?"ON":"OFF"} for ${E[id].name}`); }
function recordSent(v, m, extra, st){
  const test = extra && "mode" in extra ? extra.mode==="TEST" : effTest();
  const step = st ? st.id : "R1";
  S.sent.unshift({step, sid:"s"+Date.now().toString(36)+Math.random().toString(36).slice(2,6), ts:nowStamp(), date:S.asOf, id:v.id, entity:E[v.entity].name, month:shortMY(v), amount:v.amount, subject:m.subject, template:m.template,
    to:(extra&&extra.sentTo)||m.actualTo.map(p=>p.email), cc:(extra&&extra.sentCc)||m.actualCc.map(p=>p.email), intendedTo:m.to.map(p=>p.email), intendedCc:m.cc.map(p=>p.email),
    test, by:S.user, via:extra?"gmail":"simulated", messageId:extra&&extra.messageId||null, threadId:extra&&extra.threadId||null});
  const by="NEXUS (email "+(test?"test":"live")+(extra?" – Gmail":" – simulated")+")";
  if(step==="R1"){ const from=S.status[v.id]; S.status[v.id]="Alert Sent"; S.history.unshift({ts:nowStamp(), id:v.id, from, to:"Alert Sent", by}); }
  else S.history.unshift({ts:nowStamp(), id:null, ent:v.entity, from:"", to:"Reminder sent for "+shortMY(v)+" ("+stepLabel(st)+")", by});
}
const asItem = x => x && x.v ? x : {v:x, st:stepById("R1")};
function doSend(x){ const it=asItem(x); recordSent(it.v, buildEmail(it.v,null,it.st), null, it.st); }
const sendKey = (v, st) => (!st || st.id==="R1") ? v.id : v.id+"#"+st.id;
const payloadFor = (it, resend) => { const v=it.v, st=it.st, m=buildEmail(v,null,st), t=tplForStep(v,st);
  return {key:sendKey(v,st), invoiceId:v.id, client:E[v.entity].name, to:m.to, cc:m.cc, subject:fill(t.subject,v,st), body:m.body, resend:!!resend}; };
async function refreshMode(){
  const r=await api("ping",{});
  if(CLOUD) S.conn.err=r.ok?"":r.error;
  if(!r.ok){ if(CLOUD) S.conn.info=null; return {ok:false,error:r.error}; }
  const before=S.conn.info?S.conn.info.testMode:null;
  S.conn.info={...r,checkedAt:nowStamp()}; save();
  return {ok:true, changed: before!==null && before!==r.testMode};
}
function modeChanged(){
  render();
  const live=!S.conn.info.testMode;
  modal(`<h3>Nothing was sent — the email mode changed</h3>
   <p>The Gmail script is now in <b>${live?"LIVE":"TEST"}</b> mode${live?" — emails will go to the real Account Managers, Supporting persons and Finance":" — emails will go only to "+esc(S.conn.info.testRecipient)}.</p>
   <p>NEXUS has updated. Review the email preview and send again if you’re happy.</p>
   <div class="foot"><button class="btn primary" data-close>OK</button></div>`);
}
async function sendReal(list0, resend){
  const list=list0.map(asItem), out={sent:[],failed:[]};
  const m=await refreshMode();
  if(!m.ok){ list.forEach(it=>out.failed.push({v:it.v,st:it.st,error:m.error})); return out; }
  if(m.changed){ out.modeChanged=true; return out; }
  for(let i=0;i<list.length;i+=SEND_BATCH){
    const chunk=list.slice(i,i+SEND_BATCH);
    const r=await api("send",{emails:chunk.map(it=>payloadFor(it,resend))});
    if(!r.ok){ chunk.forEach(it=>out.failed.push({v:it.v,st:it.st,error:r.error})); continue; }
    if(r.quotaLeft!=null) S.conn.info.quotaLeft=r.quotaLeft;
    r.results.forEach((x,j)=>{const it=chunk[j], v=it.v;
      if(x.ok){ recordSent(v, buildEmail(v,null,it.st), x, it.st); out.sent.push(it); }
      else if(x.duplicate){
        if(it.st.id==="R1"){ if(S.status[v.id]==="Upcoming"){S.status[v.id]="Alert Sent";S.history.unshift({ts:nowStamp(),id:v.id,from:"Upcoming",to:"Alert Sent",by:"NEXUS (already sent earlier – not re-sent)"});} }
        else if(!sentFor(v,it.st)){ const m=buildEmail(v,null,it.st); S.sent.unshift({step:it.st.id, dupe:true, sid:"s"+Date.now().toString(36)+Math.random().toString(36).slice(2,6), ts:nowStamp(), date:S.asOf, id:v.id, entity:E[v.entity].name, month:shortMY(v), amount:v.amount, subject:m.subject+" (already sent earlier — found in the Gmail log, not sent again)", template:m.template, to:[], cc:[], intendedTo:m.to.map(p=>p.email), intendedCc:m.cc.map(p=>p.email), test:false, by:S.user, via:"gmail"}); }
        out.failed.push({v,st:it.st,error:x.error}); }
      else out.failed.push({v,st:it.st,error:x.error}); });
  }
  save(); render(); return out;
}
function showFailures(out){
  if(!out.failed.length) return;
  modal(`<h3>${plural(out.failed.length,"email")} not sent</h3>${out.sent.length?`<p>${plural(out.sent.length,"email")} sent successfully.</p>`:""}
   <div class="tbl-wrap"><table><thead><tr><th>Client</th><th>Invoice</th><th>Reason</th></tr></thead><tbody>${out.failed.map(f=>`<tr><td>${esc(E[f.v.entity].name)}</td><td>${shortMY(f.v)}${f.st&&f.st.id!=="R1"?"<div class='why'>"+esc(stepLabel(f.st))+"</div>":""}</td><td>${esc(f.error)}</td></tr>`).join("")}</tbody></table></div>
   <div class="foot"><button class="btn primary" data-close>OK</button></div>`);
}
async function checkReplies(btn){
  const threads=S.sent.filter(s=>s.threadId).map(s=>({threadId:s.threadId,messageId:s.messageId}));
  if(!threads.length){ success("No Gmail-sent alerts yet, so there are no replies to check"); return; }
  if(btn){btn.disabled=true;btn.textContent="Checking…";}
  const r=await api("replies",{threads});
  if(!r.ok){ render(); modal(`<h3>Couldn’t check replies</h3><p>${esc(r.error)}</p><div class="foot"><button class="btn primary" data-close>OK</button></div>`); return; }
  let added=0;
  r.replies.forEach(x=>{ if(S.replies.some(y=>y.gmailId===x.messageId)) return;
    const s=S.sent.find(y=>y.threadId===x.threadId); if(!s) return;
    const m=String(x.from).match(/^\s*"?([^"<]*)"?\s*<([^>]+)>/); const email=(m?m[2]:x.from).trim().toLowerCase(); const nm=(m&&m[1].trim())||(personByEmail(email)||{}).name||email;
    S.replies.unshift({rid:"r"+x.messageId, gmailId:x.messageId, sid:s.sid, ts:new Date(x.date).toLocaleString("en-IN",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Kolkata"}), from:email, fromName:nm, text:x.text||"(no text)", read:false, invoice:s.id, entity:s.entity, month:s.month, subject:x.subject});
    added++; });
  S.conn.lastReplyCheck=nowStamp(); save(); render();
  success(added?plural(added,"new reply")+" received":"No new replies");
}

/* ---------- shared UI ---------- */
function mailHtml(m){
  const list = ps => ps.length? ps.map(p=>esc(p.name)+" &lt;"+esc(p.email)+"&gt;").join(", ") : "—";
  return (effTest()? `<div class="testnote">⚠ <b>Test mode is ON${connected()?" (set in the Gmail script)":""}.</b> This email will go only to ${esc(testTo())}. Intended recipients — To: ${list(m.to)} · CC: ${list(m.cc)}</div>`:"")+
  `<div class="mail"><div class="hd"><span>From</span><span>${esc(m.from.name)} &lt;${esc(m.from.email)}&gt;${m.from.note?` <span class="why">(${esc(m.from.note)})</span>`:""}</span><span>To</span><span>${list(m.actualTo)}</span><span>CC</span><span>${list(m.actualCc)}</span><span>Subject</span><span><b>${esc(m.subject)}</b></span></div><div class="bd">${esc(m.body)}</div></div>
   <p class="why" style="margin-top:6px">Template: ${esc(m.template)}</p>`;
}
function previewInvoice(v, st){
  st = st || stepById("R1");
  const isR1 = st.id==="R1", m=buildEmail(v,null,st), why=blockReason(v,st), prior=isR1?lastSent(v.id):sentFor(v,st);
  modal(`<h3>Email preview${isR1?"":" — reminder"}</h3>${!isR1?`<p class="why" style="margin:0 0 6px"><span class="flag">${esc(stepLabel(st))}</span></p>`:""}${mailHtml(m)}${why?`<p class="why">Cannot send: ${esc(why)}</p>`:""}${prior?`<p class="testnote" style="margin-top:8px">This ${isR1?"alert":"reminder"} was already sent on ${esc(fmtDate(prior.date))}.</p>`:""}
    ${connected()?`${!effTest()?`<div class="testnote" style="margin-top:10px;background:rgba(208,59,59,.12);color:var(--crit)">● <b>LIVE mode.</b> This email will go to the real recipients shown above.</div>`:""}<p class="why" style="margin-top:8px">Connected to Gmail (${esc(S.conn.info.account)}) · ${S.conn.info.quotaLeft} emails left today · mode re-checked just before sending.</p>`:(CLOUD?`<p class="why" style="margin-top:8px">Gmail is not connected, so emails can’t be sent. See Settings → Email connection.</p>`:`<p class="why" style="margin-top:8px">Not connected to Gmail — sending is simulated. Connect in Settings → Email connection.</p>`)}
    <div class="foot"><button class="btn" data-close>Close</button>${prior&&can("resend")&&connected()?`<button class="btn" id="mAgain" title="Super admin only — sends this email again and logs it">Send again</button>`:""}<button class="btn primary" id="mSend" ${why?"disabled":""}>Send ${effTest()?"test ":""}email${connected()?" via Gmail":" (simulated)"}</button></div>`,
  (root,close)=>{const ag=root.querySelector("#mAgain"); if(ag) ag.onclick=async()=>{
    if(!confirm("Send this email again to the recipients shown? It is logged in the change history.")) return;
    ag.disabled=true; ag.textContent="Sending…"; const keep=S.status[v.id];
    const out=await sendReal([{v,st}], true); close();
    if(out.modeChanged){ modeChanged(); return; }
    if(isR1&&keep&&S.status[v.id]!==keep) S.status[v.id]=keep;   // sending again never changes the status
    if(out.sent.length){ S.history.unshift({ts:nowStamp(),id:v.renewal?null:v.id,ent:v.entity,from:"",to:"Email sent again ("+stepLabel(st)+") by super admin",by:S.user}); save(); render(); success("Sent again"); } else showFailures(out); };
   const b=root.querySelector("#mSend"); if(b) b.onclick=async()=>{
    const what=(isR1?"Alert":"Reminder");
    if(!connected()){doSend({v,st});save();close();success(`${what} sent for ${E[v.entity].name} · ${shortMY(v)}`);return;}
    b.disabled=true; b.textContent="Sending…";
    const out=await sendReal([{v,st}], !!prior && !effTest());
    root.innerHTML="";
    if(out.modeChanged){ modeChanged(); return; }
    if(out.sent.length){ success(`${effTest()?"Test email":what} sent via Gmail for ${E[v.entity].name} · ${shortMY(v)}`); } else showFailures(out);
  };});
}
function sendAllDue(){
  const due=dueItems(), ok=due.filter(it=>!blockReason(it.v,it.st)), skip=due.filter(it=>blockReason(it.v,it.st));
  const reasons={}; skip.forEach(it=>{const r=blockReason(it.v,it.st);reasons[r]=(reasons[r]||0)+1;});
  const nR=ok.filter(it=>it.st.id==="R1").length, nP=ok.filter(it=>it.st.id!=="R1"&&it.st.kind==="pre").length, nO=ok.filter(it=>it.st.kind==="post").length, nRn=ok.filter(it=>it.st.renewal).length;
  modal(`<h3>Send all due emails</h3><p>${plural(ok.length,"email")} will be sent${connected()?" via Gmail":" (simulated)"}${effTest()?` <b>to ${esc(testTo())} only (test mode)</b>`:""}: ${[nR?plural(nR,"main alert"):"",nP?plural(nP,"reminder"):"",nO?plural(nO,"overdue reminder"):"",nRn?plural(nRn,"renewal alert"):""].filter(Boolean).join(", ")||"none"}.</p>
   ${skip.length?`<p class="why">${plural(skip.length,"due email")} will be skipped: ${Object.entries(reasons).map(([r,n])=>esc(r)+" ("+n+")").join(", ")}.</p>`:""}
   <div class="foot"><button class="btn" data-close>Cancel</button><button class="btn primary" id="mAll" ${ok.length?"":"disabled"}>Send ${ok.length}${connected()?" via Gmail":" (simulated)"}</button></div>`,
  (root,close)=>{const b=root.querySelector("#mAll"); b&&(b.onclick=async()=>{
    if(!connected()){ok.forEach(doSend);save();close();success(plural(ok.length,"email")+" sent successfully");return;}
    b.disabled=true; b.textContent="Sending "+ok.length+"…";
    const out=await sendReal(ok,false); root.innerHTML="";
    if(out.modeChanged){ modeChanged(); return; }
    if(out.failed.length) showFailures(out); else success(plural(out.sent.length,"email")+" sent via Gmail");
  });});
}
function confirmBox(title, text, okLabel, fn){
  modal(`<h3>${title}</h3><p>${text}</p><div class="foot"><button class="btn" data-close>Cancel</button><button class="btn primary" id="mOk">${okLabel}</button></div>`,
   (root,close)=>root.querySelector("#mOk").onclick=()=>{fn();close();});
}
function statusSelect(v){
  return `<select class="status" data-inv="${esc(v.id)}" aria-label="Status for ${esc(E[v.entity].name)} ${shortMY(v)}">${STATUSES.map(s=>`<option ${S.status[v.id]===s?"selected":""}>${s}</option>`).join("")}</select>`;
}
function invoiceRow(v, st){
  if(v.renewal){ const e=E[v.entity], why=blockReason(v,st), pv=v.id+"|"+st.id;
    return `<div class="row"><div><div class="nm"><a class="lnk" data-client="${e.id}">${esc(e.name)}</a> <span class="flag">Renewal due</span></div>
      <div class="meta"><span>${esc(v.contract.type||"Contract")} ends ${fmtDate(v.invoice_date)}</span><span>Alert ${fmtDate(v.alert_date)}</span><span>${daysTo(v.invoice_date)} days left</span><span>AM ${esc(amName(e))}</span><span>Support ${esc(sbName(e))}</span></div></div>
      <div class="amt">Contract</div><div class="acts"><button class="btn sm" data-prev="${esc(pv)}">Preview email</button><button class="btn sm primary" data-prev="${esc(pv)}" ${why?"disabled":""}>Send</button>${why?`<span class="why">${esc(why)}</span>`:""}</div></div>`; }
  const e=E[v.entity], s=S.status[v.id], isR1=!st||st.id==="R1", why=blockReason(v,st), pv=isR1?v.id:v.id+"|"+st.id;
  const rs=v.tracked?remSet(v):null, rc=rs?remCount(rs.set):null;
  return `<div class="row">
    <div><div class="nm"><a class="lnk" data-client="${e.id}">${esc(e.name)}</a>${!isR1?` <span class="flag ${st.kind==="post"?"warn":""}">${st.kind==="post"?"Overdue reminder":"Reminder"} · ${esc(stepLabel(st))}</span>`:""}</div>
      <div class="meta"><span>Invoice ${fmtDate(v.invoice_date)}</span><span>Alert ${fmtDate(v.alert_date)}</span>
      ${v.tracked&&s==="Upcoming"&&isR1?`<span>${countdown(v)}</span>`:""}${payState(v)?`<span>${payState(v)}</span>`:""}
      <span>AM ${esc(amName(e))}</span><span>Support ${esc(sbName(e))}</span>${e.members.length>1?`<span>Group · ${e.members.length} clients</span>`:""}${rc&&(rc.pre>1||rc.post)?`<span>${rc.pre} before${rc.post?" + "+rc.post+" after due":""} reminders</span>`:""}</div></div>
    <div class="amt">${inr(v.amount)}</div>
    <div class="acts">${v.tracked?statusSelect(v):stChip("Historical")}
      <button class="btn sm" data-prev="${esc(pv)}">Preview email</button>
      <button class="btn sm primary" data-prev="${esc(pv)}" ${why?"disabled":""}>Send</button>
      ${why&&v.tracked&&(isR1?s==="Upcoming":true)?`<span class="why">${esc(why)}</span>`:""}
      ${v.correction?`<span class="flag">${esc(v.correction)}</span>`:""}
      ${v.amountChange?`<span class="flag warn">Amount changed after alert: ${inr(v.amountChange.from)} → ${inr(v.amountChange.to)}</span>`:""}
      ${isR1&&s==="Upcoming"&&lastSent(v.id)?`<span class="flag warn">Alert already sent on ${esc(fmtDate(lastSent(v.id).date))} — sending again will repeat it</span>`:""}</div></div>`;
}


return { get S(){return S}, get E(){return E}, get INV(){return INV}, D, dueItems, blockReason, lastSent, sendReal, refreshMode, connected, effTest, stepLabel, shortMY, nowStamp, schedule, stepState, buildEmail, sendTimeOf, renewalItems };
}

// ---------- how NEXUS data is stored (copied unchanged from cloud.js) ----------
  // ---------- how dashboard data is stored: one row per item ----------
  const MAPS = ["status", "dates", "entOn", "recip", "entTpl", "team", "assign", "stepTpl", "sendTime", "inv", "pay", "conf", "client", "backend", "contract", "finMap", "branch", "usage", "ignored"];
  const LISTS = ["sent", "history", "replies", "feedback"];
  const SCALARS = ["master", "testMode", "templates", "defaultTpl", "lastBackup", "changesSinceBackup", "data", "removedInv",
    "nameMap", "dataMeta", "lastImport", "alwaysCc", "steps", "mig16", "invNoImport", "mig17", "fin", "finUnknown"];
  const MEMBER_PREFIX = ["status/", "dates/", "sent/", "history/", "replies/", "feedback/", "entOn/"];
  const MEMBER_KEYS = ["master", "testMode", "changesSinceBackup", "lastBackup"];
  // same rule as public.nexus_can_write() in the database
  const canWrite = (p, role) => !role ? false : p === "base" ? role === "super" : (role === "super" || role === "admin") ? true
    : MEMBER_PREFIX.some(x => p.startsWith(x)) || MEMBER_KEYS.includes(p);
  const topKey = p => p.startsWith("rem.") ? "rem" : p.split("/")[0];

  let order = Date.now();
  function tagList(arr) {   // give every list item a stable id (_k) and an ordering number (_o); newest first
    let run = 0;
    for (let i = arr.length - 1; i >= 0; i--) {
      const it = arr[i];
      if (!it || typeof it !== "object") continue;
      if (!it._k) it._k = it.sid || (Date.now().toString(36) + Math.random().toString(36).slice(2, 8));
      if (typeof it._o === "number") run = Math.max(run, it._o); else it._o = ++run;
    }
  }
  function toRows(S) {
    const m = new Map();
    SCALARS.forEach(k => { if (S[k] !== undefined) m.set(k, S[k]); });
    MAPS.forEach(k => Object.entries(S[k] || {}).forEach(([id, v]) => m.set(k + "/" + id, v)));
    const rem = S.rem || {};
    m.set("rem.all", rem.all || {});
    ["ent", "inv"].forEach(k => Object.entries(rem[k] || {}).forEach(([id, v]) => m.set("rem." + k + "/" + id, v)));
    LISTS.forEach(k => { const a = S[k] || []; tagList(a); a.forEach(it => m.set(k + "/" + it._k, it)); });
    return m;
  }
  function fromRows(cache) {
    const o = {}, lists = {};
    for (const [p, v] of cache) {
      if (v === null || v === undefined || p === "base") continue;
      if (p === "rem.all") { (o.rem = o.rem || {}).all = v; continue; }
      if (p.startsWith("rem.ent/") || p.startsWith("rem.inv/")) {
        const k = p.slice(4, 7), id = p.slice(8); o.rem = o.rem || {}; (o.rem[k] = o.rem[k] || {})[id] = v; continue;
      }
      const i = p.indexOf("/");
      if (i < 0) { o[p] = v; continue; }
      const k = p.slice(0, i), id = p.slice(i + 1);
      if (LISTS.includes(k)) (lists[k] = lists[k] || []).push(v);
      else if (MAPS.includes(k)) (o[k] = o[k] || {})[id] = v;
    }
    LISTS.forEach(k => { if (lists[k]) o[k] = lists[k].sort((a, b) => (b._o || 0) - (a._o || 0)); });
    return o;
  }



// ===================== automatic daily send (runs at 09:30 IST) =====================
const SUPER_ADMIN_EMAIL = "siddharth.gupta@univariety.com";
const PAGE = 1000;
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-nexus-cron", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body, null, 1), { status, headers: { ...CORS, "Content-Type": "application/json" } });
// V1.7: the cron calls this every 30 minutes; each run sends what is due today for clients whose send time has been reached
const istSlot = (now = new Date()) => { const t = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false }).format(now); const [h, m] = t.split(":").map(Number); return String(h).padStart(2, "0") + ":" + (m < 30 ? "00" : "30"); };
const SUMMARY_SLOT = "09:30";
const istToday = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
function sameSecret(a: string, b: string) { if (!a || !b || a.length !== b.length) return false; let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i); return x === 0; }

export async function handle(req: Request, env: (k: string) => string | undefined = (k) => Deno.env.get(k), fetchFn: typeof fetch = fetch, make = createClient, now = new Date()): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return reply({ ok: false, error: "Use POST" }, 405);
  if (!sameSecret(req.headers.get("x-nexus-cron") || "", env("NEXUS_CRON_SECRET") || "")) return reply({ ok: false, error: "Not allowed" }, 401);
  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { /* empty body is fine */ }
  const dry = !!body.dryRun;                       // dry run: report what would be sent, send nothing, change nothing
  const today = typeof body.date === "string" && dry ? body.date : istToday(now);   // a test date is only allowed in a dry run
  const slot = typeof body.slot === "string" && /^\d\d:[03]0$/.test(body.slot) && (dry || body.watchdog) ? body.slot : istSlot(now);
  const isMain = slot === SUMMARY_SLOT;

  const url = env("NEXUS_SCRIPT_URL"), secret = env("NEXUS_SCRIPT_SECRET");
  const scriptUser = env("NEXUS_AUTO_USER") || SUPER_ADMIN_EMAIL;
  const db = make(env("SUPABASE_URL")!, env("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

  // 1. load NEXUS exactly as the dashboard does
  const cache = new Map<string, unknown>(), synced = new Map<string, string>();
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from("nexus_kv").select("path,value").order("path", { ascending: true }).range(from, from + PAGE - 1);
    if (error) return reply({ ok: false, error: "Could not read NEXUS data: " + error.message }, 500);
    data.forEach((r: { path: string; value: unknown }) => { cache.set(r.path, r.value); synced.set(r.path, JSON.stringify(r.value)); });
    if (data.length < PAGE) break;
  }
  const base = cache.get("base");
  if (!base) return reply({ ok: false, error: "NEXUS has not been set up (no starting data)." });
  const mail = async (action: string, payload: Record<string, unknown>) => {
    if (!url || !secret) return { ok: false, error: "NEXUS_SCRIPT_URL / NEXUS_SCRIPT_SECRET not set" };
    try {
      const r = await fetchFn(url, { method: "POST", body: JSON.stringify({ ...(payload || {}), action, secret, user: scriptUser }), redirect: "follow" });
      const t = await r.text(); try { return JSON.parse(t); } catch { return { ok: false, error: "Unexpected answer from the Gmail script (HTTP " + r.status + ")" }; }
    } catch (e) { return { ok: false, error: "Could not reach the Gmail script: " + ((e as Error).message || e) }; }
  };
  // V1.7 watchdog (10:00 IST): if the 9:30 run left no record today, email the super admin
  if (body.watchdog) {
    const ran = cache.has("autorun/" + today);
    if (ran) return reply({ ok: true, watchdog: "9:30 run found for " + today });
    const r = await mail("send", { emails: [{ key: "watchdog-" + today, invoiceId: "watchdog", client: "NEXUS", to: [{ name: "Super admin", email: scriptUser }], cc: [], subject: "NEXUS ALARM: the 9:30 automatic send did not run today (" + today + ")",
      body: "The 9:30 IST automatic send has not left a record for " + today + ".\n\nNo alerts have gone out automatically today. Please open NEXUS → Invoice Dashboard → Due now and send what is due by hand, then check Supabase → Edge Functions → nexus-daily → Logs, and the cron job list (SQL: select * from cron.job_run_details order by start_time desc limit 10;).\n\nThis is an automatic check from NEXUS." }] });
    return reply({ ok: true, watchdog: "9:30 run MISSING for " + today, alarmEmail: r && r.ok ? "sent" : "not sent", error: r && r.error });
  }
  const cloud = { base: JSON.parse(JSON.stringify(base)), state: fromRows(cache), accounts: {}, user: { email: "nexus-automatic" }, serverSide: true, save() { }, mail, onRemote: null };
  const win: Record<string, unknown> = { NEXUS_CLOUD: cloud, NEXUS_CLOUD_MODE: true };
  const doc = { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], body: { classList: { toggle() { } } } };
  const N = makeEngine(win, doc, { getItem: () => null, setItem() { } });
  const S = N.S;
  S.user = "NEXUS (automatic 9:30 send)";
  S.asOf = today;

  // 2. what is due today (same rules as "Due now"), then keep only reminders whose date is TODAY
  const conn = await N.refreshMode();
  const dueAll = N.dueItems();
  const timeOf = (it: any) => N.sendTimeOf(N.E[it.v.entity]);
  const todaysAll = dueAll.filter((it: any) => it.date === today);
  const todays = todaysAll.filter((it: any) => timeOf(it) <= slot);          // send time reached (missed earlier slots are caught up)
  const laterToday = todaysAll.filter((it: any) => timeOf(it) > slot);
  const backlog = dueAll.filter((it: any) => it.date < today);
  const row = (it: any, extra: Record<string, unknown> = {}) => ({ invoice: it.v.id, client: N.E[it.v.entity].name, month: N.shortMY(it.v), amount: it.v.amount, reminder: N.stepLabel(it.st), ...extra });
  const send: any[] = [], skipped: any[] = [];
  for (const it of todays) {
    let why = N.blockReason(it.v, it.st);
    if (!why && it.st.id === "R1" && N.lastSent(it.v.id)) why = "Main alert was already sent once before (re-opened) — send it manually if needed";
    if (why) skipped.push(row(it, { reason: why })); else send.push(it);
  }
  const result: any = { ok: true, date: today, slot, laterToday: laterToday.length, dryRun: dry, mode: conn.ok ? (N.effTest() ? "TEST" : "LIVE") : "not connected", sent: [], skipped, failed: [], backlogNotAutoSent: backlog.length };
  if (!conn.ok) result.connectionError = conn.error;
  if (dry) { result.wouldSend = send.map((it) => row(it, { sendTime: timeOf(it) })); result.later = laterToday.map((it: any) => row(it, { sendTime: timeOf(it) })); return reply(result); }
  if (!isMain && !send.length && !result.failed.length) return reply({ ...result, note: "nothing to send in this slot" });   // quiet slot: no writes, no email

  // 3. send through the same code the Send button uses
  if (send.length) {
    const out = await N.sendReal(send, false);
    if (out.modeChanged) result.failed.push({ reason: "Test/live mode changed just before sending — nothing sent" });
    result.sent = out.sent.map((it: any) => row(it));
    result.failed = result.failed.concat(out.failed.map((f: any) => row(f, { reason: f.error })));
  }
  if (send.length || (isMain && todays.length)) S.history.unshift({ ts: N.nowStamp(), id: null, ent: "ALL", from: "", to: `Automatic send (${slot} IST): ${result.sent.length} sent, ${skipped.length} skipped, ${result.failed.length} failed`, by: "NEXUS (automatic)" });

  // 4. save what changed (sent records, statuses, history) — only rows that changed
  const rows = toRows(S), ups: { path: string; value: unknown }[] = [];
  for (const [p, v] of rows) if (synced.get(p) !== JSON.stringify(v)) ups.push({ path: p, value: v });
  ups.push({ path: "autorun/" + today + (isMain ? "" : "-" + slot.replace(":", "")), value: { at: new Date().toISOString(), sent: result.sent.length, skipped: skipped.length, failed: result.failed.length, mode: result.mode } });
  for (let i = 0; i < ups.length; i += 300) {
    const { error } = await db.from("nexus_kv").upsert(ups.slice(i, i + 300), { onConflict: "path" });
    if (error) { result.ok = false; result.saveError = error.message; break; }
  }

  // 5. summary email to the super admin — every day, so a quiet day still confirms the run happened
  if (conn.ok && (isMain || send.length || result.failed.length)) {
    const lines = (t: string, a: any[]) => a.length ? `\n${t} (${a.length}):\n` + a.map((x) => `- ${x.client} · ${x.month} · ${x.reminder}${x.reason ? " — " + x.reason : ""}`).join("\n") : "";
    const ranAt = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: true }).format(new Date());
    const bodyTxt = `NEXUS automatic send for ${today}, ${slot} IST slot (${result.mode} mode). Run completed at ${ranAt} IST.\n` + (todays.length ? "" : laterToday.length ? "\nNothing was due in this slot." : "\nNothing was due today, so no reminder emails were sent.") + lines("Sent", result.sent) + lines("Skipped", skipped) + lines("Failed", result.failed) +
      (isMain && laterToday.length ? `\n\n${laterToday.length} more email(s) are due later today at their client's send time: ` + laterToday.map((it: any) => N.E[it.v.entity].name + " " + timeOf(it)).join(", ") + "." : "") + (backlog.length ? `\n\n${backlog.length} older item(s) are waiting in Due now; they are never sent automatically.` : "") + (result.saveError ? `\n\nWARNING: results could not be saved to NEXUS: ${result.saveError}` : "") + "\n\nThis is an automatic summary from NEXUS.";
    const sum = await mail("send", { emails: [{ key: "auto-summary-" + today + (isMain ? "" : "-" + slot), invoiceId: "summary", client: "NEXUS", to: [{ name: "Super admin", email: scriptUser }], cc: [], subject: todays.length || !result.ok ? `NEXUS automatic send ${today}${isMain ? "" : " (" + slot + " IST)"}: ${result.sent.length} sent, ${skipped.length} skipped, ${result.failed.length} failed` : `NEXUS 9:30 run ${today}: completed — nothing due today`, body: bodyTxt, resend: false }] });
    result.summaryEmail = sum && sum.ok && sum.results && sum.results[0] && sum.results[0].ok ? "sent" : "not sent";
  }
  return reply(result);
}

if (!(globalThis as Record<string, unknown>).NEXUS_TEST) Deno.serve((req) => handle(req));

// test hooks (harmless in production)
(globalThis as any).__nexusEngine = (base: any, state: any) => makeEngine({ NEXUS_CLOUD: { base: JSON.parse(JSON.stringify(base)), state: JSON.parse(JSON.stringify(state)), accounts: {}, user: { email: "x" }, save() { }, mail: async () => ({ ok: false }), onRemote: null }, NEXUS_CLOUD_MODE: true }, { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] }, { getItem: () => null, setItem() { } });
(globalThis as any).__toRows = toRows; (globalThis as any).__fromRows = fromRows;
