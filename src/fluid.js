const fluidShader=`// Height and flow rules shared with source/shaders/fluid.glsl, adapted to WebGL.
ivec3 fluidStep(uint d){
  ivec3 v=ivec3(0);v[d/2u]=(d&1u)==0u?1:-1;return v;
}
uint fluidAt(ivec3 c){
  uint id=stateAt(c);if(id==0u)return 0u;
  uint f=material(id).w;
  if((f&120u)!=0u)return (f&248u)<<9u;
  return ((f>>8u)&15u)==1u?0u:0x20000u;
}
bool sameFluid(uint a, uint b) {
    return (b & 0xf000u) != 0u && ((a ^ b) & 0x10000u) == 0u;
}
float fluidAmount(uint data) {
    return float((data >> 12u) & 15u) / 9.0f;
}

// A negative neighbor is solid and contributes no weight. For the horizontal
// flow vector use the local amount even when covered by another fluid cell.
float fluidNeighbor(ivec3 p, uint data, ivec3 stepDir, inout vec2 flow) {
    uint nb = fluidAt(p);
    float drop = 0.0f;
    float h = (nb & 0x20000u) != 0u ? -1.0f : 0.0f;
    if (sameFluid(data,nb)) {
        h = fluidAmount(nb);
        drop = fluidAmount(data) - h;
        if (sameFluid(data,fluidAt(p+ivec3(0,1,0)))) h = 1.0f;
    } else if (h == 0.0f && (nb & 0xf000u) == 0u) {
        uint lower = fluidAt(p-ivec3(0,1,0));
        if (sameFluid(data,lower))
            drop = fluidAmount(data) - (fluidAmount(lower) - 8.0f/9.0f);
    }
    flow += vec2(float(stepDir.x),float(stepDir.z)) * drop;
    return h;
}

vec2 fluidWeight(float h) {
    float w = h >= 0.8f ? 10.0f : (h >= 0.0f ? 1.0f : 0.0f);
    return vec2(h*w,w);
}

float fluidCorner(ivec3 p, uint data, float a, float b) {
    if (a >= 1.0f || b >= 1.0f) return 1.0f;
    vec2 sum = fluidWeight(fluidAmount(data)) + fluidWeight(a) + fluidWeight(b);
    if (a > 0.0f || b > 0.0f) {
        uint diag = fluidAt(p);
        if (sameFluid(data,diag)) {
            if (sameFluid(data,fluidAt(p+ivec3(0,1,0)))) return 1.0f;
            sum += fluidWeight(fluidAmount(diag));
        } else if ((diag & 0x20000u) == 0u) {
            sum.y += 1.0f;
        }
    }
    return sum.x / sum.y;
}

// NW, SW, SE, NE. Adjacent cells share the same corner samples. The two
// triangles share NW--SE, as in the client's quad index buffer.
vec4 fluidHeights(ivec3 p, uint data, inout vec2 flow) {
    float h[4];
    vec4 result;
    for (int i=0; i<4; ++i) {
        uint d = i==0 ? 1u : (i==1 ? 4u : (i==2 ? 0u : 5u));
        ivec3 offset = fluidStep(d);
        h[i] = fluidNeighbor(p+offset,data,offset,flow);
    }
    for (int i=0; i<4; ++i) {
        ivec3 offset = ivec3(i<2 ? -1 : 1,0,(i==0 || i==3) ? -1 : 1);
        result[i] = fluidCorner(p+offset,data,h[i],h[(i+3)&3]);
    }
    return result;
}

float localFluidHeight(vec4 h, vec3 p) {
    return p.x < p.z ? h.x + (h.y-h.x)*p.z + (h.z-h.y)*p.x
                     : h.x + (h.w-h.x)*p.x + (h.z-h.w)*p.z;
}

`;
