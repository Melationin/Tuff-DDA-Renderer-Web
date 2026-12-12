const $=id=>document.getElementById(id), canvas=$('view');
const gl=canvas.getContext('webgl2',{alpha:false,antialias:false,depth:false,stencil:false});
let resolveProgram,targets=[],spp=0,side=0,renderWidth=0,renderHeight=0;
let scene,program,gpu=[],pack,worker,revision=0,packId=0,msgTimer;
let yaw=-.75*Math.PI,pitch=-.15*Math.PI,speed=12,eye=[0,0,0],fov=45;
let dirty=true,lastMove=-1000,lowRes=false,frames=0,stamp=0,fps=0,prev=0;
const motion={forward:0,right:0,up:0,reset(){}};
const keys=new Set(),clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
function notice(text,ms=0){
  clearTimeout(msgTimer);$('notice').textContent=text;$('notice').hidden=!text;
  if(ms)msgTimer=setTimeout(()=>notice(''),ms);
}
function link(fragment,vertex){
  const program=gl.createProgram();
  for(const [type,source] of [[gl.VERTEX_SHADER,vertex||`#version 300 es
    void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0.,1.);}`],[gl.FRAGMENT_SHADER,fragment]]){
    const shader=gl.createShader(type);
    gl.shaderSource(shader,source);gl.compileShader(shader);
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program,shader);gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
  return program;
}
function init(){
  if(!gl)throw Error('浏览器无法启用 WebGL 2，请检查硬件加速');
  targets=[];spp=0;
  resolveProgram=link(`#version 300 es
    precision highp float;
    uniform highp usampler2D sums;
    uniform float divisor;
    uniform vec2 renderScale;
    out vec4 result;
    void main(){
      result=vec4(vec3(texelFetch(sums,ivec2(gl_FragCoord.xy*renderScale),0).rgb)/divisor,1.);
    }`);
  gl.useProgram(resolveProgram);
  gl.uniform1i(gl.getUniformLocation(resolveProgram,'sums'),4);
  depthTarget=null;
  detailProgram=link(detailFS,detailVS);
  program=link(viewShader);
  gl.useProgram(program);
  gl.uniform1i(loc('history'),4);
  gl.uniform1i(loc('detailColor'),5);gl.uniform1i(loc('detailDepth'),6);
  ['bricks','blocks','faces','atlas'].forEach((n,i)=>gl.uniform1i(loc(n),i));
}
function loc(n){return gl.getUniformLocation(program,n)}
function upload(i,format,w,h,type,kind,data){
  if(Math.max(w,h)>gl.getParameter(gl.MAX_TEXTURE_SIZE))throw Error('纹理超出设备限制，请拆分投影');
  const t=gl.createTexture();
  gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,t);
  for(const key of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,key,gl.NEAREST);
  gl.texImage2D(gl.TEXTURE_2D,0,format,w,h,0,type,kind,data);
  if(gl.getError()!==gl.NO_ERROR){gl.deleteTexture(t);throw Error('上传场景失败，请检查可用显存')}
  return t;
}
function bind(t,i){gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,t)}
async function display(next){
  const ticket=++revision;
  const [mat,items]=await Promise.all([
    materials(next.names,next.props,pack,gl.getParameter(gl.MAX_TEXTURE_SIZE)),makeDetails(next,pack)
  ]);
  if(ticket!==revision)return;
  const fresh=next!==scene, list=fresh?[]:gpu.slice(0,2);
  try{
    if(fresh){
      list.push(upload(0,gl.R32UI,next.width,next.table.length/next.width,gl.RED_INTEGER,gl.UNSIGNED_INT,next.table));
      list.push(upload(1,gl.RGBA32UI,next.dataWidth,next.rows,gl.RGBA_INTEGER,gl.UNSIGNED_INT,null));
      next.pages.forEach((page,i)=>{
        const y=i*16,h=Math.min(16,next.rows-y);
        gl.texSubImage2D(gl.TEXTURE_2D,0,0,y,next.dataWidth,h,gl.RGBA_INTEGER,gl.UNSIGNED_INT,page);
        if(gl.getError()!==gl.NO_ERROR)throw Error('设备无法容纳投影纹理');
      });
    }
    list.push(upload(2,gl.RGBA16UI,256,mat.faces.length/1024,gl.RGBA_INTEGER,gl.UNSIGNED_SHORT,mat.faces));
    const a=mat.canvas;
    list.push(upload(3,gl.RGBA8,a.width,a.height,gl.RGBA,gl.UNSIGNED_BYTE,a.getContext('2d').getImageData(0,0,a.width,a.height).data));
  }catch(e){
    list.slice(fresh?0:2).forEach(t=>gl.deleteTexture(t));gpu.forEach(bind);throw e;
  }
  gpu.slice(fresh?0:2).forEach(t=>gl.deleteTexture(t));gpu=list;
  uploadDetails(items);
  scene=next;
  $('entityCount').textContent=scene.entities.length.toLocaleString();
  $('signCount').textContent=scene.boards.length.toLocaleString();
  scene.mib=((next.table.byteLength+next.dataWidth*next.rows*16+mat.faces.byteLength+mat.canvas.width*mat.canvas.height*4)/1048576).toFixed(2);
  $('title').textContent=next.name;
  $('info').textContent=next.dims.join(' × ')+'　·　'+next.count.toLocaleString()+' 方块';
  if(fresh){fit();notice('')}
  dirty=true;
}
function load(file){
  motion.reset();
  document.activeElement.blur();
  if(file&&!/\.litematic$/i.test(file.name))return notice('请选择 .litematic 文件',4000);
  worker?.terminate();revision++;
  const url=URL.createObjectURL(new Blob(['('+workerMain.toString()+')('+demo.toString()+')'],{type:'text/javascript'}));
  const w=worker=new Worker(url);URL.revokeObjectURL(url);
  notice('正在读取投影…');
  w.onerror=e=>{notice('读取失败 · '+e.message,6000);w.terminate()};
  w.onmessage=async({data})=>{
    if(w!==worker)return;
    if(data.message)return notice(data.message);
    w.terminate();worker=null;
    if(data.error)return notice(data.error,6000);
    data.name=file?.name||'灯塔岛 · 示例';
    pending=data;
    try{await display(data)}catch(e){notice(e.message,6000)}finally{if(pending===data)pending=null}
  };
  w.postMessage({file,maxSize:gl.getParameter(gl.MAX_TEXTURE_SIZE)});
}
let pending=null;
function resource(msg){$('resource').textContent=$('mat').textContent=msg}
async function applyPack(blob,label,id){
  const next=await textures(blob);
  if(id!==packId)return;
  pack=next;
  if(pending||scene)await display(pending||scene);
  if(id===packId)resource(label+' · '+next.entries.size+' 张贴图');
}
function cache(action,value){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('tuff-resources',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('client');
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{
      const db=req.result,store=db.transaction('client',action==='read'?'readonly':'readwrite').objectStore('client');
      const op=action==='read'?store.get('release'):store.put(value,'release');
      op.onsuccess=()=>resolve(op.result);op.onerror=()=>reject(op.error);db.close();
    };
  });
}
async function verified(blob,sha){
  const digest=await crypto.subtle.digest('SHA-1',await blob.arrayBuffer());
  if([...new Uint8Array(digest)].map(n=>n.toString(16).padStart(2,'0')).join('')!==sha)throw Error('SHA-1 校验失败');
  return blob;
}
let download;
function beginPack(){
  download?.abort();
  $('jarProgress').hidden=true;
  return ++packId;
}
async function downloadJar(client,id){
  const bar=$('jarProgress'),mib=n=>(n/1048576).toFixed(1);
  const controller=download=new AbortController();
  let received=0,last=-Infinity;
  function report(){
    bar.value=received;
    resource('下载 JAR · '+Math.floor(received/client.size*100)+'% · '+mib(received)+' / '+mib(client.size)+' MiB');
  }
  bar.max=client.size;report();bar.hidden=false;
  try{
    const res=await fetch(client.url,{cache:'no-cache',signal:controller.signal});
    if(!res.ok)throw Error('HTTP '+res.status);
    const reader=res.body.getReader(),parts=[];
    for(;;){
      const {value,done}=await reader.read();
      if(id!==packId)throw Error('已切换材质');
      if(done)break;
      received+=value.byteLength;
      if(received>client.size){controller.abort();throw Error('客户端大小异常')}
      parts.push(value);
      const now=performance.now();
      if(now-last>=80||received===client.size){report();last=now}
    }
    return new Blob(parts);
  }finally{
    if(id===packId){bar.hidden=true;download=null}
  }
}
async function official(){
  const id=beginPack();
  resource('检查 Mojang 最新正式版…');
  const saved=await cache('read').catch(()=>null);
  if(id!==packId)return;
  const fetchBlob=async(url,ms=20000)=>{
    const r=await fetch(url,{cache:'no-cache',signal:AbortSignal.timeout(ms)});
    if(!r.ok)throw Error('HTTP '+r.status);
    return r.blob();
  };
  let item;
  try{
    const manifest=JSON.parse(await (await fetchBlob('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json')).text());
    const version=manifest.versions.find(v=>v.id===manifest.latest.release);
    if(!version||!version.url.startsWith('https://piston-meta.mojang.com/'))throw Error('无效版本地址');
    const meta=await verified(await fetchBlob(version.url),version.sha1);
    const client=JSON.parse(await meta.text()).downloads.client;
    if(!client.url.startsWith('https://piston-data.mojang.com/'))throw Error('无效客户端地址');
    if(id!==packId)return;
    const cached=saved?.sha===client.sha1;
    const blob=cached?saved.blob:await downloadJar(client,id);
    if(id!==packId)return;
    resource('Mojang '+version.id+(cached?' · 校验缓存':' · 校验 JAR'));
    if(blob.size!==client.size)throw Error('客户端文件不完整');
    await verified(blob,client.sha1);
    if(id!==packId)return;
    item={version:version.id,sha:client.sha1,blob};
    if(!cached)cache('save',item).catch(()=>{});
  }catch(e){
    if(id!==packId)return;
    if(saved)try{await verified(saved.blob,saved.sha);item={...saved,version:saved.version+' 缓存'}}catch{}
    if(id!==packId)return;
    if(!item){resource((pack?'保留原材质':'基础配色')+' · 更新失败，可在设置中重试');return}
  }
  if(id===packId)await applyPack(item.blob,'Mojang '+item.version,id);
}
function update(){official().catch(e=>resource('材质加载失败 · '+e.message))}
function basis(){
  const c=Math.cos(yaw),s=Math.sin(yaw),p=Math.cos(pitch),q=Math.sin(pitch);
  return [[p*c,q,p*s],[-s,0,c],[-q*c,p,-q*s]];
}
function fit(){
  if(!scene)return;
  const half=scene.dims.map(x=>x/2),axes=basis(),tan=Math.tan(fov*Math.PI/360);
  let distance=.1;
  for(let k=0;k<8;k++){
    const [depth,r,u]=axes.map(v=>v.reduce((a,b,i)=>a+b*half[i]*(k&(1<<i)?1:-1),0));
    distance=Math.max(distance,Math.max(Math.abs(r)*canvas.clientHeight/canvas.clientWidth,Math.abs(u))/tan-depth);
  }
  eye=half.map((x,i)=>x-distance*1.08*axes[0][i]);dirty=true;
}
function ensureTargets(w,h){
  if(targets.length===2&&targets[0].w>=w&&targets[0].h>=h)return;
  for(const t of targets){gl.deleteFramebuffer(t.fbo);gl.deleteTexture(t.tex)}
  targets=[];
  for(let i=0;i<2;i++){
    const tex=upload(4,gl.RGBA16UI,w,h,gl.RGBA_INTEGER,gl.UNSIGNED_SHORT,null);
    const fbo=gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,tex,0);
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)
      throw Error('设备不支持采样累积缓冲区');
    targets.push({w,h,tex,fbo});
  }
}
// Visit the four quadrants before refining each one. Every grid point occurs once.
function offset(i,n){
  let x=0,y=0;
  for(let bit=n>>1;bit;bit>>=1,i>>=2){
    if((i^(i>>1))&1)x+=bit;
    if(i&1)y+=bit;
  }
  return [((x^(n>>1))+.5)/n-.5,((y^(n>>1))+.5)/n-.5];
}
function position(){
  $('position').textContent='XYZ　'+eye.map((x,i)=>(x+scene.low[i]).toFixed(1)).join('　')+'　 /　'+Number(speed.toPrecision(3))+' 格/秒';
}
function draw(goal){
  // Keep the presentation surface stable. Only the active viewport shrinks
  // during motion, so the first input after refinement needs no allocation.
  const cw=canvas.clientWidth,ch=canvas.clientHeight;
  const scale=Math.min(devicePixelRatio,2,2560/Math.max(cw,ch));
  const width=Math.max(1,Math.round(cw*scale)),height=Math.max(1,Math.round(ch*scale));
  if(canvas.width!==width)canvas.width=width;
  if(canvas.height!==height)canvas.height=height;
  const factor=lowRes?+$('scale').value:1;
  const w=Math.max(1,Math.round(width*factor)),h=Math.max(1,Math.round(height*factor));
  if(w!==renderWidth||h!==renderHeight)spp=0;
  renderWidth=w;renderHeight=h;
  ensureTargets(width,height);
  const batch=Math.min(goal-spp,spp===0?1:4),points=[];
  for(let i=0;i<batch;i++)points.push(...offset(spp+i,Math.sqrt(goal)));
  const have=renderDetails(w,h,basis());
  gl.bindFramebuffer(gl.FRAMEBUFFER,targets[side].fbo);
  gl.viewport(0,0,w,h);
  gl.useProgram(program);
  gl.uniform1i(loc('details'),have);
  bind(targets[1-side].tex,4);
  gl.uniform1i(loc('restart'),spp===0);
  gl.uniform1i(loc('batch'),batch);
  gl.uniform2fv(loc('jitter[0]'),points);
  gl.uniform1f(loc('aoStrength'),$('ao').checked?+$('strength').value/100:0);
  const [front,right,up]=basis();
  gl.uniform2f(loc('size'),w,h);gl.uniform1f(loc('zoom'),Math.tan(fov*Math.PI/360));
  gl.uniform3iv(loc('extent'),scene.dims);gl.uniform3iv(loc('grid'),scene.grid);
  gl.uniform3fv(loc('eye'),eye);gl.uniform3fv(loc('front'),front);
  gl.uniform3fv(loc('rightDir'),right);gl.uniform3fv(loc('up'),up);
  gl.uniform3fv(loc('sky'),$('sky').value.slice(1).match(/../g).map(v=>parseInt(v,16)/255));
  gl.drawArrays(gl.TRIANGLES,0,3);
  spp+=batch;
  gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  gl.viewport(0,0,width,height);
  gl.useProgram(resolveProgram);
  gl.uniform2f(gl.getUniformLocation(resolveProgram,'renderScale'),w/width,h/height);
  bind(targets[side].tex,4);
  gl.uniform1f(gl.getUniformLocation(resolveProgram,'divisor'),255*spp);
  gl.drawArrays(gl.TRIANGLES,0,3);
  side=1-side;frames++;
  position();
  $('samples').textContent=lowRes?'移动 · 1 spp':spp+' / '+goal+' spp';
}
function frame(now){
  const dt=clamp((now-prev)/1000,0,.1);prev=now;
  const held=(...args)=>Number(args.some(k=>keys.has(k)));
  const a=held('KeyW','ArrowUp')-held('KeyS','ArrowDown')+motion.forward;
  const b=held('KeyD','ArrowRight')-held('KeyA','ArrowLeft')+motion.right;
  const u=held('Space')-held('ShiftLeft','ShiftRight')+motion.up;
  const length=Math.hypot(a,b,u);
  if(scene&&length){
    const d=speed*dt/Math.max(1,length),c=Math.cos(yaw),s=Math.sin(yaw);
    eye[0]+=(a*c-b*s)*d;eye[1]+=u*d;eye[2]+=(a*s+b*c)*d;
    lastMove=now;dirty=true;
  }
  const moving=now-lastMove<170;
  if(lowRes!==moving){lowRes=moving;dirty=true}
  const goal=lowRes?1:+$('still').value;
  if(dirty){spp=0;dirty=false}
  if(scene&&!gl.isContextLost()&&spp<goal){
    try{draw(goal)}catch(e){notice(e.message);spp=goal;gl.bindFramebuffer(gl.FRAMEBUFFER,null)}
  }
  if(now-stamp>500){
    fps=Math.round(frames*1000/(now-stamp));frames=0;stamp=now;
    if(scene)$('stats').textContent=(lowRes||spp<goal?fps+' FPS':'静止 · 已缓存')+'　'+renderWidth+' × '+renderHeight+'\n采样 '+spp+' / '+goal+' spp　AO '+($('ao').checked?$('strength').value+'%':'关')+'\n区域 '+scene.regions+'　砖块 '+scene.bricks.toLocaleString()+'\n实体 '+scene.entities.length+'　告示牌 '+scene.boards.length+'\n纹理 '+scene.mib+' MiB　方块类型 '+(scene.names.length-1);
  }
  requestAnimationFrame(frame);
}
function options(){motion.reset();document.activeElement.blur();document.exitPointerLock?.();$('settings').hidden=!$('settings').hidden;keys.clear()}
function debug(){$('stats').hidden=!$('debug').checked}
$('fit').onclick=fit;$('options').onclick=options;$('debug').onchange=debug;
$('latest').onclick=update;
$('example').onclick=()=>{load(null);options()};
$('open').onclick=()=>$('file').click();$('local').onclick=()=>$('jar').click();
function choose(f){
  if(!f)return;
  if(/\.(jar|zip)$/i.test(f.name)){
    const id=beginPack();
    resource('读取 '+f.name);
    applyPack(f,f.name,id).catch(e=>{if(id===packId)resource('导入失败 · '+e.message)});
  }
  else load(f);
}
for(const n of ['file','jar'])$(n).onchange=e=>{choose(e.target.files[0]);e.target.value=''};
$('fov').oninput=()=>{fov=+$('fov').value;$('angle').textContent=fov+'°';dirty=true};$('fov').oninput();
$('entities').onchange=$('signs').onchange=$('still').onchange=$('scale').onchange=$('sky').oninput=()=>dirty=true;
$('ao').onchange=$('strength').oninput=()=>{
  $('strength').disabled=!$('ao').checked;
  $('amount').textContent=$('strength').value+'%';
  dirty=true;
};
$('strength').oninput();
window.onresize=()=>dirty=true;
document.onkeydown=e=>{
  if(e.ctrlKey&&e.code==='KeyO'){e.preventDefault();if(!e.repeat)$('file').click();return}
  if(e.altKey||e.ctrlKey||e.metaKey)return;
  if(e.code==='F2'||e.code==='F3'){
    e.preventDefault();if(!e.repeat)e.code==='F2'?options():$('debug').click();return;
  }
  if(e.code==='Escape'&&!$('settings').hidden)options();
  if(e.target.tagName==='INPUT'||e.target.tagName==='SELECT')return;
  if(e.code==='KeyF')fit();
  if(e.code==='Space'||e.code.startsWith('Arrow'))e.preventDefault();
  keys.add(e.code);
};
document.onkeyup=e=>keys.delete(e.code);
window.onblur=()=>{motion.reset();keys.clear();document.exitPointerLock?.()};
canvas.onclick=async e=>{
  if(e.pointerType==='touch'||e.sourceCapabilities?.firesTouchEvents||(!e.pointerType&&document.body.classList.contains('touch')))return;
  $('settings').hidden=true;document.activeElement.blur();
  try{await canvas.requestPointerLock()}catch{notice('无法锁定鼠标，请使用右键拖动',3000)}
};
canvas.oncontextmenu=e=>e.preventDefault();
document.onpointerlockchange=()=>{const locked=document.pointerLockElement===canvas;$('aim').hidden=!locked;$('help').hidden=locked;keys.clear()};
canvas.onmousemove=e=>{
  if(document.pointerLockElement!==canvas&&!(e.buttons&2))return;
  yaw+=e.movementX*.0015;pitch=clamp(pitch-e.movementY*.0015,-1.56,1.56);
  lastMove=performance.now();dirty=true;
};
function adjustSpeed(steps){
  speed=clamp(speed*1.25**steps,.01,100000);
  $('rate').textContent=Number(speed.toPrecision(3))+' 格/秒';
  if(scene)position();
}
canvas.onwheel=e=>{e.preventDefault();adjustSpeed(-Math.sign(e.deltaY))};
window.ondragover=e=>{e.preventDefault();$('drop').hidden=false};
window.ondragleave=e=>{if(!e.relatedTarget)$('drop').hidden=true};
window.ondrop=e=>{e.preventDefault();$('drop').hidden=true;for(const file of e.dataTransfer.files)choose(file)};
canvas.onwebglcontextlost=e=>{e.preventDefault();notice('WebGL 上下文丢失，正在恢复')};
canvas.onwebglcontextrestored=()=>{const old=scene;gpu=[];scene=null;init();if(old)display(old)};
try{init();load(null);requestAnimationFrame(frame);update()}catch(e){notice(e.message);console.error(e)}

if('serviceWorker' in navigator && /^https?:$/.test(location.protocol)){
  navigator.serviceWorker.register('./sw.js').catch(e=>console.warn('离线缓存未启用',e));
}
