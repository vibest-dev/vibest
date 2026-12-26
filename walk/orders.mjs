
function order(message) {
  const input = text(message)
  const tell = /Notify (ses_[a-zA-Z0-9]+) about order (\d+)/.exec(input)
  const work = /Check stock for order (\d+)/.exec(input)
  const notes = [...input.matchAll(/Pickup at six for order (\d+)/g)].map(m => m[1])
  const wakes = [...input.matchAll(/vibest: you have new messages \[([a-z0-9]{6})\]/g)].map(m => m[1])
  const thanks = /Thanks for checking order (\d+)/.exec(input)
  const result = blocks(message).some(isResult)
  fs.appendFileSync(process.env.OUT + '/requests.jsonl', JSON.stringify({at:Date.now(), tell:tell?.[2], work:work?.[1], notes, wakes, thanks:thanks?.[1], result, tail:input.slice(-600)})+'\n')
  if (result) return {say: 'I sent the update.'}
  if (tell) return {shell: 'vibest send ' + tell[1] + " -- 'Pickup at six for order " + tell[2] + "'", words:'Send the pickup time'}
  if (thanks) return {say: 'All done with order ' + thanks[1]}
  if (notes.length) return {say:'Pickup confirmed for order ' + notes.at(-1)}
  if (wakes.length) return {say:'No pickup details attached.'}
  if (work) return {say:LONG, slow:true}
  return {say:'Ready for orders.'}
}
