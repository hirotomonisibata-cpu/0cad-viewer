// マスター版（本人専用）: ファイル／フォルダを選んで開く。?master=1 の時だけ app.js から読み込まれる。
// 窓口(Apps Script)もパスワードも使わない。手元の model.glb + info.json（+返信・コメント）を読むだけ。
const DB='0cad-master',ST='recent',KEEP=3;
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
    if(save)recentSave({name:r.name,time:Date.now(),glb:r.glb,info:r.info,cm:r.cm,rp:r.rp});
  }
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
      <h2><b>0CAD</b> Viewer <span style="font-size:12px;color:#f4b768;border:1px solid #f4b768;border-radius:999px;padding:1px 8px;margin-left:6px">MASTER</span></h2>
      <div class="gate-sub">手元のファイルを選んで開きます</div>
      ${note?`<div class="gnote" role="alert">${esc(note)}</div>`:''}
      ${canDir?'<button type="button" class="sbtn gbtn" id="mxDir">フォルダを選んで開く</button>':''}
      <button type="button" class="sbtn gbtn" id="mxFile">ファイルを選んで開く</button>
      <div style="font-size:12px;color:#a2b3ca;line-height:1.6">${canDir?'フォルダ: 0CADデータ\\スマホ\\名前 を選びます。<br>':''}ファイル: model.glb と info.json（あれば 返信.json・共有.json）をまとめて選びます。</div>
      ${rec.length?'<div style="color:#f4b768;font-size:13px;margin-top:4px">最近開いたもの</div>'+rec.map((r,i)=>`<button type="button" class="sbtn" data-r="${i}" style="text-align:left">${esc(r.name)}　<span style="color:#a2b3ca;font-size:12px">${new Date(r.time).toLocaleDateString('ja-JP',{month:'numeric',day:'numeric'})}</span></button>`).join(''):''}
    </div>`;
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
