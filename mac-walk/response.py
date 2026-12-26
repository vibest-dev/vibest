from PIL import Image
import json,socket,time,statistics,os

def measure(sock,shots,keyboard,panes,tap,events,shot,project):
    def call(cmd,**params):
        with socket.socket(socket.AF_UNIX) as s:
            s.settimeout(15);s.connect(sock)
            s.sendall((json.dumps(dict(jsonrpc='2.0',id=1,method=cmd,params=params))+'\n').encode())
            result=json.loads(s.makefile().readline()); assert 'error' not in result,result
    k=keyboard(); assert k.startswith('terminal:')
    events({'type':'type','text':'python3 -I /tmp/blink.py'});time.sleep(1);events({'type':'key','name':'Enter'});time.sleep(1)
    def sample(n):
        shot('typing-'+str(n)); p=panes();print('measurement:',n,p,keyboard(),flush=True);assert keyboard()==k and len(p)==n
        x,y,w,h=p[k]; crop=[x+34,y+58,10,10];path=shots+'/sample.png'
        def color():
            call('snap',path=path,rect=crop); finished=time.monotonic()
            with Image.open(path) as image:r,g,b=image.convert('RGB').getpixel((2,2))
            os.remove(path);return (r>g) if abs(r-g)>100 else None,finished
        old,_=color()
        if old is None:
            crop=[z*2 for z in crop];old,_=color()
        assert old is not None, 'no colored block in '+str(crop)
        times=[]
        for i in range(12):
            start=time.monotonic();call('input',events=[dict(type='type',text='a')],awaitFrame=False)
            while time.monotonic()-start < .9:
                new,end=color()
                if new is not None and old!=new:
                    times.append(round((end-start)*1000,1));old=new;break
            time.sleep(max(0,start+1.05-time.monotonic()))
        print('SEEN: input to first returned window crop with changed pixels, includes RPC and PNG; terminals',n,len(times),'of 12; ms',times,'median',statistics.median(times) if times else None,flush=True);assert len(times)==12
    sample(4);tap('project-zoom-'+project);tap('pane-zoom-'+k);sample(1)
    events({'type':'type','text':'q'});tap('pane-zoom-'+k);tap('project-zoom-'+project)
