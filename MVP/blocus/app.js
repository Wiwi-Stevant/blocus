import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import * as tus from "https://esm.sh/tus-js-client@4.2.3";

// Renseigne ces deux valeurs après avoir créé ton projet Supabase.
const SUPABASE_URL = "https://wmfozmngrsloobyemmjc.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_X5dYhk1iRHqs9cgz78zp_A_HIp7wctS";
const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    storage: window.localStorage
  }
});
const STORAGE_BUCKET = "blocus-files";
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
const TUS_UPLOAD_THRESHOLD_BYTES = 6 * 1024 * 1024;

const STORAGE_KEY = 'blocus-state-v1';
const defaultState = { exams:[], availability:{}, activities:{}, revisions:{}, syntheses:[], quizzes:[], quizAttempts:[], quizMistakes:{}, favoriteQuizzes:[], theme:'light', timerSessions:[], timerRuntime:null };
let state = loadState();
const now=new Date();
let calendarCursor = new Date(now.getFullYear(),now.getMonth(),1);
let selectedDate = dateKey(now);
let selectedBinderCourse = null;
let appBootstrapped=false;
let saveTimer=null;
let applyingRemoteState=false;
let realtimeChannel=null;
let currentUser=null;

function showAuthStatus(message='',isError=false) {
  const banner=document.getElementById('auth-status-banner');
  if(!banner)return;
  banner.hidden=!message;
  banner.textContent=message;
  banner.dataset.error=isError?'true':'false';
}

