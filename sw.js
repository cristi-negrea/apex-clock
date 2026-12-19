const version='apex-staff-6b';
const shell=['/','/common.js','/attendance.js','/report.js','/planning.js','/offline.js','/manifest.json','/icon-180.png','/icon-512.png','/clock.svg'];
self.addEventListener('install',event=>event.waitUntil(caches.open(version).then(c=>c.addAll(shell))));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 for(const key of await caches.keys())if(key.startsWith('apex-staff-')&&key!==version)await caches.delete(key);
 await clients.claim();
})()));
self.addEventListener('fetch',event=>{
 const req=event.request,u=new URL(req.url);
 if(req.method!=='GET'||u.search||u.origin!==location.origin||!shell.includes(u.pathname)||event.clientId&&u.pathname!=='/'&&req.referrer.includes('/admin'))return;
 event.respondWith((async()=>{
  const cache=await caches.open(version);
  try{
   const res=await fetch(req,AbortSignal.timeout?{signal:AbortSignal.timeout(6000)}:{});
   if(res.ok&&!res.redirected){await cache.put(u.pathname,res.clone()).catch(()=>{});return res}
   return (await cache.match(u.pathname))||res;
  }catch(e){return (await cache.match(u.pathname))||Response.error()}
 })());
});
self.addEventListener('notificationclick',event=>{
 event.notification.close();
 event.waitUntil((async()=>{
  const existing=(await clients.matchAll({type:'window'})).find(w=>new URL(w.url).pathname==='/');
  return existing?existing.focus():clients.openWindow('/');
 })());
});
