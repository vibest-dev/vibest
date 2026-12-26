set -euo pipefail
export SHELL=/bin/bash
mkdir -p walk-out
printf 'Testing the CLI from %s\n' "$(git rev-parse HEAD^)"
git --version
pnpm exec turbo run build --filter=@vibest/cli
failed=0
pnpm e2e S6 --strict --no-cache --jobs 1 2>&1 | tee walk-out/s6.log || failed=1
cp e2e/evidence/*/report.json walk-out/ || true
cat > e2e/archive-walk.ts <<'TS'
import { World, binary, until, runId } from './src/world.ts'
import { capture } from './src/world/user-env.ts'
import { heldModel, ask, piDir } from './src/fake-model.ts'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

const exists = (path) => fs.lstat(path).then(() => true, () => false)
const snapshot = async (folder, skip = []) => {
  const state = {}
  for (const item of (await fs.readdir(folder)).sort()) {
    if (item === '.git' || skip.includes(item)) continue
    const file = join(folder, item)
    const info = await fs.lstat(file)
    const data = info.isDirectory() ? await snapshot(file) : info.isSymbolicLink() ? await fs.readlink(file) : (await fs.readFile(file)).toString('hex')
    state[item] = { mode: info.mode.toString(8), data }
  }
  return state
}

async function walk(multi) {
  const w = await World.create(capture(), [])
  const model = heldModel()
  model.release()
  const noIdentity = {GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: undefined, GIT_AUTHOR_EMAIL: undefined, GIT_COMMITTER_NAME: undefined, GIT_COMMITTER_EMAIL: undefined, EMAIL: undefined}
  const git = async (cwd, ...args) => {
    const r = await w.run(cwd, ['git', ...args])
    assert.equal(r.code, 0, args.join(' ') + ': ' + r.stderr)
    return r.stdout.trim()
  }
  try {
    const cwd = multi ? join(w.root, 'combo') : w.repository
    const project = multi ? join(cwd, 'books') : cwd
    const tag = multi ? 'multiple' : 'single'
    console.log('Start ' + tag, binary, cwd)
    if (multi) {
      for (const folder of ['books', 'notes']) {
        const dir = join(cwd, folder)
        await fs.mkdir(dir, {recursive:true})
        await git(dir, 'init', '-q', '-b', 'main')
        await fs.writeFile(join(dir, 'original'), 'base\n')
        await git(dir, 'add', '-A')
        await git(dir, 'commit', '-qm', 'base')
        await git(dir, 'config', 'user.useConfigOnly', 'true')
      }
      const who = await w.run(project, ['git', 'var', 'GIT_AUTHOR_IDENT'], { env: noIdentity })
      assert.notEqual(who.code, 0, 'expected no configured Git identity')
      console.log('No Git author configured:', who.stderr.trim())
    } else {
      await fs.writeFile(join(cwd,'delete'), 'this must go\n')
      await fs.writeFile(join(cwd,'.gitignore'), 'scratch.cache\n')
      await git(cwd, 'add', '-A')
      await git(cwd, 'commit', '-qm', 'initial tracked files')
      for (const days of [89,91]) {
        const when = new Date(Date.now()-days*86400000).toISOString()
        const commit = await w.run(cwd, ['git','commit-tree','HEAD^{tree}','-p','HEAD','-m','fixture'], {env:{GIT_COMMITTER_DATE:when}})
        assert.equal(commit.code, 0, commit.stderr)
        await git(cwd, 'update-ref', 'refs/vibest/age'+days, commit.stdout.trim())
      }
    }
    const profile = await piDir(w, 'scripted', model.url)
    const env = {PI_CODING_AGENT_DIR:profile, ...(multi ? noIdentity : {})}
    await w.entry({cwd, processEnv:env})
    const id = await runId(w, { harness:'pi', flags:['--env','PI_CODING_AGENT_DIR='+profile], prompt:ask(tag) }, {cwd, env, timeoutMs:90000})
    await until('the reply', async () => (await w.json(['result', id],{cwd})).reply?.text?.includes('done-'+tag) === true, 90000)
    const agent = (await w.json(['ls'], {cwd})).data.find(row => row.sessionId === id)
    console.log('Finished agent', id, agent.directory)
    const wt = agent.directory
    const ref = 'refs/vibest/'+id
    const archive = async () => {
      const out = await w.json(['archive',id], {cwd, timeoutMs:60000})
      console.log('vibest archive:', JSON.stringify(out))
      return out
    }
    const restored = join(w.root,'restored')
    if (!multi) {
      await fs.writeFile(join(wt,'README.md'), 'new content\n')
      await fs.unlink(join(wt,'delete'))
      await fs.writeFile(join(wt,'new'), 'new and untracked\n')
      await fs.writeFile(join(wt,'scratch.cache'), 'ignored\n')
      await fs.writeFile(join(wt,'executable'), '#!/bin/sh\necho yes\n',{mode:0o755})
      await fs.writeFile(join(wt,'binary'), Buffer.from(Array.from({length:256}, (_,i)=>i)))
      await fs.symlink('README.md',join(wt,'link'))
      await fs.writeFile(join(wt,'有 空格.txt'), '你好\n')
      const before = await snapshot(wt,['scratch.cache'])
      console.log('Before archive:', JSON.stringify(before))
      const out = await archive()
      assert.equal(out.worktree,'removed')
      assert.equal(await exists(wt),false)
      assert(out.reasons.includes('unsaved files are in '+ref+', kept for 90 days'))
      console.log('git worktree add',restored,ref)
      await git(cwd,'worktree','add',restored,ref)
      const after = await snapshot(restored)
      console.log('After restore:', JSON.stringify(after))
      assert.deepStrictEqual(after,before)
      assert.equal(await exists(join(restored,'delete')),false)
      assert.equal(await exists(join(restored,'scratch.cache')),false)
      const refs = (await git(cwd,'for-each-ref','--format=%(refname)','refs/vibest/')).split('\n')
      assert.deepStrictEqual(refs.sort(),['refs/vibest/age89', ref].sort())
      console.log('PASS single: all bytes, modes, symlink and names match. Ignored and deleted absent. 89 kept and 91 expired.',createHash('sha256').update(JSON.stringify(after)).digest('hex'))
    } else {
      const books = join(wt,'books'), notes = join(wt,'notes'), nested = join(notes,'inner')
      await fs.writeFile(join(books,'new'),'save me\n')
      await fs.writeFile(join(notes,'original'),'outer draft\n')
      await fs.mkdir(nested)
      await git(nested,'init','-q','-b','main')
      await fs.writeFile(join(nested,'committed'),'inner base\n')
      await git(nested,'add','-A')
      await git(nested,'commit','-qm','nested')
      const nestedHead = await git(nested,'rev-parse','HEAD')
      await fs.writeFile(join(nested,'committed'),'inner draft\n')
      await fs.writeFile(join(nested,'untracked'),'inner notes\n')
      const safe = await snapshot(books), mustStay = await snapshot(notes)
      const index = await git(notes,'write-tree')
      const out = await archive()
      assert.equal(out.worktree,'kept')
      assert(out.reasons.some(s=>s.includes('nested Git repository')))
      assert.equal(await exists(books),false)
      assert.deepStrictEqual(await snapshot(notes),mustStay)
      assert.equal(await git(nested,'rev-parse','HEAD'), nestedHead)
      assert.equal(await git(notes,'write-tree'), index)
      console.log('PASS nested: index, nested HEAD and outer and inner files unchanged',JSON.stringify(mustStay))
      await git(project,'worktree','add',restored,ref)
      assert.deepStrictEqual(await snapshot(restored),safe)
      const author = await git(project,'show','-s','--format=%an <%ae>',ref)
      assert.equal(author,'Vibest <vibest@localhost>')
      console.log('PASS two repositories: sibling restored under fallback identity',author,JSON.stringify(safe))
    }
  } finally {
    model.stop()
    await w.close()
  }
}
for (const multi of [false,true]) {
  try { await walk(multi) } catch (e) { console.error(e); process.exitCode=1 }
}
TS
bun e2e/archive-walk.ts 2>&1 | tee walk-out/restore.log || failed=1
exit "$failed"
