import * as THREE from 'three';
import {OrbitControls} from './lib/OrbitControls.js';
import {GLTFLoader} from './lib/GLTFLoader.js';
import * as Drive from './drive.js';

const $=id=>document.getElementById(id);
const canvas=$('gl');
const renderer=new THREE.WebGLRenderer({canvas,antialias:true,alpha:true});
renderer.setPixelRatio(Math.min(devicePixelRatio,2));
renderer.localClippingEnabled=true;
const scene=new THREE.Scene();
const camera=new THREE.PerspectiveCamera(35,1,1,100000);
camera.up.set(0,0,1);
const controls=new OrbitControls(camera,canvas);
controls.enableDamping=true;controls.dampingFactor=.12;controls.rotateSpeed=.9;
controls.touches={ONE:THREE.TOUCH.ROTATE,TWO:THREE.TOUCH.DOLLY_PAN};
controls.screenSpacePanning=true;
scene.add(new THREE.HemisphereLight(0xdfe8f5,0x202833,1.15));
const dl=new THREE.DirectionalLight(0xffffff,1.6);scene.add(dl);scene.add(dl.target);

const CAP=0xe8a24f, SEL=0x0696d7;
const state={mode:'view',model:null,info:{faces:{}},bodies:[],hidden:[],selected:null,
  sec:{on:false,axis:'Z',pos:0,flip:false,min:0,max:1},comments:[],dim:{kind:'pt',pts:[],faces:[]},name:''};
const clipPlane=new THREE.Plane(new THREE.Vector3(0,0,1),0);
const overlay=new THREE.Group();scene.add(overlay);   // 寸法・コメント印
let bbox=new THREE.Box3(),bsize=100;

function resize(){const w=innerWidth,h=innerHeight;renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();layout();}
addEventListener('resize',resize);

// ---------- モデル読み込み ----------
async function loadModel(glb,info,name){
  if(state.model){scene.remove(state.model);}
  overlay.clear();state.hidden=[];state.selected=null;state.dim={kind:state.dim.kind,pts:[],faces:[]};
  const gltf=await new GLTFLoader().parseAsync(glb,'');
  const root=gltf.scene;state.bodies=[];
  const meshes=[];root.traverse(o=>{if(o.isMesh)meshes.push(o);});
  meshes.forEach(o=>{
    const col=o.material.color?o.material.color.clone():new THREE.Color(0x9aa5b4);
    const g=o.geometry;if(!g.attributes.normal)g.computeVertexNormals();
    o.material=new THREE.MeshStandardMaterial({color:col,roughness:.55,metalness:.15,side:THREE.FrontSide,clippingPlanes:[]});
    o.userData.base=col;
    const back=new THREE.Mesh(g,new THREE.MeshBasicMaterial({color:CAP,side:THREE.BackSide,clippingPlanes:[]}));
    back.raycast=()=>{};o.add(back);o.userData.back=back;
    if(g.attributes.position.count<60000){
      const e=new THREE.LineSegments(new THREE.EdgesGeometry(g,35),new THREE.LineBasicMaterial({color:0x10151c,clippingPlanes:[]}));
      e.raycast=()=>{};o.add(e);o.userData.edge=e;}
    state.bodies.push(o);});
  scene.add(root);state.model=root;state.info=info||{faces:{}};state.name=name||'';
  root.updateMatrixWorld(true);bbox=new THREE.Box3().setFromObject(root);
  bsize=bbox.getSize(new THREE.Vector3()).length()||100;
  camera.near=Math.max(bsize/2000,.05);camera.far=bsize*50;camera.updateProjectionMatrix();
  $('msg').style.display='none';$('title').innerHTML='<b>0 CAD</b>　'+(name||'');
  setSection(false);setMode('view');homeView();updateButtons();
  state.comments=[];rebuildMarkers();
  return root;
}
function fovK(){return Math.tan(THREE.MathUtils.degToRad(camera.fov/2))*Math.min(1,camera.aspect);}
function homeView(){
  const c=bbox.getCenter(new THREE.Vector3());
  const d=bsize*.5/fovK();
  controls.target.copy(c);camera.position.copy(c).add(new THREE.Vector3(1,-1.15,.8).normalize().multiplyScalar(d));
  controls.update();
}
function visibleBox(list){const b=new THREE.Box3();(list||state.bodies).forEach(o=>{if(o.visible)b.union(new THREE.Box3().setFromObject(o));});return b;}
function fitTo(b,animate=true){
  if(b.isEmpty())return;const c=b.getCenter(new THREE.Vector3());const r=Math.max(b.getSize(new THREE.Vector3()).length()/2,bsize*.01);
  const d=r/fovK()*1.3;
  const dir=camera.position.clone().sub(controls.target).normalize();
  tween(c,c.clone().add(dir.multiplyScalar(d)));
}
let tw=null;
function tween(target,pos){const t0=performance.now(),T0=controls.target.clone(),P0=camera.position.clone();
  tw=t=>{const k=Math.min(1,(t-t0)/280),e=1-Math.pow(1-k,3);controls.target.lerpVectors(T0,target,e);camera.position.lerpVectors(P0,pos,e);if(k>=1)tw=null;};}

