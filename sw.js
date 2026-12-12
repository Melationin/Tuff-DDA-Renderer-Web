// Change the revision whenever deploying a new set of static files.
const prefix='tuff:'+self.registration.scope+':';
const version=prefix+'v5';
const files=['./index.html','./src/viewer.css',
  ...['demo','loader','models','materials','details','fluid','shapes','view','viewer','touch'].map(n=>'./src/'+n+'.js')
].map(path=>new URL(path,self.registration.scope).href);

self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(version);
  await cache.addAll(files.map(url=>new Request(url,{cache:'reload'})));
  await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const key of await caches.keys()){
    if(key.startsWith(prefix)&&key!==version)await caches.delete(key);
  }
  await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
  if(event.request.method!=='GET')return;
  const url=new URL(event.request.url);
  url.search='';
  const key=url.href===self.registration.scope?files[0]:url.href;
  if(files.includes(key))event.respondWith((async()=>{
    const cache=await caches.open(version);
    return await cache.match(key)||fetch(event.request);
  })());
});
