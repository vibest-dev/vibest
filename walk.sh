set -euo pipefail
mkdir -p walk-out
export WALK_OUT="$PWD/walk-out"
pnpm exec turbo run build --filter=@vibest/cli --output-logs=errors-only
cat > e2e/src/scenarios/messages-walk.ts <<'SCENARIO'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { Check } from '../check.ts'
import { type Message, piDir, reply, sseHeaders, text } from '../fake-model.ts'
import { expect, needs, rows, runId, until } from '../world.ts'
import { isolatedCore } from './hc.ts'
import { project } from './inbox.ts'

const exercise = (harness: 'pi' | 'grok'): Check => ({
  id: 'S70-walk-' + harness,
  title: 'Send twelve helper messages followed by one personal message to ' + harness,
  run: async w => {
    needs('pi', 'hc', harness)
    const repo = await project(w, 'walk-' + harness)
    await w.stopServer()
    const core = await isolatedCore(w, w.config.pi, 'msg' + harness)
    w.ownRuntimes.add('hc')
    const busy = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const reports = Array.from({length:12}, (_, i) => 'NOTE-' + (101+i) + ' ' + 'the rest of this message '.repeat(7) + 'END-' + (101+i))
    const personal = 'PERSON-WRITES-LAST'
    const turns: Array<{ids:number[], person:boolean, full:boolean, left:number}> = []
    const server = Bun.serve({
      hostname: '127.0.0.1', port:0, idleTimeout:0,
      fetch: async req => {
        if (req.method !== 'POST') return new Response(null, {status:404})
        const body = await req.json() as {messages?:Message[],tools?:unknown[]}
        const last = text(body.messages?.at(-1))
        if (harness === 'pi' || body.tools?.length) {
          if (last.includes('HOLD-MY-FIRST-TURN')) {
            busy.resolve()
            await release.promise
          } else {
            const ids = Array.from(last.matchAll(/NOTE-(\d+)/g), m=>Number(m[1]))
            const left = Number(/(\d+) more messages wait\./.exec(last)?.[1] ?? 0)
            const full = ids.every(n=>last.includes(reports[n-101]!))
            turns.push({ids,person:last.includes(personal),full,left})
          }
        }
        return new Response(reply('Finished.'),{headers:sseHeaders})
      }
    })
    const url = 'http://127.0.0.1:' + server.port + '/v1'
    const home = path.join(w.root,'grok-home')
    await fs.mkdir(home,{recursive:true})
    await fs.writeFile(path.join(home,'config.toml'), '[models]\ndefault = "local"\n[model.local]\nmodel = "local"\nname = "Local"\nbase_url = "' + url + '"\napi_key = "none"\napi_backend = "chat_completions"\n')
    const out = path.join(process.env.WALK_OUT!,harness+'.json')
    let id = ''
    const queued = () => rows<{status:string, execution:number|null}>(w,
      "SELECT status,recipient_execution_id AS execution FROM inbox WHERE recipient_session_id=? AND ((sender_type='session' AND text LIKE '%NOTE-%') OR (sender_type='user' AND text='PERSON-WRITES-LAST')) ORDER BY id", id)
    const evidence: Record<string,unknown> = {harness,turns}
    try {
      await w.entry({cwd:repo,runtime:'hc',extra:['--runtime','hc'],hc:{run:core.hc},name:'entry-'+harness})
      const env = harness === 'pi' ? ['--env','PI_CODING_AGENT_DIR=' + await piDir(w,'walk-pi-worker',url)] : ['--env','GROK_HOME='+home,'--env','GROK_DISABLE_AUTOUPDATER=1']
      id = await runId(w,{harness,flags:['--runtime','hc',...env], prompt:'HOLD-MY-FIRST-TURN'},{cwd:repo,timeoutMs:120000})
      await Promise.race([busy.promise,Bun.sleep(90000).then(()=>{throw new Error('never busy')})])
      for (const report of reports) await w.okViaEntry(['send',id,'--',report],{cwd:repo})
      await w.ok(['send',id,'--',personal],{cwd:repo})
      evidence.before = queued()
      expect(queued().length===13 && queued().every(row=>row.status==='pending'), 'thirteen pending before first reply')
      release.resolve()
      await until('five more model requests',()=>turns.length>=5,120000)
      await until('all answers recorded',()=>rows(w,"SELECT id FROM execution WHERE session_id=? AND outcome IS NOT NULL",id).length>=6,60000)
      const delivered = queued()
      evidence.after = delivered
      expect(delivered.length===13 && delivered.every(row=>row.status==='delivered' && row.execution!==null), 'thirteen delivered')
      expect(new Set(delivered.map(row=>row.execution)).size===5,'five execution ids')
      expect(turns[0]?.person && !turns[0].ids.length && turns[0].left === 12, 'the personal message arrived first')
      expect(turns.length===5 && turns.slice(1).every((turn,i)=>!turn.person && turn.full && turn.left===9-3*i && turn.ids.join() === [101+i*3,102+i*3,103+i*3].join()),'full messages in order once with correct remaining count: '+JSON.stringify(turns))
      evidence.pass = true
    } catch (error) {
      evidence.error = String(error).slice(0,260)
      if (id) evidence.after = queued()
      throw error
    } finally {
      release.resolve()
      await fs.writeFile(out,JSON.stringify(evidence,null,2))
      await w.stopServer()
      await core.stop()
      server.stop(true)
    }
  }
})
export default {source:import.meta.filename,checks:[exercise('pi'),exercise('grok')]}
SCENARIO
sed -i 's|^import delivery from|import walk from "./scenarios/messages-walk.ts"\nimport delivery from|; s|delivery: area(delivery,|delivery: area(walk, delivery,|' e2e/src/catalog.ts
pnpm e2e --no-cache --strict --jobs 1 S70-walk-pi S70-walk-grok
