const viewShader=`#version 300 es
precision highp float;
precision highp sampler2D;
precision highp int;
precision highp usampler2D;
uniform usampler2D bricks,blocks,faces;
uniform sampler2D atlas,detailColor,detailDepth;
uniform bool details;
uniform vec3 eye,front,rightDir,up,sky;
uniform ivec3 extent,grid;
uniform vec2 size;
uniform float zoom,aoStrength;
uniform usampler2D history;
uniform bool restart;
uniform int batch;
uniform vec2 jitter[4];
out uvec4 color;
uint readWord(usampler2D src,uint i){
  uint width=uint(textureSize(src,0).x);
  return texelFetch(src,ivec2(int(i%width),int(i/width)),0).r;
}
uint dataWord(uint i){
  uint w=uint(textureSize(blocks,0).x),j=i>>2u;
  return texelFetch(blocks,ivec2(int(j%w),int(j/w)),0)[i&3u];
}
uint voxel(uint code,ivec3 c){
  uint mode=code>>29u;
  if(mode==0u)return code;
  uint bits=1u<<(mode-1u),base=code&0x1fffffffu;
  ivec3 q=c&7;
  uint bit=uint(q.x+8*q.z+64*q.y)*bits;
  uint id=(dataWord(base+(bit>>5u))>>(bit&31u)) & ((1u<<bits)-1u);
  if(bits==16u)return id;
  uint pair=dataWord(base+16u*bits+(id>>1u));
  return (pair>>((id&1u)*16u))&65535u;
}
int major(vec3 a){return a.x>=a.y&&a.x>=a.z?0:a.y>=a.z?1:2;}
// Sample the ring around the empty cell just outside the hit surface.
uint stateAt(ivec3 c){
  if(any(lessThan(c,ivec3(0)))||any(greaterThanEqual(c,extent)))return 0u;
  ivec3 b=c>>3;
  return voxel(readWord(bricks,uint(b.x+grid.x*(b.z+grid.z*b.y))),c);
}
uvec4 material(uint sid){return texelFetch(faces,ivec2(int(sid&255u),int(sid>>8u)),0);}
${fluidShader}
${shapeShader}
float occluder(ivec3 c){
  uint sid=stateAt(c);if(sid==0u)return 0.;
  uint f=material(sid).w;
  return (f&7u)==1u||((f>>8u)&15u)!=0u?0.:1.;
}
float cornerAO(float a,float b,float diag){
  return a*b>0.?1.:(a+b+diag)/3.;
}
float faceAO(ivec3 cell,int axis,int stepSign,vec3 local){
  ivec3 outside=cell;
  outside[axis]-=stepSign;
  if(outside[axis]<0||outside[axis]>=extent[axis])return 1.;
  int u=(axis+1)%3,v=(axis+2)%3;
  ivec3 du=ivec3(0),dv=ivec3(0);
  du[u]=1;dv[v]=1;
  float left=occluder(outside-du),right=occluder(outside+du);
  float bottom=occluder(outside-dv),top=occluder(outside+dv);
  float lo=mix(cornerAO(left,bottom,occluder(outside-du-dv)),
               cornerAO(right,bottom,occluder(outside+du-dv)),local[u]);
  float hi=mix(cornerAO(left,top,occluder(outside-du+dv)),
               cornerAO(right,top,occluder(outside+du+dv)),local[u]);
  return 1.-aoStrength*mix(lo,hi,local[v]);
}
vec3 trace(vec2 samplePos){
  vec2 uv=(samplePos*2.-size)/size.y;
  vec3 rd=normalize(front+zoom*(uv.x*rightDir+uv.y*up));
  vec3 inv=1./mix(rd,vec3(1e-8),lessThan(abs(rd),vec3(1e-8)));
  vec3 t0=-eye*inv,t1=(vec3(extent)-eye)*inv;
  vec3 nearT=min(t0,t1),farT=max(t0,t1);
  int axis=major(nearT);
  float t=max(nearT[axis],0.),endT=min(farT.x,min(farT.y,farT.z));
  vec3 background=sky;
  if(details){
    ivec2 px=ivec2(gl_FragCoord.xy);
    float depth=texelFetch(detailDepth,px,0).r;
    if(depth>0.){
      endT=min(endT,.05/(depth*dot(rd,front)));
      background=texelFetch(detailColor,px,0).rgb;
    }
  }
  ivec3 stepDir=ivec3(sign(inv)),pos=(stepDir+1)/2;
  ivec3 cell=clamp(ivec3(floor(eye+rd*t)),ivec3(0),extent-1);
  vec3 sum=vec3(0);
  float remain=1.;
  uint last=0u;
  for(int i=0;i<4096;i++){
    if(t>=endT||any(lessThan(cell,ivec3(0)))||any(greaterThanEqual(cell,extent)))break;
    ivec3 b=cell>>3;
    uint code=readWord(bricks,uint(b.x+grid.x*(b.z+grid.z*b.y)));
    uint sid=voxel(code,cell);
    ivec3 plane=code==0u?(b+pos)*8:cell+pos;
    vec3 times=(vec3(plane)-eye)*inv;
    int exitAxis=major(-times);
    float finish=min(endT,times[exitAxis]);
    if(sid!=0u && sid!=last && finish>t){
      uvec4 mat=material(sid);
      uint kind=mat.w&7u;
      int face=axis;
      vec3 ro=eye-vec3(cell);
      float hit=modelHit(mat.w,ro,inv,t,finish,face);
      vec3 p=clamp(ro+rd*hit,0.,1.);
      vec2 st=face==0?p.zy:face==1?p.xz:p.xy;
      if(face!=1)st.y=1.-st.y;
      if((face==0&&rd.x<0.)||(face==2&&rd.z>0.))st.x=1.-st.x;
      vec4 tex=tile(face==1?(rd.y<0.?mat.y:mat.z):mat.x,st);
      float alpha=hit>=finish?0.:kind==1u?clamp(tex.a,.2,.62):step(.45,tex.a);
      if((mat.w&120u)!=0u && (alpha<1.||hit>t))
        liquid(cell,mat.w,ro+rd*t,rd,axis,exitAxis,(alpha>0.?hit:finish)-t,alpha>0.||finish==endT,sum,remain);
      float light=face==1?(rd.y<0.?1.:.54):face==0?.78:.89;
      if(kind==2u)light=1.;
      if(aoStrength>0. && mat.w==0u && alpha>0.)light*=faceAO(cell,face,stepDir[face],p);
      sum+=tex.rgb*(light*alpha*remain);
      remain*=1.-alpha;
      if(remain<.01)break;
      last=kind==1u?sid:0u;
    }else last=sid;
    axis=exitAxis;
    t=max(t,times[axis]);
    if(code==0u)cell=clamp(ivec3(floor(eye+rd*t)),b*8,b*8+7);
    cell[axis]=plane[axis]+pos[axis]-1;
  }
  return sum+background*remain;
}
void main(){
  // Max sum 256 * 255 = 65280. Exact accumulation without float extensions.
  uvec3 total=restart?uvec3(0):texelFetch(history,ivec2(gl_FragCoord.xy),0).rgb;
  for(int i=0;i<4;i++){
    if(i>=batch)break;
    total+=uvec3(clamp(trace(gl_FragCoord.xy+jitter[i]),0.,1.)*255.+.5);
  }
  color=uvec4(total,1u);
}
`;