async function connectCloud() {
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  if (!sessionData.session) throw new Error("Connexion requise.");
  currentUser=sessionData.session.user;

  const { data, error } = await supabase
    .from("user_app_state")
    .select("payload")
    .eq("user_id", currentUser.id)
    .maybeSingle();
  if (error) throw error;

  if (data?.payload) {
    state = normalizeLoadedState(data.payload);
  } else {
    state=normalizeLoadedState(defaultState);
    const { error: insertError } = await supabase.from("user_app_state").insert({ user_id: currentUser.id, payload: sanitizeForCloud(state) });
    if (insertError) throw insertError;
  }

  realtimeChannel = supabase.channel(`blocus-user-${currentUser.id}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "user_app_state", filter: `user_id=eq.${currentUser.id}` }, payload => {
      if (applyingRemoteState || !payload.new?.payload) return;
      state = normalizeLoadedState(payload.new.payload);
      persistLocalState();
      if (appBootstrapped) renderAll();
    })
    .subscribe();
}

function renderAll() {
  renderDashboard(); renderCalendar(); renderCourses(); renderBinder(); renderQuizzes();
}

function normalizeLoadedState(stored) {
  const loaded={...defaultState,...stored,quizAttempts:Array.isArray(stored.quizAttempts)?stored.quizAttempts:[],quizMistakes:stored.quizMistakes||{},favoriteQuizzes:Array.isArray(stored.favoriteQuizzes)?stored.favoriteQuizzes:[],timerSessions:Array.isArray(stored.timerSessions)?stored.timerSessions:[],exams:(stored.exams?.length?stored.exams:defaultState.exams).map(exam=>({
    ...exam,
    todos:Array.isArray(exam.todos)?exam.todos:[]
  }))};
  loaded.exams.forEach(exam=>{
    if(exam.id==='e7' || exam.name==='Gestion de projet 2') exam.name='Gestion de données 2';
  });
  (loaded.syntheses||[]).forEach(synthesis=>{
    if(synthesis.course==='Gestion de projet 2') synthesis.course='Gestion de données 2';
  });
  (loaded.quizzes||[]).forEach(quiz=>{
    if(quiz.course==='Gestion de projet 2') quiz.course='Gestion de données 2';
  });
  Object.values(loaded.revisions||{}).flat().forEach(revision=>{
    if(revision.courseName==='Gestion de projet 2') revision.courseName='Gestion de données 2';
  });
  return loaded;
}

function loadState() {
  try {
    const stored=JSON.parse(localStorage.getItem(STORAGE_KEY)||'{}');
    const loaded=normalizeLoadedState(stored);
    localStorage.setItem(STORAGE_KEY,JSON.stringify(loaded));
    return loaded;
  }
  catch { return structuredClone(defaultState); }
}
function openStateDatabase() {
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open('blocus-persistence',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('state');
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
}
async function readPersistedState() {
  try {
    const db=await openStateDatabase();
    return await new Promise((resolve,reject)=>{
      const request=db.transaction('state','readonly').objectStore('state').get(STORAGE_KEY);
      request.onsuccess=()=>resolve(request.result||null);
      request.onerror=()=>reject(request.error);
    });
  } catch { return null; }
}
async function persistStateDatabase() {
  try {
    const db=await openStateDatabase();
    await new Promise((resolve,reject)=>{
      const transaction=db.transaction('state','readwrite');
      transaction.objectStore('state').put(state,STORAGE_KEY);
      transaction.oncomplete=()=>resolve();
      transaction.onerror=()=>reject(transaction.error);
    });
  } catch {}
}
function persistLocalState() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
  catch (error) { console.error("Impossible de sauvegarder localement", error); }
  persistStateDatabase();
}

function saveState() {
  persistLocalState();
  if (applyingRemoteState) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try {
      const {data:{session},error:sessionError}=await supabase.auth.getSession();
      if(sessionError) throw sessionError;
      if(!session){throw new Error("Connexion requise.");}
      const { error } = await supabase.from("user_app_state").upsert({
        user_id: session.user.id,
        payload: sanitizeForCloud(state),
        updated_at: new Date().toISOString()
      });
      if (error) throw error;
    } catch (error) {
      console.error("Impossible de synchroniser Supabase", error);
      alert("La sauvegarde a échoué. Vérifie ta connexion internet et que tu sois connecté.");
    }
  }, 350);
}

function sanitizeForCloud(value) {
  if (value === undefined) return null;
  if (Array.isArray(value)) return value.map(sanitizeForCloud);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value)
      .filter(([, child]) => child !== undefined && child !== "fileData")
      .map(([key, child]) => [key, sanitizeForCloud(child)]));
  }
  return value;
}

function fingerprint(value) {
  return JSON.stringify(value) ?? 'null';
}
function mergeUnique(existing,incoming,keyFor) {
  const result=[];
  const seen=new Set();
  [...(Array.isArray(existing)?existing:[]),...(Array.isArray(incoming)?incoming:[])].forEach(item=>{
    const key=keyFor(item);
    if(seen.has(key))return;
    seen.add(key);result.push(item);
  });
  return result;
}
function examKey(exam) {
  return fingerprint([exam.name,exam.date,exam.type,exam.difficulty,exam.workMinutes]);
}
function quizKey(quiz) {
  return fingerprint([quiz.title,quiz.course,(quiz.questions||[]).map(question=>[question.prompt,question.answer,question.options])]);
}
function synthesisKey(synthesis) {
  return fingerprint([synthesis.title,synthesis.course,synthesis.filename,synthesis.link,synthesis.notes]);
}
function mergeDateMaps(existing,incoming,itemKey) {
  const merged={...(existing&&typeof existing==='object'?existing:{})};
  Object.entries(incoming&&typeof incoming==='object'?incoming:{}).forEach(([date,items])=>{
    merged[date]=mergeUnique(merged[date]||[],items||[],itemKey);
  });
  return merged;
}

function uid(prefix) { return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2,6); }
function dateKey(date) { return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`; }
function parseDate(key) { const [y,m,d]=key.split('-').map(Number); return new Date(y,m-1,d); }
function formatDate(key, options={day:'numeric',month:'short'}) { return parseDate(key).toLocaleDateString('fr-BE',options); }
function escapeHtml(value='') { const el=document.createElement('div'); el.textContent=value; return el.innerHTML; }
function escapeAttr(value='') { return escapeHtml(value).replace(/"/g,'&quot;').replace(/'/g,'&#39;'); }
function minutesLabel(minutes) {
  if (minutes < 60) return `${minutes} min`;
  const h=Math.floor(minutes/60), m=minutes%60;
  return m ? `${h} h ${m} min` : `${h} h`;
}
function difficultyStars(n) { return '★'.repeat(n)+'☆'.repeat(5-n); }
function safeExternalUrl(value) {
  try {
    const url=new URL(String(value).trim());
    return ['http:','https:'].includes(url.protocol)?url.href:null;
  } catch { return null; }
}

function openImportedHtml(html) {
  const url=URL.createObjectURL(new Blob([String(html||'')],{type:'text/html;charset=utf-8'}));
  window.open(url,'_blank','noopener,noreferrer');
  setTimeout(()=>URL.revokeObjectURL(url),10*60*1000);
}

function timeToMinutes(time) {
  if(!time || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  const [hours,minutes]=time.split(':').map(Number);
  return hours*60+minutes;
}

function occupiedIntervals(dateKey) {
  const intervals=[];
  (state.activities[dateKey]||[]).forEach(activity=>{
    const start=timeToMinutes(activity.start), end=timeToMinutes(activity.end);
    if(start!==null && end!==null && end>start) intervals.push([start,end]);
  });
  (state.revisions[dateKey]||[]).forEach(revision=>{
    const start=timeToMinutes(revision.start);
    const duration=Number(revision.minutes)||0;
    if(start!==null && duration>0) intervals.push([start,Math.min(1440,start+duration)]);
  });
  intervals.sort((a,b)=>a[0]-b[0]);
  const merged=[];
  let current=null;
  intervals.forEach(interval=>{
    if(!current){ current=[interval[0],interval[1]]; return; }
    if(interval[0]<=current[1]) current[1]=Math.max(current[1],interval[1]);
    else { merged.push(current); current=[interval[0],interval[1]]; }
  });
  if(current) merged.push(current);
  return merged;
}

function occupiedMinutes(dateKey) {
  return occupiedIntervals(dateKey).reduce((sum,[start,end])=>sum+end-start,0);
}

function calendarTimelineItems(dateKey) {
  const items=[];
  (state.activities[dateKey]||[]).forEach(activity=>{
    const start=timeToMinutes(activity.start), end=timeToMinutes(activity.end);
    if(start!==null && end!==null && end>start) items.push({start,end,name:activity.name||'Activité',type:'activity'});
  });
  (state.revisions[dateKey]||[]).forEach(revision=>{
    const start=timeToMinutes(revision.start), duration=Number(revision.minutes)||0;
    if(start!==null && duration>0) items.push({start,end:Math.min(1440,start+duration),name:revision.courseName||'Révision',type:'revision'});
  });
  return items;
}

document.querySelectorAll('.nav-item').forEach(button => button.addEventListener('click', () => {
  document.querySelectorAll('.nav-item').forEach(item=>item.classList.remove('active'));
  document.querySelectorAll('.view').forEach(view=>view.classList.remove('active'));
  button.classList.add('active');
  document.getElementById(button.dataset.view).classList.add('active');
  document.getElementById('page-title').textContent=button.textContent;
  if(button.dataset.view==='calendar'){
    const today=new Date();
    selectedDate=dateKey(today);
    calendarCursor=new Date(today.getFullYear(),today.getMonth(),1);
    renderCalendar();
    renderDayDetails();
  }
}));

const globalSearchDialog=document.getElementById('global-search-dialog');
const globalSearchInput=document.getElementById('global-search-input');
const globalSearchResults=document.getElementById('global-search-results');
function openGlobalSearch(){
  globalSearchDialog.showModal();
  globalSearchInput.value='';
  renderGlobalSearchResults('');
  setTimeout(()=>globalSearchInput.focus(),0);
}
function navigateToView(view){document.querySelector(`.nav-item[data-view="${view}"]`)?.click();}
function renderGlobalSearchResults(term){
  const needle=term.trim().toLocaleLowerCase('fr');
  const items=[
    ...state.exams.map(exam=>({title:exam.name,kind:'Examen',action:()=>navigateToView('courses')})),
    ...state.syntheses.map(synthesis=>({title:synthesis.title,kind:'Synthèse',action:()=>navigateToView('binder')})),
    ...state.quizzes.map(quiz=>({title:quiz.title,kind:'Quiz',action:()=>navigateToView('quizzes')}))
  ].filter(item=>!needle||`${item.title} ${item.kind}`.toLocaleLowerCase('fr').includes(needle));
  globalSearchResults.innerHTML=items.length?items.slice(0,30).map((item,index)=>`<button type="button" class="global-search-result" data-search-result="${index}"><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.kind)}</small></button>`).join(''):'<p class="empty">Aucun résultat.</p>';
  [...globalSearchResults.querySelectorAll('[data-search-result]')].forEach(button=>button.onclick=()=>{items[Number(button.dataset.searchResult)].action();globalSearchDialog.close();});
}
document.getElementById('global-search-close').onclick=()=>globalSearchDialog.close();
globalSearchInput.addEventListener('input',()=>renderGlobalSearchResults(globalSearchInput.value));
document.addEventListener('keydown',event=>{
  if((event.ctrlKey||event.metaKey)&&event.key.toLocaleLowerCase()==='k'){
    event.preventDefault();openGlobalSearch();
  }
});

document.getElementById('today').textContent=new Date().toLocaleDateString('fr-BE',{weekday:'long',day:'numeric',month:'long',year:'numeric'});

function updateGlobalLearningProgress() {
  const allTodos=state.exams.flatMap(exam=>Array.isArray(exam.todos)?exam.todos:[]);
  const completedTodos=allTodos.filter(todo=>todo.done).length;
  const globalPercent=allTodos.length?Math.round(completedTodos/allTodos.length*100):0;
  const targets=[
    ['global-learning-percent','global-learning-progress','global-learning-progress-bar','global-learning-details'],
    ['courses-global-learning-percent','courses-global-learning-progress','courses-global-learning-progress-bar','courses-global-learning-details']
  ];
  targets.forEach(([percentId,progressId,barId,detailsId])=>{
    const percent=document.getElementById(percentId);
    const progress=document.getElementById(progressId);
    const bar=document.getElementById(barId);
    const details=document.getElementById(detailsId);
    if(percent) percent.textContent=`${globalPercent}%`;
    if(progress) progress.setAttribute('aria-valuenow',globalPercent);
    if(bar) bar.style.width=`${globalPercent}%`;
    if(details) details.textContent=completedTodos===1
      ? `1 tâche cochée sur ${allTodos.length}`
      : `${completedTodos} tâches cochées sur ${allTodos.length}`;
  });
}

function renderDashboard() {
  const today=new Date(); today.setHours(0,0,0,0);
  const future=state.exams.filter(e=>parseDate(e.date)>=today).sort((a,b)=>a.date.localeCompare(b.date));
  const remaining=future.reduce((sum,e)=>sum+Math.max(0,e.workMinutes-e.completedMinutes),0);
  const planned=Object.values(state.revisions).reduce((sum,a)=>sum+(a||[]).reduce((s,r)=>s+Number(r.minutes||0),0),0);
  updateGlobalLearningProgress();
  document.getElementById('stats').innerHTML=`
    <div class="stat">Examens à venir<strong>${future.length}</strong></div>
    <div class="stat">Travail restant<strong>${minutesLabel(remaining)}</strong></div>
    <div class="stat">Révisions planifiées<strong>${minutesLabel(planned)}</strong></div>
    <div class="stat">Synthèses<strong>${state.syntheses.length}</strong></div>`;
  document.getElementById('exam-list').innerHTML=future.map(e=>{
    const d=parseDate(e.date), days=Math.ceil((d-today)/86400000);
    const left=Math.max(0,e.workMinutes-e.completedMinutes);
    return `<div class="exam-row"><div class="date-chip">${d.getDate()}<small>${d.toLocaleDateString('fr-BE',{month:'short'})}</small></div>
      <div><strong>${escapeHtml(e.name)}</strong><div class="remaining">${days} jour(s) restant(s) · ${minutesLabel(left)} à faire</div></div>
      <div class="difficulty" title="Difficulté ${e.difficulty}/5">${difficultyStars(e.difficulty)}</div></div>`;
  }).join('') || '<p class="empty">Aucun examen à venir.</p>';
  const sessions=Object.entries(state.revisions).flatMap(([date,items])=>items.map(r=>({...r,date}))).filter(r=>parseDate(r.date)>=today).sort((a,b)=>a.date.localeCompare(b.date)||a.start.localeCompare(b.start)).slice(0,6);
  document.getElementById('upcoming-sessions').innerHTML=sessions.map(r=>`<div class="session-row"><div class="date-chip">${parseDate(r.date).getDate()}<small>${parseDate(r.date).toLocaleDateString('fr-BE',{month:'short'})}</small></div>
    <div><strong>${escapeHtml(r.courseName)}</strong><div class="remaining">${r.start} · ${minutesLabel(r.minutes)}</div></div></div>`).join('') || '<p class="empty">Aucune révision planifiée.</p>';
  const recommendations=future.slice(0,4).sort((a,b)=>{
    const da=(parseDate(a.date)-today)/86400000, db=(parseDate(b.date)-today)/86400000;
    return (da/(Number(a.difficulty)||1))-(db/(Number(b.difficulty)||1));
  });
  document.getElementById('smart-plan-list').innerHTML=recommendations.map(exam=>{
    const days=Math.max(1,Math.ceil((parseDate(exam.date)-today)/86400000));
    const session=Math.max(25,Math.min(60,Math.round((Number(exam.difficulty)||1)*15)));
    return `<div class="recommendation"><div><strong>${escapeHtml(exam.name)}</strong><div class="course-meta">${days} jour(s) restant(s) · difficulté ${exam.difficulty}/5</div></div><span>${session} min conseillé(es)</span></div>`;
  }).join('') || '<p class="empty">Ajoute des examens pour obtenir des recommandations.</p>';
}

function renderCalendar() {
  const year=calendarCursor.getFullYear(), month=calendarCursor.getMonth();
  document.getElementById('calendar-title').textContent=calendarCursor.toLocaleDateString('fr-BE',{month:'long',year:'numeric'});
  const first=new Date(year,month,1);
  const start=new Date(year,month,1-(first.getDay()+6)%7);
  let html='';
  for(let i=0;i<42;i++){
    const d=new Date(start); d.setDate(start.getDate()+i);
    const key=dateKey(d), outside=d.getMonth()!=month, isToday=key===dateKey(new Date());
    const tags=[];
    if(state.availability[key]?.length) tags.push('available');
    if(state.activities[key]?.length) tags.push('activity');
    if(state.revisions[key]?.length) tags.push('revision');
    const examsOnDay=state.exams.filter(e=>e.date===key);
    if(examsOnDay.length) tags.push('exam');
    const occupied=occupiedMinutes(key);
    const occupiedBars=calendarTimelineItems(key).map(item=>{
      const top=item.start/1440*100;
      const height=(item.end-item.start)/1440*100;
      return `<span class="occupied-period ${item.type}" style="top:${top}%;height:${height}%" title="${escapeAttr(item.name)}"><span class="occupied-period-label">${escapeHtml(item.name)}</span></span>`;
    }).join('');
    const examLabel=examsOnDay.map(exam=>escapeHtml(exam.name)).join(' · ');
    html+=`<div class="calendar-day ${examsOnDay.length?'has-exam':''} ${outside?'outside':''} ${isToday?'today':''} ${selectedDate===key?'selected':''}" data-date="${key}" title="${examsOnDay.length?'Examen : '+examLabel+'. ':''}${occupied ? minutesLabel(occupied)+' occupées (activités + révisions)' : 'Aucun temps occupé renseigné'}">
      <div class="occupied-timeline">${occupiedBars}</div>
      <span class="day-number">${d.getDate()}</span>${examsOnDay.length?`<div class="exam-label"><strong>EXAMEN</strong><span>${examLabel}</span></div>`:''}<div class="day-tags">${tags.map(t=>`<i class="day-tag ${t}" title="${t}"></i>`).join('')}</div>
    </div>`;
  }
  document.getElementById('calendar-grid').innerHTML=html;
  document.querySelectorAll('.calendar-day').forEach(day=>day.addEventListener('click',()=>{selectedDate=day.dataset.date;renderCalendar();renderDayDetails();}));
  if(!selectedDate) renderDayDetails();
}

function renderDayDetails() {
  if(!selectedDate) { document.getElementById('selected-date-title').textContent='Sélectionne un jour'; document.getElementById('day-details').innerHTML='<p class="muted">Clique sur une date pour gérer sa disponibilité, ses activités et ses révisions.</p>'; return; }
  const key=selectedDate, d=parseDate(key);
  document.getElementById('selected-date-title').textContent=d.toLocaleDateString('fr-BE',{weekday:'long',day:'numeric',month:'long'});
  const avail=state.availability[key]||[], acts=state.activities[key]||[], revs=state.revisions[key]||[];
  const exams=state.exams.filter(e=>e.date===key);
  document.getElementById('day-details').innerHTML=`
    ${exams.length?`<div class="detail-block"><h3>Examens</h3>${exams.map(e=>`<div class="detail-row">${escapeHtml(e.name)} · difficulté ${e.difficulty}/5</div>`).join('')}</div>`:''}
    <div class="detail-block"><h3>Disponibilité</h3>${avail.map(a=>`<div class="detail-row">${escapeHtml(a)}</div>`).join('')||'<p class="muted">Non renseignée</p>'}</div>
    <div class="detail-block"><h3>Activités</h3>${acts.map((a,index)=>`<div class="detail-row editable-detail"><div>${escapeHtml(a.name)} · ${a.start||'?'}–${a.end||'?'}${a.note?' · '+escapeHtml(a.note):''}</div><div class="item-actions"><button data-edit-activity="${index}" title="Modifier">Modifier</button><button data-delete-activity="${index}" title="Supprimer">Supprimer</button></div></div>`).join('')||'<p class="muted">Aucune</p>'}</div>
    <div class="detail-block"><h3>Révisions</h3>${revs.map((r,index)=>`<div class="detail-row editable-detail"><div>${escapeHtml(r.courseName)} · ${r.start} · ${minutesLabel(r.minutes)}</div><div class="item-actions"><button data-edit-revision="${index}" title="Modifier">Modifier</button><button data-delete-revision="${index}" title="Supprimer">Supprimer</button></div></div>`).join('')||'<p class="muted">Aucune</p>'}</div>
    <div class="day-actions">
      <button data-action="availability">Définir ma disponibilité</button>
      <button data-action="activity">Ajouter une activité</button>
      <button data-action="revision">Planifier une révision</button>
    </div>`;
  document.querySelectorAll('[data-action]').forEach(b=>b.addEventListener('click',()=>openDayAction(b.dataset.action)));
  document.querySelectorAll('[data-edit-activity]').forEach(b=>b.onclick=()=>editActivity(Number(b.dataset.editActivity)));
  document.querySelectorAll('[data-delete-activity]').forEach(b=>b.onclick=()=>deleteActivity(Number(b.dataset.deleteActivity)));
  document.querySelectorAll('[data-edit-revision]').forEach(b=>b.onclick=()=>editRevision(Number(b.dataset.editRevision)));
  document.querySelectorAll('[data-delete-revision]').forEach(b=>b.onclick=()=>deleteRevision(Number(b.dataset.deleteRevision)));
}

document.getElementById('prev-month').onclick=()=>{calendarCursor.setMonth(calendarCursor.getMonth()-1);renderCalendar();};
document.getElementById('next-month').onclick=()=>{calendarCursor.setMonth(calendarCursor.getMonth()+1);renderCalendar();};

const modal=document.getElementById('modal');
function openModal(title,fields,submit,options={}) {
  document.getElementById('modal-title').textContent=title;
  document.getElementById('modal-fields').innerHTML=fields;
  modal.showModal();
  document.getElementById('modal-form').onsubmit=async e=>{
    e.preventDefault();
    const data=new FormData(e.target);
    if(!options.keepOpen)modal.close();
    const result=await submit(data);
    if(options.keepOpen && result!==false)modal.close();
  };
}
document.getElementById('close-modal').onclick=()=>modal.close();
document.getElementById('modal-cancel').onclick=()=>modal.close();

function openDayAction(action) {
  if(action==='availability') openModal('Disponibilité',`
    <label>Créneaux disponibles (un par ligne)<textarea name="availability" placeholder="09:00–12:00&#10;14:00–18:00">${(state.availability[selectedDate]||[]).join('\n')}</textarea></label>`,
    data=>{state.availability[selectedDate]=(data.get('availability')||'').split('\n').map(v=>v.trim()).filter(Boolean);saveState();renderCalendar();renderDayDetails();renderDashboard();});
  if(action==='activity') openModal('Ajouter une activité',`
    <label>Nom<input name="name" required></label><label>Début<input type="time" name="start" required></label><label>Fin<input type="time" name="end" required></label><label>Note<textarea name="note"></textarea></label>`,
    data=>{(state.activities[selectedDate] ||= []).push({name:data.get('name'),start:data.get('start'),end:data.get('end'),note:data.get('note')});saveState();renderCalendar();renderDayDetails();});
  if(action==='revision') openModal('Planifier une révision',`
    <label>Cours<select name="courseId" required>${state.exams.map(e=>`<option value="${e.id}">${escapeHtml(e.name)}</option>`).join('')}</select></label>
    <label>Heure de début<input type="time" name="start" value="09:00" required></label><label>Durée (minutes)<input type="number" name="minutes" min="15" step="15" value="60" required></label>`,
    data=>{const exam=state.exams.find(e=>e.id===data.get('courseId'));(state.revisions[selectedDate] ||= []).push({courseId:exam.id,courseName:exam.name,start:data.get('start'),minutes:Number(data.get('minutes'))});saveState();renderCalendar();renderDayDetails();renderDashboard();renderCourses();});
}

function editActivity(index) {
  const activity=(state.activities[selectedDate]||[])[index];
  if(!activity)return;
  openModal('Modifier l’activité',`
    <label>Nom<input name="name" required value="${escapeAttr(activity.name)}"></label>
    <label>Début<input type="time" name="start" required value="${escapeAttr(activity.start)}"></label>
    <label>Fin<input type="time" name="end" required value="${escapeAttr(activity.end)}"></label>
    <label>Note<textarea name="note">${escapeHtml(activity.note||'')}</textarea></label>`,
    data=>{
      if(data.get('end')<=data.get('start')){alert('L’heure de fin doit être après l’heure de début.');return;}
      state.activities[selectedDate][index]={name:data.get('name'),start:data.get('start'),end:data.get('end'),note:data.get('note')};
      saveState();renderCalendar();renderDayDetails();
    });
}

function deleteActivity(index) {
  if(!confirm('Supprimer cette activité ?'))return;
  state.activities[selectedDate].splice(index,1);
  if(!state.activities[selectedDate].length) delete state.activities[selectedDate];
  saveState();renderCalendar();renderDayDetails();
}

function editRevision(index) {
  const revision=(state.revisions[selectedDate]||[])[index];
  if(!revision)return;
  openModal('Modifier la révision',`
    <label>Cours<select name="courseId" required>${state.exams.map(e=>`<option value="${e.id}" ${(e.id===revision.courseId || (!revision.courseId && e.name===revision.courseName))?'selected':''}>${escapeHtml(e.name)}</option>`).join('')}</select></label>
    <label>Heure de début<input type="time" name="start" required value="${escapeAttr(revision.start)}"></label>
    <label>Durée (minutes)<input type="number" name="minutes" min="15" step="15" required value="${Number(revision.minutes)||60}"></label>`,
    data=>{
      const exam=state.exams.find(e=>e.id===data.get('courseId'));
      if(!exam)return;
      state.revisions[selectedDate][index]={courseId:exam.id,courseName:exam.name,start:data.get('start'),minutes:Number(data.get('minutes'))};
      saveState();renderCalendar();renderDayDetails();renderDashboard();renderCourses();
    });
}

function deleteRevision(index) {
  if(!confirm('Supprimer cette révision ?'))return;
  state.revisions[selectedDate].splice(index,1);
  if(!state.revisions[selectedDate].length) delete state.revisions[selectedDate];
  saveState();renderCalendar();renderDayDetails();renderDashboard();renderCourses();
}

function renderCourses() {
  updateGlobalLearningProgress();
  document.getElementById('course-grid').innerHTML=state.exams.slice().sort((a,b)=>a.date.localeCompare(b.date)).map(e=>{
    const todos=Array.isArray(e.todos)?e.todos:[];
    const doneCount=todos.filter(todo=>todo.done).length;
    const todoPct=todos.length?Math.round(doneCount/todos.length*100):null;
    const timePct=Math.min(100,Math.round((e.completedMinutes||0)/e.workMinutes*100));
    const pct=todoPct ?? timePct;
    const progressLabel=todos.length
      ? `Avancement : ${pct}% (${doneCount}/${todos.length} tâches)`
      : `Avancement estimé : ${pct}% (minutes)`;
    return `<article class="course-card"><h3>${escapeHtml(e.name)}</h3><div class="course-meta">${formatDate(e.date,{day:'numeric',month:'long',year:'numeric'})} · ${escapeHtml(e.type)}</div>
      <div class="difficulty">${difficultyStars(e.difficulty)} <span title="Difficulté">${e.difficulty}/5</span></div>
      <div class="progress" role="progressbar" aria-label="Avancement de ${escapeAttr(e.name)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><div style="width:${pct}%"></div></div>
      <div class="course-meta">${progressLabel}</div>
      <div class="course-meta">${minutesLabel(Math.max(0,e.workMinutes-e.completedMinutes))} estimé(es) restant(s)</div>
      <div class="course-todo">
        <div class="course-todo-head"><h4>À étudier</h4><span>${doneCount}/${todos.length}</span></div>
        <div class="todo-list">
          ${todos.map(todo=>`
            <div class="todo-item ${todo.done?'done':''}">
              <label><input type="checkbox" data-todo-toggle="${escapeAttr(e.id)}" data-todo-id="${escapeAttr(todo.id)}" ${todo.done?'checked':''}><span>${escapeHtml(todo.text)}</span></label>
              <button type="button" class="todo-delete" data-todo-delete="${escapeAttr(e.id)}" data-todo-id="${escapeAttr(todo.id)}" title="Supprimer">×</button>
            </div>`).join('') || '<p class="todo-empty">Ajoute les matières ou chapitres à étudier.</p>'}
        </div>
        <form class="todo-add" data-todo-add="${escapeAttr(e.id)}">
          <input name="todo" required maxlength="120" placeholder="Ex. Chapitre 3 — protocoles">
          <button type="submit" aria-label="Ajouter">Ajouter</button>
        </form>
      </div>
      <div class="card-actions"><button data-edit="${e.id}">Modifier</button><button data-reset="${e.id}">Remise à zéro</button><button class="danger-action" data-delete-exam="${e.id}">Supprimer</button></div></article>`;
  }).join('');
  document.querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>editExam(b.dataset.edit));
  document.querySelectorAll('[data-reset]').forEach(b=>b.onclick=()=>{const e=state.exams.find(x=>x.id===b.dataset.reset);e.completedMinutes=0;saveState();renderCourses();renderDashboard();});
  document.querySelectorAll('[data-delete-exam]').forEach(button=>button.onclick=()=>{
    const exam=state.exams.find(item=>item.id===button.dataset.deleteExam);
    if(!exam)return;
    if(!confirm(`Supprimer « ${exam.name} » ? Ses révisions, tâches et horaires associés seront aussi retirés.`))return;

    state.exams=state.exams.filter(item=>item.id!==exam.id);
    Object.keys(state.revisions||{}).forEach(date=>{
      state.revisions[date]=(state.revisions[date]||[]).filter(revision=>revision.courseId!==exam.id && revision.courseName!==exam.name);
      if(!state.revisions[date].length) delete state.revisions[date];
    });
    state.syntheses=(state.syntheses||[]).map(synthesis=>synthesis.course===exam.name?{...synthesis,course:''}:synthesis);

    saveState();
    renderAll();
  });
  document.querySelectorAll('[data-todo-toggle]').forEach(input=>input.onchange=()=>{
    const exam=state.exams.find(item=>item.id===input.dataset.todoToggle);
    const todo=exam?.todos?.find(item=>item.id===input.dataset.todoId);
    if(!todo)return;
    todo.done=input.checked;
    saveState();
    renderCourses();
    renderDashboard();
  });
  document.querySelectorAll('[data-todo-delete]').forEach(button=>button.onclick=()=>{
    const exam=state.exams.find(item=>item.id===button.dataset.todoDelete);
    if(!exam)return;
    exam.todos=exam.todos.filter(todo=>todo.id!==button.dataset.todoId);
    saveState();
    renderCourses();
    renderDashboard();
  });
  document.querySelectorAll('[data-todo-add]').forEach(form=>form.onsubmit=e=>{
    e.preventDefault();
    const text=new FormData(form).get('todo')?.trim();
    const exam=state.exams.find(item=>item.id===form.dataset.todoAdd);
    if(!text || !exam)return;
    exam.todos ||= [];
    exam.todos.push({id:uid('todo'),text,done:false});
    saveState();
    renderCourses();
    renderDashboard();
  });
}
document.getElementById('add-exam').onclick=()=>editExam();
function editExam(id) {
  const e=id?state.exams.find(x=>x.id===id):{name:'',date:'',type:'Examen',difficulty:3,workMinutes:600,completedMinutes:0};
  openModal(id?'Modifier l’examen':'Ajouter un examen',`
    <label>Cours / examen<input name="name" required value="${escapeHtml(e.name)}"></label>
    <label>Date<input type="date" name="date" required value="${e.date}"></label>
    <label>Type<input name="type" value="${escapeHtml(e.type||'Examen')}"></label>
    <label>Difficulté (1 facile – 5 très difficile)<select name="difficulty">${[1,2,3,4,5].map(n=>`<option value="${n}" ${Number(e.difficulty)===n?'selected':''}>${n}</option>`).join('')}</select></label>
    <label>Charge totale estimée (minutes)<input type="number" name="workMinutes" min="1" value="${e.workMinutes||600}"></label>`,
    data=>{
      const values={name:data.get('name'),date:data.get('date'),type:data.get('type'),difficulty:Number(data.get('difficulty')),workMinutes:Number(data.get('workMinutes'))};
      if(id) Object.assign(e,values); else state.exams.push({id:uid('exam'),completedMinutes:0,...values});
      saveState();renderCourses();renderDashboard();renderCalendar();
    });
}

async function getSynthesisBlob(synthesis) {
  if (!synthesis?.storagePath) return null;
  const { data, error } = await supabase.storage.from(STORAGE_BUCKET).download(synthesis.storagePath);
  if (error) throw error;
  return data;
}

async function downloadSharedFile(synthesis) {
  const blob = await getSynthesisBlob(synthesis);
  if (!blob) throw new Error("Fichier indisponible dans le stockage partagé.");
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = synthesis.filename || "synthese";
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function previewSharedFile(synthesis) {
  let blob;
  try { blob = await getSynthesisBlob(synthesis); }
  catch (error) { alert(`Impossible de récupérer le document : ${error.message}`); return; }
  if (!blob) { alert("Cette synthèse ne possède pas de fichier dans le stockage partagé."); return; }

  const type = blob.type || synthesis?.fileType || "";
  const filename = (synthesis?.filename || "").toLowerCase();
  const isDocx = filename.endsWith(".docx") || type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  const isDoc = filename.endsWith(".doc") || type === "application/msword";
  if (isDocx) {
    openModal(synthesis?.title || "Synthèse", '<div id="docx-preview" class="docx-preview"><p class="muted">Chargement du document…</p></div>', () => {});
    try {
      if (!window.mammoth) await new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = "https://cdn.jsdelivr.net/npm/mammoth@1.8.0/mammoth.browser.min.js";
        script.onload = resolve; script.onerror = () => reject(new Error("Impossible de charger le lecteur DOCX"));
        document.head.appendChild(script);
      });
      const result = await window.mammoth.convertToHtml({ arrayBuffer: await blob.arrayBuffer() });
      document.getElementById("docx-preview").innerHTML = result.value;
    } catch (error) {
      document.getElementById("docx-preview").innerHTML = `<p>Impossible d'afficher ce DOCX. ${escapeHtml(error.message)}</p>`;
    }
    return;
  }
  if (isDoc) {
    openModal(synthesis?.title || "Synthèse", "<p>Les fichiers .doc anciens ne peuvent pas être affichés directement dans tous les navigateurs. Utilise Télécharger pour l'ouvrir dans Word.</p>", () => {});
    return;
  }
  const url = URL.createObjectURL(blob);
  const preview = type.startsWith("image/")
    ? `<img class="synthesis-preview" src="${url}" alt="${escapeAttr(synthesis?.title || "Synthèse")}">`
    : `<iframe class="synthesis-preview" src="${url}" title="${escapeAttr(synthesis?.title || "Synthèse")}"></iframe>`;
  openModal(synthesis?.title || "Synthèse", preview, () => {});
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function renderBinder() {
  if(!selectedBinderCourse || !state.exams.some(exam=>exam.name===selectedBinderCourse)) selectedBinderCourse=state.exams[0]?.name||null;
  const tabs=state.exams.slice().sort((a,b)=>a.date.localeCompare(b.date)).map(exam=>
    `<button class="binder-tab ${exam.name===selectedBinderCourse?'active':''}" data-binder-course="${escapeHtml(exam.name)}">${escapeHtml(exam.name)}</button>`
  ).join('');
  const syntheses=state.syntheses.filter(synthesis=>synthesis.course===selectedBinderCourse);
  const cards=syntheses.map(s=>`<article class="binder-card"><h3>${escapeHtml(s.title)}</h3>
    <div class="course-meta">${escapeHtml(s.course)} · ${escapeHtml(s.filename|| (s.link?'Lien externe':'Note'))}</div><p>${escapeHtml(s.notes||'')}</p>
    <div class="card-actions">${s.storagePath?`<button data-preview-synth="${s.id}">Afficher</button><button data-download="${s.fileId}">Télécharger</button>`:''}${s.link?`<button data-open-link="${escapeHtml(s.link)}">Ouvrir le lien</button>`:''}<button data-delete-synth="${s.id}">Supprimer</button></div></article>`).join('')||'<p class="empty">Aucune synthèse dans cet intercalaire.</p>';
  document.getElementById('binder-grid').innerHTML=`<div class="binder-tabs">${tabs}</div><div class="binder-cards">${cards}</div>`;
  document.querySelectorAll('[data-binder-course]').forEach(tab=>tab.onclick=()=>{
    selectedBinderCourse=tab.dataset.binderCourse;
    renderBinder();
  });
  document.querySelectorAll('[data-delete-synth]').forEach(b=>b.onclick=()=>{state.syntheses=state.syntheses.filter(s=>s.id!==b.dataset.deleteSynth);saveState();renderBinder();renderDashboard();});
  document.querySelectorAll('[data-preview-synth]').forEach(b=>b.onclick=()=>{
    const synthesis=state.syntheses.find(item=>item.id===b.dataset.previewSynth);
    previewSharedFile(synthesis);
  });
  document.querySelectorAll('[data-download]').forEach(b=>b.onclick=async()=>{
    const synthesis=state.syntheses.find(item=>item.fileId===b.dataset.download);
    try{
      await downloadSharedFile(synthesis);
    }catch(error){
      alert(`Impossible de télécharger la synthèse : ${error.message}`);
    }
  });
  document.querySelectorAll('[data-open-link]').forEach(b=>b.onclick=()=>{const url=safeExternalUrl(b.dataset.openLink);if(url)window.open(url,'_blank','noopener,noreferrer');});
}
document.getElementById('add-synthesis').onclick=()=>openModal('Ajouter une synthèse',`
  <label>Titre<input name="title" required></label><label>Cours<select name="course">${state.exams.map(e=>`<option>${escapeHtml(e.name)}</option>`).join('')}</select></label>
  <label>Lien vers la synthèse (optionnel)<input type="url" name="link" placeholder="https://..."></label>
  <label>Ou fichier (optionnel)<input type="file" name="file" accept=".pdf,.doc,.docx,image/*,text/*"></label><label>Notes<textarea name="notes"></textarea></label>
  <div id="synthesis-upload-progress" class="upload-progress" hidden role="progressbar" aria-label="Progression de l’envoi" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><div></div><span>0 %</span></div>`,
  async data=>{
    const file=document.querySelector('#modal-fields input[type=file]').files[0],id=file?uid('file'):null;
    const enteredLink=(data.get('link')||'').trim();
    const link=enteredLink?safeExternalUrl(enteredLink):null;
    if(enteredLink && !link) { alert('Veuillez saisir un lien http:// ou https:// valide.'); return false; }
    const synthesis={id:uid('synth'),title:data.get('title'),course:data.get('course'),notes:data.get('notes'),filename:file?.name||null,fileId:id,fileType:file?.type||'',storagePath:null,link:link||null};
    if(file){
      if(file.size>MAX_UPLOAD_BYTES){alert('Ce fichier dépasse la limite applicative de 50 Mo.');return false;}
      const safeName=file.name.replace(/[^a-zA-Z0-9._-]/g,"_");
      if(!currentUser){alert('Connecte-toi pour téléverser un fichier.');return false;}
      const storagePath=`${currentUser.id}/syntheses/${synthesis.id}/${safeName}`;
      const progress=document.getElementById('synthesis-upload-progress');
      if(progress){progress.hidden=false;progress.querySelector('div').style.width='0%';progress.querySelector('span').textContent='0 %';progress.setAttribute('aria-valuenow','0');}
      let uploadError=null;
      if(file.size<=TUS_UPLOAD_THRESHOLD_BYTES){
        const { error }=await supabase.storage.from(STORAGE_BUCKET).upload(storagePath,file,{upsert:true,contentType:file.type||"application/octet-stream"});
        uploadError=error;
        if(progress){progress.querySelector('div').style.width='100%';progress.querySelector('span').textContent='100 %';progress.setAttribute('aria-valuenow','100');}
      }else{
        try{await uploadResumable(storagePath,file,percent=>{
          if(!progress)return;
          progress.querySelector('div').style.width=`${percent}%`;
          progress.querySelector('span').textContent=`${percent} %`;
          progress.setAttribute('aria-valuenow',String(percent));
        });}
        catch(error){uploadError=error;}
      }
      if(uploadError){alert(`Impossible d'envoyer le fichier : ${uploadError.message}`);return false;}
      synthesis.storagePath=storagePath;
    }
    state.syntheses.push(synthesis);
    saveState();renderBinder();renderDashboard();
  },{keepOpen:true});

async function uploadResumable(storagePath,file,onProgress){
  const {data:{session},error:sessionError}=await supabase.auth.getSession();
  if(sessionError)throw sessionError;
  if(!session)throw new Error('Connexion requise pour téléverser un fichier.');
  const projectRef=new URL(SUPABASE_URL).hostname.split('.')[0];
  const endpoint=`https://${projectRef}.storage.supabase.co/storage/v1/upload/resumable`;
  await new Promise((resolve,reject)=>{
    const upload=new tus.Upload(file,{
      endpoint,
      retryDelays:[0,3000,5000,10000,20000],
      headers:{authorization:`Bearer ${session.access_token}`,apikey:SUPABASE_ANON_KEY,'x-upsert':'true'},
      uploadDataDuringCreation:true,
      removeFingerprintOnSuccess:true,
      chunkSize:6*1024*1024,
      metadata:{
        bucketName:STORAGE_BUCKET,
        objectName:storagePath,
        contentType:file.type||"application/octet-stream",
        cacheControl:"3600"
      },
      onError:reject,
      onProgress:(bytesUploaded,bytesTotal)=>{
        onProgress?.(bytesTotal?Math.round(bytesUploaded/bytesTotal*100):0);
      },
      onSuccess:resolve
    });
    upload.findPreviousUploads().then(previous=>{if(previous.length)upload.resumeFromPreviousUpload(previous[0]);upload.start();}).catch(reject);
  });
}

function quizCourseKey(course) {
  const normalized=(course||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
  if(normalized.includes('gestion de projet')) return 'gdp';
  if(normalized.includes('signaux')) return 'signaux';
  if(normalized.includes('securite')) return 'securite';
  if(normalized.includes('admin') || normalized.includes('reseau')) return 'admin';
  return `course:${course||'Autres cours'}`;
}

const quizCourseNames={gdp:'Gestion de projet avancée',signaux:'Signaux',securite:'Sécurité',admin:'Administration réseaux'};

function applyAvailableQuizFilter() {
  const filter='all';
  const term=(document.getElementById('quiz-search')?.value||'').trim().toLocaleLowerCase('fr');
  renderQuizzes();
}

function renderQuizzes() {
  const filter='all';
  const term=(document.getElementById('quiz-search')?.value||'').trim().toLocaleLowerCase('fr');
  const visibleQuizzes=state.quizzes.filter(q=>{
    const courseMatches=filter==='all'||quizCourseKey(q.course)===filter;
    const textMatches=!term || `${q.title} ${q.course}`.toLocaleLowerCase('fr').includes(term);
    return courseMatches && textMatches;
  });
  const groups=new Map();
  visibleQuizzes.forEach(q=>{
    const key=quizCourseKey(q.course);
    if(!groups.has(key)) groups.set(key,{name:quizCourseNames[key]||q.course||'Autres cours',quizzes:[]});
    groups.get(key).quizzes.push(q);
  });
  document.getElementById('quiz-grid').innerHTML=groups.size
    ? [...groups.entries()].map(([,group])=>`<section class="quiz-course-group"><h3>${escapeHtml(group.name)}</h3><div class="quiz-grid">${group.quizzes.map(q=>{
      const attempts=(state.quizAttempts||[]).filter(a=>a.quizId===q.id);
      const best=attempts.length?Math.max(...attempts.map(a=>a.percent)):0;
      const favorite=(state.favoriteQuizzes||[]).includes(q.id);
      const questions=Array.isArray(q.questions)?q.questions:[];
      const mistakeCount=questions.filter(question=>(state.quizMistakes||{})[question.prompt]>0).length;
      if(q.kind==='external'){
        return `<article class="quiz-card"><h3>${escapeHtml(q.title)}</h3><div class="course-meta">${escapeHtml(q.course)} · ${q.htmlContent?'HTML importé':'Site importé'}</div>
        <div class="card-actions"><button data-open-import="${q.id}">Ouvrir</button><button data-favorite="${q.id}">${favorite?'★ Favori':'☆ Favori'}</button><button data-delete-quiz="${q.id}">Supprimer</button></div></article>`;
      }
      return `<article class="quiz-card"><h3>${escapeHtml(q.title)}</h3><div class="course-meta">${escapeHtml(q.course)} · ${questions.length} question(s) · meilleur ${best}%${mistakeCount?` · ${mistakeCount} erreur(s) à revoir`:''}</div>
      <div class="card-actions"><button data-play="${q.id}" data-mode="normal">S'entraîner</button><button data-play="${q.id}" data-mode="random">Aléatoire</button>${mistakeCount?`<button data-play="${q.id}" data-mode="errors">Erreurs</button>`:''}<button data-favorite="${q.id}">${favorite?'★ Favori':'☆ Favori'}</button><button data-delete-quiz="${q.id}">Supprimer</button></div></article>`;
    }).join('')}</div></section>`).join('')
    : state.quizzes.length && filter!=='all' ? '<p class="empty">Aucun quiz créé pour ce cours.</p>' : '<p class="empty">Aucun quiz créé.</p>';
  document.querySelectorAll('[data-play]').forEach(b=>b.onclick=()=>playQuiz(b.dataset.play,b.dataset.mode||'normal'));
  document.querySelectorAll('[data-open-import]').forEach(b=>b.onclick=()=>{
    const quiz=state.quizzes.find(item=>item.id===b.dataset.openImport);
    if(!quiz)return;
    if(quiz.externalUrl){
      const url=safeExternalUrl(quiz.externalUrl);
      if(url)window.open(url,'_blank','noopener,noreferrer');
    }else if(quiz.htmlContent){
      openImportedHtml(quiz.htmlContent);
    }
  });
  document.querySelectorAll('[data-favorite]').forEach(b=>b.onclick=()=>{
    const id=b.dataset.favorite;
    state.favoriteQuizzes=(state.favoriteQuizzes||[]);
    state.favoriteQuizzes=state.favoriteQuizzes.includes(id)?state.favoriteQuizzes.filter(x=>x!==id):[...state.favoriteQuizzes,id];
    saveState();renderQuizzes();
  });
  document.querySelectorAll('[data-delete-quiz]').forEach(b=>b.onclick=()=>{state.quizzes=state.quizzes.filter(q=>q.id!==b.dataset.deleteQuiz);saveState();renderQuizzes();});
}
document.getElementById('quiz-search')?.addEventListener('input',applyAvailableQuizFilter);
document.getElementById('add-quiz').onclick=()=>openModal('Créer un quiz',`
  <label>Titre<input name="title" required></label><label>Cours<select name="course">${state.exams.map(e=>`<option>${escapeHtml(e.name)}</option>`).join('')}</select></label>
  <label>Questions — une par ligne : question | bonne réponse | mauvais 1 | mauvais 2<textarea name="questions" required placeholder="La capitale belge ? | Bruxelles | Anvers | Liège"></textarea></label>`,
  data=>{
    const questions=(data.get('questions')||'').split('\n').map(line=>{const p=line.split('|').map(v=>v.trim());return p.length>=2?{prompt:p[0],answer:p[1],options:[p[1],...p.slice(2)].sort(()=>Math.random-.5)}:null;}).filter(Boolean);
    if(!questions.length)return;
    state.quizzes.push({id:uid('quiz'),title:data.get('title'),course:data.get('course'),questions});saveState();renderQuizzes();
  });
function playQuiz(id,mode='normal') {
  const q=state.quizzes.find(x=>x.id===id);let index=0,score=0;
  let questions=[...q.questions];
  if(mode==='random') questions=questions.sort(()=>Math.random()-0.5);
  if(mode==='errors') questions=questions.filter(question=>(state.quizMistakes||{})[question.prompt]>0);
  const mistakes=[];
  const next=()=>{
    if(index>=questions.length){
      const percent=questions.length?Math.round(score/questions.length*100):0;
      state.quizAttempts=[...(state.quizAttempts||[]),{quizId:id,date:new Date().toISOString(),score,total:questions.length,percent}];
      mistakes.forEach(prompt=>{state.quizMistakes[prompt]=(state.quizMistakes[prompt]||0)+1});
      saveState();renderQuizzes();
      openModal('Résultat',`<p>Score : <strong>${score}/${questions.length}</strong> (${percent}%)</p>${mistakes.length?'<p>Les erreurs ont été ajoutées à ta revue.</p>':''}`,()=>{});return;
    }
    const question=questions[index];
    openModal(`${q.title} — ${index+1}/${questions.length}`,`
      <p><strong>${escapeHtml(question.prompt)}</strong></p>${question.options.map(o=>`<label><input type="radio" name="answer" value="${escapeHtml(o)}" required> ${escapeHtml(o)}</label>`).join('')}`,
      data=>{if(data.get('answer')===question.answer)score++;else mistakes.push(question.prompt);index++;next();});
  };next();
}

let timer=null,timerRemaining=3600,timerInitial=3600,timerMode='Travail',timerCycles=3,timerCycle=1,timerRunning=false,timerPhaseComplete=null,timerEndAt=null;
function formatTimer(seconds) {
  const hours=Math.floor(seconds/3600);
  const minutes=Math.floor((seconds%3600)/60);
  const secs=seconds%60;
  return `${String(hours).padStart(2,'0')}:${String(minutes).padStart(2,'0')}:${String(secs).padStart(2,'0')}`;
}
function timerCourseName() {
  return document.getElementById('timer-course')?.selectedOptions[0]?.textContent||'Sans cours';
}
function persistTimerRuntime() {
  state.timerRuntime={timerRemaining,timerInitial,timerMode,timerCycles,timerCycle,timerRunning,timerPhaseComplete,timerEndAt,course:document.getElementById('timer-course')?.value||'',objective:document.getElementById('timer-objective')?.value||''};
  persistLocalState();
}
function notifyTimer(title,body) {
  if('Notification' in window && Notification.permission==='granted') new Notification(title,{body});
}
let timerAudioContext=null;
function playTimerEndSound() {
  try {
    timerAudioContext ||= new (window.AudioContext||window.webkitAudioContext)();
    const now=timerAudioContext.currentTime;
    [0,.18,.36].forEach((offset,index)=>{
      const oscillator=timerAudioContext.createOscillator();
      const gain=timerAudioContext.createGain();
      oscillator.type='sine';
      oscillator.frequency.value=[660,880,660][index];
      gain.gain.setValueAtTime(0.0001,now+offset);
      gain.gain.exponentialRampToValueAtTime(.18,now+offset+.015);
      gain.gain.exponentialRampToValueAtTime(.0001,now+offset+.14);
      oscillator.connect(gain).connect(timerAudioContext.destination);
      oscillator.start(now+offset);
      oscillator.stop(now+offset+.15);
    });
  } catch (error) {
    console.warn('Impossible de lire le son du chrono',error);
  }
}
function finishTimerPhase() {
  timerRemaining=0;
  timerRunning=false;
  timerEndAt=null;
  timerPhaseComplete=timerMode==='Travail'?'work':'break';
  playTimerEndSound();
  if(timerPhaseComplete==='work'){
    const courseId=document.getElementById('timer-course')?.value;
    const exam=state.exams.find(item=>item.id===courseId);
    if(exam) exam.completedMinutes=(Number(exam.completedMinutes)||0)+Math.round(timerInitial/60);
    state.timerSessions=[...(state.timerSessions||[]),{date:new Date().toISOString(),course:timerCourseName(),objective:document.getElementById('timer-objective')?.value||'',minutes:Math.round(timerInitial/60),phase:'Travail'}];
    saveState();
    renderAll();
    notifyTimer('Phase de travail terminée','Il est temps de faire une pause.');
  }else notifyTimer('Pause terminée','Prêt pour le cycle suivant.');
  renderTimerHistory();
  persistTimerRuntime();
  updateTimer();
}
function renderTimerHistory() {
  const host=document.getElementById('timer-history');
  if(!host)return;
  host.innerHTML=(state.timerSessions||[]).slice().reverse().slice(0,10).map(session=>{
    const date=new Date(session.date).toLocaleDateString('fr-BE',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
    return `<div class="timer-history-row"><div><strong>${escapeHtml(session.course)}</strong><div class="course-meta">${escapeHtml(session.objective||'Sans objectif')} · ${session.minutes} min</div></div><small>${date}</small></div>`;
  }).join('')||'<p class="empty">Aucune séance terminée.</p>';
}
function updateTimer(){
  document.getElementById('timer-display').textContent=formatTimer(timerRemaining);
  document.getElementById('timer-progress-bar').style.width=`${timerInitial?((timerInitial-timerRemaining)/timerInitial*100):0}%`;
  document.getElementById('timer-mode').textContent=`${timerMode==='Travail'||timerMode==='Pause'?`${timerMode}${timerMode==='Travail'?` · cycle ${timerCycle}/${timerCycles}`:''}`:timerMode}`;
  const timerPanel=document.querySelector('.timer-panel');
  const completion=document.getElementById('timer-completion');
  timerPanel.classList.toggle('timer-complete',Boolean(timerPhaseComplete));
  if(timerPhaseComplete==='work') completion.textContent='Travail terminé — démarre la pause quand tu es prêt';
  else if(timerPhaseComplete==='break') completion.textContent=timerCycle>=timerCycles?'Série terminée — bravo !':'Pause terminée — prêt pour le cycle suivant';
  else completion.textContent='';
}
function startTimerTick(){
  clearInterval(timer);
  timerRunning=true;
  timerEndAt=Date.now()+timerRemaining*1000;
  document.getElementById('timer-start').textContent='Pause';
  persistTimerRuntime();
  timer=setInterval(()=>{
    timerRemaining=Math.max(0,Math.ceil((timerEndAt-Date.now())/1000));
    if(timerRemaining<=0){clearInterval(timer);finishTimerPhase();return;}
    updateTimer();
    if(timerRemaining%5===0) persistTimerRuntime();
  },1000);
}
document.getElementById('timer-start').onclick=()=>{
  if(timerPhaseComplete==='work'){
    timerMode='Pause';timerInitial=Number(document.getElementById('break-minutes').value)*60;timerRemaining=timerInitial;timerPhaseComplete=null;updateTimer();startTimerTick();return;
  }
  if(timerPhaseComplete==='break'){
    if(timerCycle>=timerCycles){
      timerMode='Travail';timerCycle=1;timerInitial=Number(document.getElementById('work-minutes').value)*60;timerRemaining=timerInitial;timerPhaseComplete=null;document.getElementById('timer-start').textContent='Démarrer';updateTimer();return;
    }
    timerCycle++;timerMode='Travail';timerInitial=Number(document.getElementById('work-minutes').value)*60;timerRemaining=timerInitial;timerPhaseComplete=null;updateTimer();startTimerTick();return;
  }
  if(timerRunning){clearInterval(timer);timerRunning=false;timerEndAt=null;document.getElementById('timer-start').textContent='Reprendre';persistTimerRuntime();return;}
  startTimerTick();
};
document.getElementById('timer-reset').onclick=()=>{clearInterval(timer);timerRunning=false;timerPhaseComplete=null;timerEndAt=null;timerMode='Travail';timerCycle=1;timerInitial=Number(document.getElementById('work-minutes').value)*60;timerRemaining=timerInitial;document.getElementById('timer-start').textContent='Démarrer';state.timerRuntime=null;persistLocalState();updateTimer();};
document.getElementById('timer-settings').onsubmit=e=>{e.preventDefault();timerCycles=Number(document.getElementById('cycles').value);timerCycle=1;timerMode='Travail';timerInitial=Number(document.getElementById('work-minutes').value)*60;timerRemaining=timerInitial;clearInterval(timer);timerRunning=false;timerPhaseComplete=null;timerEndAt=null;document.getElementById('timer-start').textContent='Démarrer';document.getElementById('timer-status').textContent=`Série appliquée : ${timerCycles} cycle(s), ${document.getElementById('work-minutes').value} min de travail / ${document.getElementById('break-minutes').value} min de pause.`;persistTimerRuntime();updateTimer();};

function initializeTimer() {
  clearInterval(timer);
  const course=document.getElementById('timer-course');
  if(course){
    course.innerHTML=['<option value="">Sans cours</option>',...state.exams.map(exam=>`<option value="${escapeAttr(exam.id)}">${escapeHtml(exam.name)}</option>`)].join('');
  }
  if(course && !course.dataset.timerListener){
    course.addEventListener('change',persistTimerRuntime);
    course.dataset.timerListener='true';
  }
  const objective=document.getElementById('timer-objective');
  if(objective && !objective.dataset.timerListener){
    objective.addEventListener('input',persistTimerRuntime);
    objective.dataset.timerListener='true';
  }
  const runtime=state.timerRuntime;
  if(runtime){
    timerRemaining=Number(runtime.timerRemaining)||3600;
    timerInitial=Number(runtime.timerInitial)||timerRemaining;
    timerMode=runtime.timerMode||'Travail';
    timerCycles=Number(runtime.timerCycles)||3;
    timerCycle=Number(runtime.timerCycle)||1;
    timerRunning=false;
    timerPhaseComplete=runtime.timerPhaseComplete||null;
    timerEndAt=runtime.timerEndAt||null;
    if(runtime.course && course) course.value=runtime.course;
    document.getElementById('timer-objective').value=runtime.objective||'';
    if(runtime.timerRunning && timerEndAt){
      timerRemaining=Math.max(0,Math.ceil((timerEndAt-Date.now())/1000));
      if(timerRemaining<=0){finishTimerPhase();return;}
      timerRunning=true;
      document.getElementById('timer-start').textContent='Pause';
      timer=setInterval(()=>{
        timerRemaining=Math.max(0,Math.ceil((timerEndAt-Date.now())/1000));
        if(timerRemaining<=0){clearInterval(timer);finishTimerPhase();return;}
        updateTimer();
        if(timerRemaining%5===0) persistTimerRuntime();
      },1000);
    }
  }
  renderTimerHistory();
  updateTimer();
}

function downloadJson(filename,data) {
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
  const link=document.createElement('a');link.href=url;link.download=filename;link.click();URL.revokeObjectURL(url);
}
function applyTheme(theme) {
  const dark=theme==='dark';
  document.body.dataset.theme=dark?'dark':'light';
  document.getElementById('theme-toggle').textContent=dark?'Thème clair':'Thème sombre';
  document.querySelector('meta[name=theme-color]')?.setAttribute('content',dark?'#0b1020':'#0f172a');
}
document.getElementById('theme-toggle').onclick=()=>{state.theme=state.theme==='dark'?'light':'dark';applyTheme(state.theme);saveState();};
document.getElementById('notify-toggle').onclick=async()=>{
  if(!('Notification' in window)){alert('Les notifications ne sont pas prises en charge par ce navigateur.');return;}
  const permission=await Notification.requestPermission();
  if(permission==='granted'){
    document.getElementById('notify-toggle').textContent='Rappels activés';
    new Notification('Blocus',{body:'Les rappels sont activés pour cette session.'});
  }else if(permission==='denied'){
    document.getElementById('notify-toggle').textContent='Rappels bloqués';
  }
};
if('Notification' in window && Notification.permission==='granted'){
  document.getElementById('notify-toggle').textContent='Rappels activés';
}else if('Notification' in window && Notification.permission==='denied'){
  document.getElementById('notify-toggle').textContent='Rappels bloqués';
}
let authCreateMode=false;
function userIdentity(user){
  return user?.email
    || user?.user_metadata?.email
    || user?.new_email
    || user?.phone
    || user?.id
    || '';
}
function usernameFor(user){
  return user?.user_metadata?.username
    || user?.user_metadata?.display_name
    || user?.user_metadata?.full_name
    || user?.email?.split('@')[0]
    || 'Utilisateur';
}
document.getElementById('account-auth-mode').onclick=()=>{
  authCreateMode=!authCreateMode;
  document.getElementById('account-username-field').hidden=!authCreateMode;
  document.getElementById('account-submit-auth').textContent=authCreateMode?'Créer mon compte':'Se connecter';
  document.getElementById('account-auth-mode').textContent=authCreateMode?'Retour à la connexion':'Créer un compte';
};
document.getElementById('account-submit-auth').onclick=async()=>{
  if(currentUser)return;
  const email=document.getElementById('account-login-email').value.trim();
  const password=document.getElementById('account-login-password').value;
  const username=document.getElementById('account-login-username').value.trim();
  if(!email||!password)return alert('Saisis ton adresse e-mail et ton mot de passe.');
  if(authCreateMode&&username.length<2)return alert('Saisis un nom d’utilisateur d’au moins 2 caractères.');
  const result=authCreateMode
    ? await supabase.auth.signUp({email,password,options:{data:{username,display_name:username}}})
    : await supabase.auth.signInWithPassword({email,password});
  if(result.error){alert(result.error.message);return;}
  if(authCreateMode && result.data.session===null){alert('Compte créé. Vérifie ton e-mail pour confirmer l’inscription.');return;}
  location.reload();
};
async function requestPasswordReset(){
  const email=(currentUser?userIdentity(currentUser):document.getElementById('account-login-email').value).trim();
  if(!email){alert('Saisis ton adresse e-mail puis recommence.');return;}
  const {error}=await supabase.auth.resetPasswordForEmail(email,{redirectTo:location.href});
  alert(error?error.message:'E-mail de réinitialisation envoyé.');
}
document.getElementById('account-forgot-settings').onclick=requestPasswordReset;
supabase.auth.onAuthStateChange((event,session)=>{
  currentUser=session?.user||null;
  document.getElementById('account-disconnected').hidden=Boolean(currentUser);
  document.getElementById('account-connected-actions').hidden=!currentUser;
  const accountStatus=document.getElementById('account-settings-status');
  if(accountStatus) accountStatus.textContent=currentUser?`${usernameFor(currentUser)} · ${userIdentity(currentUser)} (connecté)`:'Vous n’êtes pas connecté.';
  const topbarAccount=document.getElementById('topbar-account');
  const topbarLabel=document.getElementById('topbar-account-label');
  const topbarAvatar=document.getElementById('topbar-account-avatar');
  if(topbarAccount&&topbarLabel&&topbarAvatar){
    topbarAccount.hidden=false;
    if(currentUser){
      const name=usernameFor(currentUser);
      topbarLabel.textContent=name;
      topbarAvatar.textContent=name.slice(0,1)||'?';
      topbarAccount.title=`${name} · ${userIdentity(currentUser)} — Ouvrir les paramètres du compte`;
    }else{
      topbarLabel.textContent='Non connecté';
      topbarAvatar.textContent='?';
      topbarAccount.title='Ouvrir les paramètres du compte';
    }
  }
  if(!currentUser){
    showAuthStatus('Tu es déconnecté. Les données affichées peuvent provenir de cet appareil ; reconnecte-toi pour synchroniser.',true);
  }else{
    showAuthStatus('');
  }
});

document.getElementById('account-signout-settings').onclick=async()=>{
  const {error}=await supabase.auth.signOut();
  if(error){alert(error.message);return;}
  currentUser=null;
  location.reload();
};
document.getElementById('topbar-account').onclick=()=>{
  document.querySelector('.nav-item[data-view="settings"]')?.click();
};
document.getElementById('account-name-edit').onclick=async()=>{
  if(!currentUser)return;
  const username=prompt('Nom d’utilisateur',usernameFor(currentUser));
  if(username===null)return;
  const trimmed=username.trim();
  if(trimmed.length<2){alert('Le nom d’utilisateur doit contenir au moins 2 caractères.');return;}
  const {error}=await supabase.auth.updateUser({data:{username:trimmed,display_name:trimmed}});
  if(error){alert(error.message);return;}
  currentUser={...currentUser,user_metadata:{...(currentUser.user_metadata||{}),username:trimmed,display_name:trimmed}};
  const accountStatus=document.getElementById('account-settings-status');
  if(accountStatus) accountStatus.textContent=`${trimmed} · ${userIdentity(currentUser)} (connecté)`;
  document.getElementById('topbar-account-label').textContent=trimmed;
  document.getElementById('topbar-account-avatar').textContent=trimmed.slice(0,1)||'?';
  document.getElementById('topbar-account').title=`${trimmed} · ${userIdentity(currentUser)} — Ouvrir les paramètres du compte`;
};

function resetAccountData(){
  if(!currentUser){alert('Connecte-toi avant de vider les données du compte.');return;}
  if(!confirm('Vider les examens, le calendrier et les révisions de ce compte ? Cette action est irréversible.'))return;
  state={...normalizeLoadedState(defaultState),exams:[],availability:{},activities:{},revisions:{}};
  persistLocalState();
  saveState();
  renderAll();
  alert('Les examens et les données du calendrier ont été vidés.');
}
document.getElementById('account-reset-settings').onclick=resetAccountData;

document.getElementById('export-state').onclick=()=>{
  openModal('Exporter une sélection',`
    <label class="choice-row"><input type="checkbox" name="export_exams" checked><span>Examens et tâches</span></label>
    <label class="choice-row"><input type="checkbox" name="export_revisions" checked><span>Calendrier des révisions</span></label>
    <label class="choice-row"><input type="checkbox" name="export_activities" checked><span>Activités et disponibilités</span></label>
    <label class="choice-row"><input type="checkbox" name="export_syntheses" checked><span>Synthèses</span></label>
    <label class="choice-row"><input type="checkbox" name="export_quizzes" checked><span>Quiz créés</span></label>`,
  data=>{
    const selected={
      format:'blocus-share',
      version:1,
      title:'Partage Blocus',
      createdAt:new Date().toISOString()
    };
    if(data.has('export_exams'))selected.exams=state.exams;
    if(data.has('export_revisions'))selected.revisions=state.revisions;
    if(data.has('export_activities')){
      selected.activities=state.activities;
      selected.availability=state.availability;
    }
    if(data.has('export_syntheses'))selected.syntheses=state.syntheses.map(item=>({...item,storagePath:null}));
    if(data.has('export_quizzes'))selected.quizzes=state.quizzes;
    downloadJson('blocus-partage-selection.json',sanitizeForCloud(selected));
  });
};
document.getElementById('import-state').onclick=()=>document.getElementById('state-import-file').click();
document.getElementById('state-import-file').onchange=async event=>{
  const file=event.target.files[0];if(!file)return;
  try{
    const payload=JSON.parse(await file.text());
    const sectionLabels={
      exams:'Examens et tâches',
      revisions:'Révisions',
      activities:'Activités',
      availability:'Disponibilités',
      syntheses:'Synthèses',
      quizzes:'Quiz'
    };
    const available=Object.keys(sectionLabels).filter(key=>payload[key]!==undefined);
    if(!available.length)throw new Error('Aucune donnée importable trouvée dans ce fichier.');
    openModal('Choisir les données à importer',`
      ${available.map(key=>`<label class="choice-row"><input type="checkbox" name="import_${key}" checked><span>${sectionLabels[key]}</span></label>`).join('')}
      <fieldset><legend>Mode d’import</legend>
        <label class="choice-row"><input type="radio" name="import_mode" value="merge" checked><span>Ajouter aux données existantes</span></label>
        <label class="choice-row"><input type="radio" name="import_mode" value="replace"><span>Remplacer les données sélectionnées</span></label>
      </fieldset>
      <p class="muted">Les données non sélectionnées ne seront pas modifiées.</p>`,
    data=>{
      const mode=data.get('import_mode')||'merge';
      available.forEach(key=>{
        if(!data.has(`import_${key}`))return;
        const incoming=payload[key];
        if(mode==='replace'){state[key]=incoming;return;}
        if(key==='exams') state.exams=mergeUnique(state.exams,incoming,examKey);
        else if(key==='quizzes') state.quizzes=mergeUnique(state.quizzes,incoming,quizKey);
        else if(key==='syntheses') state.syntheses=mergeUnique(state.syntheses,incoming,synthesisKey);
        else if(key==='revisions') state.revisions=mergeDateMaps(state.revisions,incoming,item=>fingerprint([item.courseId,item.courseName,item.start,item.minutes]));
        else if(key==='activities') state.activities=mergeDateMaps(state.activities,incoming,item=>fingerprint([item.name,item.start,item.end,item.note]));
        else if(key==='availability') state.availability=mergeDateMaps(state.availability,incoming,item=>String(item));
      });
      saveState();applyTheme(state.theme||'light');renderAll();
      alert(mode==='replace'?'Import terminé : les sections sélectionnées ont été remplacées.':'Import terminé : les données ont été ajoutées.');
    });
  }
  catch(error){alert(`Fichier invalide : ${error.message}`);}
  event.target.value='';
};
document.getElementById('export-quizzes').onclick=()=>downloadJson('mes-quiz-blocus.json',{quizzes:state.quizzes});
function csvCell(value='') {
  const text=String(value??'');
  return `"${text.replace(/"/g,'""')}"`;
}
document.getElementById('export-quizzes-csv').onclick=()=>{
  const rows=[['titre','cours','question','bonne reponse','mauvaise 1','mauvaise 2','mauvaise 3']];
  state.quizzes.filter(q=>q.kind!=='external').forEach(q=>{
    (q.questions||[]).forEach(question=>{
      const wrong=(question.options||[]).filter(option=>option!==question.answer);
      rows.push([q.title,q.course,question.prompt,question.answer,wrong[0]||'',wrong[1]||'',wrong[2]||'']);
    });
  });
  const url=URL.createObjectURL(new Blob([rows.map(row=>row.map(csvCell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
  const link=document.createElement('a');link.href=url;link.download='mes-quiz.csv';link.click();URL.revokeObjectURL(url);
};
document.getElementById('import-quizzes-csv').onclick=()=>document.getElementById('quiz-csv-import-file').click();
document.getElementById('quiz-csv-import-file').onchange=async event=>{
  const file=event.target.files[0];if(!file)return;
  try{
    const text=await file.text();
    const rows=text.split(/\r?\n/).filter(Boolean).map(line=>{
      const values=[];let current='',quoted=false;
      for(let i=0;i<line.length;i++){
        const char=line[i];
        if(char==='\"'){
          if(quoted&&line[i+1]==='\"'){current+='\"';i++;}else quoted=!quoted;
        }else if(char===','&&!quoted){values.push(current);current='';}else current+=char;
      }
      values.push(current);return values;
    });
    const [header,...dataRows]=rows;
    const titleIndex=header.findIndex(v=>v.trim().toLowerCase()==='titre');
    const courseIndex=header.findIndex(v=>v.trim().toLowerCase()==='cours');
    const promptIndex=header.findIndex(v=>v.trim().toLowerCase()==='question');
    const answerIndex=header.findIndex(v=>v.trim().toLowerCase().includes('bonne'));
    if(titleIndex<0||courseIndex<0||promptIndex<0||answerIndex<0)throw new Error('Colonnes CSV attendues : titre, cours, question, bonne reponse.');
    const grouped=new Map();
    dataRows.forEach(row=>{
      const title=row[titleIndex]?.trim(),course=row[courseIndex]?.trim(),prompt=row[promptIndex]?.trim(),answer=row[answerIndex]?.trim();
      if(!title||!prompt||!answer)return;
      const wrong=row.slice(4).map(v=>v?.trim()).filter(v=>v&&v!==answer);
      const key=`${title}\0${course}`;
      if(!grouped.has(key))grouped.set(key,{id:uid('quiz'),title,course,questions:[]});
      grouped.get(key).questions.push({prompt,answer,options:[answer,...wrong].sort(()=>Math.random-.5)});
    });
    openModal('Importer le CSV','<p>Les quiz détectés seront ajoutés aux quiz existants.</p><fieldset>'+[...grouped.values()].map((q,index)=>`<label class="choice-row"><input type="checkbox" name="csv_quiz_${index}" checked><span>${escapeHtml(q.title)}</span></label>`).join('')+'</fieldset>',
    data=>{
      const selected=[...grouped.values()].filter((_,index)=>data.has(`csv_quiz_${index}`));
      state.quizzes=mergeUnique(state.quizzes,selected,quizKey);saveState();renderQuizzes();
    });
  }catch(error){alert(`Import CSV impossible : ${error.message}`);}
  event.target.value='';
};
document.getElementById('import-quizzes').onclick=()=>document.getElementById('quiz-import-file').click();
document.getElementById('quiz-import-file').onchange=async event=>{
  const file=event.target.files[0];if(!file)return;
  const name=(file.name||'').toLowerCase();
  if(name.endsWith('.html')||name.endsWith('.htm')){
    try{
      const html=await file.text();
      const parsed=new DOMParser().parseFromString(html,'text/html');
      const inferredTitle=(parsed.querySelector('title')?.textContent||file.name.replace(/\.html?$/i,'')).trim();
      openModal('Importer un fichier HTML',`
        <label>Titre<input name="title" value="${escapeAttr(inferredTitle)}" required></label>
        <label>Cours<select name="course">${state.exams.map(e=>`<option>${escapeHtml(e.name)}</option>`).join('')}</select></label>
        <p class="muted">Le fichier sera enregistré dans Blocus et ouvert depuis la carte du quiz.</p>`,
      data=>{
        const quiz={id:uid('quiz'),title:data.get('title'),course:data.get('course'),kind:'external',htmlContent:html,htmlFilename:file.name,questions:[]};
        if(!state.quizzes.some(existing=>quizKey(existing)===quizKey(quiz))) state.quizzes.push(quiz);
        saveState();renderQuizzes();
      });
    }catch(error){alert(`Impossible de lire le HTML : ${error.message}`);}
    event.target.value='';return;
  }
  try{
    const payload=JSON.parse(await file.text());if(!Array.isArray(payload.quizzes))throw new Error('Format attendu : { "quizzes": [...] }');
    openModal('Choisir les quiz à importer',`
      ${payload.quizzes.map((quiz,index)=>`<label class="choice-row"><input type="checkbox" name="quiz_${index}" checked><span>${escapeHtml(quiz.title||`Quiz ${index+1}`)}</span></label>`).join('')}
      <fieldset><legend>Mode d’import</legend>
        <label class="choice-row"><input type="radio" name="quiz_import_mode" value="merge" checked><span>Ajouter aux quiz existants</span></label>
        <label class="choice-row"><input type="radio" name="quiz_import_mode" value="replace"><span>Remplacer tous les quiz</span></label>
      </fieldset>`,
    data=>{
      const selected=payload.quizzes.filter((_,index)=>data.has(`quiz_${index}`));
      state.quizzes=data.get('quiz_import_mode')==='replace'?selected:mergeUnique(state.quizzes,selected,quizKey);
      saveState();renderQuizzes();
      alert('Quiz importés.');
    });
  }catch(error){alert(`Import impossible : ${error.message}`);}
  event.target.value='';
};
document.getElementById('import-quiz-link').onclick=()=>{
  openModal('Importer un quiz depuis un lien',`
    <label>Titre<input name="title" required></label>
    <label>Lien (http ou https)<input name="url" type="url" required placeholder="https://..."></label>
    <label>Cours<select name="course">${state.exams.map(e=>`<option>${escapeHtml(e.name)}</option>`).join('')}</select></label>`,
  data=>{
    const url=safeExternalUrl(data.get('url'));
    if(!url){alert('Veuillez saisir une URL http:// ou https:// valide.');return;}
    const quiz={id:uid('quiz'),title:data.get('title'),course:data.get('course'),kind:'external',externalUrl:url,questions:[]};
    if(!state.quizzes.some(existing=>quizKey(existing)===quizKey(quiz)))state.quizzes.push(quiz);
    saveState();renderQuizzes();
  });
};
let selectedClassId=null;
let classTimerInterval=null;
let classRealtimeChannel=null;
let currentClasses=[];

async function loadClasses(){
  if(!currentUser)return;
  const {data,error}=await supabase.from('classes').select('id,name,invite_code,owner_id').order('created_at',{ascending:false});
  if(error){console.error(error);return;}
  currentClasses=data||[];
  document.getElementById('class-list').innerHTML=currentClasses.length?currentClasses.map(item=>`
    <button type="button" class="class-card ${selectedClassId===item.id?'selected':''}" data-class-id="${item.id}">
      <strong>${escapeHtml(item.name)}</strong><span>${item.owner_id===currentUser.id?'Créateur':'Membre'} · ${escapeHtml(item.invite_code)}</span>
    </button>`).join(''):'<p class="empty">Aucune classe. Crée-en une ou rejoins une classe.</p>';
  document.querySelectorAll('[data-class-id]').forEach(button=>button.onclick=()=>openClass(button.dataset.classId));
}

async function openClass(classId){
  if(selectedClassId===classId){
    selectedClassId=null;
    document.getElementById('class-detail').hidden=true;
    await loadClasses();
    return;
  }
  selectedClassId=classId;
  const klass=currentClasses.find(item=>item.id===classId);
  if(!klass)return;
  document.getElementById('class-detail').hidden=false;
  document.getElementById('class-detail-name').textContent=klass.name;
  document.getElementById('class-detail-code').textContent=`Identifiant : ${klass.invite_code}`;
  document.getElementById('class-owner-actions').innerHTML=klass.owner_id===currentUser.id
    ? '<button data-class-rename>Modifier</button><button class="danger-action" data-class-delete>Supprimer</button>' : '';
  document.querySelector('[data-class-rename]')?.addEventListener('click',()=>renameClass(klass));
  document.querySelector('[data-class-delete]')?.addEventListener('click',()=>deleteClass(klass));
  if(klass.owner_id!==currentUser.id){
    document.getElementById('class-owner-actions').innerHTML='<button data-class-leave>Quitter la classe</button>';
  }
  document.querySelector('[data-class-leave]')?.addEventListener('click',()=>leaveClass(klass));
  const code=document.getElementById('class-detail-code');
  code.innerHTML=`Identifiant : <code>${escapeHtml(klass.invite_code)}</code> <button type="button" id="copy-class-code">Copier le code</button>`;
  document.getElementById('copy-class-code').onclick=copyClassCode;
  await renderClassMembers(classId);
  const canEditTimer=klass.owner_id===currentUser.id;
  document.getElementById('class-timer-duration-controls').hidden=!canEditTimer;
  await refreshClassContent();
  subscribeClassTimer(classId);
}

async function renderClassMembers(classId){
  const {data:members,error}=await supabase
    .from('class_members')
    .select('user_id,role,joined_at')
    .eq('class_id',classId)
    .order('joined_at',{ascending:true});
  if(error){console.error(error);return;}
  const ids=(members||[]).map(member=>member.user_id);
  let profiles=[];
  if(ids.length){
    const {data,error:profilesError}=await supabase.from('profiles').select('id,display_name').in('id',ids);
    if(profilesError)console.error(profilesError);
    profiles=data||[];
  }
  const names=new Map(profiles.map(profile=>[profile.id,profile.display_name]));
  document.getElementById('class-member-count').textContent=String((members||[]).length);
  document.getElementById('class-members').innerHTML=(members||[]).length?(members||[]).map(member=>{
    const name=names.get(member.user_id)||(member.user_id===currentUser.id?(currentUser.email||'Moi'):`Membre ${member.user_id.slice(0,8)}`);
    const role=member.role==='owner'?'Créateur':'Membre';
    return `<div class="class-member"><strong>${escapeHtml(name)}</strong><small>${role}</small></div>`;
  }).join(''):'<p class="empty">Aucun membre.</p>';
}

async function copyClassCode(){
  const klass=currentClasses.find(item=>item.id===selectedClassId);
  if(!klass)return;
  try{
    await navigator.clipboard.writeText(klass.invite_code);
    const button=document.getElementById('copy-class-code');
    if(button){button.textContent='Copié';setTimeout(()=>button.textContent='Copier le code',1500);}
  }catch{
    prompt('Copie l’identifiant de la classe :',klass.invite_code);
  }
}

async function leaveClass(klass){
  if(!confirm(`Quitter la classe « ${klass.name} » ?`))return;
  const {error}=await supabase.rpc('leave_class',{p_class_id:klass.id});
  if(error){alert(error.message);return;}
  selectedClassId=null;
  document.getElementById('class-detail').hidden=true;
  await loadClasses();
}

async function refreshClassContent(){
  if(!selectedClassId)return;
  const [syntheses,quizzes,timer]=await Promise.all([
    supabase.from('class_syntheses').select('*').eq('class_id',selectedClassId).order('created_at',{ascending:false}),
    supabase.from('class_quizzes').select('*').eq('class_id',selectedClassId).order('created_at',{ascending:false}),
    supabase.from('class_timer_state').select('*').eq('class_id',selectedClassId).maybeSingle()
  ]);
  renderClassSyntheses(syntheses.data||[]);
  renderClassQuizzes(quizzes.data||[]);
  applyClassTimer(timer.data);
}

function renderClassSyntheses(items){
  const klass=currentClasses.find(item=>item.id===selectedClassId);
  document.getElementById('class-syntheses').innerHTML=items.length?items.map(item=>{
    const canDelete=klass?.owner_id===currentUser.id||item.uploaded_by===currentUser.id;
    const link=safeExternalUrl(item.link);
    return `<div class="class-resource"><div><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.course||'Sans cours')}</small>${link?`<a href="${escapeAttr(link)}" target="_blank" rel="noopener noreferrer">Ouvrir le lien</a>`:''}</div><div class="class-resource-actions"><button data-view-class-synthesis="${item.id}">Voir</button>${canDelete?`<button data-delete-class-synthesis="${item.id}">Supprimer</button>`:''}</div></div>`;
  }).join(''):'<p class="empty">Aucune synthèse partagée.</p>';
  document.querySelectorAll('[data-delete-class-synthesis]').forEach(button=>button.onclick=()=>deleteClassResource('class_syntheses',button.dataset.deleteClassSynthesis));
  document.querySelectorAll('[data-view-class-synthesis]').forEach(button=>button.onclick=()=>{
    const item=items.find(resource=>resource.id===button.dataset.viewClassSynthesis);
    if(!item)return;
    openModal(item.title,`
      ${item.course?`<p><strong>Cours :</strong> ${escapeHtml(item.course)}</p>`:''}
      ${item.notes?`<div>${escapeHtml(item.notes).replace(/\n/g,'<br>')}</div>`:'<p class="muted">Aucune note.</p>'}
      ${safeExternalUrl(item.link)?`<p><a href="${escapeAttr(safeExternalUrl(item.link))}" target="_blank" rel="noopener noreferrer">Ouvrir le lien externe</a></p>`:''}
      `,
    ()=>{});
  });
}
function renderClassQuizzes(items){
  const klass=currentClasses.find(item=>item.id===selectedClassId);
  document.getElementById('class-quizzes').innerHTML=items.length?items.map(item=>{
    const canDelete=klass?.owner_id===currentUser.id||item.uploaded_by===currentUser.id;
    const count=item.kind==='external'? 'Lien externe':`${(item.questions||[]).length} question(s)`;
    return `<div class="class-resource"><div><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.course||'Sans cours')} · ${count}</small></div><div class="class-resource-actions"><button data-open-class-quiz="${item.id}">Ouvrir</button>${canDelete?`<button data-delete-class-quiz="${item.id}">Supprimer</button>`:''}</div></div>`;
  }).join(''):'<p class="empty">Aucun quiz partagé.</p>';
  document.querySelectorAll('[data-delete-class-quiz]').forEach(button=>button.onclick=()=>deleteClassResource('class_quizzes',button.dataset.deleteClassQuiz));
  document.querySelectorAll('[data-open-class-quiz]').forEach(button=>button.onclick=()=>{
    const item=items.find(resource=>resource.id===button.dataset.openClassQuiz);
    if(!item)return;
    if(item.source_url){const url=safeExternalUrl(item.source_url);if(url)window.open(url,'_blank','noopener,noreferrer');return;}
    if(item.html_content){
      openImportedHtml(item.html_content);
      return;
    }
    openModal(item.title,`<p>${(item.questions||[]).length} question(s) partagée(s).</p>`,()=>{});
  });
}
async function deleteClassResource(table,id){
  if(!confirm('Supprimer cette ressource de la classe ?'))return;
  const {error}=await supabase.from(table).delete().eq('id',id);
  if(error){alert(error.message);return;}await refreshClassContent();
}

function applyClassTimer(timer){
  clearInterval(classTimerInterval);
  if(!timer){document.getElementById('class-timer-display').textContent='25:00';return;}
  const duration=Math.max(1,Math.round((timer.duration_seconds||1500)/60));
  document.getElementById('class-timer-duration').value=String(duration);
  const tick=()=>{
    let remaining=timer.remaining_seconds||0;
    if(timer.running&&timer.ends_at)remaining=Math.max(0,Math.ceil((new Date(timer.ends_at)-Date.now())/1000));
    document.getElementById('class-timer-display').textContent=`${String(Math.floor(remaining/60)).padStart(2,'0')}:${String(remaining%60).padStart(2,'0')}`;
  };
  tick();
  if(timer.running)classTimerInterval=setInterval(tick,1000);
  document.getElementById('class-timer-start').textContent=timer.running?'Pause':'Démarrer';
}
function subscribeClassTimer(classId){
  classRealtimeChannel?.unsubscribe();
  classRealtimeChannel=supabase.channel(`class-timer-${classId}`)
    .on('postgres_changes',{event:'*',schema:'public',table:'class_timer_state',filter:`class_id=eq.${classId}`},payload=>{if(payload.new)applyClassTimer(payload.new);})
    .subscribe();
}
async function updateClassTimer(action){
  if(!selectedClassId)return;
  const {data}=await supabase.from('class_timer_state').select('*').eq('class_id',selectedClassId).maybeSingle();
  const timer=data||{duration_seconds:1500,remaining_seconds:1500,running:false};
  let remaining=timer.remaining_seconds||timer.duration_seconds||1500;
  if(action==='duration'){
    const minutes=Number(document.getElementById('class-timer-duration').value);
    if(!Number.isFinite(minutes)||minutes<1||minutes>180){alert('Choisis une durée entre 1 et 180 minutes.');return;}
    const seconds=Math.round(minutes*60);
    const {error}=await supabase.rpc('set_class_timer_duration',{p_class_id:selectedClassId,p_duration_seconds:seconds});
    if(error){alert(error.message);return;}
    await refreshClassContent();
    return;
  }
  if(timer.running&&timer.ends_at)remaining=Math.max(0,Math.ceil((new Date(timer.ends_at)-Date.now())/1000));
  const payload={class_id:selectedClassId,duration_seconds:timer.duration_seconds||1500,remaining_seconds:remaining,running:false,ends_at:null,updated_by:currentUser.id,updated_at:new Date().toISOString()};
  if(action==='toggle'&&!timer.running){payload.running=true;payload.ends_at=new Date(Date.now()+remaining*1000).toISOString();}
  if(action==='reset'){payload.remaining_seconds=payload.duration_seconds;}
  const {error}=await supabase.from('class_timer_state').upsert(payload,{onConflict:'class_id'});
  if(error){alert(error.message);return;}applyClassTimer(payload);
}
document.getElementById('class-timer-start').onclick=()=>updateClassTimer('toggle');
document.getElementById('class-timer-reset').onclick=()=>updateClassTimer('reset');
document.getElementById('class-timer-duration-save').onclick=()=>updateClassTimer('duration');

document.getElementById('create-class').onclick=()=>openModal('Créer une classe',`
  <label>Nom de la classe<input name="name" required maxlength="80"></label>`,
  async data=>{
    const {data:result,error}=await supabase.rpc('create_class',{p_name:data.get('name')});
    if(error){alert(error.message);return;}await loadClasses();
    if(result?.[0])openClass(result[0].class_id);
  });
document.getElementById('join-class-form').onsubmit=async event=>{
  event.preventDefault();
  const {data,error}=await supabase.rpc('join_class',{p_code:document.getElementById('join-class-code').value});
  if(error){alert(error.message);return;}await loadClasses();if(data)openClass(data);
};
function renameClass(klass){
  openModal('Modifier la classe',`<label>Nom de la classe<input name="name" value="${escapeAttr(klass.name)}" required maxlength="80"></label>`,
  async data=>{
    const {error}=await supabase.from('classes').update({name:data.get('name').trim()}).eq('id',klass.id);
    if(error){alert(error.message);return;}await loadClasses();openClass(klass.id);
  });
}
async function deleteClass(klass){
  if(!confirm(`Supprimer définitivement la classe « ${klass.name} » ?`))return;
  const {error}=await supabase.from('classes').delete().eq('id',klass.id);
  if(error){alert(error.message);return;}selectedClassId=null;document.getElementById('class-detail').hidden=true;await loadClasses();
}
document.getElementById('share-synthesis').onclick=()=>{
  if(!selectedClassId||!state.syntheses.length){alert('Aucune synthèse personnelle à partager.');return;}
  openModal('Partager une synthèse',`
    <div class="selection-actions"><button type="button" data-select-all-syntheses>Tout sélectionner</button><button type="button" data-select-none-syntheses>Tout désélectionner</button></div>
    ${state.syntheses.map((item,index)=>`<label class="choice-row"><input type="checkbox" name="synth_${index}" checked><span>${escapeHtml(item.title)}</span></label>`).join('')}`,
  async data=>{
    for(const [index,item] of state.syntheses.entries()){
      if(!data.has(`synth_${index}`))continue;
      const {error}=await supabase.from('class_syntheses').insert({
        class_id:selectedClassId,uploaded_by:currentUser.id,title:item.title,course:item.course,
        notes:item.notes,link:item.link||null,storage_path:null
      });
      if(error){alert(`Impossible d’envoyer la synthèse : ${error.message}`);return;}
    }
    await refreshClassContent();
  });
  setTimeout(()=>{
    document.querySelector('[data-select-all-syntheses]')?.addEventListener('click',()=>document.querySelectorAll('#modal-fields input[name^="synth_"]').forEach(input=>input.checked=true));
    document.querySelector('[data-select-none-syntheses]')?.addEventListener('click',()=>document.querySelectorAll('#modal-fields input[name^="synth_"]').forEach(input=>input.checked=false));
  });
};
document.getElementById('share-quiz').onclick=()=>{
  if(!selectedClassId||!state.quizzes.length){alert('Aucun quiz personnel à partager.');return;}
  openModal('Partager des quiz',`
    <div class="selection-actions"><button type="button" data-select-all-class-quizzes>Tout sélectionner</button><button type="button" data-select-none-class-quizzes>Tout désélectionner</button></div>
    ${state.quizzes.map((item,index)=>`<label class="choice-row"><input type="checkbox" name="quiz_${index}" checked><span>${escapeHtml(item.title)}${item.kind==='external'?' (externe)':''}</span></label>`).join('')}`,
  async data=>{
    for(const [index,item] of state.quizzes.entries()){
      if(!data.has(`quiz_${index}`))continue;
      await supabase.from('class_quizzes').insert({
        class_id:selectedClassId,uploaded_by:currentUser.id,title:item.title,course:item.course,
        kind:item.kind==='external'?'external':(item.kind||'quiz'),
        source_url:item.externalUrl||null,html_content:item.htmlContent||null,questions:item.questions||[]
      });
    }
    await refreshClassContent();
  });
  setTimeout(()=>{
    document.querySelector('[data-select-all-class-quizzes]')?.addEventListener('click',()=>document.querySelectorAll('#modal-fields input[name^="quiz_"]').forEach(input=>input.checked=true));
    document.querySelector('[data-select-none-class-quizzes]')?.addEventListener('click',()=>document.querySelectorAll('#modal-fields input[name^="quiz_"]').forEach(input=>input.checked=false));
  });
};
async function initializeClasses(){
  if(!currentUser)return;
  await loadClasses();
}

applyTheme(state.theme||'light');
if('serviceWorker' in navigator) navigator.serviceWorker.register('./blocus/sw.js').catch(()=>{});
initializeTimer();

async function bootstrap() {
  try {
    const {data:{session}}=await supabase.auth.getSession();
    if(!session){
      currentUser=null;
      showAuthStatus('Tu es déconnecté. Les données affichées peuvent provenir de cet appareil ; reconnecte-toi pour synchroniser.',true);
      renderAll();initializeTimer();updateTimer();openAuthDialog();appBootstrapped=true;return;
    }
    await connectCloud();
    renderAll();
    initializeTimer();
    await initializeClasses();
    updateTimer();
    appBootstrapped=true;
  } catch (error) {
    console.error("Chargement du compte impossible", error);
    renderAll(); initializeTimer(); updateTimer();
    document.body.insertAdjacentHTML("afterbegin", `<div style="padding:12px;background:#fee2e2;color:#991b1b;text-align:center">Impossible de charger le compte : ${escapeHtml(error.message)}.</div>`);
    openAuthDialog(); appBootstrapped=true;
  }
}

bootstrap();
