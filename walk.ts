import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { World, binary, row, rows, until } from './e2e/src/world.ts'
import { capture } from './e2e/src/world/user-env.ts'
import { piShadow } from './e2e/src/world/shadow.ts'
import { reply, text, toolCall, sseHeaders } from './e2e/src/fake-model.ts'
import { serve, releaseRoutes, sha256 } from './e2e/src/scenarios/update.ts'

const temp = process.env.WALK!
const peer = temp + '/peer'
const site = async (root, dir) => {
  const archive = temp + '/' + dir + '/vibest-' + process.env.TARGET + '.tar.gz'
  const release = serve(releaseRoutes('0.0.7', archive, await sha256(archive)))
  // Same source selector as install.sh --releases, after installing the real 0.0.6.
  await fs.writeFile(root + '/share/vibest/releases', release.url + '/releases\n')
  return release
}
const good = await site(process.env.VIBEST_E2E_INSTALL, 'new')
const bad = await site(peer, 'broken')
const w = await World.create(capture(), [], 'first-run')
w.ownRuntimes.add('hc')
const repo = w.repository
const plain = w.root + '/notes'
await fs.mkdir(plain)
let calls = 0, held = false, resumed = false, queued = false
const model = Bun.serve({
  hostname: '127.0.0.1', port: 0, idleTimeout: 0,
  async fetch(req) {
    const { messages = [] } = await req.json()
    const last = messages.at(-1), value = text(last)
    console.log('Pi received:', last?.role, value.slice(-360))
    const say = (answer) => new Response(answer, { headers: sseHeaders })
    const shell = (command) => say(toolCall('walk' + ++calls, 'bash', { command }))
    if (last?.role === 'tool') return say(reply('Task recorded.'))
    if (value.includes('WALK_ASK')) return shell('vibest attention open "Which colour?"')
    if (value.includes('WALK_HOLD') && !held) {
      held = true
      return new Promise(resolve => req.signal.addEventListener('abort', () => resolve(say(reply('Canceled')))))
    }
    if (value.includes('This agent was restarted by vibest')) resumed = true
    if (value.includes('WALK_WAITING')) queued = true
    if (value.includes('WALK_RUN')) {
      const dir = /Codemode folder: ([^\s\\]+)/i.exec(text(messages.find(m => ['system','developer'].includes(m.role))))?.[1]
      if (!dir) return say(reply('No CodeMode folder'))
      const source = 'return await agent("WALK_REVIEW", { title: "Review", harness: "pi" })'
      return shell('mkdir -p "' + dir + '" && echo \'' + source + '\' > "' + dir + '/review.js" && vibest workflow run review.js')
    }
    if (value.includes('WALK_REVIEW')) return shell('vibest workflow submit "Ready for review"')
    if (value.includes('Ready for review')) return say(reply('Received the review.'))
    if (value.includes('WALK_REMINDER')) return say(reply('Reminder received.'))
    if (value.includes('WALK_BLUE')) return say(reply('Blue it is.'))
    if (value.includes('WALK_PLAIN')) {
      const context = text(messages.find(m => ['system','developer'].includes(m.role)))
      return say(reply(context.includes('it is not a git repository.') ? 'Notes are open and shared.' : 'Missing folder instructions.'))
    }
    return say(reply('Message received.'))
  },
})
await piShadow(w.config.pi, 'first-run', { fake: { baseUrl: 'http://127.0.0.1:' + model.port + '/v1' } })
await fs.mkdir(w.home + '/.pi', { recursive: true })
await fs.symlink(w.config.pi, w.home + '/.pi/agent')
const clean = s => s.replace(/vbi1_\S+/g,'[invite]').replace(/\x1b\[[0-9;?]*[A-Za-z]/g,'').trim()
const run = async (args, {other = false, cwd = repo, code = 0, tty = false, quiet = false} = {}) => {
  const program = other ? peer + '/bin/vibest' : binary
  const more = tty ? ['python3','-I',import.meta.dir + '/e2e/src/terminal.py'] : []
  const env = other ? { VIBEST_HOME: peer + '/home', HC_SOCKET: peer + '/peer.sock', PATH: peer + '/bin:' + w.env().PATH } : {}
  const result = await w.run(cwd, [...more,program,...args], { env, ...(tty && {stdin:'y\n'}), timeoutMs:120000, unlogged:quiet })
  const output = clean(result.stdout + result.stderr)
  if (!quiet) console.log((other ? 'B' : 'A') + ' $ vibest ' + clean(args.join(' ')), 'exit',result.code,'\n' + output.slice(-2200))
  assert.equal(result.code,code,output.slice(-1200))
  return result.stdout
}
const json = async (args, opt = {}) => JSON.parse(await run(args,opt))
const wait = async (name, fn) => { await until(name, fn, 90000); console.log('OK:',name) }
const start = async (prompt, cwd = repo) => {
  const opened = await run(['--detach','--harness','pi','--agent','general','--',prompt],{cwd})
  return opened.match(/session (ses_\w+) is starting/)![1]
}
const processes = id => rows(w,'SELECT id, integration_version, harness_session_id, ended_at, end_reason FROM process WHERE session_id=? ORDER BY id',id)
const answered = (id,answer) => row(w,'SELECT 1 AS ok FROM execution WHERE session_id=? AND outcome=\'completed\' AND reply LIKE ?',id,'%' + answer + '%')?.ok
const tables = () => rows(w,"SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'workflow_%' ORDER BY name").map(r=>r.name)
const item = () => row(w,"SELECT id, session_id FROM attention WHERE resolved_at IS NULL AND summary='Which colour?'")
const inbox = id => rows(w,'SELECT id,status,text FROM inbox WHERE recipient_session_id=? ORDER BY id',id)
const b = {other:true}
const faults = []
const check = async (label,fn) => {
  console.log('====',label)
  try { await fn(); console.log('PASS',label) }
  catch(e) { console.error('FAIL',label,clean(String(e)).slice(-1200));faults.push(label) }
}
try {
  await check('U16: replacement exits before opening the old database', async () => {
    await run(['--version'],b)
    const before = await json(['project','add'],b)
    await run(['upgrade','--yes'],{...b,code:1})
    assert.equal((await run(['--version'],b)).trim(),'vibest v0.0.6')
    assert.equal((await json(['status'],b)).server.version,'0.0.6')
    assert.ok((await run(['project','ls'],b)).includes(before.projectId))
    console.log('Old project is still there:',before.projectId,'replacement requests',bad.asked)
  })
  await run(['--version'])
  await run(['config','set','defaultVibestRuntime','hc'])
  const idle = await start('WALK_ASK')
  await wait('idle agent opened an Attention item',()=>item()?.session_id===idle && answered(idle,'Task recorded'))
  const ask = item().id
  const automation = (await json(['automation','create','reminder','--every','1h','--send-to',idle,'--','WALK_REMINDER'])).automationId
  assert.ok(automation)
  const working = await start('WALK_HOLD')
  await wait('second agent is working',()=>held && row(w,'SELECT 1 AS ok FROM execution WHERE session_id=? AND started_at IS NOT NULL AND ended_at IS NULL',working)?.ok)
  await run(['send',working,'--','WALK_WAITING'])
  await run(['ls']); await run(['attention','ls']); await run(['automation','ls'])
  const pending = inbox(working).find(m=>m.text.includes('WALK_WAITING'))
  console.log('Before:',pending,processes(idle),processes(working),'workflow tables',tables())
  assert.equal(pending?.status,'pending');assert.equal(tables().length,0)
  console.log('==== U2/U23: accept the interactive restart')
  await run(['upgrade'],{tty:true})
  assert.equal((await run(['--version'])).trim(),'vibest v0.0.7')
  assert.equal((await json(['status'])).server.version,'0.0.7')
  console.log('Archive requests:',good.asked,'new tables:',tables())
  assert.deepEqual(tables(),['workflow_run','workflow_step'])
  await check('U2: work continues and the queued message arrives',async()=>{
    await wait('resumed and queued texts reached Pi',()=>resumed && queued && answered(working,'Message received'))
    assert.equal(inbox(working).find(m=>m.id===pending.id)?.status,'delivered')
    console.log('After:',inbox(working),processes(working))
    await run(['result',working]); await run(['ls'])
  })
  await check('P11/AUTO3: reminder wakes the idle agent, question stays until answered',async()=>{
    assert.ok((await run(['attention','ls'])).includes(ask))
    assert.ok((await run(['automation','ls'])).includes(automation))
    await run(['automation','run-now',automation])
    await wait('automation delivered',()=>answered(idle,'Reminder received'))
    await run(['automation','get',automation]);await run(['send',idle,'--','WALK_HELLO'])
    await wait('ordinary message answered',()=>answered(idle,'Message received'))
    assert.ok((await run(['attention','ls'])).includes(ask))
    await run(['attention','resolve',ask,'--','WALK_BLUE'])
    await wait('item answered',()=>!item() && answered(idle,'Blue it is'))
    await run(['result',idle]);await run(['attention','ls'])
  })
  await check('both sessions and Pi conversations kept',async()=>{
    const list = await run(['ls'])
    for (const id of [idle,working]) {
      const ps=processes(id); console.log(id,ps)
      assert.ok(list.includes(id)); assert.ok(ps[0].harness_session_id)
      assert.equal(ps[0].harness_session_id,ps.at(-1).harness_session_id)
      assert.equal(ps[0].integration_version,'0.0.6');assert.equal(ps.at(-1).integration_version,'0.0.7')
    }
  })
  await check('doctor',()=>run(['doctor']))
  await check('P17: start Vibest outside Git',async()=>{
    const id = await start('WALK_PLAIN',plain)
    await wait('agent saw that the project folder is shared',()=>answered(id,'Notes are open and shared.'))
    await run(['result',id],{cwd:plain})
    const project = (await json(['project','ls'],{cwd:plain})).data.find(p=>p.directory.endsWith('/notes'))
    assert.ok((await run(['ls'],{cwd:plain})).includes(id))
    assert.deepEqual(project.repositories,[])
  })
  await check('WF1/WF3/WF7: run, submit, receive one message',async()=>{
    await run(['workflow','run','--help'])
    await run(['send',idle,'--','WALK_RUN'])
    await wait('workflow result received',()=>answered(idle,'Received the review.'))
    const delivered = inbox(idle).filter(m=>m.text.includes('Ready for review'))
    console.log('Workflow messages:',delivered);assert.equal(delivered.length,1)
    const id = delivered[0].text.match(/wfr_\w+/)[0]
    const result = await json(['workflow','get',id]);assert.equal(result.output,'Ready for review')
    await run(['result',idle])
  })
  await check('M25: 0.0.7 and 0.0.6 connect',async()=>{
    const invite = (await run(['environment','invite'],{...b,quiet:true})).match(/--invite (\S+)/)[1]
    await run(['environment','add','previous','--invite',invite],{quiet:true})
    const a = await json(['environment','ls'],{quiet:true}), old = await json(['environment','ls'],{...b,quiet:true})
    console.log('vibest environment ls',a.data.map(({environmentId,status,version})=>({environmentId,status,version})),old.guests.map(({environmentId,connected})=>({environmentId,connected})))
    assert.ok(a.data.some(p=>p.environmentId===old.environmentId && p.status==='connected'))
    assert.ok(old.guests.some(g=>g.environmentId===a.environmentId && g.connected))
  })
  console.log('Failures:',faults); assert.equal(faults.length,0)
} catch (e) {
  console.error(clean(String(e)).slice(-1000))
  await run(['ls']).catch(()=>{})
  console.log(clean((await fs.readFile(w.vibestHome + '/vibestd.log','utf8').catch(()=>'' )).split('\n').filter(line=>/level=(ERROR|WARN)|[Ff]ailed/.test(line) && !/invite|endpoint|token|remote|relay/i.test(line)).slice(-8).join('\n')).slice(-2500))
  console.log('Executions',rows(w,'select session_id,id,outcome,substr(reply,1,100) as reply,substr(failure,1,200) as failure from execution'))
  console.log('Processes',rows(w,'select session_id,harness,pid,integration_version,ready_at,end_reason from process'))
  process.exitCode=1
} finally {
  await run(['server','stop'],b).catch(()=>{})
  model.stop(true);good.stop();bad.stop();await w.close()
}
