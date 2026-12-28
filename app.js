import * as THREE from 'three';
import {FreeControls} from './free_controls.js';
import {GLTFLoader} from './lib/GLTFLoader.js';
import * as Api from './backend.js';

const $=id=>document.getElementById(id);
const safeGetStorage=k=>{try{return localStorage.getItem(k)||'';}catch{return '';}};
const safeSetStorage=(k,v)=>{try{localStorage.setItem(k,v);}catch{}};
function disposeObject(root){
  if(!root)return;
  const geos=new Set(),mats=new Set(),texs=new Set();
  root.traverse(o=>{
    if(o.geometry)geos.add(o.geometry);
    if(o.material){
      const arr=Array.isArray(o.material)?o.material:[o.material];
      arr.forEach(m=>{if(!m)return;mats.add(m);if(m.map)texs.add(m.map);});
    }
  });
  texs.forEach(t=>t.dispose&&t.dispose());
  mats.forEach(m=>m.dispose&&m.dispose());
  geos.forEach(g=>g.dispose&&g.dispose());
}

const canvas=$('gl');
const renderer=new THREE.WebGLRenderer({canvas,antialias:true,alpha:true});
renderer.setPixelRatio(Math.min(devicePixelRatio,2));
renderer.localClippingEnabled=true;
renderer.toneMapping=THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure=1.05;
renderer.outputColorSpace=THREE.SRGBColorSpace;

const scene=new THREE.Scene();
const camera=new THREE.PerspectiveCamera(35,1,1,100000);
camera.up.set(0,0,1);
const controls=new FreeControls(camera,canvas);

// 軽量プロシージャル環境マップ（スタジオ照明ボックス）
function buildStudioEnv(){
  const pmrem=new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envScene=new THREE.Scene();
  envScene.background=new THREE.Color(0x16202e);
  const addPanel=(w,h,pos,rot,col)=>{
    const m=new THREE.Mesh(new THREE.PlaneGeometry(w,h),new THREE.MeshBasicMaterial({color:col,side:THREE.DoubleSide}));
    m.position.set(...pos);m.rotation.set(...rot);envScene.add(m);
  };
  addPanel(14,14,[0,0,8],[0,0,0],0xeef5ff);
  addPanel(10,8,[9,2,3],[0,-Math.PI/2,0],0xbcd6f2);
  addPanel(10,8,[-9,-2,1],[0,Math.PI/2,0],0x6b8cae);
  addPanel(10,6,[0,-9,3],[-Math.PI/2,0,0],0x9ab4d0);
  addPanel(16,16,[0,0,-8],[0,0,0],0x111824);
  const rt=pmrem.fromScene(envScene,0.04);
  scene.environment=rt.texture;
  disposeObject(envScene);
  pmrem.dispose();
}
buildStudioEnv();

// カメラ基準の3点ライティング＋半球光
scene.add(new THREE.HemisphereLight(0xdce8f8,0x1c2533,0.65));
const keyLight=new THREE.DirectionalLight(0xf8fbff,1.6);scene.add(keyLight);scene.add(keyLight.target);
const fillLight=new THREE.DirectionalLight(0x9ec5eb,0.55);scene.add(fillLight);scene.add(fillLight.target);
const rimLight=new THREE.DirectionalLight(0xd0e8ff,0.7);scene.add(rimLight);scene.add(rimLight.target);
const _right=new THREE.Vector3(),_up=new THREE.Vector3(),_fwd=new THREE.Vector3(),_dir=new THREE.Vector3();
function updateLights(){
  camera.updateMatrixWorld();
  _right.setFromMatrixColumn(camera.matrixWorld,0);
  _up.setFromMatrixColumn(camera.matrixWorld,1);
  _fwd.setFromMatrixColumn(camera.matrixWorld,2);
  const dist=Math.max(bsize*2,100);
  const t=controls.target;
  _dir.set(0,0,0).addScaledVector(_right,0.7).addScaledVector(_up,0.8).addScaledVector(_fwd,0.6).normalize();
  keyLight.position.copy(t).addScaledVector(_dir,dist);keyLight.target.position.copy(t);
  _dir.set(0,0,0).addScaledVector(_right,-0.9).addScaledVector(_up,-0.3).addScaledVector(_fwd,0.4).normalize();
  fillLight.position.copy(t).addScaledVector(_dir,dist);fillLight.target.position.copy(t);
  _dir.set(0,0,0).addScaledVector(_right,-0.4).addScaledVector(_up,0.9).addScaledVector(_fwd,-0.8).normalize();
  rimLight.position.copy(t).addScaledVector(_dir,dist);rimLight.target.position.copy(t);
}

const CAP=0xe8a24f;
const state={mode:'view',model:null,partMap:new Map(),info:{faces:{}},bodies:[],hidden:[],selected:null,
  sec:{on:false,axis:'Z',pos:NaN,flip:false,min:0,max:1},comments:[],dim:{kind:'pt',pts:[],faces:[]},name:'',sourceKey:'',
  t:0,dur:0,playing:false,speed:1,timebar:false,mixer:null,action:null,replies:{items:[],done:[]},me:{name:safeGetStorage('0cad-name')},focus:null,gate:null};
