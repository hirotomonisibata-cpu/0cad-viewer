// 自由回転コントロール: 上下左右とも止まらず何周でも回る(トラックボール式)。
// 1本指=回転 / 2本指=ピンチ拡大縮小+移動 / ホイール=拡大縮小 / マウス右・中ボタン=移動
import * as THREE from 'three';
export class FreeControls{
  constructor(camera,dom){
    this.camera=camera;this.dom=dom;this.target=new THREE.Vector3();
    this.rotateSpeed=.9;this.damping=.12;
    this._v=new THREE.Vector2();      // 回転の慣性(rad/frame相当)
    this._p=new Map();this._pinch=0;
    dom.style.touchAction='none';
    dom.addEventListener('pointerdown',e=>this._down(e));
    dom.addEventListener('pointermove',e=>this._move(e));
    const up=e=>this._up(e);dom.addEventListener('pointerup',up);dom.addEventListener('pointercancel',up);
    dom.addEventListener('wheel',e=>{e.preventDefault();this._dolly(Math.exp(e.deltaY*.0015));},{passive:false});
    dom.addEventListener('contextmenu',e=>e.preventDefault());
  }
  _down(e){this.dom.setPointerCapture(e.pointerId);this._p.set(e.pointerId,{x:e.clientX,y:e.clientY,b:e.button});this._v.set(0,0);this._pinch=this._span();}
  _up(e){this._p.delete(e.pointerId);this._pinch=this._span();}
  _span(){const a=[...this._p.values()];return a.length<2?0:Math.hypot(a[0].x-a[1].x,a[0].y-a[1].y);}
  _move(e){
    const p=this._p.get(e.pointerId);if(!p)return;
    const dx=e.clientX-p.x,dy=e.clientY-p.y;const n=this._p.size;
    if(n===1){
      if(p.b===0)this._rotate(dx,dy,true);else this._pan(dx,dy);
      p.x=e.clientX;p.y=e.clientY;
    }else if(n===2){
      const before=this._span();p.x=e.clientX;p.y=e.clientY;const after=this._span();
      if(before>0&&after>0)this._dolly(before/after);
      this._pan(dx/2,dy/2);   // 2本それぞれの移動の半分 = 中点の移動
    }
  }
  _rotate(dx,dy,inertia){
    const h=this.dom.clientHeight||1,k=2*Math.PI*this.rotateSpeed/h;
    const a=-dx*k,b=-dy*k;
    this._apply(a,b);
    if(inertia)this._v.set(a,b);
  }
  _apply(a,b){
    const c=this.camera;c.updateMatrixWorld();
    const right=new THREE.Vector3().setFromMatrixColumn(c.matrixWorld,0).normalize();
    const upA=new THREE.Vector3().setFromMatrixColumn(c.matrixWorld,1).normalize();
    const q=new THREE.Quaternion().setFromAxisAngle(upA,a).multiply(new THREE.Quaternion().setFromAxisAngle(right,b));
    const off=c.position.clone().sub(this.target).applyQuaternion(q);
    c.position.copy(this.target).add(off);
    c.up.copy(upA).applyQuaternion(q).normalize();
    c.lookAt(this.target);
  }
  _pan(dx,dy){
    const c=this.camera,h=this.dom.clientHeight||1;
    const d=c.position.distanceTo(this.target)*2*Math.tan(THREE.MathUtils.degToRad(c.fov/2))/h;
    c.updateMatrixWorld();
    const r=new THREE.Vector3().setFromMatrixColumn(c.matrixWorld,0),u=new THREE.Vector3().setFromMatrixColumn(c.matrixWorld,1);
    const m=r.multiplyScalar(-dx*d).add(u.multiplyScalar(dy*d));
    this.target.add(m);c.position.add(m);
  }
  _dolly(s){
    const off=this.camera.position.clone().sub(this.target).multiplyScalar(s);
    this.camera.position.copy(this.target).add(off);
  }
  update(){
    if(!this._p.size&&this._v.lengthSq()>1e-10){this._apply(this._v.x,this._v.y);this._v.multiplyScalar(1-this.damping);}
    else if(this._v.lengthSq()<=1e-10)this._v.set(0,0);
    this.camera.lookAt(this.target);
  }
}