// ---------- 選択 / 非表示 ----------
function setSelected(o){
  if(state.selected&&state.selected.material.emissive)state.selected.material.emissive.setHex(0);
  state.selected=o;
  if(o)o.material.emissive.setHex(0x0a4f73);
  updateButtons();
}
function updateButtons(){
  $('tFitL').textContent=state.selected?'選択へ':'全体表示';
  $('tHide').classList.toggle('on',state.mode==='hide');
  $('tSec').classList.toggle('on',state.sec.on);
  $('tDim').classList.toggle('on',state.mode==='dim');
  $('tCom').classList.toggle('on',state.mode==='comment');
  ['tFit','tHide','tSec','tDim','tCom'].forEach(i=>$(i).disabled=!state.model);
}
function hideBody(o){o.visible=false;state.hidden.push(o);if(state.selected===o)setSelected(null);showPanel();}
function showAll(){state.hidden.forEach(o=>o.visible=true);state.hidden=[];showPanel();}
function undoHide(){const o=state.hidden.pop();if(o)o.visible=true;showPanel();}

// ---------- 断面 ----------
const AX={X:new THREE.Vector3(1,0,0),Y:new THREE.Vector3(0,1,0),Z:new THREE.Vector3(0,0,1)};
function setSection(on,axis){
  const s=state.sec;s.on=on;if(axis)s.axis=axis;
  const a=s.axis.toLowerCase();s.min=bbox.min[a];s.max=bbox.max[a];
  if(on&&(s.pos<s.min||s.pos>s.max||axis))s.pos=(s.min+s.max)/2;
  applySection();updateButtons();
}
function applySection(){
  const s=state.sec;const n=AX[s.axis].clone().multiplyScalar(s.flip?-1:1);
  clipPlane.normal.copy(n);clipPlane.constant=-n.dot(AX[s.axis].clone().multiplyScalar(s.pos));
  state.bodies.forEach(o=>{const cp=s.on?[clipPlane]:[];
    o.material.clippingPlanes=cp;o.userData.back.material.clippingPlanes=cp;if(o.userData.edge)o.userData.edge.material.clippingPlanes=cp;
    o.userData.back.visible=s.on;});
}
function clipped(p){return state.sec.on&&clipPlane.distanceToPoint(p)<0;}

// ---------- ピック ----------
const ray=new THREE.Raycaster();const ndc=new THREE.Vector2();
function pick(x,y){
  ndc.set(x/innerWidth*2-1,-(y/innerHeight)*2+1);ray.setFromCamera(ndc,camera);
  const hits=ray.intersectObjects(state.bodies.filter(o=>o.visible),false);
  for(const h of hits){if(!clipped(h.point))return h;}return null;
}
function faceInfo(h){const a=h.object.geometry.attributes._faceid;if(!a)return null;const id=a.getX(h.face.a);return {id,f:state.info.faces[id]};}
function snapVertex(h,x,y){
  const g=h.object.geometry,pos=g.attributes.position;let best=null,bd=26;
  for(const i of [h.face.a,h.face.b,h.face.c]){const v=new THREE.Vector3().fromBufferAttribute(pos,i).applyMatrix4(h.object.matrixWorld);
    const p=v.clone().project(camera);const sx=(p.x+1)/2*innerWidth,sy=(1-p.y)/2*innerHeight;const d=Math.hypot(sx-x,sy-y);
    if(d<bd&&!clipped(v)){bd=d;best=v;}}
  return best;
}

