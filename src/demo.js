// Original sample scene. Built through the same brick encoder as a file.
function demo(){
  return {Position:{x:0,y:0,z:0},Size:{x:39,y:36,z:35},demo(put){
    const set=(x,y,z,id)=>put(x+19,y,z+17,id);
    const disk=(x,y,z,r,id)=>{
      for(let i=-r;i<=r;i++)for(let j=-r;j<=r;j++)if(i*i+j*j<=r*r+1)set(x+i,y,z+j,id);
    };
    for(let x=-18;x<=18;x++)for(let z=-16;z<=16;z++){
      const d=Math.hypot(x,z*1.18)+Math.sin(.7*x+z*.4)+Math.cos(z*.8);
      const h=Math.floor(9-d*.29+Math.cos(x*.35)*.65);
      if(d>17)continue;
      for(let y=Math.max(0,Math.floor(d*.22));y<=h;y++)set(x,y,z,y===h?(h<6?'sand':'grass_block'):y<h-2?'deepslate':'stone');
    }
    for(let y=7;y<35;y++){
      let r=y<11?6:y<17?5:y<25?4:y<27?6:y<31?4:y<32?5:y<33?4:y<34?2:1;
      disk(-2,y,-2,r,y<11||y===25?'stone_bricks':y===26||y===31?'blackstone':y>=27&&y<31?'yellow_concrete':y>=32||y>=17&&y<21?'red_concrete':'white_concrete');
      if(y>=27&&y<=30)for(let s of [-4,4])for(let a of [-2,2]){
        set(s-2,y,a-2,'blackstone');set(a-2,y,s-2,'blackstone');
      }
    }
    for(let y of [13,14,21,22])for(let i=0;i<2;i++)set(-2+i,y,y<17?3:2,'blackstone');
    for(let [x,z,h] of [[10,3,10],[8,-7,12],[-9,7,11],[-12,2,8],[6,10,7]]){
      for(let i=4;i<h+6;i++)set(x,i,z,'oak_log');
      for(let i=0;i<6;i++)disk(x,h+2+i,z,[3,2,2,1,1,0][i],'spruce_leaves');
    }
  }};
}
