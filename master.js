// マスター版（本人専用）: ファイル／フォルダを選んで開く。?master=1 の時だけ app.js から読み込まれる。
// 窓口(Apps Script)もパスワードも使わない。手元の model.glb + info.json（+返信・コメント）を読むだけ。
import * as Drv from './drive.js';
const DB='0cad-master',ST='recent',KEEP=5;
const idb=()=>new Promise((ok,ng)=>{const r=indexedDB.open(DB,1);r.onupgradeneeded=()=>r.result.createObjectStore(ST,{keyPath:'name'});r.onsuccess=()=>ok(r.result);r.onerror=()=>ng(r.error);});
async function recentList(){try{const d=await idb();return await new Promise(ok=>{const q=d.transaction(ST).objectStore(ST).getAll();q.onsuccess=()=>ok(q.result.sort((a,b)=>b.time-a.time));q.onerror=()=>ok([]);});}catch{return [];}}
async function recentSave(rec){try{const d=await idb();await new Promise(ok=>{const t=d.transaction(ST,'readwrite');t.objectStore(ST).put(rec);t.oncomplete=ok;t.onerror=ok;});
  const all=await recentList();if(all.length>KEEP){const t=d.transaction(ST,'readwrite');all.slice(KEEP).forEach(r=>t.objectStore(ST).delete(r.name));}}catch{}}
