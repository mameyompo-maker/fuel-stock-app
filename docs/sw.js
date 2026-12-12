// シェルだけをキャッシュする(圏外でも画面が開くように)。データ(Apps Script)は別オリジンなので触らない。
// docs/ を変えたら V の版数を上げること。
var V='fuel-1.7.1';
var SHELL=['./','index.html','styles.css','app.js','i18n.js','config.js','manifest.webmanifest','icon-192.png','icon.jpg'];
self.addEventListener('install',function(e){e.waitUntil(caches.open(V).then(function(c){return c.addAll(SHELL)}).then(function(){return self.skipWaiting()}))});
self.addEventListener('activate',function(e){e.waitUntil(caches.keys().then(function(ks){return Promise.all(ks.filter(function(k){return k!==V}).map(function(k){return caches.delete(k)}))}).then(function(){return self.clients.claim()}))});
self.addEventListener('fetch',function(e){
  var u=new URL(e.request.url);
  if(e.request.method!=='GET'||u.origin!==location.origin)return;
  e.respondWith(fetch(e.request).then(function(r){var c=r.clone();caches.open(V).then(function(ch){ch.put(e.request,c)});return r}).catch(function(){return caches.match(e.request,{ignoreSearch:true})}));
});
