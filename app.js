'use strict';
const $ = id => document.getElementById(id);
const el = (tag, text = '') => {
  const item = document.createElement(tag);
  item.textContent = text;
  return item;
};
async function api(route = 'state', data) {
  const res = await fetch('/api/' + route, data === undefined ? {} : {
    method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(data)
  });
  const result = await res.json();
  if (!res.ok) throw Error(result.error || 'Unable to process request');
  return result;
}
function bind(control, action) {
  if (typeof control === 'string') control = $(control);
  control.onclick = async () => {
    control.disabled = true;
    $('status').textContent = 'Working…';
    try {
      const message = await action();
      $('status').textContent = typeof message === 'string' ? message : 'Updated';
    } catch (err) {
      $('status').textContent = err.message;
    } finally {
      control.disabled = false;
    }
  };
}
function button(text, action) {
  const b = el('button', text);
  b.className = 'minor';
  bind(b, action);
  return b;
}
function card(id, heading, text) {
  const item = el('article');
  item.append(el('h3', heading), el('p', text));
  $(id).append(item);
  return item;
}
function bytes(file) {
  if (file.size > 5242880) throw Error('Choose a file up to 5 MiB');
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(Error('File read failed'));
    reader.readAsDataURL(file);
  });
}
function save(name, content, type = 'text/plain') {
  const link = el('a');
  link.href = URL.createObjectURL(new Blob([content], {type}));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 2000);
}
let tip;
// Filter loaded entries in place so the editor and its focus survive a search.
const quickIndex=new Map()
function indexEntry(node,id,terms,scope){
  quickIndex.set(node,{id:'#'+id,text:terms.join(' ').toLowerCase(),scope:String(scope)})
}
function applySearch(){
  const term=$('quickSearch').value.trim().toLowerCase()
  const scope=$('quickScope').value
  let matches=0
  for(const [node,item] of quickIndex){
    const found=/^#\d+$/.test(term)?item.id===term:item.text.includes(term)
    const show=found&&(!scope||item.scope===scope)
    node.style.display=show?'':'none'
    if(show)matches++
  }
  $('quickCount').textContent=(matches||!quickIndex.size)?matches+' of '+quickIndex.size+' blocks':'No matching blocks'
}
$('quickSearch').oninput=applySearch
$('quickScope').onchange=applySearch
$('quickReset').onclick=()=>{
  $('quickSearch').value=''
  $('quickScope').value=''
  applySearch()
  $('quickSearch').focus()
}
const recovering=typeof draftRead==='function'
const proposal=()=>({record:$('record').value,votes:['A','B','C'].filter(id=>$(id).checked)})
const defaultProposal=proposal()
function applyProposal(d){
  $('record').value=d.record
  for(const id of ['A','B','C'])$(id).checked=d.votes.includes(id)
}
if(recovering){
  const d=draftRead('proposal')
  if(d&&typeof d.record==='string'&&d.record.length<=1000&&Array.isArray(d.votes)&&d.votes.every(x=>['A','B','C'].includes(x))){
    applyProposal(d);draftNotice('Unsubmitted record restored.')
  }
  $('record').maxLength=1000
  $('record').addEventListener('input',()=>draftWrite('proposal',proposal()))
  for(const id of ['A','B','C'])$(id).addEventListener('change',()=>draftWrite('proposal',proposal()))
  $('discardDraft').onclick=()=>{if(!draftRemove('proposal'))return;applyProposal(defaultProposal);tally();draftNotice('Proposal draft discarded.')}
}
function display(list){
  $('results').replaceChildren();
  for(const b of list){
    const row=card('results','Block '+b.height+' · proposer '+b.proposer,b.record+'\nVotes '+JSON.parse(b.votes).join(', ')+'\nSHA-256 '+b.digest);
    const details=el('details');
    details.append(el('summary','Signature and previous block'),el('p','Ed25519 '+b.signature+'\nPublic key '+b.public+'\nPrevious '+b.previous));
    row.append(details);
  }
}
async function refresh(snapshot){
  const {chain,blocks}=snapshot||await api(typeof storageKey==='string'?'recent':'state');
  tip=chain.tip;
  $('count').textContent=chain.valid?chain.count+' verified blocks':'Verification failed at '+chain.at;
  $('tip').textContent=tip?'Tip '+tip.slice(0,18)+'…':'';
  quickIndex.clear()
  $('blocks').replaceChildren();
  for(const b of [...blocks].sort((a,b)=>b.height-a.height).slice(0,10)){
    const tile=el('button','#'+b.height+' · '+b.digest.slice(0,8));
    tile.onclick=()=>{$('height').value=b.height;$('find').click()};
    indexEntry(tile,b.height,[b.record,b.digest],b.proposer)
    $('blocks').append(tile);
  }
  applySearch()
  display(blocks.slice(0,10));
}
bind('add',async()=>{
  const submitted=proposal()
  const result=await api('blocks',{...submitted,tip});
  if(recovering&&draftRemove('proposal',submitted)){draftNotice('Record appended; matching draft cleared.')}
  await refresh(result?.chain&&Array.isArray(result.blocks)?result:null);
  return 'Signed and appended';
});
bind('verify',async()=>{await refresh();return $('count').textContent});
bind('find',async()=>{
  const list=await api('block',{height:$('height').value});
  display(list);
  return list.length?'Block found':'No block at this height';
});

refresh().catch(err => $('status').textContent = err.message);


const checks=Array.from(document.querySelectorAll('.votes input'));
// Simulate abstentions separately from the proposal form and ledger.
const scenarios=el('details'),rounds=el('div'),summary=el('p')
scenarios.id='scenarios'
scenarios.append(el('summary','Simulate validator availability'),
  el('p','Preview the current votes if a validator is offline. These scenarios leave the proposal unchanged.'),summary,rounds)
$('add').after(scenarios)
function simulate(){
  const selected=proposal().votes
  const ids=checks.map(c=>c.id)
  let passed=0
  rounds.replaceChildren()
  for(const offline of ids){
    const votes=selected.filter(v=>v!==offline)
    const result=votes.length>=2
    if(result)passed++
    const row=el('article')
    row.append(el('strong',offline+' offline · '+(result?'Quorum':'Blocked')),
      el('p','Available votes · '+(votes.join(', ')||'None')))
    rounds.append(row)
  }
  summary.textContent=passed+' of 3 single-outage scenarios retain quorum.'
}
function tally(){
  simulate()
  const n=checks.filter(c=>c.checked).length;
  $('quorum').textContent=n+' / 3 '+(n>=2?'· Quorum':'· Need 2');
}
checks.forEach(c=>c.onchange=tally);tally();
