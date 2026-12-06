export const REMOTE_READER = String.raw`import json,os,socket,sys
def out(s,b):
    sys.stdout.write(json.dumps({"status":s,"body":b}));sys.exit(0)
m,p,q=sys.argv[1:4]
repo=sys.argv[4] if len(sys.argv)>4 else ""
try:f=json.load(open(os.path.expanduser("~/.vibest/vibestd.pid")))
except Exception:out(0,{"message":"vibestd is not running there"})
d=f.get("http")
if not d:out(0,{"message":"vibest %s there is too old for this view; run vibest update there"%f.get("version","")})
s=socket.create_connection(("127.0.0.1",d["port"]),5);s.settimeout(30)
h="%s %s HTTP/1.0\r\nvibest-token: %s\r\nvibest-protocol: %s\r\n"%(m,p,d["token"],d["protocol"])
if repo:h+="vibest-caller: cli\r\nvibest-repository: %s\r\n"%repo
if q:h+="content-type: application/json\r\ncontent-length: %d\r\n"%len(q.encode())
s.sendall((h+"\r\n"+q).encode())
r=b""
while True:
    c=s.recv(65536)
    if not c:break
    r+=c
head,_,body=r.partition(b"\r\n\r\n")
code=int(head.split()[1])
t=body.decode().strip()
out(code,json.loads(t) if t else None)`
