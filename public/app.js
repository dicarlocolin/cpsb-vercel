import {setupExport} from './export.mjs';
import {displayTimeZone, formatTimestamp, publicTimestamp, formatPublicTime} from './time.mjs';
import {imageActivity, livePlayTime} from './activity.mjs';
import {totalImageHistory} from './history.mjs';
import {detailsFraction} from './layout.mjs';
import {createScoreHighlights} from './score-highlights.mjs';
import {teamScores, migrateScoreConfig, numericScore} from './scores.mjs';
import {imagePlaySeconds, imageReportSpans} from './images.mjs';
import {createObservations} from './observations.mjs';
import {applyPreset} from './presets.mjs?v=lasa-vph';
import {readWav, createScoreGainTracker, createSoundPlayer} from './sounds.mjs';
import {createSoundStore} from './sound-storage.mjs';
const scoreHighlights=createScoreHighlights(), totalScoreHighlights=createScoreHighlights();
let observationStorage;try{observationStorage=localStorage}catch{}
const observations=createObservations(observationStorage);
const $=id=>document.getElementById(id), fields={Pos:'Pos.',Overall:'Overall',StateRank:'State #',TierRank:'Tier #',DivisionRank:'Division #',StatePercentile:'State %',TierPercentile:'Tier %',DivisionPercentile:'Division %',TeamID:'Team ID',TeamName:'Team Name',Score:'Score',CCSScore:'CCS Score',NetAcadPT:'Cisco PT',NetAcadQuiz:'Cisco Quiz',TimeSeconds:'Time',Active:'Active',Images:'Images',VulnsFound:'Found',VulnsRemaining:'Remain',Location:'Location',Division:'Division',Tier:'Tier',Warnings:'Warnings'};
let config=applyPreset(new URL(location.href),observationStorage,history);
if(!config)try{config=JSON.parse(localStorage.getItem('cypat-config'))}catch{}config||={scoreVersion:1,name:'CyPat Scoreboard',teams:'19-0512\n19-1074\n19-0479',format:'HH:MM:SS',columns:['Pos','Overall','TeamID','TeamName','Score','CCSScore','TimeSeconds','PPM','Warnings'],formulas:'PPM = CCSScore / TimeMinutes'};
config=migrateScoreConfig(config);
try{localStorage.setItem('cypat-config',JSON.stringify(config))}catch{}
config.refreshSeconds=Math.max(30,config.refreshSeconds||30);
config.localTimes ??= false;
config.showImageScores ??= true;
const soundStore=createSoundStore();
const scoreGains=createScoreGainTracker();
const soundPlayer=createSoundPlayer(updateSoundButton);
let savedSound=null,draftSound=null,soundLoading=false,soundRead=0,soundSaving=false;
function updateSoundButton(){
 const button=$('enablesound');
 button.hidden=!config.soundAlert?.teamId;
 button.textContent=soundPlayer.enabled?'Sound on':'Enable sound';
 button.disabled=soundPlayer.enabled;
}
$('enablesound').onclick=()=>{soundPlayer.enable().catch(()=>{$('enablesound').textContent='Retry enabling sound'})};
async function restoreSound(){
 const alert=config.soundAlert;
 if(!alert)return;
 try{
  let sound;
  if(alert.soundId)sound=await soundStore.get(alert.soundId);
  // Existing uploads keep working and migrate on the next Confirm.
  else if(alert.dataUrl?.startsWith('data:audio/wav;base64,'))sound={name:alert.name,bytes:await (await fetch(alert.dataUrl)).arrayBuffer()};
  if(!sound)throw Error('Saved sound is missing.');
  const buffer=await soundPlayer.decode(sound.bytes);
  if(config.soundAlert===alert)savedSound={...sound,id:alert.soundId,buffer};
 }catch{
  if(config.soundAlert===alert){$('enablesound').textContent='Sound unavailable — configure again';$('enablesound').disabled=true}
 }
}
updateSoundButton();$('configure').disabled=true;restoreSound().finally(()=>{$('configure').disabled=false});
let refreshTimer, retrying=false, fetchInFlight=false, nextFetchTarget=0, extrasRequest;
function scheduleRefresh(){
 clearTimeout(refreshTimer);
 if(!document.hidden&&!fetchInFlight)refreshTimer=setTimeout(load,Math.max(0,nextFetchTarget-Date.now()));
}
document.addEventListener('visibilitychange',scheduleRefresh);
window.addEventListener('pagehide',()=>clearTimeout(refreshTimer));
window.addEventListener('pageshow',scheduleRefresh);
let activeTeams=null,activeFetchedAt=0,detailView=null,vulnTotals={};
let imageScores=new Map();
const detailCache=new Map();
let data=[],sort='Pos',direction=1,selected=null,request=0,lastFetch=0;
function el(tag,text,cls){const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n}
let detailsRatio=0.5,resizePointer=null;
try{detailsRatio=detailsFraction(localStorage.getItem('cypat-details-height'))}catch{}
function applyDetailSize(){
 document.querySelector('.tablebox').style.flex=$('details').hidden?'1 1 0':`${1-detailsRatio} 1 0`;
 $('details').style.flex=`${detailsRatio} 1 0`;
 $('detailsresize').setAttribute('aria-valuenow',Math.round(detailsRatio*100));
 $('detailsresize').setAttribute('aria-valuetext',Math.round(detailsRatio*100)+'% of available height');
}
function setDetailsVisible(visible){$('details').hidden=!visible;$('detailsresize').hidden=!visible;applyDetailSize()}
function saveDetailSize(){try{localStorage.setItem('cypat-details-height',detailsRatio)}catch{}}
$('detailsresize').onpointerdown=event=>{
 if(event.button!==0)return;
 event.preventDefault();hideGraphTooltip();resizePointer=event.pointerId;
 $('detailsresize').setPointerCapture(event.pointerId);document.body.classList.add('resizing-details');
};
$('detailsresize').onpointermove=event=>{
 if(resizePointer!==event.pointerId)return;
 const area=document.querySelector('main').getBoundingClientRect();
 detailsRatio=detailsFraction((area.bottom-event.clientY-$('detailsresize').offsetHeight/2)/(area.height-$('detailsresize').offsetHeight));
 applyDetailSize();
};
function finishDetailResize(event){
 if(resizePointer!==event.pointerId)return;
 resizePointer=null;document.body.classList.remove('resizing-details');saveDetailSize();
 if($('detailsresize').hasPointerCapture(event.pointerId))$('detailsresize').releasePointerCapture(event.pointerId);
}
$('detailsresize').onpointerup=$('detailsresize').onpointercancel=$('detailsresize').onlostpointercapture=finishDetailResize;
$('detailsresize').onkeydown=event=>{
 const changes={ArrowUp:0.05,ArrowDown:-0.05};
 if(!(event.key in changes)&&event.key!=='Home'&&event.key!=='End')return;
 event.preventDefault();hideGraphTooltip();
 detailsRatio=detailsFraction(event.key==='Home'?0.15:event.key==='End'?0.85:detailsRatio+changes[event.key]);
 applyDetailSize();saveDetailSize();
};
applyDetailSize();
function evaluate(source,values){const tokens=source.match(/[A-Za-z_][A-Za-z_0-9]*|(?:\d+\.?\d*|\.\d+)|[()+*/-]/g)||[];if(tokens.join('')!==source.replace(/\s/g,''))throw Error('Invalid expression');let i=0;function atom(){let t=tokens[i++];if(t==='('){let v=sum();if(tokens[i++]!==')')throw Error('Missing closing parenthesis');return v}if(t==='-')return -atom();if(t==='+')return atom();if(/^(\d|\.)/.test(t||''))return Number(t);if(Object.hasOwn(values,t))return values[t];throw Error('Unknown field: '+t)}function product(){let v=atom();while(['*','/'].includes(tokens[i])){const op=tokens[i++],r=atom();v=op==='*'?v*r:(r===0?NaN:v/r)}return v}function sum(){let v=product();while(['+','-'].includes(tokens[i])){const op=tokens[i++],r=product();v=op==='+'?v+r:v-r}return v}const v=sum();if(i!==tokens.length)throw Error('Invalid expression');return v}
function formulas(text){return text.split('\n').filter(x=>x.trim()).map(line=>{const m=line.match(/^\s*([A-Za-z_][A-Za-z_0-9]*)\s*=\s*(.+)$/);if(!m)throw Error('Use Name = expression');if(Object.hasOwn(fields,m[1]))throw Error('Choose a different column name');return [m[1],m[2]]})}
function seconds(t){return String(t||'').split(':').reduce((a,b)=>a*60+Number(b),0)}
function time(s){if(!Number.isFinite(s))return '—';if(config.format==='minutes')return (s/60).toFixed(2);if(config.format==='hours')return(s/3600).toFixed(2);let h=Math.floor(s/3600),m=Math.floor(s%3600/60),v=Math.floor(s%60);return [h,m,...(config.format==='HH:MM:SS'?[v]:[])].map(n=>String(n).padStart(2,'0')).join(':')}
const rankGroups = {State:'location', Tier:'tier', Division:'division'};
let standingsSource, standingsById;
function standings(board) {
 // Each refresh replaces the board. Keep its original Overall order across table sorts.
 if (board === standingsSource) return standingsById;
 const byId = new Map();
 board.forEach((team,index) => byId.set(String(team.team_number), {team, Overall:index+1}));
 for (const [group,field] of Object.entries(rankGroups)) {
  const counts = new Map();
  for (const entry of byId.values()) {
   const key = String(entry.team[field] ?? '').trim().toLowerCase();
   if (!key) continue;
   const rank = (counts.get(key) ?? 0) + 1;
   counts.set(key,rank);
   entry[group+'Rank'] = rank;
  }
  for (const entry of byId.values()) {
   const rank = entry[group+'Rank'];
   if (!rank) continue;
   const size = counts.get(String(entry.team[field]).trim().toLowerCase());
   entry[group+'Percentile'] = size === 1 ? 0 : 100 * (rank-1) / (size-1);
  }
 }
 standingsSource = board;
 standingsById = byId;
 return byId;
}
function rows(){
 const teams=config.teams.split('\n').filter(x=>x.trim()).map(x=>{let [id,...alias]=x.split(',');return [id.trim(),alias.join(',').trim()]});
 const board=standings(data);
 const ranked=teams.map(([id])=>id).filter(id=>board.has(id)).sort((a,b)=>board.get(a).Overall-board.get(b).Overall);
 return teams.map(([id,alias])=>{
  const entry=board.get(id), d=entry?.team;
  const s=d?livePlayTime(seconds(d.play_time),id,lastFetch,activeTeams,activeFetchedAt):NaN;
  let r={Pos:d?ranked.indexOf(id)+1:null,Overall:entry?.Overall??null,TeamID:id,TeamName:alias||d?.team_name||id,...teamScores(d),TimeSeconds:s,TimeMinutes:s/60,TimeHours:s/3600,Images:d?.images,VulnsFound:d?vulnTotals[id]?.found??NaN:NaN,VulnsRemaining:d?vulnTotals[id]?.remaining??NaN:NaN,ImageActivity:imageActivity(id,activeTeams,activeFetchedAt),Location:d?.location,Division:d?.division,Tier:d?.tier,Warnings:d?.code||'—',missing:!d};
  for(const group of Object.keys(rankGroups)){
   r[group+'Rank']=entry?.[group+'Rank']??NaN;
   r[group+'Percentile']=entry?.[group+'Percentile']??NaN;
  }
  r.Active=activityLabel(r.ImageActivity);
  for(const [name,f]of formulas(config.formulas)){try{r[name]=evaluate(f,r)}catch{r[name]=NaN}}return r})}
