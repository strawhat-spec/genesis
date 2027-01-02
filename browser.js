'use strict'
const storageKey='genesis.workspace.v1'
// Browser-only recovery; drafts are separate from submitted workspace data.
const workspaceLimit=1800000
const draftPrefix=storageKey+'.draft.'
function draftNotice(message){
  const target=document.getElementById('draftStatus')||document.getElementById('status')
  if(target)target.textContent=message
}
// Compare the exact saved value last loaded by this editor, separately per draft.
const draftBaseline=new Map()
// Keep unsaved edits until retry or discard.
const pendingDrafts=new Map()
const retryDraft=document.createElement('button')
retryDraft.type='button'
retryDraft.className='minor'
retryDraft.id='retryDraft'
retryDraft.textContent='Retry saving drafts'
retryDraft.hidden=true
document.getElementById('draftStatus')?.after(retryDraft)
function finishDraft(key){
  pendingDrafts.delete(key)
  retryDraft.hidden=!pendingDrafts.size
}
retryDraft.onclick=()=>{
  for(const [key,value] of [...pendingDrafts]){
    draftWrite(key,value)
  }
  draftNotice(pendingDrafts.size
    ?'Some edits are still unsaved. Check storage and other tabs. Copy your edits before leaving.'
    :'Draft changes saved on this device.')
}
function draftRead(key){
  if(pendingDrafts.has(key))return pendingDrafts.get(key)
  try{
    const raw=localStorage.getItem(draftPrefix+key)
    const value=JSON.parse(raw)
    draftBaseline.set(key,raw)
    return value
  }catch{draftNotice('Draft storage unavailable.');return null}
}
function draftCurrent(key){
  if(draftBaseline.has(key)&&localStorage.getItem(draftPrefix+key)===draftBaseline.get(key))return true
  draftNotice('Draft changed in another tab or storage is unavailable. Copy your edits before reloading. Your changes here were not saved.')
  return false
}
function draftWrite(key,value){
  pendingDrafts.set(key,value)
  retryDraft.hidden=false
  try{
    const raw=JSON.stringify(value)
    if(raw.length>1200000)throw Error('Draft too large')
    if(!draftCurrent(key))return false
    localStorage.setItem(draftPrefix+key,raw)
    draftBaseline.set(key,raw)
    finishDraft(key)
    draftNotice(pendingDrafts.size?'Other drafts still need saving.':'Unsubmitted draft saved on this device.')
    return true
  }catch{draftNotice('Latest draft not saved. Copy your input before leaving.');return false}
}
function draftRemove(key,expected){
  try{
    // A completed submission may clear only the exact edit it submitted.
    const raw=pendingDrafts.has(key)?JSON.stringify(pendingDrafts.get(key)):draftBaseline.get(key)
    if(expected!==undefined&&raw!==null&&raw!==JSON.stringify(expected))return false
    if(!draftCurrent(key))return false
    localStorage.removeItem(draftPrefix+key)
    draftBaseline.set(key,null)
    finishDraft(key)
    return true
  }catch{draftNotice('Could not clear draft storage.');return false}
}
function draftClear(){
  for(const key of Object.keys(localStorage))if(key.startsWith(draftPrefix))localStorage.removeItem(key)
}
function requireInput(ok,message){if(!ok)throw Error(message)}
function localTime(){return new Date().toISOString().slice(0,19).replace('T',' ')}
async function api(route='state',data){
  const execute=async()=>{
    const raw=localStorage.getItem(storageKey)
    const db=raw?JSON.parse(raw):{blocks:[]}
    const result=await processRequest(db,route,data)
    if(['state', 'recent', 'verify', 'block'].includes(route))return result
    const updated=JSON.stringify(db)
    if(updated!==raw){
      requireInput(updated.length<workspaceLimit,'Local storage limit reached. Export your work before clearing it.')
      localStorage.setItem(storageKey,updated)
      invalidateSmartSearch()
    }
    return result
  }
  requireInput(navigator.locks,'Please use a browser with Web Locks over HTTPS.')
  return navigator.locks.request(storageKey,execute)
}
document.getElementById('eraseLocal').onclick=async()=>{
  if(confirm('Permanently clear this app’s saved data in this browser?')){
    await navigator.locks.request(storageKey,()=>{localStorage.removeItem(storageKey);draftClear()})
    location.assign('/')
  }
}
addEventListener('storage',event=>{
  if(event.key===storageKey)document.getElementById('status').textContent='Data changed in another tab. Reload to see the latest version.'
})
const encode=value=>new TextEncoder().encode(JSON.stringify(value))
const hex=buffer=>Array.from(new Uint8Array(buffer),n=>n.toString(16).padStart(2,'0')).join('')
function decodeHex(s){
 requireInput(typeof s==='string'&&/^(?:[a-f0-9]{2})+$/.test(s),'Invalid encoding')
 return Uint8Array.from(s.match(/../g),n=>parseInt(n,16))
}
function payload(b){return encode([b.height,b.previous,b.proposer,b.record,b.votes,b.public])}
function validVotes(votes){
 return Array.isArray(votes)&&votes.length>=2&&votes.length<=3&&
   new Set(votes).size===votes.length&&votes.every(id=>['A','B','C'].includes(id))
}
async function checkBlocks(blocks){
 let tip=''
 for(const [height,b] of blocks.entries()){
   try{
     const key=await crypto.subtle.importKey('raw',decodeHex(b.public),'Ed25519',false,['verify'])
     const votes=JSON.parse(b.votes)
     requireInput(validVotes(votes),'Votes missing')
     requireInput(b.height===height&&b.previous===tip&&b.proposer==='ABC'[height%3]&&
       b.digest===hex(await crypto.subtle.digest('SHA-256',payload(b)))&&
       await crypto.subtle.verify('Ed25519',key,decodeHex(b.signature),payload(b)),'Invalid record')
     tip=b.digest
   }catch{return {valid:false,at:height,count:blocks.length,tip}}
 }
 return {valid:true,tip,count:blocks.length}
}
async function processRequest({blocks},route,data){
 if(route==='block')return blocks.filter(b=>String(b.height)===data.height)
 const chain=await checkBlocks(blocks)
 if(route==='verify')return chain
 // Verify every block above before limiting the dashboard snapshot.
 if(route==='recent')return {chain,blocks:blocks.slice(-10).reverse()}
 if(route==='state')return {chain,blocks:[...blocks].reverse()}
 requireInput(chain.valid&&chain.tip===data.tip,'Refresh and verify the ledger first.')
 requireInput(route==='blocks','Unknown ledger action.')
 requireInput(validVotes(data.votes),'Choose at least two distinct validators from A, B and C.')
 requireInput(data.record.trim()&&data.record.length<=1000&&blocks.length<1000,'Use 1–1000 characters. Limit 1000 blocks.')
 let pair
 try{pair=await crypto.subtle.generateKey('Ed25519',false,['sign','verify'])}
 catch{throw Error('This browser needs Ed25519 support. Please update it.')}
 const height=blocks.length
 // Display-only local metadata. Keep the signed payload compatible with older readers.
 const b={height,localCreatedUtc:localTime(),previous:chain.tip,proposer:'ABC'[height%3],record:data.record.trim(),votes:JSON.stringify(data.votes),public:hex(await crypto.subtle.exportKey('raw',pair.publicKey))}
 b.signature=hex(await crypto.subtle.sign('Ed25519',pair.privateKey,payload(b)))
 b.digest=hex(await crypto.subtle.digest('SHA-256',payload(b)))
 requireInput(await crypto.subtle.verify('Ed25519',pair.publicKey,decodeHex(b.signature),payload(b)),'Signature check failed')
 blocks.push(b)
 return {chain:{count:blocks.length,valid:true,tip:b.digest},blocks:blocks.slice(-10).reverse()}
}