// ---------- 印（寸法・コメント） ----------
function mkMarker(color,r=1){const m=new THREE.Mesh(new THREE.SphereGeometry(1,16,12),new THREE.MeshBasicMaterial({color,depthTest:false}));m.renderOrder=10;m.userData.r=r;return m;}
function mkLine(a,b,color=0x38b6ff){const l=new THREE.Line(new THREE.BufferGeometry().setFromPoints([a,b]),new THREE.LineBasicMaterial({color,depthTest:false}));l.renderOrder=9;return l;}
const markers=new THREE.Group();scene.add(markers);
function rebuildMarkers(){
  markers.clear();
  state.comments.forEach((c,i)=>{const m=mkMarker(0xe8a24f,1.5);m.position.fromArray(c.pos);m.userData.cid=c.id;m.userData.n=i+1;markers.add(m);
    const sp=numSprite(i+1);sp.position.copy(m.position);sp.userData.follow=m;markers.add(sp);});
}
function numSprite(n){const c=document.createElement('canvas');c.width=c.height=64;const g=c.getContext('2d');
  g.fillStyle='#e8a24f';g.beginPath();g.arc(32,32,28,0,7);g.fill();g.strokeStyle='#fff';g.lineWidth=4;g.stroke();
  g.fillStyle='#14181e';g.font='bold 34px sans-serif';g.textAlign='center';g.textBaseline='middle';g.fillText(String(n),32,34);
  const s=new THREE.Sprite(new THREE.SpriteMaterial({map:new THREE.CanvasTexture(c),depthTest:false}));s.renderOrder=11;s.userData.sprite=1;return s;}
function pxScale(obj,px){const d=camera.position.distanceTo(obj.position);return d*2*Math.tan(THREE.MathUtils.degToRad(camera.fov/2))*px/innerHeight;}

// ---------- 寸法 ----------
function dimReset(){state.dim.pts=[];state.dim.faces=[];overlay.clear();showResult(null);}
function addDimPoint(p,color=0x0696d7){const m=mkMarker(color);m.position.copy(p);overlay.add(m);return m;}
function onDimTap(h,x,y){
  const k=state.dim.kind,D=state.dim;
  if(!h){return;}
  const fi=faceInfo(h);
  if(k==='pt'){
    if(D.pts.length>=2)dimReset();
    const p=snapVertex(h,x,y)||h.point.clone();D.pts.push(p);addDimPoint(p);
    if(D.pts.length===2){const [a,b]=D.pts;overlay.add(mkLine(a,b));const d=b.clone().sub(a);
      showResult(`距離  ${d.length().toFixed(2)} mm`,`X ${Math.abs(d.x).toFixed(2)}　Y ${Math.abs(d.y).toFixed(2)}　Z ${Math.abs(d.z).toFixed(2)}`);}
    else showResult('点を選びました','もう1点をタップ');
  }else if(k==='hole'){
    overlay.clear();const f=fi&&fi.f;
    if(!f||f.t!=='cyl'){showResult('穴ではありません','円筒の面（穴・軸）をタップ');return;}
    const c=new THREE.Vector3().fromArray(f.o),ax=new THREE.Vector3().fromArray(f.a).normalize();
    const p=c.clone().add(ax.clone().multiplyScalar(h.point.clone().sub(c).dot(ax)));addDimPoint(p,0xe8a24f);
    const e1=p.clone().add(ax.clone().multiplyScalar(f.len?f.len/2:bsize*.05)),e2=p.clone().sub(ax.clone().multiplyScalar(f.len?f.len/2:bsize*.05));overlay.add(mkLine(e1,e2,0xe8a24f));
    showResult(`φ ${(f.r*2).toFixed(2)} mm`,(f.hole?'穴':'軸')+(f.len?`　長さ ${f.len.toFixed(2)} mm`:''));
  }else{ // face
    if(!fi||!fi.f||fi.f.t!=='pln'){showResult('平らな面をタップしてください','');return;}
    if(D.faces.length>=2){dimReset();}
    D.faces.push({f:fi.f,p:h.point.clone()});addDimPoint(h.point.clone());
    if(D.faces.length===1){showResult('1つ目の面を選びました','もう1つの面をタップ');return;}
    const [A,B]=D.faces;const n1=new THREE.Vector3().fromArray(A.f.n).normalize(),n2=new THREE.Vector3().fromArray(B.f.n).normalize();
    const dot=n1.dot(n2);
    if(Math.abs(Math.abs(dot)-1)<1e-4){const gap=Math.abs(B.p.clone().sub(A.p).dot(n1));
      const q=A.p.clone().add(n1.clone().multiplyScalar(B.p.clone().sub(A.p).dot(n1)));addDimPoint(q);overlay.add(mkLine(A.p,q));
      showResult(`面間  ${gap.toFixed(2)} mm`,'平行な2面の距離');}
    else{const ang=THREE.MathUtils.radToDeg(Math.acos(Math.min(1,Math.abs(dot))));showResult(`角度  ${ang.toFixed(2)}°`,'平行でない2面');}
  }
}
function showResult(a,b){const r=$('result');if(a==null){r.classList.remove('show');return;}
  r.innerHTML=`<div class="big">${a}</div>${b?`<div class="sm">${b}</div>`:''}`;r.classList.add('show');layout();}

