import json,sys,os
old,path,shots=sys.argv[1:]
a,b,c=json.load(open(shots+'/ids.json'))
env=a.split(':')[1].split('/')[0]; name=lambda n:'environment:'+env+':/tmp/dg/split/work/repos/'+n
market,small=name('market'),name('small')
def entry(k): return dict(environmentId=env,kind='terminal',terminalId=k.split('/')[-1],title='Terminal '+k[-1])
def pair(a,b,axis): return dict(root=dict(split=dict(axis=axis,parts=[dict(node=dict(pane=k),share=.5) for k in [a,b]])),used=[a,b],zoomed=False)
state=dict(page={'project':market},panelMode='split',sidebarOpen=True,mainShare=.5,tabs={'byProject':{market:dict(activeKey=a,entries=[entry(a),entry(c)],arranged=True,mru=[a,c])}},splits={a:pair(a,b,'row')})
if old=='trial':
    state.update(arrangements=[dict(layout=pair(small,market,'row'),share=.5,makesRoom=True)])
    state['splits']={a:pair(a,b,'column')}
for f in [path,shots+'/before-'+old+'.json']: json.dump(state,open(f,'w'),indent=2)