const clipPlane=new THREE.Plane(new THREE.Vector3(0,0,1),0);
const overlay=new THREE.Group();scene.add(overlay);   // 寸法印
let floorGrid=null;
let bbox=new THREE.Box3(),bsize=100;
let loadSeq=0;

function resize(){const w=innerWidth,h=innerHeight;renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();layout();}
addEventListener('resize',resize);

function rebuildGrid(){
  if(floorGrid){
    scene.remove(floorGrid);
    disposeObject(floorGrid);
    floorGrid=null;
  }
  const c=bbox.getCenter(new THREE.Vector3());
  const size=bsize*2.4;
  const g=new THREE.GridHelper(size,22,0x64748b,0x64748b);
  g.rotation.x=Math.PI/2;
  g.position.set(c.x,c.y,bbox.min.z-bsize*0.002);
  g.material.transparent=true;
  g.material.opacity=0.14;
  g.material.depthWrite=false;
  g.raycast=()=>{};
  scene.add(g);
  floorGrid=g;
}

// ---------- モデル読み込み ----------
async function loadModel(glb,info,name,sourceKey){
  const seq=++loadSeq;
  const gltf=await new GLTFLoader().parseAsync(glb,'');
  if(seq!==loadSeq){disposeObject(gltf.scene);return null;}
  closeComment();
  closeList();
  if(state.model){scene.remove(state.model);disposeObject(state.model);state.model=null;}
  state.mixer=null;state.action=null;state.dur=0;state.t=0;state.playing=false;state.timebar=false;state.focus=null;$('callout').classList.remove('show');
  dimReset();
  state.hidden=[];state.selected=null;state.sec.pos=NaN;
  const root=gltf.scene;state.bodies=[];state.partMap=new Map();
  const meshes=[];root.traverse(o=>{if(o.name)state.partMap.set(o.name,o);if(o.isMesh)meshes.push(o);});
  meshes.forEach(o=>{
    const oldMat=o.material;
    const col=oldMat&&oldMat.color?oldMat.color.clone():new THREE.Color(0x9aa5b4);
    if(oldMat&&oldMat.dispose)oldMat.dispose();
    const g=o.geometry;if(!g.attributes.normal)g.computeVertexNormals();
    o.material=new THREE.MeshStandardMaterial({
      color:col,roughness:.42,metalness:.28,envMapIntensity:.65,
      side:THREE.FrontSide,clippingPlanes:[],
      polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:1
    });
    o.userData.base=col;
    const back=new THREE.Mesh(g,new THREE.MeshBasicMaterial({color:CAP,side:THREE.BackSide,clippingPlanes:[]}));
    back.raycast=()=>{};o.add(back);o.userData.back=back;
    if(g.attributes.position.count<60000){
      const e=new THREE.LineSegments(
        new THREE.EdgesGeometry(g,28),
        new THREE.LineBasicMaterial({color:0x0b1017,transparent:true,opacity:0.55,clippingPlanes:[]})
      );
      e.raycast=()=>{};o.add(e);o.userData.edge=e;}
    state.bodies.push(o);});
  if(gltf.animations&&gltf.animations.length){const clip=gltf.animations[0];state.mixer=new THREE.AnimationMixer(root);
    state.action=state.mixer.clipAction(clip);state.action.setLoop(THREE.LoopOnce,1);state.action.clampWhenFinished=true;state.action.play();state.dur=clip.duration;applyTime();}
  scene.add(root);state.model=root;state.info=info||{faces:{}};state.name=name||'';
  state.sourceKey=sourceKey||(state.gate?'m:'+state.gate.m:'name:'+(name||''));
  root.updateMatrixWorld(true);bbox=new THREE.Box3().setFromObject(root);
  bsize=bbox.getSize(new THREE.Vector3()).length()||100;
  rebuildGrid();
  camera.near=Math.max(bsize/2000,.05);camera.far=bsize*50;camera.updateProjectionMatrix();
  $('msg').style.display='none';
  $('title').innerHTML='<b>0CAD</b><span class="sep">|</span><span class="nm">'+esc(name||'Viewer')+'</span>';
  $('kbHint').classList.add('show');
  setSection(false);setMode('view');homeView();updateButtons();
  state.comments=[];state.replies={items:[],done:[]};rebuildMarkers();showTimebar();
  return root;
}
function fovK(){return Math.tan(THREE.MathUtils.degToRad(camera.fov/2))*Math.min(1,camera.aspect);}
function homeView(){
  const c=bbox.getCenter(new THREE.Vector3());
  const d=bsize*.5/fovK();
  controls.target.copy(c);camera.up.set(0,0,1);camera.position.copy(c).add(new THREE.Vector3(1,-1.15,.8).normalize().multiplyScalar(d));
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
function tween(target,pos){const t0=performance.now(),T0=controls.target.clone(),P0=camera.position.clone(),U0=camera.up.clone(),Z=new THREE.Vector3(0,0,1);
  tw=t=>{const k=Math.min(1,(t-t0)/280),e=1-Math.pow(1-k,3);controls.target.lerpVectors(T0,target,e);camera.position.lerpVectors(P0,pos,e);camera.up.lerpVectors(U0,Z,e).normalize();if(k>=1)tw=null;};}

// ---------- 選択 / 非表示 ----------
function setSelected(o){
  if(state.selected&&state.selected.material.emissive)state.selected.material.emissive.setHex(0);
  state.selected=o;
  if(o)o.material.emissive.setHex(0x0c4a6e);
  updateButtons();
}
function updateButtons(){
  $('tFitL').textContent=state.selected?'選択へ':'全体表示';
  $('tHide').classList.toggle('on',state.mode==='hide');
  $('tSec').classList.toggle('on',state.sec.on);
  $('tDim').classList.toggle('on',state.mode==='dim');
  $('tCom').classList.toggle('on',state.mode==='comment');
  $('tPlay').classList.toggle('on',state.timebar);
  ['tFit','tHide','tSec','tDim','tCom'].forEach(i=>$(i).disabled=!state.model);
  const hasAnim=!!(state.model&&state.dur>0);
  $('tPlay').classList.toggle('hidden',!hasAnim);
  $('tPlay').disabled=!hasAnim;
}
function hideBody(o){o.visible=false;state.hidden.push(o);if(state.selected===o)setSelected(null);updateMarkers();showPanel();}
function showAll(){state.hidden.forEach(o=>o.visible=true);state.hidden=[];updateMarkers();showPanel();}
function undoHide(){const o=state.hidden.pop();if(o)o.visible=true;updateMarkers();showPanel();}

// ---------- 断面 ----------
const AX={X:new THREE.Vector3(1,0,0),Y:new THREE.Vector3(0,1,0),Z:new THREE.Vector3(0,0,1)};
function setSection(on,axis){
  const s=state.sec;s.on=on;if(axis)s.axis=axis;
  const a=s.axis.toLowerCase();s.min=bbox.min[a];s.max=bbox.max[a];
  if(on&&(isNaN(s.pos)||s.pos<s.min||s.pos>s.max||axis))s.pos=(s.min+s.max)/2;
  applySection();updateButtons();
}
function applySection(){
  const s=state.sec;const n=AX[s.axis].clone().multiplyScalar(s.flip?-1:1);
  clipPlane.normal.copy(n);clipPlane.constant=-n.dot(AX[s.axis].clone().multiplyScalar(s.pos));
  state.bodies.forEach(o=>{const cp=s.on?[clipPlane]:[];
    o.material.clippingPlanes=cp;o.userData.back.material.clippingPlanes=cp;if(o.userData.edge)o.userData.edge.material.clippingPlanes=cp;
    o.userData.back.visible=s.on;});
  updateMarkers();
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
let markerPairs=[];
function rebuildMarkers(){
  disposeObject(markers);
  markers.clear();
  markerPairs=[];
  state.comments.forEach((c,i)=>{
    const m=mkMarker(0xe8a24f,1.5);m.material.transparent=true;m.userData.cid=c.id;m.userData.c=c;markers.add(m);
    const sp=numSprite(i+1);sp.userData.c=c;markers.add(sp);
    markerPairs.push({c,m,sp});
  });
  const cnt=$('tComCnt');if(cnt)cnt.textContent=state.comments.length>0?String(state.comments.length):'';
  updateMarkers();buildBarMarks();
  if($('list').classList.contains('show'))showList();
}
function isObjVisible(o){let cur=o;while(cur){if(!cur.visible)return false;cur=cur.parent;}return true;}
function cWorld(c){   // コメントの今の位置。部品に付けたものは部品と一緒に動く（部品が無ければ元の位置）
  const n=c.part?state.partMap.get(c.part)||null:null;
  if(n&&c.local){n.updateWorldMatrix(true,false);return {p:new THREE.Vector3().fromArray(c.local).applyMatrix4(n.matrixWorld),lost:false,part:n};}
  return {p:new THREE.Vector3().fromArray(c.pos),lost:!!c.part,part:n};
}
function commentVisible(c,w){
  if(w.part&&!isObjVisible(w.part))return false;
  if(clipped(w.p))return false;
  return true;
}
function updateMarkers(){
  for(const {c,m,sp} of markerPairs){
    const w=cWorld(c);
    const vis=commentVisible(c,w);
    m.visible=vis;sp.visible=vis;
    m.position.copy(w.p);sp.position.copy(w.p);
    let op=1;if(c.t!=null&&state.timebar&&state.dur)op=Math.abs(state.t-c.t)<.5?1:.3;
    if(isDone(c))op=Math.min(op,.3);if(w.lost)op=Math.min(op,.35);
    m.material.opacity=op;sp.material.opacity=op;
    m.userData.lost=w.lost;sp.userData.lost=w.lost;
  }
}
function hitCommentPin(x,y){
  let hit=null,bd=28;
  for(const {c,m} of markerPairs){
    if(!m.visible)continue;
    const p=m.position.clone().project(camera);
    if(p.z>1)continue;
    const d=Math.hypot((p.x+1)/2*innerWidth-x,(1-p.y)/2*innerHeight-y);
    if(d<bd){bd=d;hit=c;}
  }
  return hit;
}
const isDone=c=>(state.replies.done||[]).includes(c.id);
const repliesOf=c=>(state.replies.items||[]).filter(r=>r.cid===c.id);
function numSprite(n){const c=document.createElement('canvas');c.width=c.height=64;const g=c.getContext('2d');
  g.fillStyle='#e8a24f';g.beginPath();g.arc(32,32,28,0,7);g.fill();g.strokeStyle='#fff';g.lineWidth=4;g.stroke();
  g.fillStyle='#14181e';g.font='bold 34px sans-serif';g.textAlign='center';g.textBaseline='middle';g.fillText(String(n),32,34);
  const s=new THREE.Sprite(new THREE.SpriteMaterial({map:new THREE.CanvasTexture(c),depthTest:false}));s.renderOrder=11;s.userData.sprite=1;return s;}
function pxScale(obj,px){const d=camera.position.distanceTo(obj.position);return d*2*Math.tan(THREE.MathUtils.degToRad(camera.fov/2))*px/innerHeight;}

// ---------- 寸法 ----------
function dimReset(){state.dim.pts=[];state.dim.faces=[];disposeObject(overlay);overlay.clear();showResult(null);}
function addDimPoint(p,color=0x0696d7){const m=mkMarker(color);m.position.copy(p);overlay.add(m);return m;}
function worldFace(h,f){
  h.object.updateWorldMatrix(true,false);
  const m=h.object.matrixWorld;
  const nm=new THREE.Matrix3().getNormalMatrix(m);
  if(f.t==='pln'){
    return {t:'pln',n:new THREE.Vector3().fromArray(f.n).applyMatrix3(nm).normalize()};
  }
  if(f.t==='cyl'){
    return {t:'cyl',o:new THREE.Vector3().fromArray(f.o).applyMatrix4(m),a:new THREE.Vector3().fromArray(f.a).transformDirection(m).normalize(),r:f.r,len:f.len,hole:f.hole};
  }
  return f;
}
function onDimTap(h,x,y){
  const k=state.dim.kind,D=state.dim;
  if(!h){return;}
  if(state.playing){state.playing=false;updateTbUi();}
  const fi=faceInfo(h);
  if(k==='pt'){
    if(D.pts.length>=2)dimReset();
    const p=snapVertex(h,x,y)||h.point.clone();D.pts.push(p);addDimPoint(p);
    if(D.pts.length===2){const [a,b]=D.pts;overlay.add(mkLine(a,b));const d=b.clone().sub(a);
      showResult(`距離  ${d.length().toFixed(2)} mm`,`X ${Math.abs(d.x).toFixed(2)}　Y ${Math.abs(d.y).toFixed(2)}　Z ${Math.abs(d.z).toFixed(2)}`);}
    else showResult('点を選びました','もう1点をタップ');
  }else if(k==='hole'){
    disposeObject(overlay);overlay.clear();const raw=fi&&fi.f;
    if(!raw||raw.t!=='cyl'){showResult('穴ではありません','円筒の面（穴・軸）をタップ');return;}
    const f=worldFace(h,raw);
    const c=f.o,ax=f.a;
    const p=c.clone().add(ax.clone().multiplyScalar(h.point.clone().sub(c).dot(ax)));addDimPoint(p,0xe8a24f);
    const e1=p.clone().add(ax.clone().multiplyScalar(f.len?f.len/2:bsize*.05)),e2=p.clone().sub(ax.clone().multiplyScalar(f.len?f.len/2:bsize*.05));overlay.add(mkLine(e1,e2,0xe8a24f));
    showResult(`φ ${(f.r*2).toFixed(2)} mm`,(f.hole?'穴':'軸')+(f.len?`　長さ ${f.len.toFixed(2)} mm`:''));
  }else{ // face
    if(!fi||!fi.f||fi.f.t!=='pln'){showResult('平らな面をタップしてください','');return;}
    if(D.faces.length>=2){dimReset();}
    D.faces.push({f:worldFace(h,fi.f),p:h.point.clone()});addDimPoint(h.point.clone());
    if(D.faces.length===1){showResult('1つ目の面を選びました','もう1つの面をタップ');return;}
    const [A,B]=D.faces;const n1=A.f.n,n2=B.f.n;
    const dot=n1.dot(n2);
    if(Math.abs(Math.abs(dot)-1)<1e-4){const gap=Math.abs(B.p.clone().sub(A.p).dot(n1));
      const q=A.p.clone().add(n1.clone().multiplyScalar(B.p.clone().sub(A.p).dot(n1)));addDimPoint(q);overlay.add(mkLine(A.p,q));
      showResult(`面間  ${gap.toFixed(2)} mm`,'平行な2面の距離');}
    else{const ang=THREE.MathUtils.radToDeg(Math.acos(Math.min(1,Math.abs(dot))));showResult(`角度  ${ang.toFixed(2)}°`,'平行でない2面');}
  }
}
function showResult(a,b){const r=$('result');if(a==null){r.classList.remove('show');layout();return;}
  r.innerHTML=`<div class="big">${a}</div>${b?`<div class="sm">${b}</div>`:''}`;r.classList.add('show');layout();}

// ---------- コメント ----------
let editing=null,saveT=null,dirtyComment=null;
function flushSave(){
  if(saveT){clearTimeout(saveT);saveT=null;}
  if(dirtyComment){const target=dirtyComment;dirtyComment=null;if(target.text&&target.text.trim())persistNow(target);}
}
function openComment(c,isNew){
  if(editing&&editing!==c)flushSave();
  editing=c;$('sheet').classList.add('show');$('shText').value=c.text||'';
  const mine=!c.author||c.author===(state.me.name||'ゲスト');$('shText').readOnly=!mine;$('shDel').style.display=mine?'':'none';
  $('shMeta').textContent=`コメント ${state.comments.indexOf(c)+1}　${c.author||''}${c.t!=null?'　'+c.t.toFixed(1)+'s':''}　${new Date(c.updated_at).toLocaleString('ja-JP')}${mine?'　（入力すると自動保存）':''}${c.part&&markerLost(c)?'　部品が見つかりません':''}`;
  $('shReply').innerHTML=repliesOf(c).map(r=>`<div class="rep">↳ <b>${esc(r.by||'')}</b> ${esc(r.text)}</div>`).join('');
  if(isNew)setTimeout(()=>$('shText').focus(),50);layout();}
function closeComment(){
  if(!editing){flushSave();$('sheet').classList.remove('show');layout();return;}
  const target=editing;
  if(saveT){clearTimeout(saveT);saveT=null;}
  if(!target.text.trim()){
    dirtyComment=null;editing=null;
    state.comments=state.comments.filter(c=>c!==target);
    rebuildMarkers();persistNow(target,true);
  }else{
    if(dirtyComment===target){dirtyComment=null;persistNow(target);}
    editing=null;
  }
  $('sheet').classList.remove('show');layout();
}
$('shText').addEventListener('input',()=>{
  if(!editing)return;
  const target=editing;
  target.text=$('shText').value;target.updated_at=new Date().toISOString();
  dirtyComment=target;
  if(saveT)clearTimeout(saveT);
  saveT=setTimeout(()=>{saveT=null;if(dirtyComment===target)dirtyComment=null;persistNow(target);},700);
});
$('shClose').onclick=closeComment;
$('shDel').onclick=()=>{
  if(!editing)return;
  const d=editing;
  if(saveT){clearTimeout(saveT);saveT=null;}
  if(dirtyComment===d)dirtyComment=null;
  editing=null;state.comments=state.comments.filter(c=>c!==d);
  $('sheet').classList.remove('show');rebuildMarkers();persistNow(d,true);layout();
};
function onCommentTap(h,x,y){
  const pin=hitCommentPin(x,y);
  if(pin){openComment(pin,false);return;}
  if(!h)return;
  const now=new Date().toISOString();const c={id:'c'+Date.now().toString(36)+Math.random().toString(36).slice(2,5),pos:h.point.toArray().map(v=>+v.toFixed(3)),text:'',created_at:now,updated_at:now,author:state.me.name||'ゲスト'};
  if(h.object.name){c.part=h.object.name;c.local=h.object.worldToLocal(h.point.clone()).toArray().map(v=>+v.toFixed(3));}
  if(state.timebar&&state.dur)c.t=+state.t.toFixed(2);
  state.comments.push(c);rebuildMarkers();openComment(c,true);
}
function persistNow(c,del){
  const doc={format_version:1,model:state.name,items:state.comments};
  const key='0cad-comments:'+(state.sourceKey||state.name);
  safeSetStorage(key,JSON.stringify(doc));
  if(Api.configured()&&state.gate&&c){Api.saveComment(state.gate.m,state.gate.pw,del?{id:c.id,deleted:true}:c).then(()=>setStatus('保存済み')).catch(()=>setStatus('保存に失敗'));}
  else setStatus('端末に保存');
}
const esc=t=>String(t).replace(/[&<>]/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[m]));
const markerLost=c=>!(c.part&&state.partMap.has(c.part));
function setStatus(t){$('status').textContent=t;if(t)setTimeout(()=>{if($('status').textContent===t)$('status').textContent='';},3000);}

// ---------- パネル / モード ----------
function setMode(m){
  if(state.mode==='comment'&&m!=='comment')closeComment();
  if(state.mode==='dim'&&m!=='dim')dimReset();
  if(m==='dim'&&state.playing){state.playing=false;updateTbUi();}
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
  }else if(m==='comment'){h=`<div class="row"><div style="flex:1">コメントを付けたい所をタップ。印をタップで読み返し</div><button class="seg" id="pList" style="flex:0 0 96px">一覧(${state.comments.length})</button></div>`;}
  if(state.sec.on){const s=state.sec;
    h+=`<div class="row" style="${h?'margin-top:8px;border-top:1px solid var(--line);padding-top:8px':''}"><button class="seg ${s.axis==='X'?'on':''}" data-ax="X">YZ</button><button class="seg ${s.axis==='Y'?'on':''}" data-ax="Y">XZ</button><button class="seg ${s.axis==='Z'?'on':''}" data-ax="Z">XY</button><button class="seg" id="pFlip" style="flex:0 0 76px">反転</button></div>
    <div class="row"><input type="range" id="pSl" min="${s.min}" max="${s.max}" step="${((s.max-s.min)/500)||1}" value="${s.pos}"><span id="pVal" style="min-width:84px;text-align:right">${s.pos.toFixed(1)} mm</span></div>`;
  }
  p.innerHTML=h;p.classList.toggle('show',!!h);
  $('pList')&&($('pList').onclick=showList);$('pUndo')&&($('pUndo').onclick=undoHide);$('pAll')&&($('pAll').onclick=showAll);
  p.querySelectorAll('[data-k]').forEach(b=>b.onclick=()=>{state.dim.kind=b.dataset.k;dimReset();showPanel();});
  p.querySelectorAll('[data-ax]').forEach(b=>b.onclick=()=>{state.sec.flip=false;setSection(true,b.dataset.ax);showPanel();});
  $('pFlip')&&($('pFlip').onclick=()=>{state.sec.flip=!state.sec.flip;applySection();});
  const sl=$('pSl');if(sl)sl.oninput=()=>{state.sec.pos=+sl.value;$('pVal').textContent=state.sec.pos.toFixed(1)+' mm';applySection();};
  layout();
}
function layout(){
  const co=$('callout'),r=$('result');
  if(co.classList.contains('show')){
    co.style.top=r.classList.contains('show')?Math.round(r.getBoundingClientRect().bottom+8)+'px':'';
  }
  const sh=$('sheet').classList.contains('show');
  if(sh){$('panel').style.display='none';$('tbar').style.display='none';return;}
  $('tbar').style.display='';
  $('panel').style.display='';
  const bRect=$('bottom').getBoundingClientRect();
  let y=Math.max(0,Math.round(innerHeight-bRect.top))+8;
  const tb=$('tbar');if(tb.classList.contains('show')){tb.style.bottom=y+'px';y+=tb.offsetHeight+8;}
  const pn=$('panel');if(pn.classList.contains('show')){pn.style.bottom=y+'px';}
}
$('tFit').onclick=()=>{if(state.selected){fitTo(new THREE.Box3().setFromObject(state.selected));}else fitTo(visibleBox());};
$('tHide').onclick=()=>setMode(state.mode==='hide'?'view':'hide');
$('tSec').onclick=()=>{setSection(!state.sec.on);showPanel();};
$('tDim').onclick=()=>setMode(state.mode==='dim'?'view':'dim');
$('tCom').onclick=()=>setMode(state.mode==='comment'?'view':'comment');
$('tPlay').onclick=()=>{state.timebar=!state.timebar;if(!state.timebar){state.playing=false;}showTimebar();updateButtons();updateMarkers();};

