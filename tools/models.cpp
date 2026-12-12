// Appended to a temporary copy of the desktop mesher by export_models.py.
#include <fstream>
#include <iostream>
int main(int argc,char** argv) {
  using namespace tuff::vkc;
  ModelBaker baker;
  if(!baker.init(argv[1],{}))return 1;
  std::vector<SchematicEntity> all;
  std::string id;
  while(std::cin>>id){SchematicEntity e;e.id="minecraft:"+id;all.push_back(e);}
  preInternEntityBlockStates(all,baker);
  auto assets=baker.finalizeAssetPack();
  std::ofstream file(argv[2]);
  for(auto& e:all){
    paths.clear();
    auto s=buildEntityRenderScene({e},{},{},baker,assets,0,0,0);
    for(auto& b:s.batches) for(uint32_t i=0;i<b.instanceCount;i++){
      auto& inst=s.instances[b.firstInstance+i];auto& tpl=s.templates[b.templateId];
      auto m=glm::make_mat4(inst.model);
      auto path=(inst.flags&4)?"":paths[inst.texLayer];
      file<<e.id.substr(10)<<' '<<(path.empty()?"-":path)<<' '<<inst.tintRgba;
      for(uint32_t j=0;j<tpl.indexCount;j++){
        auto& v=s.vertices[tpl.vertexOffset+s.indices[tpl.indexOffset+j]];
        auto p=m*glm::vec4(v.pos[0],v.pos[1],v.pos[2],1);
        auto n=glm::normalize(glm::mat3(m)*glm::vec3(v.normal[0],v.normal[1],v.normal[2]));
        for(float x:{p.x,p.y,p.z,v.uv[0],v.uv[1],n.x,n.y,n.z})file<<' '<<int(std::round(x*4096));
      }
      file<<'\n';
    }
  }
}