// ---------- コメント ----------
let editing=null,saveT=null;
function openComment(c,isNew){editing=c;$('sheet').classList.add('show');$('shText').value=c.text||'';
  $('shMeta').textContent=`コメント ${state.comments.indexOf(c)+1}　${new Date(c.updated_at).toLocaleString('ja-JP')}　（入力すると自動保存）`;
  if(isNew)setTimeout(()=>$('shText').focus(),50);layout();}
function closeComment(){if(editing&&!editing.text.trim()){state.comments=state.comments.filter(c=>c!==editing);rebuildMarkers();persistNow();}
  editing=null;$('sheet').classList.remove('show');layout();}
$('shText').addEventListener('input',()=>{if(!editing)return;editing.text=$('shText').value;editing.updated_at=new Date().toISOString();
  clearTimeout(saveT);saveT=setTimeout(persistNow,700);});
$('shClose').onclick=closeComment;
$('shDel').onclick=()=>{if(!editing)return;state.comments=state.comments.filter(c=>c!==editing);editing=null;$('sheet').classList.remove('show');rebuildMarkers();persistNow();layout();};
function onCommentTap(h,x,y){
  // 既存の印を先に判定
  ndc.set(x/innerWidth*2-1,-(y/innerHeight)*2+1);
  let hit=null,bd=30;markers.children.forEach(m=>{if(m.userData.cid==null)return;const p=m.position.clone().project(camera);
    const d=Math.hypot((p.x+1)/2*innerWidth-x,(1-p.y)/2*innerHeight-y);if(d<bd){bd=d;hit=m;}});
  if(hit){const c=state.comments.find(c=>c.id===hit.userData.cid);if(c)openComment(c,false);return;}
  if(!h)return;
  const now=new Date().toISOString();const c={id:'c'+Date.now().toString(36)+Math.random().toString(36).slice(2,5),pos:h.point.toArray().map(v=>+v.toFixed(3)),text:'',created_at:now,updated_at:now};
  state.comments.push(c);rebuildMarkers();openComment(c,true);
}
function persistNow(){const doc={format_version:1,model:state.name,items:state.comments};
  try{localStorage.setItem('0cad-comments:'+state.name,JSON.stringify(doc));}catch(e){}
  Drive.saveComments(doc).then(r=>setStatus(r==='ok'?'保存済み':r==='local'?'端末に保存':'' )).catch(()=>setStatus('Drive保存に失敗'));}
function setStatus(t){$('status').textContent=t;if(t)setTimeout(()=>{if($('status').textContent===t)$('status').textContent='';},3000);}

