// Use the ZIP central directory to read just the PNGs needed by this scene.
async function textures(file){
  const bytes=await file.arrayBuffer(),v=new DataView(bytes);
  const u16=i=>v.getUint16(i,true),u32=i=>v.getUint32(i,true);
  let end=bytes.byteLength-22;
  while(end>=Math.max(0,bytes.byteLength-65557)&&u32(end)!==0x06054b50)end--;
  if(end<0||u32(end)!==0x06054b50)throw Error('无法读取 ZIP 目录');
  const entries=new Map(),decoder=new TextDecoder();
  let p=u32(end+16);
  for(let i=0;i<u16(end+10);i++){
    if(u32(p)!==0x02014b50)throw Error('不支持此 ZIP 格式');
    const n=u16(p+28),path=decoder.decode(new Uint8Array(bytes,p+46,n));
    const m=path.match(/^assets\/minecraft\/textures\/blocks?\/([^/]+)\.png$/);
    const extra=path.match(/^assets\/minecraft\/textures\/((?:entity|item)\/.+)\.png$/);
    if(extra&&u32(p+24)<4194304)entries.set(extra[1],{start:u32(p+42),length:u32(p+20),type:u16(p+10)});
    if(m && u32(p+24)<4194304)entries.set(m[1],{start:u32(p+42),length:u32(p+20),type:u16(p+10)});
    p+=46+n+u16(p+30)+u16(p+32);
  }
  if(!entries.size)throw Error('未找到 assets/minecraft/textures/block 下的 PNG');
  return {entries,async bitmap(name){
    const {start,length,type}=entries.get(name);
    const offset=start+30+u16(start+26)+u16(start+28);
    let blob=file.slice(offset,offset+length);
    if(type===8){
      const reader=blob.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
      const parts=[];let size=0;
      for(;;){
        const {value,done}=await reader.read();if(done)break;
        if((size+=value.length)>4194304){reader.cancel();throw Error('纹理过大')}
        parts.push(value);
      }
      blob=new Blob(parts);
    }
    return createImageBitmap(blob);
  }};
}
const colors={white:'e5e7e5',light_gray:'999e9b',gray:'53585d',black:'242731',red:'be4337',orange:'ee8636',pink:'e68fa9',yellow:'ffc450',lime:'92c950',green:'557532',light_blue:'62b8da',blue:'365699',cyan:'298988',purple:'7c429d',magenta:'c357bf',brown:'744933'};
function shade(name){
  for(const [key,value] of Object.entries(colors))if(name.startsWith(key+'_'))return value;
  for(const [pattern,c] of [
    [/water/,'3978bf'],[/lava|fire/,'fe7428'],[/glass|ice/,'afd5e3'],[/grass_block_side/,'89654b'],
    [/grass|moss/,'83ad52'],[/spruce_leaves/,'2f6a50'],[/leaves|vine|bamboo/,'509045'],
    [/blackstone|obsidian|coal/,'32303c'],[/deepslate|basalt|anvil/,'545664'],[/brick(?!s)|granite/,'af6053'],
    [/sand|end_stone|birch/,'e3cf9d'],[/quartz|snow|calcite/,'eeeae4'],[/dirt|mud|soul/,'886246'],
    [/copper/,'be7955'],[/diamond|prismarine/,'50b9b3'],[/gold|torch|glowstone|lamp/,'f3bc58'],
    [/nether|redstone|crimson/,'a63531'],[/iron|diorite/,'bec2bd'],[/log|spruce|dark_oak/,'705139'],
    [/oak|planks|wood|chest|barrel/,'bb915e'],[/stone|slate|gravel/,'888b92']
  ])if(pattern.test(name))return c;
  let h=0;for(const c of name)h=(31*h+c.charCodeAt())|0;
  return ((h&0x3f3f3f)+0x72727a).toString(16);
}
async function materials(names,props,pack,maxSize){
  const ids=new Map(),jobs=[],faces=new Uint16Array(Math.ceil(names.length/256)*256*4);
  function tile(name,side){
    const base=name.replace(/_(stairs|slab|wall|fence|button|pressure_plate)$/,'');
    const choices=[name+'_'+side,...(side!=='side'?[name+'_end']:[]),name,name+'_still',name+'_side',name+'_front',base,base+'_planks',base+'s'];
    const image=choices.find(s=>pack?.entries.has(s));
    const key=image||((name==='grass_block'||name.endsWith('_log'))?name+'_'+side:name);
    if(!ids.has(key)){ids.set(key,jobs.length);jobs.push({image,key})}
    return ids.get(key);
  }
  names.forEach((n,i)=>{
    if(!i)return;
    const p=props[i];
    const submerged=p.waterlogged==='true'||/^(kelp|kelp_plant|seagrass|tall_seagrass|bubble_column)$/.test(n);
    const pure=/^(water|lava|bubble_column)$/.test(n),lava=n==='lava';
    const level=Number(p.level||0),amount=level>=8?8:8-level;
    // bits 0..2 material, 3..6 fluid amount, 7 lava, 8..11 shape, 12..13 facing
    const facing=['north','east','south','west'].indexOf(p.facing);
    const shape=n.endsWith('_sign')||pure?1:n.endsWith('_slab')&&p.type!=='double'?(p.type==='top'?3:2):
      n.endsWith('_stairs')?(p.half==='top'?5:4):n.endsWith('trapdoor')?(p.open==='true'?8:p.half==='top'?7:6):
      /^(chain|iron_bars|end_rod)$|_fence$/.test(n)?9:/chest$/.test(n)?10:
      /rail$|lichen|_carpet$/.test(n)?11:/seagrass|coral|kelp|flower|sapling/.test(n)?12:0;
    const kind=/glass|ice$/.test(n)?1:/glowstone|sea_lantern/.test(n)?2:0;
    const flags=kind|((pure?amount:submerged?8:0)<<3)|(lava?128:0)|(shape<<8)|(Math.max(0,facing)<<12);
    faces.set([tile(n,'side'),tile(n,'top'),tile(n,'bottom'),flags],i*4);
  });
  faces.set([tile('water_still','side'),tile('water_flow','side'),tile('lava_still','side'),tile('lava_flow','side')],0);
  const canvas=document.createElement('canvas');canvas.width=1024;canvas.height=Math.ceil(jobs.length/64)*16;
  if(canvas.height>maxSize||jobs.length>65536)throw Error('方块纹理种类过多');
  const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.imageSmoothingEnabled=false;
  let loaded=0;
  for(let i=0;i<jobs.length;i++){
    const {image,key}=jobs[i],x=(i%64)*16,y=(i>>6)*16;
    if(image)try{
      const bitmap=await pack.bitmap(image);
      ctx.drawImage(bitmap,0,0,bitmap.width,Math.min(bitmap.height,bitmap.width),x,y,16,16);bitmap.close();
      if(/leaves|grass_block_top|water_still|water_flow/.test(image)){
        const p=ctx.getImageData(x,y,16,16),t=image.startsWith('water_')?[.32,.62,1]:[.53,.85,.38];
        for(let k=0;k<p.data.length;k+=4)for(let c=0;c<3;c++)p.data[k+c]*=t[c];
        ctx.putImageData(p,x,y);
      }
      loaded++;continue;
    }catch{}
    const rgb=parseInt(shade(key),16),p=ctx.createImageData(16,16);
    for(let j=0;j<256;j++){
      let d=((j*1327^(j*j*13))%19)-9;
      if(key.includes('bricks') && (j%128<16||(j+(j>>7)*8)%16===0))d-=32;
      if(key==='grass_block_side'&&j<52)d+=24;
      p.data.set([(rgb>>16)+d,((rgb>>8)&255)+d,(rgb&255)+d,255],j*4);
    }
    ctx.putImageData(p,x,y);
  }
  return {canvas,faces,loaded};
}