// One committed snapshot per backup. Drafts never leave their browser profile.
function setupBackup(){
  const format=storageKey+'.backup.v1'
  const panel=document.createElement('details')
  panel.id='workspaceBackup'
  panel.style.maxWidth='100%'
  panel.innerHTML=`<summary>Backup and restore</summary>
    <p>Export committed data only. Drafts stay here. Keep this unencrypted file private.
    Restore a trusted backup in an empty browser profile with no drafts.</p>
    <button type="button" id="saveBackup">Download backup</button>
    <button type="button" id="recoverRaw" hidden>Save unverified text for manual recovery</button>
    <label>Check backup file<input id="backupFile" type="file" accept=".json,application/json"></label>
    <p id="backupStatus" role="status"></p>
    <button type="button" id="restoreBackup" disabled>Restore into empty workspace</button>
    <button type="button" class="minor" id="cancelRestore" hidden>Cancel restore</button>`
  document.querySelector('.storage').append(panel)
  const file=panel.querySelector('#backupFile'),save=panel.querySelector('#saveBackup')
  const status=panel.querySelector('#backupStatus'),restore=panel.querySelector('#restoreBackup')
  const recover=panel.querySelector('#recoverRaw')
  const cancel=panel.querySelector('#cancelRestore')
  let candidate=null,damaged=null,operation=null
  function cancelRestore(){
    if(!operation)return
    operation.abort()
    operation=null
    candidate=null
    restore.disabled=true
    cancel.hidden=true
    status.textContent='Restore cancelled. Check the file again to restore.'
  }
  cancel.onclick=cancelRestore
  // A page restored from history must not retain a checked file or queued write.
  addEventListener('pagehide',cancelRestore)
  function usage(raw){
    return ' · '+Math.floor(raw.length*100/workspaceLimit)+'% of workspace limit'
  }
  function download(blob,suffix){
    const link=document.createElement('a')
    link.href=URL.createObjectURL(blob)
    link.download=storageKey.split('.')[0]+suffix
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),2000)
  }
  async function checksum(raw){
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(format+'\n'+raw))
    return Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')
  }
  function checkEmpty(){
    requireInput(localStorage.getItem(storageKey)===null&&pendingDrafts.size===0&&
      !Object.keys(localStorage).some(k=>k.startsWith(draftPrefix)),
      'Restore stopped. This profile already contains data or drafts.')
  }
  async function run(action){
    if(action!==saveDamaged)damaged=null
    recover.hidden=true
    file.disabled=save.disabled=restore.disabled=true
    status.textContent='Checking…'
    try{
      requireInput(navigator.locks&&crypto.subtle,'Use a secure browser with Web Locks.')
      await action()
    }catch(error){
      // Only a failed atomic write may retain a fully checked snapshot.
      if(error.name==='AbortError'){
        cancelRestore()
      }else if(error.name==='QuotaExceededError'&&candidate){
        status.textContent='Insufficient storage. Nothing restored. Free space and retry in this tab.'
      }else{
        candidate=null
        status.textContent=error.name==='Error'?error.message:'Cannot read backup or storage. Check the file and browser permissions.'
      }
    }finally{
      file.disabled=save.disabled=false
      recover.hidden=damaged===null
      restore.disabled=!candidate
      cancel.hidden=!candidate
      if(!candidate)operation=null
    }
  }
  async function saveDamaged(){
    const raw=damaged
    damaged=null
    await navigator.locks.request(storageKey,()=>{
      requireInput(raw!==null&&localStorage.getItem(storageKey)===raw,'Workspace changed. Start a new backup.')
      download(new Blob([raw],{type:'text/plain;charset=utf-8'}),'-unverified.txt')
      status.textContent='Unverified text saved for manual recovery only. Keep it private.'
    })
  }
  recover.onclick=()=>run(saveDamaged)
  save.onclick=()=>run(async()=>{
    candidate=null
    operation=null
    cancel.hidden=true
    const raw=await navigator.locks.request(storageKey,()=>localStorage.getItem(storageKey))
    requireInput(raw!==null,'No committed data to export.')
    let summary,canonical
    try{
      const workspace=JSON.parse(raw)
      canonical=JSON.stringify(workspace)
      requireInput(canonical.length<workspaceLimit,'Workspace is too large to restore.')
      summary=await validateBackup(workspace)
    }catch{
      damaged=raw
      throw Error('Stored data could not be verified. Save a private text copy for manual recovery before clearing anything.')
    }
    const digest=await checksum(canonical)
    // Avoid serializing the full workspace twice. Recheck after asynchronous work.
    const blob=new Blob(['{"format":',JSON.stringify(format),',"workspace":',canonical,
      ',"checksum":',JSON.stringify(digest),'}'],{type:'application/json'})
    await navigator.locks.request(storageKey,()=>{
      requireInput(localStorage.getItem(storageKey)===raw,'Workspace changed. Start a new backup.')
      download(blob,'-backup.json')
      status.textContent='Backup prepared · '+summary+usage(canonical)
    })
  })
  file.onchange=()=>run(async()=>{
    candidate=null
    operation=new AbortController()
    const {signal}=operation
    cancel.hidden=false
    const selected=file.files[0]
    file.value=''
    requireInput(selected&&selected.size<=6000000,'Choose a JSON backup up to 6 MB.')
    checkEmpty()
    let data
    try{
      data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await selected.arrayBuffer()))
    }catch{throw Error('Invalid backup file. Select a complete UTF-8 JSON backup.')}
    signal.throwIfAborted()
    requireInput(data?.format===format,'Wrong application or backup version.')
    const raw=JSON.stringify(data.workspace)
    requireInput(raw&&raw.length<workspaceLimit,'Invalid workspace size.')
    requireInput(data.checksum===await checksum(raw),'Backup checksum mismatch.')
    signal.throwIfAborted()
    const summary=await validateBackup(data.workspace)
    signal.throwIfAborted()
    checkEmpty()
    candidate=raw
    status.textContent='Ready to restore · '+summary+usage(raw)
  })
  restore.onclick=()=>run(async()=>{
    requireInput(candidate,'Check a backup first.')
    // Cancellation also withdraws a queued lock request before it can write.
    const {signal}=operation
    await navigator.locks.request(storageKey,{signal},()=>{
      signal.throwIfAborted()
      checkEmpty()
      localStorage.setItem(storageKey,candidate)
      requireInput(localStorage.getItem(storageKey)===candidate,
        'Storage did not confirm the restored data. Inspect this workspace before retrying.')
      candidate=null
      operation=null
    })
    location.assign('/')
  })
}
function backupField(value,max){
  return typeof value==='string'&&value.trim().length>0&&value.length<=max
}
function backupTime(value){
  if(typeof value!=='string'||!/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value))return false
  const iso=value.replace(' ','T')+'.000Z'
  return Number.isFinite(Date.parse(iso))&&new Date(iso).toISOString()===iso
}
function backupShape(row,keys){
  return row&&typeof row==='object'&&!Array.isArray(row)&&Object.keys(row).length===keys.length&&keys.every(key=>Object.hasOwn(row,key))
}
async function validateBackup(db){
  requireInput(backupShape(db,['blocks'])&&Array.isArray(db.blocks)&&db.blocks.length>0&&db.blocks.length<=1000,'Invalid ledger size.')
  const keys=['height','previous','proposer','record','votes','public','signature','digest']
  for(const b of db.blocks){
    const dated=b&&Object.hasOwn(b,'localCreatedUtc')
    requireInput(backupShape(b,dated?[...keys,'localCreatedUtc']:keys)&&(!dated||backupTime(b.localCreatedUtc))&&
      backupField(b.record,1000)&&backupField(b.votes,64)&&backupField(b.public,64)&&
      backupField(b.signature,128)&&backupField(b.digest,64),'Invalid block data.')
  }
  requireInput((await checkBlocks(db.blocks)).valid,'Ledger verification failed.')
  return db.blocks.length+' verified blocks'
}
setupBackup()