// ---------- パネル / モード ----------
function setMode(m){
  if(state.mode==='comment'&&m!=='comment')closeComment();
  if(state.mode==='dim'&&m!=='dim')dimReset();
  state.mode=m;showPanel();updateButtons();
}
function showPanel(){
  const p=$('panel');let h='';const m=state.mode;
  $('hint').textContent='';
  if(m==='hide'){
    h=`<div class="row"><div style="flex:1">タップしたボディを非表示にします（${state.hidden.length}件）</div></div>
    <div class="row"><button class="seg" id="pUndo" ${state.hidden.length?'':'disabled'}>1つ戻す</button><button class="seg" id="pAll" ${state.hidden.length?'':'disabled'}>すべて表示</button></div>`;
  }else if(m==='dim'){
    const k=state.dim.kind;h=`<div class="row"><button class="seg ${k==='pt'?'on':''}" data-k="pt">点と点</button><button class="seg ${k==='hole'?'on':''}" data-k="hole">穴の径</button><button class="seg ${k==='face'?'on':''}" data-k="face">面と面</button></div>`;
  }else if(m==='comment'){h=`<div>測りたい所ではなく、コメントを付けたい所をタップ。印をタップで読み返し・編集</div>`;}
  if(state.sec.on){const s=state.sec;
    h+=`<div class="row" style="${h?'margin-top:8px;border-top:1px solid var(--line);padding-top:8px':''}"><button class="seg ${s.axis==='X'?'on':''}" data-ax="X">YZ</button><button class="seg ${s.axis==='Y'?'on':''}" data-ax="Y">XZ</button><button class="seg ${s.axis==='Z'?'on':''}" data-ax="Z">XY</button><button class="seg" id="pFlip" style="flex:0 0 76px">反転</button></div>
    <div class="row"><input type="range" id="pSl" min="${s.min}" max="${s.max}" step="${((s.max-s.min)/500)||1}" value="${s.pos}"><span id="pVal" style="min-width:84px;text-align:right">${s.pos.toFixed(1)} mm</span></div>`;
  }
  p.innerHTML=h;p.classList.toggle('show',!!h);
  $('pUndo')&&($('pUndo').onclick=undoHide);$('pAll')&&($('pAll').onclick=showAll);
  p.querySelectorAll('[data-k]').forEach(b=>b.onclick=()=>{state.dim.kind=b.dataset.k;dimReset();showPanel();});
  p.querySelectorAll('[data-ax]').forEach(b=>b.onclick=()=>{state.sec.flip=false;setSection(true,b.dataset.ax);showPanel();});
  $('pFlip')&&($('pFlip').onclick=()=>{state.sec.flip=!state.sec.flip;applySection();});
  const sl=$('pSl');if(sl)sl.oninput=()=>{state.sec.pos=+sl.value;$('pVal').textContent=state.sec.pos.toFixed(1)+' mm';applySection();};
  layout();
}
function layout(){
  const bh=$('bottom').offsetHeight;let y=bh+8;
  const sh=$('sheet').classList.contains('show')?$('sheet').offsetHeight:0;
  if(sh){$('panel').style.display='none';$('result').style.display='none';return;}
  $('panel').style.display='';$('result').style.display='';
  const pn=$('panel');if(pn.classList.contains('show')){pn.style.bottom=y+'px';y+=pn.offsetHeight+8;}
  const r=$('result');if(r.classList.contains('show'))r.style.bottom=y+'px';
}
$('tFit').onclick=()=>{if(state.selected){fitTo(new THREE.Box3().setFromObject(state.selected));}else fitTo(visibleBox());};
$('tHide').onclick=()=>setMode(state.mode==='hide'?'view':'hide');
$('tSec').onclick=()=>{setSection(!state.sec.on);showPanel();};
$('tDim').onclick=()=>setMode(state.mode==='dim'?'view':'dim');
$('tCom').onclick=()=>setMode(state.mode==='comment'?'view':'comment');

// ---------- タップ判定 ----------
let down=null;
canvas.addEventListener('pointerdown',e=>{down={x:e.clientX,y:e.clientY,t:performance.now(),n:(down&&down.n||0)};});
let lastTap=0,activePtrs=new Set();
canvas.addEventListener('pointerdown',e=>activePtrs.add(e.pointerId));
canvas.addEventListener('pointercancel',e=>activePtrs.delete(e.pointerId));
canvas.addEventListener('pointerup',e=>{
  const multi=activePtrs.size>1;activePtrs.delete(e.pointerId);
  if(!down||multi)return;const moved=Math.hypot(e.clientX-down.x,e.clientY-down.y),dt=performance.now()-down.t;down=null;
  if(moved>10||dt>600||!state.model)return;
  const now=performance.now(),dbl=now-lastTap<320;lastTap=now;
  const h=pick(e.clientX,e.clientY);
  if(state.mode==='view'){
    if(dbl&&!h){setSelected(null);fitTo(visibleBox());return;}
    setSelected(h?h.object:null);
  }else if(state.mode==='hide'){if(h)hideBody(h.object);}
  else if(state.mode==='dim')onDimTap(h,e.clientX,e.clientY);
  else if(state.mode==='comment')onCommentTap(h,e.clientX,e.clientY);
});