function render(){
 $('title').textContent=config.name;
 const rs=rows();
 const columns=config.columns.map(key=>({key,label:fields[key]||key,value:row=>row[key]}));
 if(config.showImageScores){
  const scoresByTeam=new Map(rs.filter(row=>!row.missing).map(row=>[
   row.TeamID,new Map((imageScores.get(row.TeamID)??[])
    .filter(image=>typeof image?.image==='string'&&image.image.trim())
    .map(image=>[image.image,numericScore(image.ccs_score)]))
  ]));
  const names=[...new Set([...scoresByTeam.values()].flatMap(scores=>[...scores.keys()]))]
   .sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
  const ccsIndex=config.columns.indexOf('CCSScore'),scoreIndex=config.columns.indexOf('Score');
  const index=ccsIndex>=0?ccsIndex+1:scoreIndex>=0?scoreIndex+1:columns.length;
  columns.splice(index,0,...names.map(name=>({key:'image:'+name,label:name.split(/_cp/i,1)[0]||name,value:row=>scoresByTeam.get(row.TeamID)?.get(name)})));
 }
 const sortColumn=columns.find(column=>column.key===sort);
 if(!sortColumn&&sort.startsWith('image:')){sort='Pos';direction=1}
 const sortValue=sortColumn?.value??(row=>row[sort]);
 rs.sort((a,b)=>{
  const x=sortValue(a),y=sortValue(b);
  const missingX=x==null||Number.isNaN(x),missingY=y==null||Number.isNaN(y);
  if(missingX||missingY)return Number(missingX)-Number(missingY);
  return direction*(typeof x==='number'?x-y:String(x).localeCompare(String(y)));
 });
 const hr=el('tr');
 for(const {key,label}of columns){
  const th=el('th',null,key==='TeamName'?'name':'');
  th.scope='col';
  th.setAttribute('aria-sort',sort===key?(direction<0?'descending':'ascending'):'none');
  const b=el('button',label);
  if(key.startsWith('image:'))b.title=key.slice(6);
  if(sort===key){
   const im=el('img');im.src='assets/chevron.svg';im.alt=direction<0?'Descending':'Ascending';
   if(direction>0)im.style.transform='rotate(180deg)';b.append(im);
  }
  b.onclick=()=>{direction=sort===key?-direction:1;sort=key;render()};
  th.append(b);hr.append(th);
 }
 $('head').replaceChildren(hr);$('rows').replaceChildren();
 for(const r of rs){
  const tr=el('tr',null,selected===r.TeamID?'selected':'');
  tr.dataset.teamId=r.TeamID;tr.tabIndex=0;tr.setAttribute('aria-label','Details for '+r.TeamName);
  for(const {key,value}of columns){
   let v=value(r);
   if(key==='TimeSeconds')v=time(v);
   else if(key.endsWith('Percentile')&&Object.hasOwn(fields,key)&&Number.isFinite(v))v=Number(v.toFixed(2))+'%';
   else if(typeof v==='number')v=Number.isFinite(v)?(Number.isInteger(v)?v:v.toFixed(2)):'—';
   const cell=el('td',v??'—',key==='TeamName'?'name':'');cell.dataset.field=key;
   if(key==='Score'||key==='CCSScore'){
    const highlight=(key==='Score'?totalScoreHighlights:scoreHighlights).get(r.TeamID);
    if(highlight){cell.classList.add('score-change');cell.style.setProperty('--score-change-color',highlight.color);cell.style.animationDelay=`-${highlight.elapsed}ms`}
   }
   tr.append(cell);
  }
  tr.onclick=()=>toggleDetails(r);
  tr.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();toggleDetails(r)}};
  $('rows').append(tr);
 }
 if(!rs.length)$('status').textContent='Configure the team IDs you want to follow.';
}
async function load(manual=false){
 if(fetchInFlight||document.hidden)return;
 clearTimeout(refreshTimer);fetchInFlight=true;
 const settings=config;
 const button=$('updated');
 button.disabled=true;
 button.textContent='Updating…';
 let pending=false, earliest=0;
 try{
  const query=new URLSearchParams();
  if(manual)query.set('fresh','1');
  const includeImages=config.showImageScores;
  const includeVulns=config.columns.some(key=>key==='VulnsFound'||key==='VulnsRemaining')||/\b(?:VulnsFound|VulnsRemaining)\b/.test(config.formulas);
  if(includeImages)query.set('images','1');
  if(includeVulns)query.set('vulns','1');
  const teamIDs=new Set(config.teams.split('\n').map(line=>line.split(',')[0].trim()).filter(Boolean));
  if(includeImages||includeVulns)for(const id of teamIDs)query.append('team',id);
  // More than four teams require multiple waves of image requests on the server.
  // Keep those waves off the critical path for standings and manual refresh.
  const separate=teamIDs.size>4&&(includeImages||includeVulns);
  const standings=separate?(manual?'fresh=1':''):query;
  async function read(params,signal){
   const response=await fetch('/api/scores?'+params,{cache:'no-store',signal});
   const result=await response.json();
   if(!response.ok)throw Error(result.error);
   return result;
  }
  if(!lastFetch&&!manual&&!retrying){
   const saved=await read('cached=1&'+standings,AbortSignal.timeout(4000)).catch(()=>null);
   if(saved?.data&&settings===config)show(saved,true);
  }
  if(document.hidden||settings!==config)return;
  const result=await read(standings,AbortSignal.timeout(separate?30000:50000));
  pending=result.pending;
  earliest=Date.now()+(result.nextCheckMs||0);
  if(settings===config&&result.data){
   const detailUpdate=show(result,false);
   if(separate&&!document.hidden&&result.data.some(row=>teamIDs.has(String(row.team_number)))){
    query.set('extras','1');
    const token=extrasRequest=Symbol();
    read(query,AbortSignal.timeout(30000)).then(extra=>{
     if(token!==extrasRequest||settings!==config||!extra.imageScores&&!extra.vulnTotals)return;
     applyExtras(extra);
     render();
    }).catch(()=>{}); // Keep the previous optional columns when unavailable.
   }
   await detailUpdate;
  }
  function applyExtras(j){
   for(const [id,images]of Object.entries(j.imageScores??{})){
    if(Array.isArray(images))imageScores.set(id,images);
   }
   vulnTotals={...vulnTotals,...j.vulnTotals};
  }
  function show(j,preview){
   scoreHighlights.observe(j.data);
   totalScoreHighlights.observe(j.data.map(team=>({team_number:team.team_number,ccs_score:team.total})));
   const reportedTeams=new Set(j.data.map(team=>String(team.team_number)));
   imageScores=new Map([...imageScores].filter(([id])=>teamIDs.has(id)&&reportedTeams.has(id)));
   applyExtras(j);
   data=j.data;lastFetch=j.fetchedAt*1000;activeTeams=j.activeTeams;activeFetchedAt=(j.activeFetchedAt||0)*1000;
   observations.record(data,activeTeams,j.fetchedAt,[...teamIDs]);
   if(scoreGains.observe(data,config.soundAlert?.teamId))soundPlayer.play(savedSound?.buffer);
   $('status').textContent=preview?'Showing saved scores while checking for updates…':
     j.stale?'No live scores available. Showing the last saved scoreboard.':
     j.pending?'Refreshing saved scores…':'';
   render();
   if(preview)button.textContent=elapsedLabel();
   if(selected&&!preview&&!document.hidden){
    const row=rows().find(r=>r.TeamID===selected);
    if(row)return details(row,true,manual);
   }
  }
 }catch(e){
  $('status').textContent=e.message+(lastFetch?' Previous scores remain visible.':'');
  activeTeams=null;activeFetchedAt=0;render();
 }finally{
  retrying=pending;fetchInFlight=false;button.disabled=false;
  button.textContent=lastFetch?elapsedLabel():pending?'Waiting for scores…':'Connection unavailable';
  nextFetchTarget=settings!==config?0:Math.max(earliest,Date.now()+config.refreshSeconds*1000);
  scheduleRefresh();
 }
}
function elapsedLabel(){
 const seconds=Math.max(0,Math.floor((Date.now()-lastFetch)/1000));
 if(seconds<60)return seconds+' seconds ago';
 if(seconds<3600)return Math.floor(seconds/60)+' min ago';
 return new Date(lastFetch).toLocaleString();
}
$('updated').onclick=()=>load(true);
const graphTooltip=el('div',null,'graph-tooltip');
let dismissGraphHover=null;
graphTooltip.id='graph-tooltip';graphTooltip.setAttribute('role','tooltip');graphTooltip.hidden=true;graphTooltip.setAttribute('aria-hidden','true');graphTooltip.append(el('strong'),el('span'),el('span'));document.body.append(graphTooltip);
function hideGraphTooltip(){
 const dismiss=dismissGraphHover;dismissGraphHover=null;dismiss?.();
 graphTooltip.hidden=true;graphTooltip.setAttribute('aria-hidden','true');
}
function showGraphTooltip(dot,name,time,value,color,onDismiss=null){
 if(dismissGraphHover!==onDismiss){dismissGraphHover?.();dismissGraphHover=onDismiss}
 [name,'Time: '+time,'Score: '+value].forEach((text,i)=>{if(graphTooltip.children[i].textContent!==String(text))graphTooltip.children[i].textContent=text});
 graphTooltip.style.borderColor=color;graphTooltip.hidden=false;graphTooltip.setAttribute('aria-hidden','false');
 const rect=dot.getBoundingClientRect(),box=graphTooltip.getBoundingClientRect();
 graphTooltip.style.left=Math.max(8,Math.min(innerWidth-box.width-8,rect.x+rect.width/2-box.width/2))+'px';
 graphTooltip.style.top=Math.max(8,rect.top-box.height-12<8?Math.min(innerHeight-box.height-8,rect.bottom+12):rect.top-box.height-12)+'px';
}
document.addEventListener('scroll',hideGraphTooltip,true);window.addEventListener('resize',hideGraphTooltip);document.addEventListener('keydown',e=>{if(e.key==='Escape')hideGraphTooltip()});
window.addEventListener('blur',hideGraphTooltip);document.addEventListener('visibilitychange',()=>{if(document.hidden)hideGraphTooltip()});
function chart(container,title,{crosshair=false}={}){
 const colors=['#83aaff','#7de1b1','#ffbc77','#df9eff','#ff879f'];
 const ns='http://www.w3.org/2000/svg';
 const node=(tag,attributes={})=>{const n=document.createElementNS(ns,tag);for(const [key,value]of Object.entries(attributes))n.setAttribute(key,value);return n};
 const svg=node('svg',{viewBox:'0 0 600 170',role:'img','aria-label':title});
 const heading=el('h3',title),empty=el('p','No history available yet.','muted'),legend=el('div',null,'legend');
 svg.style.display='none';
 const gridLabels=[];
 for(let g=0;g<4;g++){
  const y=15+g*40;
  svg.append(node('path',{d:`M35 ${y} H590`,stroke:'#ffffff18'}));
  const text=node('text',{x:0,y:y+4});gridLabels.push(text);svg.append(text);
 }
 const first=node('text',{x:35,y:160,'text-anchor':'start'}),last=node('text',{x:590,y:160,'text-anchor':'end'});
 svg.append(first,last);container.append(heading,empty,svg,legend);
 const groups=new Map();let signature,plotted=[],highlighted=null,hoverX=null;
 const cursorLine=node('line',{y1:15,y2:135,stroke:'#ffffff88','stroke-width':1,'stroke-dasharray':'3 3',class:'graph-crosshair'});
 cursorLine.style.display='none';cursorLine.style.pointerEvents='none';
 function resetHover(){
  highlighted?.classList.remove('is-hovered');highlighted=null;hoverX=null;
  cursorLine.style.display='none';
 }
 function clearHover(){resetHover();hideGraphTooltip()}
 function highlight(sample,x){
  highlighted?.classList.remove('is-hovered');highlighted=sample.dot;hoverX=x;
  sample.dot.classList.add('is-hovered');cursorLine.setAttribute('x1',x);cursorLine.setAttribute('x2',x);cursorLine.style.display='';
  showGraphTooltip(sample.dot,sample.name,sample.label,sample.value,sample.color,resetHover);
 }
 function nearest(x){return plotted.reduce((best,sample)=>!best||Math.abs(sample.x-x)<Math.abs(best.x-x)?sample:best,null)}
 if(crosshair){
  svg.classList.add('crosshair-chart');svg.append(cursorLine);
  svg.onpointermove=event=>{
   const matrix=svg.getScreenCTM();if(!matrix)return;
   const point=svg.createSVGPoint();point.x=event.clientX;point.y=event.clientY;
   const position=point.matrixTransform(matrix.inverse());
   if(position.x<35||position.x>590||position.y<15||position.y>135){clearHover();return}
   const sample=nearest(position.x);if(sample)highlight(sample,position.x);else clearHover();
  };
  svg.onpointerleave=clearHover;
  svg.onpointercancel=clearHover;
  svg.onkeydown=event=>{if(event.key==='Escape')clearHover()};
 }
 return {update(labels,series,names,keys=labels){
  const next=JSON.stringify([labels,series,names,keys]);if(next===signature)return;signature=next;
  empty.hidden=!!labels.length;svg.style.display=labels.length?'block':'none';legend.hidden=!labels.length;
  const max=Math.max(1,...series.flat().filter(Number.isFinite));
  gridLabels.forEach((text,g)=>{text.textContent=Math.round(max*(1-g/3))});
  first.textContent=labels[0]??'';last.textContent=labels.at(-1)??'';
  const retained=new Set();plotted=[];
  series.forEach((values,k)=>{
   const name=names[k]??'',key=k+':'+name,color=colors[k%colors.length];retained.add(key);
   let group=groups.get(key);
   if(!group){
    const root=node('g'),path=node('path',{fill:'none','stroke-width':2,class:'graph-line'}),label=el('span',name);
    path.style.pointerEvents='none';root.append(path);svg.append(root);legend.append(label);
    group={root,path,label,points:new Map()};groups.set(key,group);
   }
   group.path.setAttribute('stroke',color);group.label.style.color=color;
   let d='',open=false;const kept=new Set();
   values.forEach((v,i)=>{
    if(!Number.isFinite(v)){open=false;return}
    const x=35+i*555/Math.max(1,labels.length-1),y=135-v/max*120;
    d+=(open?'L':'M')+x+' '+y+' ';open=true;
    const pointKey=keys[i];kept.add(pointKey);let dot=group.points.get(pointKey);
    if(!dot){
     dot=node('circle',{r:4,class:'graph-point new-point',tabindex:0,role:'graphics-symbol','aria-describedby':'graph-tooltip',stroke:'transparent','stroke-width':14});
     dot.append(node('title'));group.root.append(dot);group.points.set(pointKey,dot);
     requestAnimationFrame(()=>requestAnimationFrame(()=>dot.classList.remove('new-point')));
    }
    dot.setAttribute('cx',x);dot.setAttribute('cy',y);dot.setAttribute('fill',color);
    dot.setAttribute('aria-label',`${name}, time ${labels[i]}, score ${v}`);
    dot.firstChild.textContent=`${name} · ${labels[i]} · ${v}`;
    const sample={dot,x,name,label:labels[i],value:v,color};plotted.push(sample);
    if(crosshair){dot.onfocus=()=>highlight(sample,x);dot.onblur=clearHover}
    else{dot.onpointerenter=dot.onfocus=()=>showGraphTooltip(dot,name,labels[i],v,color);dot.onpointerleave=dot.onblur=hideGraphTooltip}
   });
   for(const [key,dot]of group.points)if(!kept.has(key)){hideGraphTooltip();dot.remove();group.points.delete(key)}
   if(group.path.getAttribute('d')!==d)group.path.setAttribute('d',d);
  });
  for(const [key,group]of groups)if(!retained.has(key)){hideGraphTooltip();group.root.remove();group.label.remove();groups.delete(key)}
  if(crosshair){
   svg.append(cursorLine);
   if(hoverX!==null){const sample=nearest(hoverX);if(sample)highlight(sample,hoverX);else clearHover()}
  }
 }};
}
function toggleDetails(r){if(selected===r.TeamID){hideGraphTooltip();selected=null;request++;setDetailsVisible(false);render()}else details(r)}
function setStat(view,key,label,value){
 let entry=view.stats.get(key);
 if(!entry){const term=el('dt',label),description=el('dd');view.list.append(term,description);entry=description;view.stats.set(key,entry)}
 const text=value==null||Number.isNaN(value)?'—':String(value);
 if(entry.previousElementSibling.textContent!==label)entry.previousElementSibling.textContent=label;
 if(entry.textContent!==text)entry.textContent=text;
 return entry;
}
function openDetailView(id){
 hideGraphTooltip();$('graphs').replaceChildren();$('stats').replaceChildren();
 const zone=el('p',null,'muted'),notice=el('p','Loading history…','muted');
 const body=el('div'),imageContainer=el('div'),sumContainer=el('div'),totalContainer=el('div');
 body.append(imageContainer,sumContainer,totalContainer,el('p','Public total history keeps each image’s last reported score when it stops reporting, and includes images from their first report onward. Polling history is saved in this browser for up to seven days (3,000 points per followed team). Clearing browser data removes it.','muted'));
 $('graphs').append(zone,notice,body);
 const list=el('dl'),images=el('div',null,'image-stats');
 $('stats').append(el('h3','Team statistics'),list,el('p','Activity follows the public Active Teams list (reports within the last 5 minutes). Three refreshes without play time changing mark a team inactive. The clock between refreshes is estimated.','muted'),images);
 return {id,zone,notice,body,list,stats:new Map(),images,imageNodes:new Map(),imageChart:chart(imageContainer,'Per-image score · public history'),sumChart:chart(sumContainer,'Total score · public image history',{crosshair:true}),totalChart:chart(totalContainer,'Total score · observed while polling',{crosshair:true})};
}
async function details(r,refresh=false,manual=false){
 r=rows().find(row=>row.TeamID===r.TeamID)||r;
 const changed=selected!==r.TeamID;selected=r.TeamID;
 if(changed)render();setDetailsVisible(true);
 if(!detailView||detailView.id!==r.TeamID)detailView=openDetailView(r.TeamID);
 const view=detailView;
 const title=r.TeamName+'  ·  '+r.TeamID;if($('teamtitle').textContent!==title)$('teamtitle').textContent=title;
 for(const k of ['Score','CCSScore','NetAcadPT','NetAcadQuiz','TimeSeconds','Overall','Images','Division','Tier','Location','Warnings']){
  const entry=setStat(view,k,k==='Images'?'Scored images':fields[k],k==='TimeSeconds'?time(r[k]):Number.isNaN(r[k])?'—':r[k]);
  if(k==='TimeSeconds')entry.id='detailtime';
 }
 setStat(view,'activity','Images',activityLabel(r.ImageActivity)).id='imageactivity';
 const zone=displayTimeZone(config.localTimes);
 const zoneNote='Times shown in '+zone+'.'+(r.ImageActivity===false?' Inactive — history polling paused until activity resumes.':'');
 if(view.zone.textContent!==zoneNote)view.zone.textContent=zoneNote;
 setStat(view,'zone','Time zone',zone);
 const token=++request;
 const observedTotal=observations.get(r.TeamID);
 view.totalChart.update(observedTotal.map(v=>formatTimestamp(v[0]*1000,config.localTimes,true)),[observedTotal.map(v=>v[1])],['CCS total'],observedTotal.map(v=>v[0]));
 setStat(view,'observation','Latest observation',observedTotal.length?formatTimestamp(observedTotal.at(-1)[0]*1000,config.localTimes,true):'—');
 const tableImages=imageScores.get(r.TeamID);
 if(tableImages?.length&&!view.imageNodes.size)renderImageStats(view,tableImages,new Map());
 try{
  const cached=detailCache.get(r.TeamID);let j=cached?.data;
  const opening=!refresh||manual||!j;
  if(opening||r.ImageActivity===true||j.pending||cached.activity===true){
   const response=await fetch('/api/team?team='+encodeURIComponent(r.TeamID)+(opening?'&open=1':'')+(manual?'&fresh=1':''),{cache:'no-store'});
   j=await response.json();
   if(token!==request)return;if(!response.ok)throw Error(j.error);
   if(!j.chart&&cached?.data.chart)j.chart=cached.data.chart;
   if(!j.images.data.length)j.images.data=tableImages??cached?.data.images.data??[];
   detailCache.set(r.TeamID,{data:j,activity:r.ImageActivity});
  }
  if(token!==request)return;
  view.notice.textContent=j.chart?'':'Public image history is unavailable.';
  view.notice.hidden=Boolean(j.chart);
  const reference=lastFetch||Date.now(),c=j.chart;
  renderImageStats(view,j.images.data,imageReportSpans(c,reference));
  const history=c?.rows??[],names=(c?.cols??[]).slice(1).map(column=>column.label);
  const labels=history.map(row=>formatPublicTime(row.c[0].v,config.localTimes,reference));
  const publicKeys=history.map(row=>row.c[0].v);
  view.imageChart.update(labels,names.map((_,i)=>history.map(row=>{
    const v=row.c[i+1]?.v;return v==null||v==='null'?null:Number(v);
   })),names,publicKeys);
  view.sumChart.update(labels,c?[totalImageHistory(c)]:[],['Image score total'],publicKeys);
  const publicTimes=history.map(row=>publicTimestamp(row.c[0].v,reference)).filter(v=>v!==null);
  if(c)setStat(view,'publicSample','Latest public sample',publicTimes.length?formatTimestamp(Math.max(...publicTimes),config.localTimes):'—');
 }catch(e){if(token===request){view.notice.textContent=e.message;view.notice.hidden=false}}
}
function renderImageStats(view,images,reportSpans){
 const retained=new Set();
 for(const image of images){
  const name=image?.image;
  if(typeof name!=='string'||!name.trim())continue;
  retained.add(name);
  let item=view.imageNodes.get(name);
  if(!item){
   const root=el('section'),list=el('dl');
   root.append(el('h3',name),list);view.images.append(root);
   item={root,list,stats:new Map()};view.imageNodes.set(name,item);
  }
  const playTime=imagePlaySeconds(image);
  const timeLabel=config.format==='minutes'?'Time on image (min)':config.format==='hours'?'Time on image (h)':'Time on image';
  setStat(item,'score','CCS score',numericScore(image.ccs_score));
  setStat(item,'time',timeLabel,time(playTime));
  const spanLabel=config.format==='minutes'?'Reporting span (min)':config.format==='hours'?'Reporting span (h)':'Reporting span';
  const span=reportSpans.get(name);
  const spanEntry=setStat(item,'span',spanLabel,time(span));
  spanEntry.title='Elapsed time from the first to the last public score report for this image.';
  spanEntry.hidden=spanEntry.previousElementSibling.hidden=Number.isFinite(playTime)||span===undefined;
  for(const [key,label]of [['found','Found'],['remaining','Remaining'],['penalties','Penalties']]){
   setStat(item,key,label,numericScore(image[key]));
  }
 }
 for(const [name,item]of view.imageNodes)if(!retained.has(name)){item.root.remove();view.imageNodes.delete(name)}
}
function activityLabel(value){return value===null?'Unknown':value?'Active':'Inactive'}
function tickClocks(){
 const current=rows(),byId=new Map(current.map(row=>[row.TeamID,row]));
 const calculated=new Set(formulas(config.formulas).map(([name])=>name));
 for(const tr of $('rows').children){
  const row=byId.get(tr.dataset.teamId);if(!row)continue;
  for(const cell of tr.children){
   const key=cell.dataset.field;if(key!=='TimeSeconds'&&key!=='Active'&&!calculated.has(key))continue;
   const value=row[key];cell.textContent=key==='Active'?value:key==='TimeSeconds'?time(value):Number.isFinite(value)?(Number.isInteger(value)?value:value.toFixed(2)):'—';
  }
 }
 if(selected){
  const row=byId.get(selected);
  if(row&&$('detailtime'))$('detailtime').textContent=time(row.TimeSeconds);
  if(row&&$('imageactivity'))$('imageactivity').textContent=activityLabel(row.ImageActivity);
 }
}
setInterval(tickClocks,1000);
function updateSoundDraft(){
 $('soundname').textContent=soundLoading?'Loading sound…':draftSound?.name||'No sound uploaded.';
 $('testsound').disabled=soundLoading||!draftSound;
 $('removesound').disabled=soundLoading||!draftSound;
}
function updateSoundTeams(){
 const selected=$('soundteam').value;
 const options=[el('option','Off')];options[0].value='';
 const seen=new Set();
 for(const line of $('teams').value.split('\n')){
  const [raw,...alias]=line.split(','),id=raw.trim();
  if(!id||seen.has(id))continue;seen.add(id);
  const name=alias.join(',').trim()||data.find(row=>String(row.team_number)===id)?.team_name;
  const option=el('option',name?name+' · '+id:id);option.value=id;options.push(option);
 }
 $('soundteam').replaceChildren(...options);
 $('soundteam').value=seen.has(selected)?selected:'';
}
$('teams').addEventListener('input',updateSoundTeams);
$('soundfile').onchange=async()=>{
 const file=$('soundfile').files[0];if(!file)return;
 const token=++soundRead;soundLoading=true;$('sounderror').textContent='';updateSoundDraft();
 try{
  const wav=await readWav(file),buffer=await soundPlayer.decode(wav.bytes);
  if(token===soundRead)draftSound={...wav,buffer};
 }catch(error){if(token===soundRead)$('sounderror').textContent=error.message}
 finally{if(token===soundRead){soundLoading=false;updateSoundDraft();$('soundfile').value=''}}
};
$('testsound').onclick=()=>{
 $('sounderror').textContent='';
 soundPlayer.enable().then(()=>soundPlayer.play(draftSound?.buffer)).catch(()=>{$('sounderror').textContent='Sound is blocked. Allow audio in your browser, then try again.'});
};
$('removesound').onclick=()=>{draftSound=null;soundPlayer.stop();$('soundteam').value='';$('soundfile').value='';$('sounderror').textContent='';updateSoundDraft()};
$('configure').onclick=()=>{
 hideGraphTooltip();$('refreshinterval').value=config.refreshSeconds;$('boardname').value=config.name;
 $('teams').value=config.teams;$('timeformat').value=config.format;$('localtimes').checked=config.localTimes;
 $('localtimezone').textContent=displayTimeZone(true);$('formulas').value=config.formulas;$('configerror').textContent='';
 draftSound=savedSound;soundRead++;soundLoading=false;$('sounderror').textContent='';$('soundfile').value='';
 updateSoundTeams();$('soundteam').value=config.soundAlert?.teamId||'';updateSoundDraft();
 $('showimages').checked=config.showImageScores;
 $('columns').replaceChildren();
 for(const [k,v]of Object.entries(fields)){let l=el('label'),c=el('input');c.type='checkbox';c.value=k;c.checked=config.columns.includes(k);l.append(c,document.createTextNode(' '+v));$('columns').append(l)}
 $('settings').showModal();
};
$('cancel').onclick=()=>$('settings').close();
$('settings').addEventListener('close',()=>{soundRead++;soundLoading=false;soundPlayer.stop()});
$('settings').addEventListener('cancel',e=>{if(soundSaving)e.preventDefault()});
$('form').onsubmit=async e=>{
 e.preventDefault();if(soundSaving)return;
 let pendingSoundId,disabledControls;
 try{
  const teamIDs=$('teams').value.split('\n').map(line=>line.split(',')[0].trim()).filter(Boolean);
  if(teamIDs.length>50||teamIDs.some(id=>id.length>40))throw Error('Follow up to 50 teams, with IDs no longer than 40 characters');
  const fs=formulas($('formulas').value);
  let vals={Score:1,CCSScore:1,NetAcadPT:1,NetAcadQuiz:1,TimeMinutes:1,TimeHours:1,TimeSeconds:1,Images:1,VulnsFound:1,VulnsRemaining:1,Overall:1};
  for(const group of Object.keys(rankGroups)){vals[group+'Rank']=1;vals[group+'Percentile']=1}
  for(const [k,v]of fs){if(Object.hasOwn(vals,k))throw Error('Duplicate field: '+k);vals[k]=evaluate(v,vals)}
  const columns=[...$('columns').querySelectorAll('input:checked')].map(x=>x.value).concat(fs.map(x=>x[0]));
  if(!columns.length)throw Error('Select at least one team column');
  const interval=Number($('refreshinterval').value);
  if(!Number.isInteger(interval)||interval<30||interval>3600)throw Error('Refresh interval must be 30–3600 seconds');
  if(soundLoading)throw Error('Wait for the sound to finish loading.');
  const teamId=$('soundteam').value;
  if(teamId&&!teamIDs.includes(teamId))throw Error('Choose a sound team from your followed teams.');
  if(teamId&&!draftSound)throw Error('Upload a WAV sound for the selected team.');
  const next={scoreVersion:1,showImageScores:$('showimages').checked,localTimes:$('localtimes').checked,refreshSeconds:interval,name:$('boardname').value,teams:$('teams').value,format:$('timeformat').value,formulas:$('formulas').value,columns};
  // Resume during the click, before waiting for persistent sound storage.
  if(teamId)soundPlayer.enable().catch(updateSoundButton);
  soundSaving=true;
  disabledControls=[...$('form').elements].map(control=>[control,control.disabled]);
  for(const [control]of disabledControls)control.disabled=true;
  if(draftSound){
   let soundId=draftSound.id;
   if(!soundId){
    try{soundId=pendingSoundId=await soundStore.save(draftSound)}catch{throw Error('Sound could not be saved. Browser storage may be full or blocked. Your previous settings are unchanged.')}
   }
   next.soundAlert={teamId,name:draftSound.name,soundId};
  }
  try{localStorage.setItem('cypat-config',JSON.stringify(next))}catch{throw Error('Settings could not be saved. Browser storage may be full or blocked. Your previous settings are unchanged.')}
  const previousSoundId=config.soundAlert?.soundId;
  config=next;savedSound=draftSound?{...draftSound,id:next.soundAlert.soundId}:null;
  pendingSoundId=null;
  if(previousSoundId&&previousSoundId!==next.soundAlert?.soundId)soundStore.remove(previousSoundId).catch(()=>{});
  scoreGains.reset();scoreGains.observe(data,teamId);
  updateSoundButton();$('settings').close();render();
  nextFetchTarget=0;load();
 }catch(err){
  if(pendingSoundId)soundStore.remove(pendingSoundId).catch(()=>{});
  $('configerror').textContent=err.message;
 }finally{
  soundSaving=false;
  for(const [control,disabled]of disabledControls||[])control.disabled=disabled;
 }
};
$('close').onclick=()=>{hideGraphTooltip();selected=null;request++;setDetailsVisible(false);render()};
$('date').textContent=new Date().toLocaleDateString();
setInterval(()=>{if(lastFetch&&!fetchInFlight)$('updated').textContent=elapsedLabel()},1000);
render();load();

setupExport(hideGraphTooltip);