// ---------- 再生・時間バー ----------
function applyTime(){if(!state.action)return;state.action.time=Math.min(state.t,state.dur-1e-4);state.mixer.update(0);}
function showTimebar(){const b=$('tbar');b.classList.toggle('show',state.timebar&&state.dur>0);updateTbUi();buildBarMarks();layout();}
function updateTbUi(){$('tbPlay').textContent=state.playing?'⏸':'▶';$('tbSl').value=state.dur?Math.round(state.t/state.dur*1000):0;
  $('tbTime').textContent=`${state.t.toFixed(1)} / ${state.dur.toFixed(1)}s`;$('tbSpd').textContent='×'+state.speed;}
function buildBarMarks(){const box=$('tbMarks');box.innerHTML='';if(!state.dur)return;
  state.comments.forEach((c,i)=>{if(c.t==null)return;const d=document.createElement('div');d.className='bm'+(isDone(c)?' done':'');d.textContent=i+1;
    d.style.left=`calc(${(c.t/state.dur)*100}% )`;d.onclick=e=>{e.stopPropagation();gotoComment(c);};box.appendChild(d);});}
function seek(t){
  const nt=Math.min(Math.max(0,t),state.dur);
  if(state.mode==='dim'&&Math.abs(nt-state.t)>1e-4)dimReset();
  state.t=nt;applyTime();updateTbUi();
}
$('tbPlay').onclick=()=>{if(state.playing){state.playing=false;}else{if(state.mode==='dim')dimReset();if(state.t>=state.dur-1e-3)seek(0);state.playing=true;hideCallout();}updateTbUi();};
$('tbSl').oninput=()=>{state.playing=false;hideCallout();seek($('tbSl').value/1000*state.dur);};
$('tbSpd').onclick=()=>{state.speed=state.speed===1?2:state.speed===2?.5:1;updateTbUi();};
function hideCallout(){state.focus=null;$('callout').classList.remove('show');}
function gotoComment(c){
  if(c.t!=null&&state.dur){if(!state.timebar){state.timebar=true;showTimebar();updateButtons();}state.playing=false;seek(c.t);}
  state.focus=c.id;updateMarkers();
  const w=cWorld(c).p,off=camera.position.clone().sub(controls.target);tween(w.clone(),w.clone().add(off));
  const n=state.comments.indexOf(c)+1,rs=repliesOf(c);
  $('callout').innerHTML=`<div class="ch"><span class="cn">${n}</span><b>${esc(c.author||'')}</b>${c.t!=null?`<span class="ct">${c.t.toFixed(1)}s</span>`:''}${isDone(c)?'<span class="ct">完了</span>':''}</div><div>${esc(c.text||'')}</div>`+
    rs.map(r=>`<div class="rep">↳ <b>${esc(r.by||'')}</b> ${esc(r.text)}</div>`).join('');
  $('callout').classList.add('show');
  layout();
}
$('callout').onclick=()=>{const c=state.comments.find(c=>c.id===state.focus);hideCallout();updateMarkers();if(c){setMode('comment');openComment(c,false);}};
function closeList(){
  $('list').classList.remove('show');
  document.body.classList.remove('drawer-open');
}
function showList(){
  const box=$('listBox');
  box.innerHTML=`<div class="list-hd"><span>コメント一覧 (${state.comments.length})</span><button id="listClose" aria-label="閉じる">×</button></div><div class="list-body" id="listBody"></div>`;
  $('listClose').onclick=closeList;
  const body=$('listBody');
  if(!state.comments.length){
    body.innerHTML='<div class="it" style="color:var(--sub);cursor:default">コメントはまだありません</div>';
  }else{
    state.comments.forEach((c,i)=>{
      const d=document.createElement('div');
      d.className='it cm'+(isDone(c)?' done':'');
      d.innerHTML=`<span class="cn">${i+1}</span><div style="flex:1;min-width:0"><div class="ch"><b>${esc(c.author||'')}</b>${c.t!=null?`<span class="ct">${c.t.toFixed(1)}s</span>`:''}${isDone(c)?'<span class="ct">完了</span>':''}</div><div class="tx">${esc(c.text||'')}</div>`+
        repliesOf(c).map(r=>`<div class="rep">↳ <b>${esc(r.by||'')}</b> ${esc(r.text)}</div>`).join('')+'</div>';
      d.onclick=()=>{
        if(innerWidth<1024)closeList();
        gotoComment(c);
      };
      body.appendChild(d);
    });
  }
  $('list').classList.add('show');
  document.body.classList.add('drawer-open');
}
$('list').onclick=e=>{if(e.target===$('list'))closeList();};