// ---------- ビューキューブ ----------
const cvs=$('cube'),cr=new THREE.WebGLRenderer({canvas:cvs,antialias:true,alpha:true});cr.setPixelRatio(1);cr.setSize(192,192,false);
const cs=new THREE.Scene(),cc=new THREE.PerspectiveCamera(30,1,.1,20);cc.up.set(0,0,1);
function faceTex(t,col){const c=document.createElement('canvas');c.width=c.height=128;const g=c.getContext('2d');g.fillStyle='#262d38';g.fillRect(0,0,128,128);
  g.strokeStyle='#3d4757';g.lineWidth=6;g.strokeRect(3,3,122,122);g.fillStyle=col||'#cfe4fa';g.font='bold 54px "Yu Gothic UI",sans-serif';g.textAlign='center';g.textBaseline='middle';g.fillText(t,64,68);
  const tx=new THREE.CanvasTexture(c);tx.colorSpace=THREE.SRGBColorSpace;return new THREE.MeshBasicMaterial({map:tx});}
// 面の順: +X 右, -X 左, +Y 後, -Y 前, +Z 上, -Z 下
const cube=new THREE.Mesh(new THREE.BoxGeometry(1.4,1.4,1.4),[faceTex('右'),faceTex('左'),faceTex('後'),faceTex('前'),faceTex('上'),faceTex('下')]);
cs.add(cube);
const axl=[[1,0,0,0xe2483d],[0,1,0,0x57b24a],[0,0,1,0x3f82e6]].map(([x,y,z,c])=>{const l=mkLine(new THREE.Vector3(-.7,-.7,-.7),new THREE.Vector3(x?.95:-.7,y?.95:-.7,z?.95:-.7),c);l.material.linewidth=2;l.material.depthTest=true;cs.add(l);return l;});
function drawCube(){const d=camera.position.clone().sub(controls.target).normalize();cc.position.copy(d.multiplyScalar(4.6));cc.lookAt(0,0,0);cr.render(cs,cc);}
const NORM=[[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
cvs.addEventListener('pointerup',e=>{
  const r=cvs.getBoundingClientRect();ndc.set((e.clientX-r.left)/r.width*2-1,-((e.clientY-r.top)/r.height)*2+1);
  const rc=new THREE.Raycaster();rc.setFromCamera(ndc,cc);const h=rc.intersectObject(cube)[0];if(!h)return;
  const n=new THREE.Vector3().fromArray(NORM[Math.floor(h.faceIndex/2)]);if(Math.abs(n.z)>.5)n.y-=n.z*1e-3;
  const dist=camera.position.distanceTo(controls.target);tween(controls.target.clone(),controls.target.clone().add(n.normalize().multiplyScalar(dist)));
});

// ---------- ループ ----------
function frame(t){
  requestAnimationFrame(frame);if(tw)tw(t);controls.update();
  dl.position.copy(camera.position).add(new THREE.Vector3(.3,.2,.5).multiplyScalar(bsize));dl.target.position.copy(controls.target);
  overlay.children.forEach(o=>{if(o.userData.r!==undefined)o.scale.setScalar(pxScale(o,7));});
  markers.children.forEach(o=>{if(o.userData.r!==undefined)o.scale.setScalar(pxScale(o,0.01));if(o.userData.sprite)o.scale.setScalar(pxScale(o,30));});
  renderer.render(scene,camera);drawCube();window.__frames=(window.__frames||0)+1;
}
resize();requestAnimationFrame(frame);

// ---------- メニュー / ファイル ----------
$('btnMenu').onclick=e=>{e.stopPropagation();$('menu').classList.toggle('show');};
addEventListener('pointerdown',e=>{if(!$('menu').contains(e.target)&&e.target!==$('btnMenu'))$('menu').classList.remove('show');});
$('mDemo').onclick=async()=>{$('menu').classList.remove('show');await openFromUrl('./demo/');};
$('mLogin').onclick=async()=>{$('menu').classList.remove('show');try{await Drive.login();setStatus('ログインしました');}catch(e){setStatus('ログイン失敗');}};
$('btnSync').onclick=async()=>{setStatus('更新中…');if(await Drive.trySilent())openLatest();else{setStatus('');setStatus('ログインできませんでした');}};
$('mOpen').onclick=async()=>{$('menu').classList.remove('show');
  try{const list=await Drive.listModels();const box=$('fileBox');
    box.innerHTML=list.length?'':'<div class="it">スマホ書き出しのフォルダがありません</div>';
    list.forEach(m=>{const d=document.createElement('div');d.className='it';d.textContent=m.name;d.onclick=async()=>{$('files').classList.remove('show');await openDrive(m);};box.appendChild(d);});
    $('files').classList.add('show');}catch(e){setStatus('開けませんでした: '+(e.message||e));}};
$('files').onclick=e=>{if(e.target===$('files'))$('files').classList.remove('show');};
async function openFromUrl(base){
  const [g,i]=await Promise.all([fetch(base+'model.glb').then(r=>r.arrayBuffer()),fetch(base+'info.json').then(r=>r.json())]);
  await loadModel(g,i,i.name||'サンプル');loadLocalComments();
}
async function openDrive(m){
  setStatus('読み込み中…');const {glb,info,comments}=await Drive.openModel(m);
  await loadModel(glb,info,m.name);
  cacheSave(glb,info,m.name);
  mergeComments(comments);
  $('btnSync').style.display='none';
  setStatus('');
}
function mergeComments(remote){
  let local=null;try{local=JSON.parse(localStorage.getItem('0cad-comments:'+state.name)||'null');}catch(e){}
  const map=new Map();let changed=false;
  ((remote&&remote.items)||[]).forEach(c=>map.set(c.id,c));
  ((local&&local.items)||[]).forEach(c=>{const o=map.get(c.id);if(!o||o.updated_at<c.updated_at){map.set(c.id,c);changed=true;}});
  state.comments=[...map.values()].sort((x,y)=>x.created_at<y.created_at?-1:1);rebuildMarkers();
  if(changed)persistNow();
}
// 前回のモデルを端末に控える（ログインなしですぐ表示するため）
async function cacheSave(glb,info,name){try{const c=await caches.open('0cad-last');
  await c.put('/glb',new Response(glb));await c.put('/info',new Response(JSON.stringify(info)));await c.put('/name',new Response(name));}catch(e){}}
async function cacheLoad(){try{const c=await caches.open('0cad-last');const g=await c.match('/glb');if(!g)return null;
  return {glb:await g.arrayBuffer(),info:await (await c.match('/info')).json(),name:await (await c.match('/name')).text()};}catch(e){return null;}}
async function startOffline(){
  const c=await cacheLoad();
  if(!c){showLatestButton('');return;}
  await loadModel(c.glb,c.info,c.name);loadLocalComments();
  $('title').innerHTML='<b>0 CAD</b>　'+c.name+' <span style="color:var(--sub);font-size:12px">（前回）</span>';
  $('btnSync').style.display='';
  // ログイン済みの端末なら、最初の1タップだけで裏で最新に更新する（選択や回転の邪魔はしない）
  if(Drive.hasHint()){const once=async()=>{removeEventListener('pointerup',once,true);if(await Drive.trySilent())openLatest();};addEventListener('pointerup',once,true);}
}
function loadLocalComments(){try{const d=JSON.parse(localStorage.getItem('0cad-comments:'+state.name)||'null');if(d&&d.items){state.comments=d.items;rebuildMarkers();}}catch(e){}}
async function openLatest(){
  try{setStatus('読み込み中…');const m=await Drive.latestModel();
    if(!m){setStatus('');$('msg').style.display='';$('msg').innerHTML='まだ書き出されたものがありません<br>0 CADの「スマホへ」か「見せて」で書き出してください';return;}
    await openDrive(m);}
  catch(e){setStatus('');showLatestButton(e.message&&e.message!=='popup_closed'?'開けませんでした: '+e.message:'');}
}
function showLatestButton(note){const m=$('msg');m.style.display='';m.style.pointerEvents='auto';
  m.innerHTML=(note?`<div style="margin-bottom:14px">${note}</div>`:'')+'<button class="sbtn" id="bLatest" style="min-height:64px;font-size:18px;padding:0 28px;background:var(--acc);border-color:var(--accl);color:#fff;font-weight:bold">最後に見せたものを開く</button><div style="margin-top:14px;font-size:13px">初回はGoogleログインが出ます</div>';
  $('bLatest').onclick=()=>{m.style.display='none';openLatest();};}
if(location.search.includes('demo'))openFromUrl('./demo/');
else if(Drive.hasToken())openLatest();
else startOffline();
if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});
window.__v={state,THREE,camera,controls,pick,loadModel,setMode,setSection,applySection,onDimTap,tween};
