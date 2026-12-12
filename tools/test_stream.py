"""Generate a compressed litematic crossing 2 GiB and 500k nonempty bricks."""
import gzip,struct,sys
def tag(kind,name):
    return struct.pack('>BH',kind,len(name))+name.encode()
def vec(name,x,y,z):
    return tag(10,name)+b''.join(tag(3,k)+struct.pack('>i',v) for k,v in zip('xyz',(x,y,z)))+b'\0'
with gzip.open(sys.argv[1],'wb',compresslevel=1) as f:
    f.write(tag(10,'')+tag(10,'Metadata')+tag(12,'Padding')+struct.pack('>i',1<<28))
    pad=bytes(1048576)
    for _ in range(2048): f.write(pad)
    f.write(b'\0'+tag(10,'Regions')+tag(10,'big'))
    f.write(tag(12,'BlockStates')+struct.pack('>i',1024*256*1024//32))
    line=b'\x55'*(1024*256)
    for _ in range(256): f.write(line)
    f.write(vec('Size',1024,256,-1024)+vec('Position',0,0,0)+tag(9,'BlockStatePalette')+struct.pack('>Bi',10,2))
    for n in ('minecraft:air','minecraft:stone'):
        f.write(tag(8,'Name')+struct.pack('>H',len(n))+n.encode()+b'\0')
    f.write(b'\0\0\0')