// ---------- キーボード操作（PC向け） ----------
addEventListener('keydown',e=>{
  const tag=document.activeElement&&document.activeElement.tagName;
  if(tag==='INPUT'||tag==='TEXTAREA')return;
  if(e.key==='Escape'){
    if($('sheet').classList.contains('show')){closeComment();return;}
    if($('list').classList.contains('show')){closeList();return;}
    if($('callout').classList.contains('show')){hideCallout();updateMarkers();return;}
    if($('menu').classList.contains('show')){$('menu').classList.remove('show');return;}
    if(state.mode!=='view'){setMode('view');return;}
  }else if(e.key===' '){
    if(state.timebar&&state.dur>0){
      e.preventDefault();
      $('tbPlay').click();
    }
  }
});

// ---------- タップ判定（複数指ピンチ終了時の誤発動を防止） ----------
let down=null,lastTap=0,multiGesture=false;
const activePtrs=new Set();
canvas.addEventListener('pointerdown',e=>{
  activePtrs.add(e.pointerId);
  if(activePtrs.size>1){multiGesture=true;down=null;}
  else if(!multiGesture){down={x:e.clientX,y:e.clientY,t:performance.now()};}
});
canvas.addEventListener('pointercancel',e=>{
  activePtrs.delete(e.pointerId);
  down=null;
  if(activePtrs.size===0)multiGesture=false;
});
canvas.addEventListener('pointerup',e=>{
  activePtrs.delete(e.pointerId);
  const wasMulti=multiGesture;
  if(activePtrs.size===0)multiGesture=false;
  const start=down;down=null;
  if(!start||wasMulti)return;
  const moved=Math.hypot(e.clientX-start.x,e.clientY-start.y),dt=performance.now()-start.t;
  if(moved>10||dt>600||!state.model)return;
  const now=performance.now(),dbl=now-lastTap<320;lastTap=now;
  if(state.mode==='view'){
    const pin=hitCommentPin(e.clientX,e.clientY);
    if(pin){gotoComment(pin);return;}
    const h=pick(e.clientX,e.clientY);
    if(dbl&&!h){setSelected(null);fitTo(visibleBox());return;}
    setSelected(h?h.object:null);
  }else{
    const h=pick(e.clientX,e.clientY);
    if(state.mode==='hide'){if(h)hideBody(h.object);}
    else if(state.mode==='dim')onDimTap(h,e.clientX,e.clientY);
    else if(state.mode==='comment')onCommentTap(h,e.clientX,e.clientY);
  }
});

