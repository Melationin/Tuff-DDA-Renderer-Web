const shapeShader=`void boxHit(vec3 origin,vec3 inv,vec3 lo,vec3 hi,float t,inout float best,inout int axis){
  vec3 a=(lo-origin)*inv,b=(hi-origin)*inv;
  vec3 nearT=min(a,b),farT=max(a,b);
  int k=major(nearT);
  float d=max(t,nearT[k]);
  if(d<best&&d<min(farT.x,min(farT.y,farT.z))){axis=k;best=d;}
}
float modelHit(uint f,vec3 ro,vec3 inv,float t,float stop,inout int axis){
  uint shape=(f>>8u)&15u;
  if(shape==0u)return t;
  if(shape==1u)return stop;
  vec3 lo=vec3(0),hi=vec3(1);
  uint dir=f>>12u;int k=(dir&1u)==0u?2:0;
  bool neg=dir==0u||dir==3u;
  float best=stop;
  if(shape==2u||shape==4u)hi.y=.5;
  if(shape==3u||shape==5u)lo.y=.5;
  if(shape==6u)hi.y=.1875;
  if(shape==7u)lo.y=.8125;
  if(shape==8u){if(neg)lo[k]=.8125;else hi[k]=.1875;}
  if(shape==9u){lo.xz=vec2(.41);hi.xz=vec2(.59);}
  if(shape==10u){lo.xz=vec2(.0625);hi=vec3(.9375,.875,.9375);}
  if(shape==11u)hi.y=.0625;
  if(shape==12u){lo.xz=vec2(.15);hi.xz=vec2(.85);}
  boxHit(ro,inv,lo,hi,t,best,axis);
  if(shape==4u||shape==5u){
    lo.y=1.-hi.y;hi.y=lo.y+.5;
    if(neg)hi[k]=.5;else lo[k]=.5;
    boxHit(ro,inv,lo,hi,t,best,axis);
  }
  return best;
}
vec4 tile(uint layer,vec2 uv){
  ivec2 p=ivec2(int(layer%64u),int(layer/64u))*16+clamp(ivec2(uv*16.),ivec2(0),ivec2(15));
  return texelFetch(atlas,p,0);
}
void liquid(ivec3 c,uint f,vec3 start,vec3 rd,int axis,int exitAxis,float lengthT,bool model,
            inout vec3 sum,inout float remain){
  uint data=(f&248u)<<9u;
  bool lava=(f&128u)!=0u;
  vec2 flow=vec2(0);
  bool covered=sameFluid(data,fluidAt(c+ivec3(0,1,0)));
  vec4 h=vec4(1.);
  float top=lengthT+1.;
  if(!covered){
    h=fluidHeights(c,data,flow)-.001;
    for(int tri=0;tri<2;tri++){
      vec3 n=tri==0?vec3(h.y-h.z,1,h.x-h.y):vec3(h.x-h.w,1,h.w-h.z);
      float den=dot(rd,n);if(abs(den)<1e-7)continue;
      float d=(h.x-dot(n,start))/den;
      if(d<-.0001||d>lengthT+.0001||d>=top)continue;
      vec3 p=start+rd*d;
      if(tri==0?p.x>p.z+.0001:p.z>p.x+.0001)continue;
      top=max(0.,d);
    }
  }
  uvec4 layers=material(0u);
  for(int i=0;i<3;i++){
    if(i==2&&model)break;
    int a=i==0?axis:i==1?1:exitAxis;
    float d=i==0?0.:i==1?top:lengthT;
    if(d>lengthT+.0001)continue;
    vec3 p=start+rd*d;
    if(i!=1){
      ivec3 step=ivec3(0);step[a]=int(sign(rd[a]))*(i==0?-1:1);
      if(p.y>localFluidHeight(h,p)+.0001||sameFluid(data,fluidAt(c+step)))continue;
    }
    bool moving=a!=1||length(flow)>.001;
    vec2 st=a==1?p.xz:vec2(a==0?p.z:p.x,1.-p.y);
    if(a==1&&moving){
      vec2 u=normalize(flow);st=mat2(u.y,u.x,-u.x,u.y)*(st-.5)+.5;
    }
    if(moving)st=st*.5+.25;
    vec4 tex=tile(layers[(lava?2:0)+(moving?1:0)],st);
    float alpha=lava?1.:(i==2?.18:.52);
    sum+=tex.rgb*((lava||a==1?1.:.78)*remain*alpha);
    remain*=1.-alpha;
    if(lava)return;
  }
}
`;
