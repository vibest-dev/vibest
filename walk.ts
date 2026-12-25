import { Slot, until } from './acceptance/src/slot.ts'
import { entryRunMessage, nextEntryRun } from './e2e/src/fake-model.ts'
import { mkdirSync } from 'node:fs'
const root = process.cwd(), out = root+'/walk-out'
const slot = new Slot('earlier')
const sleep = Bun.sleep
const check = (yes, message) => { if (!yes) throw Error(message); console.log('ok:', message) }
const socket = '/tmp/earlier/desk.sock'
let desktop, model, capture = false, frame = 0
async function inspect(...args) {
  const proc = Bun.spawn(['rune','inspect','--socket',socket,...args], {stdout:'pipe',stderr:'pipe'})
  const [text,err,status] = await Promise.all([new Response(proc.stdout).text(),new Response(proc.stderr).text(),proc.exited])
  if (status) throw Error(args.join(' ')+': '+err.slice(0,300)+' '+text.slice(0,300))
  return text
}
const tree = async () => { const data=JSON.parse(await inspect('tree')); return data.result ?? data }
async function snap(label) {
  await sleep(450)
  await inspect('snap',out+'/'+label+'.png')
  const state = await tree()
  await Bun.write(out+'/'+label+'.json',JSON.stringify(state))
  console.log(label, state.warnings?.length, 'warnings')
  return JSON.stringify(state)
}
async function film() {
  while(capture) {
    try { await inspect('snap',out+'/frames/'+String(++frame).padStart(5,'0')+'.png') } catch {}
    await sleep(350)
  }
}
const input = async (event) => {await inspect('input',JSON.stringify(event)); await sleep(250)}
const tap = key => input({type:'tap',key})
const type = text => input({type:'type',text})
const press = name => input({type:'key',name})
const wait = key => inspect('wait','--key',key,'--timeout','12')
const go = async () => {await input({menu:'go-to.open'}); await wait('choices-field')}
let filmDone
async function close() {
  capture = false
  await filmDone
  if (desktop) { desktop.kill(); await desktop.exited; desktop = undefined }
}
try {
  await slot.make()
  const shop = await slot.fixtureRepository('shop','# Shop')
  const docs = await slot.fixtureRepository('docs','# Documentation')
  model = await slot.liveModel()
  await slot.start()
  const call = (...args) => slot.vibest(shop,args,90000)
  const list = async () => (await slot.json(shop,['ls','--stopped'])).data
  const session = async id => (await list()).find(s=>s.sessionId===id)
  const launch = async cwd => {
    await slot.vibest(cwd,['project','add'])
    const opened = await slot.vibest(cwd,['--harness','pi','--runtime','hc','--detach'],90000)
    const id = opened.match(/ses_[0-9A-Za-z]{26}/)[0]
    await until('ready',async()=> (await slot.json(cwd,['ls'])).data.some(s=>s.sessionId===id && s.state==='open'),90000)
    return id
  }
  const doc = await launch(docs)
  await slot.vibest(docs,['stop',doc]); const main = await launch(shop)
  const long = 'Review the total after checkout and explain every discount on the invoice for a large order from overseas'
  const titles = ['Archive this sample',...Array.from({length:39},(_,i)=>'Inspect order '+String(i+1).padStart(2,'0')),long]
  for(let i=0;i<titles.length;i+=4) {
    const names = titles.slice(i,i+4)
    const command = names.map(t=>'vibest run --title "'+t+'" --harness pi --worktree '+main+' -- "Check this receipt. Say ok."').join(' && ')
    await call('send',main,'--',entryRunMessage(nextEntryRun(),command))
    await until('batch '+i,async()=>{
      const rows = await list()
      return names.every(n=>rows.some(s=>s.title===n && s.execution?.outcome==='completed'))
    },100000)
    for (const row of (await list()).filter(s=>names.includes(s.title))) {
      if(row.title===titles[0]) await call('api','session.archive','--session-id',row.sessionId,'--keep-worktree')
      else await call('stop',row.sessionId)
    }
    console.log('Prepared',i+names.length)
  }
  const stopped = (await list()).filter(s=>s.state==='stopped')
  check(stopped.length===40, 'forty stopped in shop')
  const sample = stopped.find(s=>s.title===long), id = sample.sessionId
  const pane = 'session:'+sample.environmentId+':'+id
  const field = 'chat-field-'+pane
  console.log('field',field,'shop',sample.projectId,'docs',doc)
  mkdirSync(out+'/frames')
  for (const theme of ['light','dark']) {
    desktop = Bun.spawn([root+'/packages/desktop/target/debug/vibest-desktop','--realtime','--inspect-socket',socket,'--size','1280x800','--theme',theme],{cwd:out,env:slot.env(),stdout:'ignore',stderr:'inherit'})
    await until('desktop',async()=>{try{return (await tree())!=null}catch{return false}},30000)
    await sleep(1800); capture=true; filmDone=film()
    await snap(theme+'-home'); await go()
    const initial = await snap(theme+'-goto')
    console.log('Earlier?',initial.includes('Earlier'),'archived?',initial.includes(titles[0]))
    await type('overseas'); await snap(theme+'-title'); await press('Enter'); await wait(field)
    await sleep(1100); await snap(theme+'-read')
    check((await session(id)).state==='stopped','reading did not wake the agent')
    const get = async key => JSON.stringify(await tree()).includes('"'+key+'"')
    if (!await get('agents-earlier')) await tap('tab-agents')
    await wait('agents-earlier'); await snap(theme+'-closed')
    await tap('agents-earlier'); await wait('agents-search'); await snap(theme+'-earlier')
    try {
      await input({type:'wheel',key:'agents',dy:-1900}); await snap(theme+'-more')
      await tap('agents-more'); await snap(theme+'-expanded')
      await input({type:'wheel',key:'agents',dy:2900}); await sleep(650)
      await tap('agents-search'); await type('order 01'); await snap(theme+'-search')
    } catch(e) {console.error(e); await snap(theme+'-issue')}
    await go(); await type('docs'); await snap(theme+'-project'); await press('Escape')
    if(theme==='dark') {
      const before = (await session(id)).execution.executionId
      await tap(field); await type('Check the receipt once more. Say ok.'); await snap('dark-send'); await press('Enter')
      await until('same conversation answers again',async()=>{const next=await session(id); return next.execution?.executionId>before && next.execution?.outcome==='completed'})
      await sleep(1200); await snap('dark-resumed'); await go(); await type('overseas'); await snap('dark-back')
      console.log('resumed',id,before,(await session(id)).execution.executionId)
    }
    await close()
  }
} catch (error) {
  try {await snap('failed')} catch {}
  throw error
} finally {
  await close(); model?.stop(); await slot.remove()
}