// ---------- ビューキューブ ----------
const cvs=$('cube'),cr=new THREE.WebGLRenderer({canvas:cvs,antialias:true,alpha:true});cr.setPixelRatio(1);cr.setSize(192,192,false);
const cs=new THREE.Scene(),cc=new THREE.PerspectiveCamera(30,1,.1,20);cc.up.set(0,0,1);
function faceTex(t,col){const c=document.createElement('canvas');c.width=c.height=128;const g=c.getContext('2d');g.fillStyle='#232d3b';g.fillRect(0,0,128,128);
  g.strokeStyle='#475569';g.lineWidth=6;g.strokeRect(3,3,122,122);g.fillStyle=col||'#dce8f7';g.font='bold 54px "Yu Gothic UI",sans-serif';g.textAlign='center';g.textBaseline='middle';g.fillText(t,64,68);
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
let lastT=0;
function frame(t){
  requestAnimationFrame(frame);const dt=Math.min(.1,(t-lastT)/1000);lastT=t;
  if(state.playing){state.t+=dt*state.speed;if(state.t>=state.dur){state.t=state.dur;state.playing=false;}applyTime();updateTbUi();}
  if(state.model)updateMarkers();
  if(tw)tw(t);controls.update();
  updateLights();
  overlay.children.forEach(o=>{if(o.userData.r!==undefined)o.scale.setScalar(pxScale(o,7));});
  for(const {c,m,sp} of markerPairs){
    if(!m.visible)continue;
    m.scale.setScalar(pxScale(m,0.01));
    sp.scale.setScalar(pxScale(sp,c.id===state.focus?42:30));
  }
  renderer.render(scene,camera);drawCube();window.__frames=(window.__frames||0)+1;
}
resize();updateButtons();requestAnimationFrame(frame);

// ---------- メニュー / 開く（URL＋パスワード。仕様書 60 §12） ----------
$('btnMenu').onclick=e=>{e.stopPropagation();$('menu').classList.toggle('show');};
addEventListener('pointerdown',e=>{if(!$('menu').contains(e.target)&&e.target!==$('btnMenu'))$('menu').classList.remove('show');});
$('mDemo').onclick=async()=>{$('menu').classList.remove('show');await openFromUrl('./demo/');};
$('mMotion').onclick=async()=>{$('menu').classList.remove('show');await openFromUrl('./demo_motion/');};
async function openFromUrl(base){
  closeComment();
  const get=u=>fetch(base+u).then(r=>r.ok?r.json():null).catch(()=>null);
  const [g,i,cm,rp]=await Promise.all([fetch(base+'model.glb').then(r=>r.arrayBuffer()),fetch(base+'info.json').then(r=>r.json()),get('comments.json'),get('replies.json')]);
  state.gate=null;
  const root=await loadModel(g,i,i.name||'サンプル','url:'+base);
  if(!root)return;
  applyData(cm,rp);loadLocalComments();
}
function applyData(cm,rp){state.replies=rp||{items:[],done:[]};
  if(cm&&cm.items){state.comments=cm.items.slice().sort((a,b)=>String(a.created_at).localeCompare(String(b.created_at)));rebuildMarkers();}else rebuildMarkers();}
function loadLocalComments(){
  try{
    const raw=safeGetStorage('0cad-comments:'+(state.sourceKey||state.name));
    const d=JSON.parse(raw||'null');
    if(d&&d.items&&d.items.length){const ids=new Set(state.comments.map(c=>c.id));d.items.forEach(c=>{if(!ids.has(c.id))state.comments.push(c);});rebuildMarkers();}
  }catch(e){}
}
function showGate(note){const m=$('msg');m.style.display='';m.style.pointerEvents='auto';$('kbHint').classList.remove('show');
  const mm=new URLSearchParams(location.search).get('m')||'';
  m.innerHTML=`<div class="gate glass"><h2><b>0CAD</b> Viewer</h2>${note?`<div class="gnote">${esc(note)}</div>`:''}<input id="gName" placeholder="お名前（初回のみ）"><input id="gPw" type="password" placeholder="パスワード"><button class="sbtn gbtn" id="gGo">開く</button></div>`;
  $('gName').value=state.me.name||'';
  $('gGo').onclick=async()=>{const name=$('gName').value.trim(),pw=$('gPw').value;if(!name||!pw){showGate('お名前とパスワードを入れてください');return;}
    state.me.name=name;safeSetStorage('0cad-name',name);setStatus('読み込み中…');
    try{const r=await Api.open(mm,pw,name,(i,n)=>setStatus(`読み込み中 ${i}/${n}`));state.gate={m:mm,pw};const root=await loadModel(r.glb,r.info,r.info.name||'','m:'+mm);if(!root)return;applyData(r.comments,r.replies);loadLocalComments();setStatus('');}
    catch(e){setStatus('');showGate(e.message||'開けませんでした');}};}
const qs=new URLSearchParams(location.search);
if(qs.has('demo'))openFromUrl(qs.get('demo')==='motion'?'./demo_motion/':qs.get('demo')==='cell'?'./demo_cell/':'./demo/');
else if(qs.get('m'))showGate('');
else{$('msg').style.display='';$('msg').innerHTML='メールで届いたURLから開いてください<br><span style="font-size:13px">（⋮ → サンプルで動作を試せます）</span>';}
if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});
window.__v={Api,state,THREE,camera,controls,pick,loadModel,setMode,setSection,applySection,onDimTap,tween,gotoComment,seek,showList,closeList,hitCommentPin,onCommentTap,cWorld,applyTime};
