/* GX Launcher Offline Service Worker — shell cache + explicit client caches */
const GX_SW_VERSION="1";
const SHELL_CACHE="gx-launcher-shell-v"+GX_SW_VERSION;
const SHELL_URLS=[
  "./chat.html",
  "./clients.html",
  "./downloads-data.js",
  "./downloads.html",
  "./googledbdd75b9eef310d4.html",
  "./index.html",
  "./mods.html",
  "./mods/AutoFish/mod.js",
  "./mods/AutoRespawn/mod.js",
  "./mods/Autoclicker/mod.js",
  "./mods/Blink/mod.js",
  "./mods/Blur/mod.js",
  "./mods/ChatCommands/mod.js",
  "./mods/ChatShortcuts/mod.js",
  "./mods/Duck/mod.js",
  "./mods/FasterMinecarts/mod.js",
  "./mods/FreshEaglerUI/mod.js",
  "./mods/Fullbright/mod.js",
  "./mods/GrappleHook/mod.js",
  "./mods/Jetpack/mod.js",
  "./mods/JumpBoost/mod.js",
  "./mods/Music/mod.js",
  "./mods/NoFall/mod.js",
  "./mods/NoParticles/mod.js",
  "./mods/PlayerVision/mod.js",
  "./mods/Recipe/mod.js",
  "./mods/SemiAutoLogin/mod.js",
  "./mods/Speed/mod.js",
  "./mods/StatsHud/mod.js",
  "./mods/VeinMiner/mod.js",
  "./mods/WayPoint/mod.js",
  "./mods/WorldEdit/mod.js",
  "./mods/Xray/mod.js",
  "./news.html",
  "./resources/clientphoto.png",
  "./resources/clients.png",
  "./resources/fixed2.png",
  "./resources/icon.png",
  "./resources/main.png",
  "./resources/mods.png",
  "./resources/news-icon.png",
  "./resources/otherclients.png",
  "./script.js",
  "./servers.html",
  "./settings.html",
  "./skins.html",
  "./skins/Asesino_5191.png",
  "./skins/B0RAA.png",
  "./skins/DaquavisMC.png",
  "./skins/DarkSeaj.png",
  "./skins/Derp.png",
  "./skins/DrDonutt.png",
  "./skins/DrLapss.png",
  "./skins/FloppyFish999.png",
  "./skins/GeorgeNotFound.png",
  "./skins/GyunnnaX.png",
  "./skins/Its_M1me.png",
  "./skins/ItzDidoo.png",
  "./skins/LeeKeyBum173474.png",
  "./skins/Nurkkajussi.png",
  "./skins/Peter.png",
  "./skins/Rainbow Steve.png",
  "./skins/SpookyGod_MC.png",
  "./skins/Technoblade.png",
  "./skins/Troll.png",
  "./skins/Wemmbu.png",
  "./skins/Zyn3r.png",
  "./skins/e__s.png",
  "./skins/hantnor.png",
  "./skins/huskdet.png",
  "./skins/ikceldeis.png",
  "./skins/jon.png",
  "./skins/koipx.png",
  "./skins/rgb.png",
  "./skins/void.png",
  "./skins/zJoaoSkills.png",
  "./styles.css",
  "./wisp-bundle.js",
  "./offline.html",
  "./offline-catalog.json",
  "./manifest.webmanifest",
  "./sw.js"
];
self.addEventListener("install",event=>event.waitUntil((async()=>{const cache=await caches.open(SHELL_CACHE);await cache.addAll(SHELL_URLS);await self.skipWaiting();})()));
self.addEventListener("activate",event=>event.waitUntil((async()=>{const keys=await caches.keys();await Promise.all(keys.filter(k=>k.startsWith("gx-launcher-shell-")&&k!==SHELL_CACHE).map(k=>caches.delete(k)));await self.clients.claim();})()));
function send(client,data){if(client&&client.postMessage)client.postMessage(data);}
function clientCacheName(folder){return "gx-client-"+encodeURIComponent(folder);}
async function cacheClient(client,id,item){
 const folder=String(item.folder||"");const paths=Array.isArray(item.files)?item.files:[];
 if(!folder||folder.includes("..")||!paths.length)throw new Error("Invalid client catalogue entry.");
 const tempName="gx-pending-"+encodeURIComponent(folder)+"-"+Date.now();const temp=await caches.open(tempName);let done=0;
 try{
  for(const path of paths){
   const file=String(path||"");if(!file||file.startsWith("/")||file.split("/").some(p=>p===".."))throw new Error("Unsafe file path.");
   const folderPath=folder.split("/").map(encodeURIComponent).join("/");const filePath=file.split("/").map(encodeURIComponent).join("/");
   const url=new URL("game/"+folderPath+"/"+filePath,self.registration.scope).href;
   const request=new Request(url,{credentials:"same-origin"});const response=await fetch(request);
   if(!response.ok)throw new Error("Download failed for "+file+" (HTTP "+response.status+").");
   await temp.put(request,response.clone());done++;send(client,{type:"CLIENT_PROGRESS",id,folder,done,total:paths.length,file});
  }
  const finalName=clientCacheName(folder);await caches.delete(finalName);const finalCache=await caches.open(finalName);
  for(const request of await temp.keys()){const response=await temp.match(request);if(response)await finalCache.put(request,response);}
  await caches.delete(tempName);send(client,{type:"CLIENT_DONE",id,folder,done,total:paths.length});
 }catch(error){await caches.delete(tempName);send(client,{type:"CLIENT_ERROR",id,folder,message:error&&error.message?error.message:String(error),done,total:paths.length});}
}
self.addEventListener("message",event=>{
 const data=event.data||{};const source=event.source;
 if(data.type==="PREPARE_SHELL")event.waitUntil((async()=>{try{const cache=await caches.open(SHELL_CACHE);await cache.addAll(SHELL_URLS);send(source,{type:"SHELL_READY",id:data.id,count:SHELL_URLS.length});}catch(error){send(source,{type:"SHELL_ERROR",id:data.id,message:error.message||String(error)});}})());
 if(data.type==="CACHE_CLIENT")event.waitUntil(cacheClient(source,data.id,data.client||{}));
 if(data.type==="CLEAR_CLIENT")event.waitUntil((async()=>{const folder=String(data.folder||"");const removed=await caches.delete(clientCacheName(folder));send(source,{type:"CLIENT_CLEARED",id:data.id,folder,removed});})());
 if(data.type==="GET_STATUS")event.waitUntil((async()=>{const keys=await caches.keys();send(source,{type:"STATUS",id:data.id,shellReady:keys.includes(SHELL_CACHE),cachedClients:keys.filter(k=>k.startsWith("gx-client-")).map(k=>k.slice("gx-client-".length))});})());
});
self.addEventListener("fetch",event=>{
 const request=event.request;if(request.method!=="GET")return;const url=new URL(request.url);if(url.origin!==self.location.origin)return;
 if(request.mode==="navigate"){event.respondWith((async()=>{try{const response=await fetch(request);if(response&&response.ok){const cache=await caches.open(SHELL_CACHE);cache.put(request,response.clone()).catch(()=>{});}return response;}catch(_){const cached=await caches.match(request);if(cached)return cached;const fallback=await caches.match(new URL("index.html",self.registration.scope).href);if(fallback)return fallback;return new Response("GX Launcher is offline and this page has not been cached yet.",{status:503,headers:{"Content-Type":"text/plain;charset=utf-8"}});}})());return;}
 event.respondWith((async()=>{const cached=await caches.match(request);if(cached)return cached;try{return await fetch(request);}catch(_){return new Response("This resource is not available offline.",{status:503,headers:{"Content-Type":"text/plain;charset=utf-8"}});}})());
});
