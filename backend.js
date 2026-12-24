// 共有窓口（Apps Script）との通信。URL＋パスワードだけで見る・コメントする（仕様書 60 §12）。
// 窓口はまだ設置していない（本人の許可待ち）ので CFG.url は空。プロトコルは仕様どおりで、設置後に実測する。
const CFG={url:'https://script.google.com/macros/s/AKfycbx-v5qLgw3hhETeohJpfr95sc5Qwz_cOU07yLBzPpXe1UYL49BJcmXeD3jZgNnmGV1LrA/exec'};
export const configured=()=>!!CFG.url;
export const config=url=>{CFG.url=url;};   // 窓口を設置したらここに URL を入れる（今は空）。試験では __v から呼ぶ
async function call(body){
  const r=await fetch(CFG.url,{method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify(body)});
  if(!r.ok)throw new Error('窓口 '+r.status);const j=await r.json();if(j.error)throw new Error(j.error);return j;}
const b64=s=>{const b=atob(s),a=new Uint8Array(b.length);for(let i=0;i<b.length;i++)a[i]=b.charCodeAt(i);return a.buffer;};
// 開く（閲覧記録は窓口が自動で追記: 時刻・名前）。モデルは3MBずつ受け取る（重い書き出し対策）。
export async function open(m,pw,name,onProgress){
  if(!configured())throw new Error('共有の窓口がまだ設置されていません');
  const j=await call({op:'open',m,pw,name});
  const parts=new Array(j.glb_n);let len=0,done=0,next=0;
  // 3MBずつを4本並列で受け取る(1本ずつだと20MBで約100秒かかるため)
  const worker=async()=>{while(next<j.glb_n){const i=next++;const c=new Uint8Array(b64((await call({op:'chunk',m,pw,i})).b64));parts[i]=c;len+=c.length;done++;if(onProgress)onProgress(done,j.glb_n);}};
  await Promise.all(Array.from({length:Math.min(4,j.glb_n)},worker));
  const all=new Uint8Array(len);let o=0;parts.forEach(c=>{all.set(c,o);o+=c.length;});
  return {glb:all.buffer,info:j.info,comments:j.comments||{items:[]},replies:j.replies||{items:[],done:[]},name:j.name};}
export function saveComment(m,pw,item){return call({op:'comment',m,pw,item});}
