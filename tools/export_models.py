"""Optional. Rebuild model geometry after a desktop mesher change. Run from project root with the client JAR path."""
import os, pathlib, sys, subprocess, re, json
P=pathlib.Path
src=P('source/src/entity_mesher.cpp').read_text()
ids=sorted(set(re.findall(r'shortId\s*==\s*"([a-z0-9_]+)"',src)) | set('minecart furnace_minecart hopper_minecart tnt_minecart chest_minecart oak_boat oak_chest_boat boat chest_boat'.split()))
out=P('out/web/v2')
out.mkdir(exist_ok=True,parents=True)
src=src.replace('cache_.emplace(jarEntryPath, slice);','::paths[slice.layer]=jarEntryPath; cache_.emplace(jarEntryPath, slice);')
(out/'models.cpp').write_text('#include <map>\n#include <string>\nstatic std::map<unsigned,std::string> paths;\n'+src+'\n#include <glm/gtc/type_ptr.hpp>\n'+P('web/tools/models.cpp').read_text())
subprocess.run(['g++','-std=c++20','-O1','-DNOMINMAX','-DUNICODE','-D_UNICODE','-Isource/src','-I'+os.environ['VULKAN_SDK']+'/Include','-Isource/include',out/'models.cpp','build-gcc/libdda_renderer_lib.a','-static','-lz','-ldxgi','-lole32','-lwindowscodecs','-lgdi32','-lpsapi','-o',out/'models.exe'],check=True)
subprocess.run([out/'models.exe',sys.argv[1],out/'mesh.txt'],input='\n'.join(ids),text=True,check=True)
data={}
for line in (out/'mesh.txt').read_text().splitlines():
    name,path,tint,*verts=line.split()
    data.setdefault(name,[]).append([path.removeprefix('assets/minecraft/textures/').removesuffix('.png'),int(tint),list(map(int,verts))])
P('web/src/models.js').write_text('const entityModels='+json.dumps(data,separators=(',',':'))+';\n')
print(len(data),'models')
