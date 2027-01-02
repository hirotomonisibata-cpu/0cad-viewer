const V='v13',CORE=['./','index.html','app.js','backend.js','master.js','drive.js','splash.js','manifest-master.json','manifest.json','icon-v2-192.png','lib/three.module.js','lib/three.core.js','free_controls.js','lib/GLTFLoader.js','lib/BufferGeometryUtils.js','lib/SkeletonUtils.js'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(CORE)).then(()=>self.skipWaiting()));});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==V).map(x=>caches.delete(x)))).then(()=>self.clients.claim()));});
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(u.origin!==location.origin)return;
  e.respondWith(fetch(e.request).then(r=>{const c=r.clone();caches.open(V).then(x=>x.put(e.request,c));return r;}).catch(()=>caches.match(e.request)));});
