function workerMain(demo){
'use strict';
const progress=message=>postMessage({message});
function requireData(ok,msg='投影数据不完整或格式错误'){if(!ok)throw Error(msg)}
const xyz=v=>[v?.x,v?.y,v?.z];
const decoder=new TextDecoder(),MiB=1048576;
// A sliding window. Offsets are JS Numbers, never truncated to 32 bits.
async function openNBT(file){
  const bytes=new Uint8Array(await file.slice(0,2).arrayBuffer());
  let stream=file.stream();
  if(bytes[0]===31&&bytes[1]===139)stream=stream.pipeThrough(new DecompressionStream('gzip'));
  const source=stream.getReader(),buffer=new Uint8Array(MiB);
  let chunk,at=0;
  return {
    view:new DataView(buffer.buffer),i:0,end:0,base:0,
    get pos(){return this.base+this.i},
    async fill(n){
      this.base+=this.i;
      buffer.copyWithin(0,this.i,this.end);
      this.end-=this.i;this.i=0;
      while(this.end<n){
        if(!chunk||at===chunk.length){
          const result=await source.read();requireData(!result.done,'文件提前结束');
          chunk=result.value;at=0;
        }
        const take=Math.min(chunk.length-at,buffer.length-this.end);
        buffer.set(chunk.subarray(at,at+take),this.end);
        at+=take;this.end+=take;
      }
    },
    async skip(n){
      requireData(n>=0);
      while(n>this.end-this.i){
        n-=this.end-this.i;this.i=this.end;
        await this.fill(1);
        if(this.base%(64*MiB)<65536)progress('扫描投影 · '+Math.round(this.base/MiB)+' MiB');
      }
      this.i+=n;
    },
    async finish(){
      while(!(await source.read()).done){} // Finish validating the gzip trailer.
    },
    async close(){await source.cancel().catch(()=>{})}
  };
}
function entity(e){
  const pos=e.Pos,id=(e.id||'').replace(/^minecraft:/,'');
  if(!id||!Array.isArray(pos)||pos.length!==3||!pos.every(Number.isFinite)||e.Invisible)return;
  const item=e.Item?.id||e.item?.id||e.BlockState?.Name||e.block_state?.Name||'';
  return [id,...pos,e.Rotation?.[0]||0,e.Rotation?.[1]||0,(e.IsBaby||e.Small||e.Age<0) ? .5 : 1,
          item.replace(/^minecraft:/,''),e.Facing??e.facing??3,e.Size||0];
}
async function parse(file){
  const r=await openNBT(file),v=r.view,fixed=[0,1,2,4,8,4,8];
  async function string(keep){
    if(r.end-r.i<2)await r.fill(2);
    const n=v.getUint16(r.i);r.i+=2;
    if(r.end-r.i<n)await r.fill(n);
    r.i+=n;
    if(keep)return decoder.decode(new Uint8Array(v.buffer,r.i-n,n));
  }
  const ignore=new Set(['PendingBlockTicks','PendingFluidTicks','Metadata','Items','Brain','Attributes','attributes','UUID','Motion']);
  async function tag(t,keep,name,depth){
    requireData(depth<128 && t>0 && t<=12);
    if(t<7){
      if(r.end-r.i<fixed[t])await r.fill(fixed[t]);
      const i=r.i;r.i+=fixed[t];
      if(!keep)return;
      switch(t){
        case 1:return v.getInt8(i);
        case 2:return v.getInt16(i);
        case 3:return v.getInt32(i);
        case 5:return v.getFloat32(i);
        case 6:return v.getFloat64(i);
      }
      return;
    }
    if(t===8)return string(keep);
    if(t===10){
      const obj=keep?Object.create(null):null;
      while(true){
        if(r.i===r.end)await r.fill(1);
        const child=v.getUint8(r.i++);if(!child)break;
        const k=await string(keep),take=keep&&(name==='Regions'||!ignore.has(k));
        const value=await tag(child,take,k,depth+1);
        if(take)obj[k]=value;
      }
      return obj;
    }
    if(r.end-r.i<5)await r.fill(t===9?5:4);
    const kind=t===9?v.getUint8(r.i++):0,n=v.getInt32(r.i);r.i+=4;
    requireData(n>=0);
    if(t!==9){
      const offset=r.pos;
      await r.skip(n*(t===7?1:t===11?4:8));
      if(keep&&t===12)return {n,offset};
      return;
    }
    if(!keep&&fixed[kind])return r.skip(n*fixed[kind]);
    const list=keep?[]:null;
    for(let i=0;i<n;i++){
      let value=await tag(kind,keep,'',depth+1);
      if(!keep)continue;
      if(name==='Entities'){
        if(!(i%8192))progress('读取实体 · '+i+' / '+n);
        value=entity(value);if(!value)continue;
      }
      if(name==='TileEntities'&&!/sign$/.test(value?.id||''))continue;
      list.push(value);
    }
    return list;
  }
  try{
    await r.fill(1);requireData(v.getUint8(r.i++)===10,'请选择 Litematica 文件');
    await string(false);
    const regions=Object.values((await tag(10,true,'',0)).Regions||{});
    requireData(regions.length,'没有找到投影区域');
    await r.finish();
    // Numeric region names can change Object.values order. Replay in file order.
    return regions.sort((a,b)=>(a.BlockStates?.offset??Infinity)-(b.BlockStates?.offset??Infinity));
  }finally{await r.close()}
}

// At most one eight-layer band stays expanded. A later overlapping region
// expands only bricks it touches, preserving non-air cells from earlier ones.
async function volume(file,maxSize){
  const regions=file?await parse(file):[demo()];
  const low=[Infinity,Infinity,Infinity],high=low.map(x=>-x);
  let total=0;
  for(const r of regions){
    const size=xyz(r.Size),pos=xyz(r.Position);
    requireData(size.every(n=>Number.isInteger(n)&&n)&&pos.every(Number.isInteger));
    r.d=size.map(Math.abs);r.start=pos.map((n,i)=>n+Math.min(0,size[i]+1));
    for(let i=0;i<3;i++){
      low[i]=Math.min(low[i],r.start[i]);high[i]=Math.max(high[i],r.start[i]+r.d[i]);
    }
    total+=r.d[0]*r.d[1]*r.d[2];
  }
  const dims=high.map((x,i)=>x-low[i]),grid=dims.map(n=>Math.ceil(n/8));
  const [gx,gy,gz]=grid,cells=gx*gy*gz;
  const width=Math.min(maxSize,Math.max(2048,Math.ceil(cells/maxSize)));
  requireData(cells<=width*maxSize,'场景索引超过此设备的 WebGL 纹理容量');
  const table=new Uint32Array(Math.ceil(cells/width)*width);
  const signIds=[false],names=['air'],props=[{}],ids=new Map(),entities=[],signs=new Map();
  const dataWidth=Math.min(maxSize,8192),rowWords=dataWidth*4,pageSize=rowWords*16,pages=[];
  const wordLimit=Math.min(2**29,rowWords*maxSize);
  let used=0,count=0,done=0,bricks=0;
  function block(name,p={}){
    name=name.replace(/^minecraft:/,'');
    if(/^(air|cave_air|void_air|structure_void|light)$/.test(name))return 0;
    const key=name+JSON.stringify(p);
    if(!ids.has(key)){
      requireData(names.length<65536,'单个投影的方块状态超过 16 位索引容量');
      ids.set(key,names.length);names.push(name);props.push(p);signIds.push(name.endsWith('_sign'));
    }
    return ids.get(key);
  }
  function push(value){
    if(used>=wordLimit)throw Error('压缩数据超过设备可寻址的纹理容量');
    if(!(used%pageSize))pages.push(new Uint32Array(pageSize));
    pages.at(-1)[used++%pageSize]=value;
  }
  const read=i=>pages[Math.floor(i/pageSize)][i%pageSize];
  function expand(a,code){
    const mode=code>>>29;
    if(!mode){a.fill(code);return}
    const bits=1<<(mode-1),base=code&0x1fffffff;
    for(let i=0;i<512;i++){
      const j=i*bits,id=read(base+(j>>5))>>>(j&31)&((1<<bits)-1);
      a[i]=bits===16?id:read(base+16*bits+(id>>1))>>>((id&1)*16)&65535;
    }
  }
  const band=new Map(),pool=[],index=new Int32Array(65536).fill(-1),pal=new Uint16Array(512);
  function flush(){
    for(const [key,a] of band){
      let n=0;
      for(let j=0;j<512;j++){
        const id=a[j];if(index[id]<0){pal[n]=id;index[id]=n++}
      }
      if(n===1)table[key]=pal[0];
      else{
        const log=n<=2?0:n<=4?1:n<=16?2:n<=256?3:4;
        table[key]=used|((log+1)<<29);
        const bits=1<<log;
        let w=0,shift=0;
        for(let j=0;j<512;j++){
          w|=(log===4?a[j]:index[a[j]])<<shift;
          if((shift+=bits)===32){push(w);w=shift=0}
        }
        if(log<4)for(let j=0;j<n;j+=2)push(pal[j]|(pal[j+1]<<16));
      }
      for(let j=0;j<n;j++)index[pal[j]]=-1;
      pool.push(a);
    }
    band.clear();
  }
  let prevKey=-1,a;
  function set(x,y,z,sid){
    const key=(x>>3)+gx*((z>>3)+gz*(y>>3));
    if(prevKey!==key){
      prevKey=key;a=band.get(key);
      if(!a){
        a=pool.pop()||new Uint16Array(512);
        if(!table[key])bricks++;
        expand(a,table[key]);band.set(key,a);
      }
    }
    const i=(x&7)+8*(z&7)+64*(y&7);
    if(!a[i])count++;
    a[i]=sid;
    if(signIds[sid]){
      const k=[x,y,z].join();
      signs.set(k,{x,y,z,sid,text:signs.get(k)?.text});
    }
  }
  const reader=file?await openNBT(file):null;
  try{
    for(const r of regions){
      const [sx,sy,sz]=r.d,[ox,oy,oz]=r.start.map((v,i)=>v-low[i]);
      if(r.demo){r.demo((x,y,z,id)=>set(x,y,z,block(id)));flush();break}
      for(const e of r.Entities||[]){
        // Some writers store entities relative to the first selected corner.
        for(let k=0;k<3;k++){
          const size=xyz(r.Size)[k];
          if(size<0&&e[k+1]<0)e[k+1]+=-size-1;
          e[k+1]+=r.start[k]-low[k];
        }
        entities.push(e);
      }
      for(const t of r.TileEntities||[]){
        const x=t.x+ox,y=t.y+oy,z=t.z+oz;
        signs.set([x,y,z].join(),{x,y,z,text:t});
      }
      const p=r.BlockStatePalette,words=r.BlockStates;
      if(!words?.n && !p?.length)continue;
      requireData(p?.length&&words);
      const lut=Uint16Array.from(p,q=>block(q.Name,q.Properties));
      const bits=Math.max(2,Math.ceil(Math.log2(lut.length))),mask=(1<<bits)-1;
      const volume=sx*sy*sz;
      if(!words.n&&p.length===1&&!lut[0])continue;
      requireData(words.n*64>=volume*bits,'方块数据长度异常');
      await reader.skip(words.offset-reader.pos);
      let x=0,z=0,y=0,pending=0,nBits=0,processed=0;
      const view=reader.view;
      for(let left=Math.ceil(volume*bits/64);left>0;){
        const n=Math.min(left,8192);
        if(reader.end-reader.i<n*8)await reader.fill(n*8);
        let start=reader.i;reader.i+=n*8;left-=n;
        // Java longs are big endian; Litematica places the first index in the low bits.
        for(let j=0;j<n*2;j++){
          const w=view.getUint32(start+4*(j^1));
          let shift=0;
          while(shift+bits-nBits<=32 && processed<volume){
            const id=(pending|((w>>>shift)<<nBits))&mask;
            shift+=bits-nBits;nBits=0;pending=0;
            const sid=lut[id];
            if(sid)set(ox+x,oy+y,oz+z,sid);
            else if(sid===undefined)throw Error('调色板索引超出范围');
            processed++;
            if(++x===sx){
              x=0;
              if(++z===sz){
                z=0;y++;
                if(!((oy+y)&7)){flush();prevKey=-1}
              }
            }
          }
          nBits=32-shift;pending=nBits?w>>>shift:0;
        }
        if(left%262144<8192 && (left||!r.Entities?.length))progress('压缩方块 · '+Math.floor((done+processed)/total*100)+'%');
      }
      done+=volume;flush();prevKey=-1;
    }
  }finally{if(reader)await reader.close()}
  const boards=Array.from(signs.values()).filter(t=>t.sid);
  requireData(count||entities.length||boards.length,'没有可显示的方块或实体');
  const rows=Math.max(1,Math.ceil(used/rowWords));
  return {dims,grid,low,table,width,dataWidth,rows,pages,names,props,count,bricks,regions:regions.length,entities,boards};
}
onmessage=async({data})=>{
  try{
    const s=await volume(data.file,data.maxSize);
    postMessage(s,[s.table.buffer,...s.pages.map(a=>a.buffer)]);
  }catch(error){postMessage({error:error.message})}
};

}