const jparse=async f=>{try{return JSON.parse(await f.text());}catch{return null;}};
const mergeItems=arr=>({items:arr.filter(Boolean).flatMap(x=>x.items||[])});
const esc=s=>String(s).replace(/[<>&"]/g,'');

// files: File[]（フォルダ選択なら webkitRelativePath つき）→ {glb,info,cm,rp,name}
export async function readFiles(files){
  const by=n=>files.find(f=>f.name.toLowerCase()===n);
  const glb=files.find(f=>/\.glb$/i.test(f.name));
  if(!glb)throw new Error('model.glb が選ばれていません');
  const infoF=by('info.json');
  const info=infoF?await jparse(infoF):null;
  const rpF=files.find(f=>f.name==='返信.json'||f.name.toLowerCase()==='replies.json');
  const rp=rpF?await jparse(rpF):null;
  const cmFs=files.filter(f=>f.name==='共有.json'||f.name==='コメント.json'||f.name.toLowerCase()==='comments.json');
  const cm=mergeItems(await Promise.all(cmFs.map(jparse)));
  const rel=(glb.webkitRelativePath||'').split('/');
  const name=(info&&info.name)||(rel.length>1?rel[0]:glb.name.replace(/\.glb$/i,''));
  return {glb:await glb.arrayBuffer(),info:info||{faces:{}},cm,rp,name};
}
async function walkDir(h,prefix,out){
  for await(const [n,e] of h.entries()){
    if(e.kind==='file'){const f=await e.getFile();Object.defineProperty(f,'webkitRelativePath',{value:prefix+n});out.push(f);}
    else if(n==='コメント')await walkDir(e,prefix+n+'/',out);
  }
}

// Drive（本人のGoogleログイン）から開く。一度開いたものは端末に残し、更新が無ければ再ダウンロードしない。
async function openDrive(m){
  const files=await Drv.list(`'${m.id}' in parents and trashed=false`);
  const by=n=>files.find(f=>f.name===n);
  const g=by('model.glb');if(!g)throw new Error('model.glb がありません');
  const hit=(await recentList()).find(r=>r.id===m.id&&r.mt===g.modifiedTime);
  if(hit)return {...hit,cached:true};
  const get=f=>Drv.api(`/drive/v3/files/${f.id}?alt=media&supportsAllDrives=true`);
  const j=async n=>{const f=by(n);return f?get(f).then(r=>r.json()).catch(()=>null):null;};
  const cdir=files.find(f=>f.name==='コメント'&&f.mimeType==='application/vnd.google-apps.folder');
  const cfs=cdir?await Drv.list(`'${cdir.id}' in parents and trashed=false`):[];
  const [glb,info,rp,old,...sh]=await Promise.all([get(g).then(r=>r.arrayBuffer()),j('info.json'),j('返信.json'),j('コメント.json'),
    ...cfs.filter(f=>f.name.endsWith('.json')).map(f=>get(f).then(r=>r.json()).catch(()=>null))]);
  return {id:m.id,mt:g.modifiedTime,glb,info:info||{faces:{}},rp,cm:mergeItems([old,...sh]),name:(info&&info.name)||m.name};
}

export function init(ctx){
  const {$,state,loadModel,applyData,loadLocalComments,closeComment,setStatus}=ctx;
  const inp=document.createElement('input');inp.type='file';inp.multiple=true;inp.style.display='none';document.body.appendChild(inp);
  async function show(r,save=true){
    closeComment();state.gate=null;
    setStatus('読み込み中…');
    const root=await loadModel(r.glb,r.info,r.name,'file:'+r.name);
    if(!root){setStatus('');return;}
    applyData(r.cm&&r.cm.items.length?r.cm:null,r.rp);loadLocalComments();setStatus('');
    $('msg').style.display='none';
    if(save)recentSave({name:r.name,time:Date.now(),glb:r.glb,info:r.info,cm:r.cm,rp:r.rp,id:r.id,mt:r.mt});
  }
  // 1タップ目: 図面一覧（ログイン済みなら無言で、初回だけGoogleの同意）→ 2タップ目: 開く
  async function listScreen(){
    const m=$('msg');document.body.classList.add('gate-open');m.style.display='';m.style.pointerEvents='auto';
    m.innerHTML='<div class="gate glass"><h2><b>0CAD</b> Viewer</h2><div class="gate-sub">図面を読み込み中…</div></div>';
    let items;
    try{items=await Drv.listModels();}catch(e){return entry('一覧を読めませんでした: '+(e.message||e));}
    m.innerHTML=`<div class="gate glass" role="region" style="max-height:80vh;overflow:auto">
      <h2><b>0CAD</b> Viewer <span style="font-size:12px;color:#fdba74;background:rgba(249,115,22,.18);border:1px solid rgba(251,146,60,.55);border-radius:999px;padding:1px 8px;margin-left:8px">MASTER</span></h2>
      <div class="gate-sub">開く図面をタップ</div>
      ${items.length?items.map((x,i)=>`<button type="button" class="sbtn" data-d="${i}" style="display:flex;align-items:center;justify-content:space-between;text-align:left;min-height:58px;padding:8px 16px;margin:0 0 2px"><span><b style="font-size:15px;color:#f8fafc">${esc(x.name)}</b><br><span style="color:#94a3b8;font-size:12px">${new Date(x.modifiedTime).toLocaleDateString('ja-JP',{month:'numeric',day:'numeric'})} 更新</span></span><span style="color:#64748b;font-size:18px">›</span></button>`).join(''):'<div class="gnote">図面がありません</div>'}
      <button type="button" class="sbtn" id="mxBack">戻る</button></div>`;
    m.querySelectorAll('[data-d]').forEach(b=>b.onclick=async()=>{
      b.disabled=true;setStatus('読み込み中…');
      try{const r=await openDrive(items[+b.dataset.d]);await show(r,!r.cached);}catch(e){setStatus('');listScreenErr(e);}});
    $('mxBack').onclick=()=>entry('');
  }
  const listScreenErr=e=>entry('開けませんでした: '+(e.message||e));
  function pickFiles(){
    inp.value='';
    inp.onchange=async()=>{const fs=[...inp.files];if(!fs.length)return;
      try{await show(await readFiles(fs));}catch(e){entry(e.message||'開けませんでした');}};
    inp.click();
  }
  async function pickFolder(){
    try{const h=await window.showDirectoryPicker({mode:'read'});const fs=[];await walkDir(h,h.name+'/',fs);await show(await readFiles(fs));}
    catch(e){if(e&&e.name==='AbortError')return;entry(e.message||'開けませんでした');}
  }
  async function entry(note){
    document.body.classList.add('gate-open');
    const m=$('msg');m.style.display='';m.style.pointerEvents='auto';
    const rec=await recentList();
    const canDir=!!window.showDirectoryPicker;
    m.innerHTML=`<div class="gate glass" role="region">
      <h2><b>0CAD</b> Viewer <span style="font-size:12px;color:#fdba74;background:rgba(249,115,22,.18);border:1px solid rgba(251,146,60,.55);border-radius:999px;padding:1px 8px;margin-left:8px">MASTER</span></h2>
      <div class="gate-sub">手元のファイルを選んで開きます</div>
      ${note?`<div class="gnote" role="alert">${esc(note)}</div>`:''}
      <button type="button" class="sbtn gbtn" id="mxList">図面の一覧（Google）</button>
      ${canDir?'<button type="button" class="sbtn gbtn" id="mxDir">フォルダを選んで開く</button>':''}
      <button type="button" class="sbtn gbtn" id="mxFile">ファイルを選んで開く</button>
      <div style="font-size:12px;color:#a2b3ca;line-height:1.6">${canDir?'フォルダ: 0CADデータ\\スマホ\\名前 を選びます。<br>':''}ファイル: model.glb と info.json（あれば 返信.json・共有.json）をまとめて選びます。</div>
      ${rec.length?'<div style="color:#f4b768;font-size:13px;margin-top:4px">最近開いたもの</div>'+rec.map((r,i)=>`<button type="button" class="sbtn" data-r="${i}" style="text-align:left">${esc(r.name)}　<span style="color:#a2b3ca;font-size:12px">${new Date(r.time).toLocaleDateString('ja-JP',{month:'numeric',day:'numeric'})}</span></button>`).join(''):''}
    </div>`;
    $('mxList').onclick=listScreen;
    if(canDir)$('mxDir').onclick=pickFolder;
    $('mxFile').onclick=pickFiles;
    m.querySelectorAll('[data-r]').forEach(b=>b.onclick=()=>show(rec[+b.dataset.r],false).catch(e=>entry(e.message)));
  }
  // メニューに「ファイルを開く」（マスター版だけ）
  const menu=$('menu'),b=document.createElement('button');b.id='mOpen';b.textContent='ファイルを開く';
  b.onclick=()=>{menu.classList.remove('show');entry('');};
  menu.insertBefore(b,menu.firstChild);
  entry('');
}
