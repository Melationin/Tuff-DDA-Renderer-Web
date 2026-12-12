// Shared indexed desktop models expanded once per archetype, instanced by pose.
// Reversed infinite depth keeps depth precision at the camera on large scenes.
const detailVS=`#version 300 es
layout(location=0) in vec3 vertex;
layout(location=1) in vec2 uv;
layout(location=2) in vec3 normal;
layout(location=3) in vec3 origin;
layout(location=4) in vec3 pose;
uniform vec3 eye,front,rightDir,up;
uniform vec2 projection;
uniform bool distant;
out vec2 st;
out float light;
void main(){
  vec3 p=vertex*pose.z;
  p.xz=mat2(pose.x,pose.y,-pose.y,pose.x)*p.xz;
  p+=origin-eye;
  float z=dot(p,front);
  gl_Position=vec4(dot(p,rightDir)*projection.x,dot(p,up)*projection.y,.1-z,z);
  gl_PointSize=1.5;
  st=uv;
  light=distant?1.:.83+.17*normal.y-.08*abs(normal.x);
}`;
const detailFS=`#version 300 es
precision highp float;
uniform sampler2D image;
uniform vec3 tint;
in vec2 st;
in float light;
out vec4 rgba;
void main(){
  vec4 c=texture(image,st);
  if(c.a<.25)discard;
  rgba=vec4(c.rgb*tint*light,1.);
}`;
function componentText(v){
  if(v==null)return '';
  if(typeof v==='string'){
    if(/^\s*[\[{""]/.test(v))try{const data=JSON.parse(v);return typeof data==='string'?data:componentText(data)}catch{}
    return v.replace(/§./g,'');
  }
  if(Array.isArray(v))return v.map(componentText).join('');
  return typeof v==='object'?String(v.text??v.translate??'')+componentText(v.extra):String(v);
}
function signImage(wood,face,legacy){
  const canvas=document.createElement('canvas');canvas.width=256;canvas.height=128;
  const ctx=canvas.getContext('2d');ctx.imageSmoothingEnabled=false;
  ctx.fillStyle='#c18e52';ctx.fillRect(0,0,256,128);
  if(wood)ctx.drawImage(wood,0,0,256,128);
  const lines=face?.messages||legacy||[];
  ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='bold 23px "Microsoft YaHei",sans-serif';
  ctx.fillStyle='#'+(colors[face?.color]||'151515');
  if(face?.has_glowing_text){ctx.strokeStyle=face.color==='black'?'#eee':'#111';ctx.lineWidth=3}
  for(let i=0;i<4;i++){
    const line=componentText(lines[i]);
    if(face?.has_glowing_text)ctx.strokeText(line,128,23+27*i,244);
    ctx.fillText(line,128,23+27*i,244);
  }
  return canvas;
}
function cube(w,h,d,y=0,z=0,side=-1){
  const out=[];
  for(let k=0;k<6;k++){
    if(side>=0&&side!==k)continue;
    const a=k>>1,n=(k&1)?-1:1;
    for(const [u,v] of [[0,0],[1,0],[1,1],[0,0],[1,1],[0,1]]){
      const p=[0,0,0],normal=[0,0,0];normal[a]=n;p[a]=n*.5;
      p[a===0?2:0]=(u-.5)*n*(a===0?-1:1);
      p[a===1?2:1]=.5-v;
      out.push(p[0]*w,y+p[1]*h,z+p[2]*d,u,v,...normal);
    }
  }
  return out;
}
// Extrude the alpha silhouette. Each exposed edge samples its own opaque
// texel instead of stretching the full icon across the sides of a box.
function itemMesh(image,width,y){
  const canvas=document.createElement('canvas');
  const n=canvas.width=canvas.height=Math.min(128,image.width);
  const ctx=canvas.getContext('2d');
  ctx.imageSmoothingEnabled=false;
  ctx.drawImage(image,0,0,image.width,Math.min(image.height,image.width),0,0,n,n);
  const pixels=ctx.getImageData(0,0,n,n).data;
  const opaque=(i,j)=>i>=0&&j>=0&&i<n&&j<n&&pixels[4*(j*n+i)+3]>=64;
  const out=[],half=width/32,uvHeight=Math.min(1,image.width/image.height);
  const quad=[[0,0],[1,0],[1,1],[0,0],[1,1],[0,1]];
  for(const side of [-1,1])for(const [u,v] of quad){
    out.push((u-.5)*width,y+(.5-v)*width,side*half,u,v*uvHeight,0,0,side);
  }
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    if(!opaque(i,j))continue;
    for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]){
      if(opaque(i+dx,j+dy))continue;
      for(const [a,b] of quad){
        const x=i+.5+dx*.5+dy*(a-.5),row=j+.5+dy*.5-dx*(a-.5);
        out.push((x/n-.5)*width,y+(.5-row/n)*width,(2*b-1)*half,
                 (i+.5)/n,(j+.5)/n*uvHeight,dx,-dy,0);
      }
    }
  }
  return out;
}
function signPose(board,name,props){
  const hanging=name.includes('hanging'),wall=name.includes('wall');
  const yaw=wall?({south:0,west:90,north:180,east:270}[props.facing]||0):Number(props.rotation||0)*22.5;
  const a=yaw*Math.PI/180,s=Math.sin(a),c=Math.cos(a),off=wall&&!hanging?-.43:0;
  return [board.x+.5-s*off,board.y+(hanging?.4:wall?.5:.76),board.z+.5+c*off,c,s,1];
}
async function makeDetails(world,pack){
  const groups=new Map(),batches=[],images=new Map();
  function instance(key,type,item,pose){
    if(!groups.has(key))groups.set(key,{type,item,poses:[]});
    groups.get(key).poses.push(...pose);
  }
  for(const [id,x,y,z,yaw,pitch,scale,item,facing,size] of world.entities){
    const frame=id.endsWith('item_frame');
    // Primed TNT keeps its block orientation regardless of entity yaw.
    const angle=(id==='tnt'?0:frame?([0,0,180,0,90,270][facing]||0):yaw)*Math.PI/180;
    const c=Math.cos(angle),s=Math.sin(angle);
    const type=id.endsWith('_chest_boat')?'chest_boat':id.endsWith('_boat')?'boat':id;
    const factor=/^(slime|magma_cube)$/.test(id)?Math.max(1,size+1):scale;
    const sprite=/^(item|item_display|block_display|falling_block)$/.test(id);
    instance(sprite?type+'/'+item:type,type,sprite?item:'',[x,y,z,c,s,factor]);
    if(frame&&item)instance('frame/'+item,'frame_item',item,[x-.055*s,y,z+.055*c,c,s,.72]);
  }
  async function image(key){
    key=key.replace(/^block\//,'');
    if(!images.has(key)){
      let bitmap;
      const alt=key.replace('_temperate','').replace('entity/minecart/minecart','entity/minecart');
      const path=[key,alt].find(k=>pack?.entries.has(k));
      if(path)try{bitmap=await pack.bitmap(path)}catch{}
      images.set(key,bitmap);
    }
    return images.get(key);
  }
  function add(verts,poses,tex,name,sign=false,tint=0xffffff){
    batches.push({verts:new Float32Array(verts),poses,tex,name,sign,tint});
  }
  for(const {type,item,poses} of groups.values()){
    const transforms=new Float32Array(poses);
    const model=Object.hasOwn(entityModels,type)?entityModels[type]:null;
    if(model){
      for(const [path,tint,raw] of model){
        // The desktop export uses '-' for baked block faces. Vertex normal Y
        // distinguishes the cap batches from the four vertical faces.
        const cap=raw[6]>0?'top':raw[6]<0?'bottom':'side';
        const key=path!=='-'?path:type.includes('tnt')?'tnt_'+cap:
                  type.includes('furnace')?'furnace_front':'oak_planks';
        const tex=await image(key);
        add(Float32Array.from(raw,n=>n/4096),transforms,tex,type,false,tint);
      }
    }else{
      const sprite=item&&await image('item/'+item);
      const dropped=type==='item',width=dropped ? (sprite ? .525 : .35) : type==='frame_item' ? .8 : 1;
      const y=dropped ? .30 : 0;
      if(sprite){
        add(itemMesh(sprite,width,y),transforms,sprite,item);
      }else if(item&&pack?.entries.has(item+'_side')){
        for(const [face,sides] of [['top',[2]],['bottom',[3]],['side',[0,1,4,5]]]){
          const tex=await image(item+'_'+face)||await image(item+'_side');
          add(sides.flatMap(k=>cube(width,width,width,y,0,k)),transforms,tex,item);
        }
      }else{
        add(cube(width,width,width,y),transforms,item&&await image(item),item||type);
      }
    }
  }
  for(const b of world.boards){
    const name=world.names[b.sid],props=world.props[b.sid],t=b.text;
    const pose=new Float32Array(signPose(b,name,props));
    const wood=name.replace(/(_wall)?(_hanging)?_sign$/,'')+'_planks',tex=await image(wood);
    const width=name.includes('hanging')?.875:1;
    const board=cube(width,.5,.08);
    if(!/wall|hanging/.test(name))board.push(...cube(.105,.55,.105,-.5));
    if(name.includes('hanging'))for(const sign of [-1,1]){
      const chain=cube(.04,.36,.04,.43);
      for(let k=0;k<chain.length;k+=8)chain[k]+=.32*sign;
      board.push(...chain);
    }
    add(board,pose,tex,wood,true);
    if(!t)continue;
    for(let k=0;k<2;k++){
      const face=k?t.back_text:t.front_text;
      if(!face&&(k||!t.Text1))continue;
      const art=signImage(tex,face,[t.Text1,t.Text2,t.Text3,t.Text4]);
      add(cube(width,.5,.084,0,0,k?5:4),pose,art,wood,true);
    }
  }
  return batches;
}
let detailProgram,detailBuffers=[],detailTextures=[],detailBatches=[],depthTarget;
function uploadDetails(items){
  for(const b of detailBuffers)gl.deleteBuffer(b);
  for(const t of detailTextures)gl.deleteTexture(t);
  for(const b of detailBatches)gl.deleteVertexArray(b.vao);
  detailBuffers=[];detailTextures=[];detailBatches=[];
  const texCache=new Map(),bufferCache=new Map();
  function buffer(data){
    if(!bufferCache.has(data)){
      const buf=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW);
      detailBuffers.push(buf);bufferCache.set(data,buf);
    }else gl.bindBuffer(gl.ARRAY_BUFFER,bufferCache.get(data));
  }
  for(const item of items){
    const {verts,poses,tex,name,tint,sign}=item,vao=gl.createVertexArray();
    gl.bindVertexArray(vao);
    buffer(verts);
    for(let k=0;k<3;k++){
      gl.enableVertexAttribArray(k);gl.vertexAttribPointer(k,k===1?2:3,gl.FLOAT,false,32,[0,12,20][k]);
    }
    buffer(poses);
    for(let k=3;k<5;k++){
      gl.enableVertexAttribArray(k);gl.vertexAttribPointer(k,3,gl.FLOAT,false,24,(k-3)*12);gl.vertexAttribDivisor(k,1);
    }
    const key=tex||name;
    if(!texCache.has(key)){
      const texture=gl.createTexture();bind(texture,7);
      for(const v of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,v,gl.NEAREST);
      for(const v of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,v,gl.CLAMP_TO_EDGE);
      if(tex)gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,tex);
      else{
        const c=parseInt(shade(name),16);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([c>>16,c>>8,c,255]));
      }
      detailTextures.push(texture);texCache.set(key,texture);
    }
    detailBatches.push({vao,sign,texture:texCache.get(key),count:poses.length/6,n:verts.length/8,tint:[tint&255,(tint>>8)&255,(tint>>16)&255].map(v=>v/255)});
  }
  gl.bindVertexArray(null);
}
function renderDetails(w,h,axes){
  const have=detailBatches.some(b=>$(b.sign?'signs':'entities').checked);
  // Keep valid sampler bindings even if the scene has no detail geometry.
  const width=have?canvas.width:1,height=have?canvas.height:1;
  if(!depthTarget||depthTarget.w!==width||depthTarget.h!==height){
    if(depthTarget){
      gl.deleteFramebuffer(depthTarget.fbo);gl.deleteTexture(depthTarget.color);gl.deleteTexture(depthTarget.depth);
    }
    const color=upload(5,gl.RGBA8,width,height,gl.RGBA,gl.UNSIGNED_BYTE,null);
    const depth=upload(6,gl.DEPTH_COMPONENT24,width,height,gl.DEPTH_COMPONENT,gl.UNSIGNED_INT,null);
    const fbo=gl.createFramebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,color,0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.TEXTURE_2D,depth,0);
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('实体深度缓冲不可用');
    depthTarget={color,depth,w:width,h:height,fbo};
  }
  if(!have||spp!==0)return have;
  gl.bindFramebuffer(gl.FRAMEBUFFER,depthTarget.fbo);
  gl.useProgram(detailProgram);gl.viewport(0,0,w,h);
  gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.GREATER);gl.clearDepth(0);
  gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
  const u=n=>gl.getUniformLocation(detailProgram,n);
  gl.uniform1i(u('image'),7);
  for(const [i,key] of ['eye','front','rightDir','up'].entries())gl.uniform3fv(u(key),[eye,...axes][i]);
  const k=1/Math.tan(fov*Math.PI/360);
  gl.uniform2f(u('projection'),k*h/w,k);
  const distant=scene.entities.length>30000&&Math.hypot(...eye.map((x,i)=>x-scene.dims[i]/2))>Math.hypot(...scene.dims);
  for(const b of detailBatches){
    if(!$(b.sign?'signs':'entities').checked)continue;
    const points=!b.sign&&distant;
    gl.uniform1i(u('distant'),points);
    gl.uniform3fv(u('tint'),b.tint);
    gl.bindVertexArray(b.vao);bind(b.texture,7);
    gl.drawArraysInstanced(points?gl.POINTS:gl.TRIANGLES,0,points?1:b.n,b.count);
  }
  gl.bindVertexArray(null);gl.disable(gl.DEPTH_TEST);
  return true;
}