// Keep the existing filters available even when optional model assets are offline.
let invalidateSmartSearch=()=>{}
function setupSmartSearch(){
  const anchor=document.getElementById('chain')
  if(!anchor)return
  const panel=document.createElement('details')
  panel.id='smartSearch'
  panel.innerHTML=`<summary>Search blocks by meaning <span>Local AI</span></summary>
    <p id="smartHelp">Compares up to 100 newest verified block records. Uses the first 400 characters per match. First search downloads about 34 MB. Runs on this device with no paid API.</p>
    <form role="search" aria-label="Search block records by meaning">
      <label for="smartQuery">Describe what you need</label>
      <div class="row"><input id="smartQuery" type="search" autocomplete="off" maxlength="240"
        aria-describedby="smartHelp" placeholder="e.g. a contract was approved" required>
        <button type="submit">Search by meaning</button>
        <button id="smartStop" class="minor" type="button" hidden>Cancel</button>
      </div>
    </form>
    <p role="status" id="smartStatus"></p><ol id="smartResults"></ol>`
  anchor.after(panel)
  const form=panel.querySelector('form'),query=panel.querySelector('input')
  const start=form.querySelector('[type=submit]'),stop=panel.querySelector('#smartStop')
  const status=panel.querySelector('#smartStatus'),results=panel.querySelector('ol')
  let current=null
  function reset(message){
    current?.abort()
    current=null
    start.disabled=false
    stop.hidden=true
    results.replaceChildren()
    status.textContent=message
  }
  invalidateSmartSearch=()=>{
    if(current||results.childElementCount)reset('Workspace changed. Search again for updated matches.')
  }
  addEventListener('storage',e=>{if(e.key===null||e.key===storageKey)invalidateSmartSearch()})
  addEventListener('pagehide',()=>reset(''))
  panel.ontoggle=()=>{if(!panel.open)reset('')}
  query.oninput=()=>reset('')
  stop.onclick=()=>{reset('Search cancelled.');query.focus()}
  async function records(){
    const state=await api()
    if(!state.chain.valid)throw Error('Verification failed. Inspect the ledger before searching.')
    return state.blocks.slice(0,100).map(b=>({
      title:'Block #'+b.height+' · Proposer '+b.proposer,
      text:b.record,
      open:()=>{
        document.getElementById('height').value=b.height
        display([b])
        const target=document.getElementById('results')
        target.tabIndex=-1
        target.focus()
      }
    }))
  }
  function addMatch(row,detail){
    const item=document.createElement('li'),open=document.createElement('button'),body=document.createElement('p')
    open.type='button'
    open.className='minor'
    open.textContent=row.title
    open.onclick=async()=>{
      try{await row.open()}catch{reset('Could not open this match. Check browser storage.')}
    }
    body.textContent=row.text.length>400?row.text.slice(0,400)+'…':row.text
    const hint=document.createElement("small")
    hint.textContent=detail
    item.append(open,body,hint)
    results.append(item)
  }
  form.onsubmit=async event=>{
    event.preventDefault()
    const term=query.value.trim()
    if(!term){reset('Enter a description.');query.focus();return}
    reset('Reading local records…')
    const task=new AbortController()
    current=task
    start.disabled=true
    stop.hidden=false
    let rows
    try{
      rows=await records()
      if(current!==task)return
      if(!rows.length){status.textContent='Append a record before searching.';return}
      status.textContent='Loading local search and comparing '+rows.length+' blocks…'
      const {rank}=await import('/smart.mjs')
      if(current!==task)return
      const matches=await rank(term,rows.map(r=>r.text.slice(0,400)),task.signal)
      if(current!==task)return
      const top=matches.slice(0,5).map(hit=>rows[hit.index])
      const lines=top.flatMap((row,i)=>row.text.slice(0,400).split(/(?<=[.!?])\s+|\n+/)
        .map(text=>text.trim()).filter(Boolean).slice(0,4).map(text=>({i,text})))
      const keyLines=new Map()
      if(lines.length>top.length){
        try{
          const order=await rank(term,lines.map(line=>line.text),task.signal)
          for(const hit of order){
            const {i,text}=lines[hit.index]
            if(!keyLines.has(i))keyLines.set(i,text)
          }
        }catch{ /* The verified records are still usable. */ }
      }
      if(current!==task)return
      for(const [i,row] of top.entries()){
        const line=keyLines.get(i)
        const peers=rows.filter(r=>r.text===row.text).length
        addMatch(row,(line&&line!==row.text?'Key excerpt · '+line+' · ':'')+
          'Verified record · '+peers+' identical entr'+(peers===1?'y':'ies')+' in search window')
      }
      status.textContent=results.childElementCount?
        'Closest matches from '+rows.length+' blocks. Choose a result to open it.':'No matches. Try another description.'
    }catch{
      if(current===task)reset(rows?'Local search is unavailable. Retry or use the regular search.':'Cannot read a verified ledger. Check verification and storage.')
    }finally{
      if(current===task){current=null;start.disabled=false;stop.hidden=true}
    }
  }
}
setupSmartSearch()
