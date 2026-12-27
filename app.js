'use strict';
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const escapeText = s => String(s ?? '').replace(/[&<>"']/g, ch =>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[ch]);
const names = {al:'AniList', mal:'MyAnimeList'};
const sites = Object.keys(names);
const paths = {
 pin:'M8 3h8v2l-1 1v5l3 3v2H6v-2l3-3V6L8 5zM12 16v6',
 x:'M6 6l12 12M18 6L6 18',
 search:'M18 10.5A7.5 7.5 0 1 1 3 10.5a7.5 7.5 0 1 1 15 0M16 16l5 5',
 sort:'M7 20V4M3 8l4-4 4 4M17 4v16m-4-4 4 4 4-4',
 refresh:'M20 10a8 8 0 1 0-1 7M20 4v6h-6',
 undo:'M9 5L3 11l6 6M4 11h11a6 6 0 0 1 6 6v2'
};
function icon(name) {
 return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+paths[name]+'"/></svg>';
}
$$('i[data-icon]').forEach(i=>i.innerHTML=icon(i.dataset.icon));
const badge = s => '<b class="'+s+' badge">'+s.toUpperCase()+'</b>';
let info, demo=false, rows=[], filter='all', busy=false, saving=false;
let logEntries=[], queue=[], reverting=false, refreshTimer, pointerOnRow=false;
const rowById=id=>rows.find(r=>r.key===Number(id));
const demoKey='aniqueue.demo.events.v2';
const mainSite=$('#mainSite');
let language='jp';
try{
 if(localStorage.getItem('aniqueue.language')==='en')language='en';
 if(localStorage.getItem('aniqueue.mainSite')==='mal')mainSite.value='mal';
}catch{}
function showLanguage(){
 for(const button of $$('[data-lang]'))button.setAttribute('aria-pressed',String(button.dataset.lang===language));
}
showLanguage();
for(const button of $$('[data-lang]'))button.onclick=()=>{
 language=button.dataset.lang;
 try{localStorage.setItem('aniqueue.language',language)}catch{}
 showLanguage();
 render();
};
mainSite.onchange=()=>{
 try{localStorage.setItem('aniqueue.mainSite',mainSite.value)}catch{}
 render();
};
function displayTitle(item){
 return (language==='en'&&item.english)||item.romaji||item.english||'Untitled';
}
function animePage(item,site,search=false){
 const id=site==='al'?item.alId:item.malId;
 if(Number.isInteger(id)&&id>0){
  return (site==='al'?'https://anilist.co/anime/':'https://myanimelist.net/anime/')+id;
 }
 const query=search?encodeURIComponent(item.romaji||displayTitle(item)):'';
 if(site==='al'&&info.titleLinks&&Number.isInteger(item.malId)&&item.malId>0){
  return '/anilist/from-mal/'+item.malId+(search?'?search='+query:'');
 }
 if(search)return (site==='al'?'https://anilist.co/search/anime?search=':'https://myanimelist.net/anime.php?q=')+query;
 return null;
}
function titleLink(item){
 const text=escapeText(displayTitle(item));
 let site=mainSite.value;
 let href=animePage(item,site);
 if(!href){
  site=site==='al'?'mal':'al';
  href=animePage(item,site);
 }
 if(!href)return text;
 return `<a href="${href}" target="_blank" rel="noopener noreferrer" title="Open on ${names[site]} in a new tab">${text}</a>`;
}
function siteBadge(item,site){
 const href=animePage(item,site,true);
 return `<a class="${site} badge" href="${escapeText(href)}" target="_blank" rel="noopener noreferrer" title="Open on ${names[site]} in a new tab">${site.toUpperCase()}</a>`;
}
const pinKey='aniqueue.pins';
const pins=new Set();
try{
 const saved=JSON.parse(localStorage.getItem(pinKey));
 if(Array.isArray(saved))for(const id of saved)if(typeof id==='string')pins.add(id);
}catch{}
const columns={airing:'Airing',completed:'Finished Airing',other:'Other releases'};
const sortOptions={title:'Title A–Z',reverse:'Title Z–A',updated:'Recently updated',progress:'Most watched',least:'Least watched',remaining:'Fewest left',mostLeft:'Most left',high:'Highest score',low:'Lowest score'};
const order={};
for(const [key,label] of Object.entries(columns)){
 const storageKey='aniqueue.sort.'+key;
 let value='title';
 try{value=localStorage.getItem(storageKey)||value}catch{}
 const options=key==='airing'?{next:'Next air time',behind:'Most behind',...sortOptions}:sortOptions;
 order[key]=Object.hasOwn(options,value)?value:'title';
 $('#rows').insertAdjacentHTML('beforeend',`
  <section id="${key}" class="column" aria-labelledby="${key}-name">
   <div class="columnhead line">
    <h2 id="${key}-name">${label}</h2><span class="size"></span>
    ${key==='airing'?`<span id="toWatch" aria-live="polite"></span>
     <button type="button" id="hideCaughtUp" role="switch" aria-checked="false"
      title="Show only titles with known unwatched episodes that have aired">Hide caught up</button>`:''}
    <label class="sort push">${icon('sort')}<select aria-label="Sort ${label}">
     ${Object.entries(options).map(([id,text])=>'<option value="'+id+'">'+text+'</option>').join('')}
    </select></label>
   </div>
   <div class="items"></div>
  </section>`);
 const menu=$('#'+key+' select');
 menu.value=order[key];
 menu.onchange=()=>{
  order[key]=menu.value;
  try{localStorage.setItem(storageKey,menu.value)}catch{}
  render();
 };
}
const hideCaughtUp=$('#hideCaughtUp');
const hideKey='aniqueue.hideCaughtUp';
let availableOnly=false;
try{availableOnly=localStorage.getItem(hideKey)==='true'}catch{}
hideCaughtUp.setAttribute('aria-checked',String(availableOnly));
hideCaughtUp.onclick=()=>{
 availableOnly=!availableOnly;
 hideCaughtUp.setAttribute('aria-checked',String(availableOnly));
 try{localStorage.setItem(hideKey,String(availableOnly))}catch{}
 renderAiring();
};
const dialog=$('#dialog'), content=$('#content');
const notice = message => {
 $('#notice').textContent=message;
 $('#notice').hidden=!message;
};
function modal(title, html) {
 $('#heading').textContent=title;
 content.innerHTML=html;
 if (!dialog.open) dialog.showModal();
 dialog.scrollTop=0;
}
$('#close').onclick=()=>dialog.close();
window.addEventListener('beforeunload',e=>{
 if(saving||reverting) {e.preventDefault(); e.returnValue='';}
});
async function api(action,body={}) {
 const res=await fetch('/api/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 if(res.status===403) throw Error('Open the private start link in your AniQueue window.');
 const reply=await res.json();
 if(!res.ok) throw Error(reply.error || 'Local server error.');
 return reply;
}

// Offline demo data
const demoPages=[[154587,52991],[1,1],[161645,54492],[171018,57334],[153518,52701],[20464,20583],[21,21],[21827,33352]];
function demoLists(){
 const base=Math.floor(Date.now()/1800000)*1800;
 const broadcasts={0:[16,30],2:[16,3],4:[12,57],6:[1120,18]};
 const sample=[
  ["Sousou no Frieren",28,12,12,9,9,"Frieren: Beyond Journey’s End","葬送のフリーレン"],
  ["Cowboy Bebop",26,8,6,8,7,"カウボーイビバップ"],
  ["Kusuriya no Hitorigoto",24,15,15,0,0,"The Apothecary Diaries","薬屋のひとりごと"],
  ["Dandadan",12,11,11,0,0,"Dan Da Dan","ダンダダン"],
  ["Dungeon Meshi",24,10,null,8,0,"Delicious in Dungeon","ダンジョン飯"],
  ["Haikyuu!!",25,18,19,8,8,"Haikyu!!","ハイキュー!!"],
  ["One Piece",null,618,618,9,9,"ワンピース"],
  ["Violet Evergarden",13,null,7,0,0,"ヴァイオレット・エヴァーガーデン"]
 ];
 return Object.fromEntries(sites.map((s,j)=>[s,sample.flatMap(([title,total,al,mal,a,m,...aliases],i)=>{
  const progress=j?mal:al;
  // Simulated season snapshot so both columns can be tried offline.
  const airing=[0,2,4,6].includes(i);
  const release=j?(airing?'currently_airing':'finished_airing'):(airing?'RELEASING':'FINISHED');
  const upcoming=airing?{episode:broadcasts[i][0],airingAt:base+broadcasts[i][1]*3600}:null;
  const english=aliases.length>1?aliases[0]:title;
  return progress==null?[]:[{id:i+1,match:i+1,title,english,total,progress,release,upcoming,updated:1710000000+i*86400,score:j?m:a,scale:j?'POINT_10':'POINT_10_DECIMAL',aliases}];
 })]));
}
const releaseNames={
 RELEASING:'airing',currently_airing:'airing',FINISHED:'completed',finished_airing:'completed',
 NOT_YET_RELEASED:'Not yet aired',not_yet_aired:'Not yet aired',CANCELLED:'Cancelled',HIATUS:'On hiatus'
};
const releaseOf=r=>releaseNames[r.al?.release]||releaseNames[r.mal?.release]||'Status unavailable';
const sectionOf=r=>Object.hasOwn(columns,releaseOf(r))?releaseOf(r):'other';
function joinLists(data) {
 const matches=new Map(), used=new Set();
 for(const a of data.al||[]) if(a.match) matches.set(a.match,(matches.get(a.match)||0)+1);
 const byId=new Map((data.mal||[]).map(m=>[m.id,m]));
 const pairs=(data.al||[]).map(a=>{
   const m=matches.get(a.match)===1?byId.get(a.match):null;
   if(m) used.add(m.id);
   return {al:a,mal:m};
 });
 for(const m of byId.values()) if(!used.has(m.id)) pairs.push({mal:m});
 return pairs.map((pair,i)=>{
  const items=Object.values(pair).filter(Boolean);
  const caps=items.map(e=>e.total).filter(Boolean);
  const upcoming=items[0].upcoming;
  // Use the shared MAL ID only for unambiguous matches. Row indexes change on refresh.
  const match=pair.al?.match;
  const malId=pair.mal?.id||(matches.get(match)===1?match:null);
  const pinId=(demo?'demo:':'')+(malId?'mal:'+malId:'al:'+(pair.al.media??pair.al.id));
  const [alPage,malPage]=demo?demoPages[items[0].id-1]:[pair.al?.media,pair.mal?.id||match];
  // Earlier local servers supplied English only in the alternate titles.
  const english=(pair.al?.english===undefined?pair.al?.aliases[1]:pair.al.english)?.trim()||
                (pair.mal?.english===undefined?pair.mal?.aliases[2]:pair.mal.english)?.trim();
  return {...pair,key:i,pinId,romaji:items[0].title,english,alId:alPage,malId:malPage,
   get title(){return displayTitle(this)},
   total:caps.length?Math.min(...caps):null,
   schedule:{upcoming,checked:upcoming?Date.now():0},
   terms:items.flatMap(e=>[e.title,e.english,...e.aliases]).join(' ').toLowerCase().replaceAll("'",'’')};
 });
}
const zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
const localDate=new Intl.DateTimeFormat('en',{weekday:'short',month:'short',day:'numeric'});
const localTime=new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const nowSeconds=()=>Math.floor(Date.now()/1000);
const nextAt=r=>r.schedule.upcoming?.airingAt>nowSeconds()?r.schedule.upcoming.airingAt:null;
function airedCount(r){
 const {upcoming,last}=r.schedule;
 const n=nextAt(r)?upcoming.episode-1:(upcoming?.episode??last?.episode);
 return Number.isInteger(n)&&n>=0?n:null;
}
function behind(r,aired=airedCount(r)){
 return aired===null?null:Math.max(0,aired-current(r));
}
function updateToWatch(group){
 const summary=$('#toWatch');
 const counts=group.map(r=>behind(r)).filter(n=>n!==null);
 const total=counts.reduce((a,b)=>a+b,0);
 const partial=counts.length<group.length;
 summary.textContent=!counts.length?'':!total&&!partial?'All caught up':
  total?total+(partial?'+':'')+' to watch':'';
 summary.title='Unwatched episodes across the visible airing titles.'+
  (partial?' Titles with unknown aired counts are excluded.':'');
}
function scheduleText(r){
 const {upcoming,loading,error}=r.schedule;
 const time=nextAt(r);
 const aired=airedCount(r);
 if(loading&&aired==null)return '<span>Checking schedule…</span>';
 const remaining=behind(r,aired);
 const hint=different(r)?'Using the higher of the two episode counts. ':'';
 const range=remaining===1?'Episode '+aired:remaining?'Episodes '+(current(r)+1)+'–'+aired:'No unwatched episodes have aired.';
 const count=aired===null?'Aired count unknown':`${aired} aired · <strong class="${remaining?'behind':'caught-up'}" title="${hint}${range}">${remaining?remaining+' to watch':'Caught up'}</strong>`;
 let next=loading?'Checking next air time…':error?'Schedule unavailable':'Next episode TBA';
 if(time){
  const when=new Date(time*1000);
  const year=when.getFullYear()===new Date().getFullYear()?'':', '+when.getFullYear();
  next=`Next · Ep ${upcoming.episode} <time datetime="${when.toISOString()}" title="${escapeText(when.toLocaleString()+' · '+zone)}">${escapeText(localDate.format(when)+year+' · '+localTime.format(when))}</time>`;
 }
 return '<span>'+count+'</span><span>'+next+'</span>';
}
let reorderPending=false;
function paintSchedules(){
 if(availableOnly||order.airing==='next'||order.airing==='behind'){
  if(!$('#airing .items').contains(document.activeElement)&&!dialog.open){
   reorderPending=false;
   renderAiring();
   return;
  }
  reorderPending=true;
 }
 updateToWatch(visibleGroup('airing',matchingRows()));
 for(const el of $$('#airing .broadcast')){
  const row=rowById(el.closest('.row').dataset.id);
  if(row)el.innerHTML=scheduleText(row);
 }
}
function finishReorder(){
 if(reorderPending)setTimeout(()=>{if(reorderPending)paintSchedules()},160);
}
$('#airing').addEventListener('focusout',finishReorder);
dialog.addEventListener('close',finishReorder);
async function refreshSchedules(){
 if(busy||saving||document.hidden)return;
 const now=Date.now();
 const list=rows;
 const pending=rows.filter(r=>{
  const s=r.schedule;
  if(sectionOf(r)!=='airing'||s.loading)return false;
  const elapsed=s.upcoming&&s.upcoming.airingAt<=now/1000;
  return elapsed||(!demo&&info.schedules&&now-s.checked> (s.error?300000:1800000));
 });
 if(!pending.length)return;
 for(const r of pending){
  const s=r.schedule;
  if(s.upcoming&&!nextAt(r)){s.last=s.upcoming;s.upcoming=null}
  s.loading=!demo&&!!info.schedules;
  s.checked=now;
 }
 paintSchedules();
 if(demo||!info.schedules)return;
 for(const site of sites){
  const group=pending.filter(r=>(r.al?'al':'mal')===site);
  const key=r=>site==='al'?r.al.media:r.mal.id;
  for(let i=0;i<group.length;i+=20){
   if(rows!==list){
    for(const r of pending)if(r.schedule.loading){r.schedule.loading=false;r.schedule.checked=0}
    return;
   }
   const batch=group.slice(i,i+20);
   try{
    const {items}=await api('schedules',{site,ids:batch.map(key)});
    for(const r of batch){
     const result=items[key(r)]||{};
     const s=r.schedule;
     s.upcoming=result.upcoming||null;
     if(result.last)s.last=result.last;
     s.error=false;
    }
   }catch{
    for(const r of batch)r.schedule.error=true;
   }
   for(const r of batch)r.schedule.loading=false;
   if(rows===list||batch.some(r=>rows.includes(r)))paintSchedules();
  }
 }
}
setInterval(refreshSchedules,30000);
document.addEventListener('visibilitychange',refreshSchedules);
const highest = r => Math.max(r.al?.progress??0,r.mal?.progress??0);
const different = r => !!(r.al&&r.mal&&r.al.progress!==r.mal.progress);
const scoreMismatch=r=>!!(r.al&&r.mal&&nativeScore(r.mal.score,r.al.scale)!==r.al.score);
const outOfSync=r=>different(r)||scoreMismatch(r);
const queued=(r,field)=>queue.findLast(job=>job.r===r&&job[field]!==undefined)?.[field];
const current=r=>queued(r,'progress')??highest(r);
const cap=r=>r.total||2147483647;
const scales={POINT_100:100,POINT_10:10,POINT_10_DECIMAL:10,POINT_5:5,POINT_3:3};
const finishing=r=>queue.some(job=>job.r===r&&job.finish);
const hasRating=r=>queued(r,'score')!==undefined?queued(r,'score')>0:sites.some(s=>r[s]?.score>0);
function nativeScore(n,scale){
 if(!n)return 0;
 if(scale==='POINT_10_DECIMAL')return n;
 return Math.max(1,Math.round(n*scales[scale]/10));
}
function tone(n,max=10){
 if(!Number.isFinite(n)||n<=0||n>max)return 0;
 return Math.max(1,Math.round(n*10/max));
}
document.addEventListener('input',e=>{
 if(e.target.matches('[data-score]'))e.target.closest('.rating').dataset.tone=tone(e.target.valueAsNumber);
});
function sharedScore(r){
 const pending=queued(r,'score');
 if(pending!==undefined)return pending;
 const a=r.al?.score,m=r.mal?.score;
 if(!r.al)return m;
 if(!r.mal)return Math.round(a*100/scales[r.al.scale])/10;
 return nativeScore(m,r.al.scale)===a?m:null;
}
function scoreInput(r,final=false){
 const decimals=!r.mal&&['POINT_10_DECIMAL','POINT_100'].includes(r.al?.scale);
 const score=sharedScore(r);
 const mixed=score===null;
 const hint=final?'Optional final score':mixed?'Scores differ. Type a score for both sites or click a saved score.':'Enter one score for all listed services. 0 clears the score.';
 const step=decimals?0.1:1;
 const value=score&&(!final||decimals||Number.isInteger(score))?score:'';
 return `<label class="rating${mixed?' mixed':''}" data-tone="${tone(score)}" title="${hint}"><input data-score="shared" type="number" aria-label="Score for ${escapeText(r.title)}" min="${final?step:0}" max="10" step="${step}" inputmode="${decimals?'decimal':'numeric'}" placeholder="${mixed?'Set':'–'}" value="${value}" ${final?'required':''}><small>/10</small></label>`;
}
function finishPrompt(r){
 const completing=sites.filter(s=>r[s]?.total===r.total);
 const partial=sites.some(s=>r[s]&&!completing.includes(s));
 modal('Finished watching?',`
  <p><strong>${escapeText(r.title)}</strong> · ${r.total} / ${r.total} episodes</p>
  <p>Finish to move this show to Completed on ${completing.map(s=>names[s]).join(' and ')}.${partial?' The other list will keep its Watching status because its episode total differs or is unknown.':''}</p>
  <div class="card line"><strong>Final score</strong><div class="push">${scoreInput(r,true)}</div></div>
  <small>You can finish without giving a score.</small>
  <button class="primary" id="rateFinish">Finish with score</button>
  <div class="line finish-actions"><button class="plain" id="cancelFinish">Cancel</button><button class="push" id="skipFinish">Finish without rating</button></div>`);
 const field=$('#content [data-score]');
 field.focus();field.select();
 function accept(rate){
  if(rate&&!field.reportValidity())return;
  const score=rate?field.valueAsNumber:undefined;
  dialog.close();
  enqueue(r,{progress:r.total,finish:true,score});
 }
 $('#rateFinish').onclick=()=>accept(true);
 $('#skipFinish').onclick=()=>accept(false);
 $('#cancelFinish').onclick=()=>dialog.close();
 field.onkeydown=e=>{if(e.key==='Enter')accept(true)};
}
function count(r,s){
 const e=r[s];
 const start='<div class="count">'+siteBadge(r,s);
 if(!e)return start+'<span class="absent" title="Not on this Watching list">—</span></div>';
 const max=scales[e.scale], value=e.score*10/max;
 const canUse=scoreMismatch(r)&&queued(r,'score')===undefined&&e.score>0&&Number.isInteger(value);
 const attrs='class="savedscore" data-tone="'+tone(e.score,max)+'"';
 const label=e.score?e.score+'/'+max:'–';
 const help='Use '+value+'/10 on both sites';
 const saved=canUse?'<button '+attrs+' data-use-score="'+value+'" title="'+help+'" aria-label="'+help+' for '+escapeText(r.title)+'">'+label+'</button>':
   '<span '+attrs+' title="Current '+names[s]+' score out of '+max+'">'+label+'</span>';
 return start+'<span title="Episodes watched" class="episode '+(e.progress<highest(r)?'low':'')+'">'+e.progress+'</span> ep '+saved+'</div>';
}
function template(r){
 const n=current(r),locked=finishing(r)||(!demo&&!info.history);
 const title=escapeText(r.title);
 const mixed=different(r)&&queued(r,'progress')===undefined;
 const pinned=pins.has(r.pinId);
 return `<fieldset class="row${pinned?' pinned':''}" data-id="${r.key}" ${locked?'disabled':''}>
  <div class="identity">
   <h3 class="anime">${titleLink(r)}</h3>
   <div class="saved line">${count(r,'al')}${count(r,'mal')}</div>
   ${finishing(r)?'<small class="finish-label">Finishing…</small>':''}
   ${sectionOf(r)==='other'?'<small>'+releaseOf(r)+'</small>':''}
  </div>
  <div class="target ${queued(r,'progress')!==undefined?'changed':''}">
    <div class="nudge">
      <button data-add="-1" aria-label="Subtract one from ${title}" ${n<=0?'disabled':''}>−</button>
      <input type="number" inputmode="numeric" min="0" max="${cap(r)}" aria-label="New progress for ${title}" value="${n}" title="${mixed?'Starts at the higher count. Type a number to match both.':'Episodes watched'}">
      ${n===r.total&&!finishing(r)?'<button data-finish title="Mark completed" aria-label="Finish '+title+'">✓</button>':
        '<button data-add="1" aria-label="Add one to '+title+'" '+(n>=cap(r)?'disabled':'')+'>+</button>'}
      <span class="total">/ ${r.total||'?'}</span>
    </div>
  </div>
  <div class="scorebox ${queued(r,'score')!==undefined?'rated':''}">${scoreInput(r)}</div>
  <div class="row-actions">
   <button type="button" class="icon" data-pin aria-label="Pin ${title}" aria-pressed="${pinned}" title="${pinned?'Unpin':'Pin to top'}"><i>${icon('pin')}</i></button>
   ${mixed?'<button class="icon" data-match title="Match both to '+n+'" aria-label="Match both to '+n+'"><i>'+icon('refresh')+'</i></button>':''}
  </div>
  ${sectionOf(r)==='airing'?'<div class="broadcast">'+scheduleText(r)+'</div>':''}
 </fieldset>`;
}
const byName=(a,b)=>a.title.localeCompare(b.title,undefined,{numeric:true,sensitivity:'base'});
const modified=r=>Math.max(...sites.map(s=>{
 const t=r[s]?.updated;
 return typeof t==='number'?t*1000:Date.parse(t)||0;
}));
const rating=r=>Math.max(...sites.map(s=>r[s]?r[s].score*10/scales[r[s].scale]:0))||null;
const left=r=>r.total?Math.max(0,r.total-highest(r)):null;
function numeric(get,dir=1){
 return (a,b)=>{
  const x=get(a),y=get(b);
  if(x==null||y==null)return Number(x==null)-Number(y==null);
  return dir*(x-y);
 };
}
const comparators={next:numeric(nextAt),behind:numeric(behind,-1),title:byName,reverse:(a,b)=>byName(b,a),updated:numeric(modified,-1),
 progress:numeric(highest,-1),least:numeric(highest),remaining:numeric(left),mostLeft:numeric(left,-1),
 high:numeric(rating,-1),low:numeric(rating)};
function matchingRows(){
 const q=$('#search').value.trim().toLowerCase().replaceAll("'",'’');
 return rows.filter(r=>r.terms.includes(q)&&(filter==='all'||outOfSync(r)));
}
function renderAiring(){
 renderColumn('airing',matchingRows());
}
function visibleGroup(key,visible){
 return visible.filter(r=>sectionOf(r)===key&&
  (key!=='airing'||!availableOnly||behind(r)>0));
}
function renderColumn(key,visible){
  if(key==='airing')reorderPending=false;
  const panel=$('#'+key);
  const group=visibleGroup(key,visible);
  if(key==='airing')updateToWatch(group);
  const compare=comparators[order[key]];
  group.sort((a,b)=>Number(pins.has(b.pinId))-Number(pins.has(a.pinId))||compare(a,b)||byName(a,b));
  panel.hidden=key==='other'&&!group.length;
  panel.querySelector('.size').textContent=busy?'':group.length;
  let empty=busy?'Loading…':$('#search').value.trim()||filter!=='all'?'No matching titles.':key==='airing'?'No airing titles on your Watching list.':'No titles on your Watching list have finished airing.';
  if(!busy&&key==='airing'&&availableOnly&&!group.length){
   const matches=visible.filter(r=>sectionOf(r)==='airing');
   if(matches.some(r=>r.schedule.loading))empty='Checking schedules…';
   else if(matches.some(r=>behind(r)===null))empty='No confirmed episodes to watch. Turn off “Hide caught up” to see titles with unknown schedules.';
   else if(matches.length)empty='All caught up.';
  }
  panel.querySelector('.items').innerHTML=group.map(template).join('')||'<div class="empty">'+empty+'</div>';
}
function render(){
 clearTimeout(refreshTimer);
 const showHistory=filter==='history';
 $('#history').hidden=!showHistory;
 $('#rows').hidden=showHistory;
 if(showHistory){
  renderHistory();
  $('#foot').textContent=demo?'Demo history is kept in this tab.':'Only changes made in AniQueue for connected accounts appear here.';
 }else{
  const visible=matchingRows();
  for(const key of Object.keys(columns))renderColumn(key,visible);
  $('#summary').textContent=busy?'Loading your list…':rows.length+' titles';
  $('#foot').textContent=busy?'':[
   demo&&'Simulated schedule.',
   rows.some(scoreMismatch)&&'Scores differ? Click an underlined rating or type a new score for both sites.'
  ].filter(Boolean).join(' ');
 }
 $('#foot').hidden=!$('#foot').textContent;
 controls();
}
function controls(){
 const counts={all:rows.length,diff:rows.filter(outOfSync).length,history:new Set(logEntries.map(e=>e.group)).size};
 $$('nav button').forEach(b=>{
  b.setAttribute('aria-pressed',b.dataset.view===filter);
  b.querySelector('b').textContent=counts[b.dataset.view];
 });
 $('#activity').textContent=reverting?'Reverting…':saving?'Saving…':'';
 $('#accounts').disabled=$('#refresh').disabled=busy||saving||reverting;
}
// Never replace the input being edited, or remove the next button before its click.
function repaint(){
 controls();
 clearTimeout(refreshTimer);
 refreshTimer=setTimeout(()=>{
  if(pointerOnRow){repaint();return}
  if(!$('#rows').contains(document.activeElement)||document.activeElement.tagName!=='INPUT')render();
 },100);
}
function demoState(){
 const data=demoLists();
 for(const e of [...logEntries].reverse()){
  if(e.revertedAt)continue;
  const row=data[e.site].find(x=>x.id===e.id);
  if(row)Object.assign(row,e.after,{updated:e.when/1000});
 }
 for(const site of sites)data[site]=data[site].filter(x=>x.status!=='completed');
 return data;
}
function rememberDemo(){
 try{sessionStorage.setItem(demoKey,JSON.stringify(logEntries))}catch{}
}
async function load(message='',keepView=false){
 if(!keepView){filter='all';$('#search').value=''}
 rows=[];logEntries=[];busy=true;notice(message);
 demo=!Object.keys(info.sites).length;
 $('#mode').textContent=demo?'Demo mode':Object.keys(info.sites).length+' connected';
 $('#mode').classList.toggle('live',!demo);
 $('#accounts span').textContent=demo?'Connect accounts':'Accounts';
 render();
 if(demo){
  try{logEntries=JSON.parse(sessionStorage.getItem(demoKey)||'[]')}catch{}
 }
 const data=demo?demoState():{};
 const errors=[];
 if(!demo&&!info.history)errors.push('Restart the AniQueue server to enable instant updates and History.');
 else if(info.sites.al&&!info.explicitScores)errors.push('Close the old AniQueue server window and run Start AniQueue.cmd again to enable the AniList score fix.');
 await Promise.all(Object.entries(info.sites).flatMap(([site,a])=>{
  const params={site,session:a.session};
  const report=e=>errors.push(names[site]+' · '+e.message);
  return [api('list',params).then(reply=>{data[site]=reply.items}).catch(report),
   info.history&&api('history',params).then(reply=>logEntries.push(...reply.events)).catch(report)];
 }));
 logEntries.sort((a,b)=>b.when-a.when);
 rows=joinLists(data);busy=false;render();refreshSchedules();
 if(errors.length)notice([message,...errors].filter(Boolean).join('  '));
}
$('#refresh').onclick=()=>load('',true);
$('#search').oninput=render;
$$('nav button').forEach(b=>b.onclick=()=>{
 if(filter!==b.dataset.view&&(filter==='history'||b.dataset.view==='history'))$('#search').value='';
 filter=b.dataset.view;render();
});
// Blurring a score may save it while the next button is still pressed.
// Keep the row in the same position until that click is delivered.
$('#rows').addEventListener('pointerdown',()=>{pointerOnRow=true});
for(const event of ['pointerup','pointercancel','blur'])window.addEventListener(event,()=>{pointerOnRow=false});
function setProgress(r,n){
 if(finishing(r))return;
 if(n===r.total&&!hasRating(r)){finishPrompt(r);return}
 enqueue(r,{progress:n,finish:n===r.total});
}
$('#rows').onclick=e=>{
 const el=e.target.closest('.row'),b=e.target.closest('button');
 if(!el||!b||b.matches(':disabled'))return;
 const r=rowById(el.dataset.id);
 if(!r||finishing(r))return;
 if(b.hasAttribute('data-pin')){
  if(pins.has(r.pinId))pins.delete(r.pinId);
  else pins.add(r.pinId);
  try{localStorage.setItem(pinKey,JSON.stringify([...pins]))}
  catch{notice('Pins will only last until you reload. Browser storage is unavailable.')}
  renderColumn(sectionOf(r),matchingRows());
  if(e.detail===0)$('#rows .row[data-id="'+r.key+'"] [data-pin]')?.focus();
  return;
 }
 if(b.hasAttribute('data-use-score')){
  enqueue(r,{score:Number(b.dataset.useScore)});
  return;
 }
 const n=b.hasAttribute('data-finish')?r.total:b.hasAttribute('data-match')?highest(r):
    Math.min(cap(r),Math.max(0,current(r)+Number(b.dataset.add)));
 setProgress(r,n);
};
$('#rows').addEventListener('focusin',e=>{
 if(e.target.type==='number'){e.target.dataset.original=e.target.value;e.target.select()}
});
$('#rows').onkeydown=e=>{
 const input=e.target;
 if(input.type!=='number')return;
 if(e.key==='Escape')input.value=input.dataset.original;
 if(e.key==='Escape'||e.key==='Enter')input.blur();
};
$('#rows').addEventListener('focusout',e=>{
 const input=e.target;
 if(input.type!=='number')return;
 const r=rowById(input.closest('.row').dataset.id);
 if(!r||finishing(r))return;
 if(input.dataset.score&&e.relatedTarget?.matches('[data-use-score]')&&input.closest('.row')===e.relatedTarget.closest('.row'))return;
 if(input.value!==input.dataset.original){
  if(!input.value||!input.validity.valid){
   notice('Enter a number from 0 to '+input.max+' in steps of '+(input.step||1)+'. Use 0 to clear a score.');
   input.value=input.dataset.original;
  }else if(input.dataset.score)enqueue(r,{score:input.valueAsNumber});
  else setProgress(r,input.valueAsNumber);
 }
 repaint();
});
function accounts(){
 modal('Accounts','<p>Connect either service or both. Each list loads only titles you’re currently watching.</p>'+
 sites.map(site=>{
  const a=info.sites[site];
  return `<div class="card line">${badge(site)}<div><strong>${names[site]}</strong><div class="meta">${a?escapeText(a.name)+(a.remember?' · Remembered':' · This session'):'Not connected'}</div></div><button class="push" data-site="${site}">${a?'Disconnect':'Connect'}</button></div>`;
 }).join('')+'<small>Sign in on the official website. Changes save automatically to connected accounts. You can revert them from History.</small>');
 $$('button[data-site]').forEach(b=>b.onclick=async()=>{
  const site=b.dataset.site;
  if(!info.sites[site])return setup(site);
  if(!confirm('Remove the local sign-in for '+names[site]+'? Your anime list will stay unchanged.'))return;
  try{
   await api('disconnect',{site});
   delete info.sites[site];dialog.close();await load();
  }catch(e){alert(e.message);}
 });
}
$('#accounts').onclick=accounts;
function setup(site){
 const al=site==='al';
 if(!al&&!info.malSecretSupported){
  modal('Restart AniQueue','<p>The previous server is still running. Save any pending edits, close the AniQueue server window, and run Start AniQueue.cmd again to enable MyAnimeList client secrets.</p>');
  return;
 }
 const url=al?'https://anilist.co/settings/developer':'https://myanimelist.net/apiconfig';
 modal('Connect '+names[site],`
 <p>1. <a href="${url}" target="_blank" rel="noopener noreferrer">Open ${names[site]} developer settings ↗</a> and use your existing client or create one named AniQueue.</p>
 <p>2. Enter this exact redirect URL and save the client.</p>
 <code>${location.origin}/callback/${site}</code>
 <p>3. Enter the details from your client below.</p>
 <label>Client ID<input type="text" id="client" autocomplete="off" required></label>
 <label>Client Secret<input type="password" id="secret" autocomplete="new-password" required></label>
 ${al?'':'<label class="check"><input type="checkbox" id="publicClient">MAL only issued a Client ID for this app</label>'}
 ${info.vault?'<label class="check"><input type="checkbox" id="remember">Remember sign-in on this Windows account</label>':''}
 <small>${al?'AniList grants broad access. Only authorize clients you trust. ':'If MAL lists a Client Secret, enter it above. AniQueue also needs it to refresh your sign-in. '}Without a saved sign-in, closing the server ends this session.</small>
 <div id="authError" class="error" hidden></div>
 <button class="primary" id="go">Continue to ${names[site]} ↗</button><button class="plain" id="back">Back</button>`);
 $('#back').onclick=accounts;
 if(!al)$('#publicClient').onchange=e=>{
  $('#secret').disabled=e.target.checked;
  $('#secret').required=!e.target.checked;
  if(e.target.checked)$('#secret').value='';
 };
 $('#go').onclick=async()=>{
  if(!$('#client').reportValidity()||!$('#secret').reportValidity())return;
  $('#go').disabled=true;
  try{
   const result=await api('connect',{site,client:$('#client').value,secret:$('#secret').value,remember:$('#remember')?.checked});
   $('#secret').value='';
   location.assign(result.url);
  }catch(e){$('#authError').hidden=false;$('#authError').textContent=e.message;$('#go').disabled=false;}
 };
}
function enqueue(r,fields){
 if(busy||reverting||finishing(r)||(!demo&&!info.history))return;
 if(!saving&&!pointerOnRow)notice('');
 queue.push({r,...fields,group:crypto.randomUUID()});
 const el=$('#rows .row[data-id="'+r.key+'"]');
 if(el&&fields.progress!==undefined){
  el.querySelector('.nudge input').value=fields.progress;
  el.querySelector('[data-add="-1"]').disabled=fields.progress===0;
  const broadcast=el.querySelector('.broadcast');
  if(broadcast){
   broadcast.innerHTML=scheduleText(r);
   updateToWatch(visibleGroup('airing',matchingRows()));
  }
 }
 if(!saving)drain();
 repaint();
}
function buildChange(job,site){
 const {r,progress,score,finish,group}=job,entry=r[site];
 if(!entry)return null;
 const changes={};
 if(progress!==undefined&&progress!==entry.progress)changes.progress=progress;
 if(finish&&entry.total===progress){
  changes.progress=progress;
  changes.status='completed';
 }
 if(score!==undefined){
  const native=nativeScore(score,entry.scale);
  if(native!==entry.score)changes.score=native;
 }
 if(!Object.keys(changes).length)return null;
 const old=Object.fromEntries(Object.keys(changes).map(k=>[k,k==='status'?'watching':entry[k]]));
 return {site,group,title:r.title,romaji:r.romaji,english:r.english,alId:r.alId,malId:r.malId,
  id:entry.id,scale:entry.scale,changes,old,session:info.sites[site]?.session};
}
function simulate(body){
 const {site,group,title,romaji,english,alId,malId,id,scale,changes,old}=body;
 const event={eventId:crypto.randomUUID(),group,title,romaji,english,alId,malId,id,site,scale,before:old,after:changes,when:Date.now()};
 return {confirmed:changes,left:changes.status==='completed',event};
}
async function drain(){
 saving=true;
 const errors=[];
 try{
  while(queue.length){
   const job=queue[0],r=job.r;
   const failures=[];
   await Promise.all(sites.map(async site=>{
    const body=buildChange(job,site);
    if(!body)return;
    try{
     const result=demo?simulate(body):await api('update',body);
     if(result.event)logEntries.unshift(result.event);
     if(result.warning)errors.push(result.warning);
     Object.assign(r[site],result.confirmed,{updated:Date.now()/1000});
     if(result.left)r[site]=null;
    }catch(e){failures.push(names[site]+' · '+r.title+' — '+e.message)}
   }));
   queue.shift();
   if(demo)rememberDemo();
   if(failures.length){
    errors.push(...failures);
    if(queue.some(other=>other.r===r))errors.push('Later clicks for '+r.title+' were cancelled. Refresh to verify the current values.');
    queue=queue.filter(other=>other.r!==r);
   }
   if(!r.al&&!r.mal)rows=rows.filter(item=>item!==r);
   else{
    const totals=sites.map(s=>r[s]?.total).filter(Boolean);
    r.total=totals.length?Math.min(...totals):null;
   }
   repaint();
  }
 }catch(e){
  queue=[];errors.push('Update interrupted. Refresh to verify your list. '+e.message);
 }finally{
  saving=false;repaint();
  if(errors.length)notice(errors.join('  '));
 }
}
const localStamp=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'});
function historyText(e){
 const label={progress:'Episodes',score:'Score',status:'Status'};
 function display(k,n){
  if(k==='score'){
   const max=scales[e.scale];
   return '<span data-tone="'+tone(n,max)+'">'+(n?escapeText(n)+'/'+max:'Unrated')+'</span>';
  }
  if(k==='status')return n==='completed'?'Completed':'Watching';
  return escapeText(n);
 }
 return Object.keys(e.after).filter(k=>e.before[k]!==e.after[k]).map(k=>
  '<span>'+label[k]+' '+display(k,e.before[k])+' → '+display(k,e.after[k])+'</span>').join('');
}
function historyGroups(){
 const groups=new Map(),recent=new Map();
 for(const e of logEntries){
  if(!groups.has(e.group))groups.set(e.group,{entries:[],pending:[],blocked:false});
  const group=groups.get(e.group);
  group.entries.push(e);
  if(e.revertedAt)continue;
  const key=e.site+':'+e.id;
  const touched=recent.get(key)||new Set();
  if(touched.has('status')||Object.keys(e.after).some(k=>touched.has(k)))group.blocked=true;
  Object.keys(e.after).forEach(k=>touched.add(k));recent.set(key,touched);
  group.pending.push(e);
 }
 return groups;
}
function renderHistory(){
 const q=$('#search').value.trim().toLowerCase().replaceAll("'",'’');
 const byEntry=new Map();
 for(const r of rows)for(const site of sites)if(r[site])byEntry.set(site+':'+r[site].id,r);
 const records=[...historyGroups().values()].map(group=>{
  const entries=group.entries, first=entries[0];
  const row=entries.map(e=>byEntry.get(e.site+':'+e.id)).find(Boolean);
  const [alId,malId]=demo?(demoPages[first.id-1]||[]):[first.alId,first.malId||entries.find(e=>e.site==='mal')?.id];
  const item=row||{romaji:first.romaji||first.title,english:first.english,alId,malId};
  const terms=[item.terms,item.romaji,item.english,...entries.map(e=>e.title)].join(' ').toLowerCase().replaceAll("'",'’');
  return {...group,item,terms};
 }).filter(g=>g.terms.includes(q));
 $('#history').innerHTML=records.map(({entries,pending,blocked,item})=>{
  const e=entries[0];
  const details=entries.map(item=>`<div class="history-change">${badge(item.site)}${historyText(item)}
   ${item.revertedAt?'<small>Reverted '+localStamp.format(item.revertedAt)+'</small>':''}</div>`).join('');
  const button=pending.length?`<button data-revert="${escapeText(e.group)}" ${blocked||busy||saving||reverting?'disabled':''}
   title="${blocked?'Revert newer changes to these fields first':'Restore the previous values'}"><i>${icon('undo')}</i>${pending.length===entries.length?'Revert':'Revert remaining'}</button>`:'';
  return `<article class="history-entry"><div><h3 class="anime">${titleLink(item)}</h3>
   <time datetime="${new Date(e.when).toISOString()}">${localStamp.format(e.when)}</time></div>
   <div>${details}</div><div class="history-action">${button}</div></article>`;
 }).join('')||'<div class="empty">'+(busy?'Loading history…':q?'No matching updates.':'Your saved episode and score changes will appear here.')+'</div>';
}
$('#history').onclick=async event=>{
 const button=event.target.closest('[data-revert]');
 if(!button||busy||saving||reverting)return;
 const group=historyGroups().get(button.dataset.revert);
 if(!group||group.blocked||!group.pending.length)return;
 reverting=true;controls();renderHistory();notice('');
 const errors=[];
 await Promise.all(group.pending.map(async e=>{
  try{
   if(demo)e.revertedAt=Date.now();
   else{
    const result=await api('revert',{site:e.site,session:info.sites[e.site].session,eventId:e.eventId});
    Object.assign(e,result.event);
    if(result.warning)errors.push(result.warning);
   }
  }catch(err){errors.push(names[e.site]+' · '+err.message)}
 }));
 if(demo)rememberDemo();
 reverting=false;
 await load(errors.join('  '),true);
};
(async()=>{
 const msg=new URLSearchParams(location.search).get('notice');
 history.replaceState(null,'','/');
 try{
  info=await api('info');
  await load([msg,...info.warnings].filter(Boolean).join(' '));
 }catch(e){notice(e.message);$('#summary').textContent='Could not load your list.';}
})();


