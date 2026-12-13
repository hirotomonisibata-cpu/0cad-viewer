// Google Drive 連携: ログイン(Googleアカウント) → 共有フォルダ「スマホ」の読み書き
const CLIENT_ID='212607735774-r4h54i9jalqgmm32k41706bvrpdo93p3.apps.googleusercontent.com';
const SCOPE='https://www.googleapis.com/auth/drive';
const ROOT_NAME='スマホ', COMMENT_NAME='コメント.json';
let token=null,tokenExp=0,tc=null,cur=null;   // cur = {folderId, commentId}

try{const t=JSON.parse(sessionStorage.getItem('0cad-tok')||'null');if(t&&t.exp>Date.now()+60000){token=t.tok;tokenExp=t.exp;}}catch(e){}

function loadGis(){return new Promise((res,rej)=>{if(window.google&&google.accounts)return res();
  const s=document.createElement('script');s.src='https://accounts.google.com/gsi/client';s.onload=res;s.onerror=()=>rej(new Error('Googleに接続できません'));document.head.appendChild(s);});}
const HINT_KEY='0cad-hint';
export function hasHint(){try{return !!localStorage.getItem(HINT_KEY);}catch(e){return false;}}
let refreshT=null;
export async function login(){
  await loadGis();
  const hint=hasHint()?localStorage.getItem(HINT_KEY):'';
  return new Promise((res,rej)=>{
    tc=google.accounts.oauth2.initTokenClient({client_id:CLIENT_ID,scope:SCOPE,
      callback:r=>{
        if(r.error)return rej(new Error(r.error));
        token=r.access_token;tokenExp=Date.now()+(r.expires_in-60)*1000;
        sessionStorage.setItem('0cad-tok',JSON.stringify({tok:token,exp:tokenExp}));
        clearTimeout(refreshT);refreshT=setTimeout(()=>{trySilent();},Math.max(60000,(r.expires_in-300)*1000));
        if(!hint)learnHint();
        res();},
      error_callback:e=>rej(new Error(e&&e.type||'popup'))});
    const o={prompt:''};if(hint)o.login_hint=hint;
    tc.requestAccessToken(o);});
}
// 画面操作の中から呼ぶ。同意済みなら Google の画面はほぼ出ず自動で閉じる。失敗しても例外にしない
export async function trySilent(){try{await login();return true;}catch(e){return false;}}
async function learnHint(){try{const r=await api('/drive/v3/about?fields=user(emailAddress)');const u=(await r.json()).user;
  if(u&&u.emailAddress)localStorage.setItem(HINT_KEY,u.emailAddress);}catch(e){}}
async function ensure(){if(!token||Date.now()>tokenExp)await login();}
async function api(path,opt={}){
  await ensure();
  const r=await fetch('https://www.googleapis.com'+path,{...opt,headers:{Authorization:'Bearer '+token,...(opt.headers||{})}});
  if(r.status===401){token=null;await ensure();return api(path,opt);}
  if(!r.ok)throw new Error('Drive '+r.status);return r;
}
const q=s=>encodeURIComponent(s);
async function list(query){const r=await api(`/drive/v3/files?q=${q(query)}&fields=files(id,name,modifiedTime)&pageSize=200&supportsAllDrives=true&includeItemsFromAllDrives=true&orderBy=modifiedTime desc`);return (await r.json()).files;}
export async function listModels(){
  const roots=await list(`name='${ROOT_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
  const out=[];for(const r of roots){out.push(...await list(`'${r.id}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`));}
  return out;
}
export function hasToken(){return !!token&&Date.now()<tokenExp;}
export async function latestModel(){
  const roots=await list(`name='${ROOT_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
  let best=null;
  for(const r of roots){const f=(await list(`'${r.id}' in parents and name='最新.json' and trashed=false`))[0];
    if(f&&(!best||f.modifiedTime>best.f.modifiedTime))best={r,f};}
  if(!best)return null;
  const j=await api(`/drive/v3/files/${best.f.id}?alt=media&supportsAllDrives=true`).then(r=>r.json());
  const m=(await list(`'${best.r.id}' in parents and name='${String(j.name).replace(/'/g,"\\'")}' and mimeType='application/vnd.google-apps.folder' and trashed=false`))[0];
  return m||null;
}
export async function openModel(m){
  const files=await list(`'${m.id}' in parents and trashed=false`);
  const by=n=>files.find(f=>f.name===n);
  const g=by('model.glb'),i=by('info.json');if(!g||!i)throw new Error('model.glb / info.json がありません');
  const get=async f=>api(`/drive/v3/files/${f.id}?alt=media&supportsAllDrives=true`);
  const [glb,info]=await Promise.all([get(g).then(r=>r.arrayBuffer()),get(i).then(r=>r.json())]);
  const c=by(COMMENT_NAME);let comments=null;if(c)comments=await get(c).then(r=>r.json()).catch(()=>null);
  cur={folderId:m.id,commentId:c?c.id:null};return {glb,info,comments};
}
let pending=null,busy=false;
export async function saveComments(doc){
  if(!cur||!token&&!sessionStorage.getItem('0cad-tok'))return 'local';
  pending=doc;if(busy)return 'ok';busy=true;
  try{while(pending){const d=pending;pending=null;
    const body=JSON.stringify(d,null,1);
    if(cur.commentId){await api(`/upload/drive/v3/files/${cur.commentId}?uploadType=media&supportsAllDrives=true`,{method:'PATCH',headers:{'Content-Type':'application/json'},body});}
    else{const b='b'+Date.now();const meta=JSON.stringify({name:COMMENT_NAME,parents:[cur.folderId],mimeType:'application/json'});
      const r=await api(`/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id`,{method:'POST',headers:{'Content-Type':'multipart/related; boundary='+b},
        body:`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${b}\r\nContent-Type: application/json\r\n\r\n${body}\r\n--${b}--`});
      cur.commentId=(await r.json()).id;}
  }}finally{busy=false;}
  return 'ok';
}
