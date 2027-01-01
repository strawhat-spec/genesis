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
  if(refreshing){feedback('Wait for the latest data before exporting.');return}
  const link = el('a');
  link.href = URL.createObjectURL(new Blob([content], {type}));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 2000);
}

const route=location.pathname.slice(1);
const feedback=message=>$('status').textContent=message;
function option(select,label,value){
  const opt=el('option',label); opt.value=value; select.append(opt);
}
function renderList(items,draw){
  $('list').replaceChildren();
  for(const item of items)draw(item);
}
// Watch before the initial read so a second tab cannot race startup.
let refreshing=false,refreshView
if(typeof storageKey!=='undefined'){
  function invalidate(){
    refreshing=true
    if(refreshView)refreshView()
  }
  addEventListener('storage',event=>{
    if(event.key===storageKey||event.key===null)invalidate()
  })
  addEventListener('pageshow',event=>{if(event.persisted)invalidate()})
}
const retryRead=el('button','Retry loading')
retryRead.id='retryRead'
retryRead.hidden=true
const work=document.querySelector('.work')
work.before(retryRead)
function readFailed(error){
  // Preserve filters and page position, but prevent actions on stale rows.
  work.inert=true
  retryRead.hidden=false
  retryRead.disabled=false
  feedback(error.name==='SecurityError'
    ?'Browser storage is blocked. Allow site storage and retry.'
    :'Could not load the latest data. Retry before exporting.')
}
async function openView(){
  retryRead.disabled=true
  try{
    await start()
    if(!refreshing){
      work.inert=false
      retryRead.hidden=true
    }
  }catch(error){readFailed(error)}
}
retryRead.onclick=()=>refreshView?refreshView():openView()
function watchSnapshot(read,apply){
  let version=0,running=false
  refreshView=async()=>{
    version++
    if(running)return
    running=true
    retryRead.disabled=true
    try{
      // Coalesce changes while the previous locked read is in flight.
      for(;;){
        const current=version
        let snapshot
        try{snapshot=await read()}
        catch(error){
          // A newer notification supersedes failures as well as results.
          if(current!==version)continue
          throw error
        }
        if(current!==version)continue
        apply(snapshot)
        work.inert=false
        retryRead.hidden=true
        refreshing=false
        break
      }
    }catch(error){readFailed(error)}
    finally{running=false}
  }
  if(refreshing)refreshView()
}
async function start(){
  if(route==='ledger'){
    let state=await api()
    $('count').textContent=state.chain.valid?state.chain.count+' verified blocks':'Check failed'
    const byHeight=new Map()
    const neighborhood=el('section')
    neighborhood.id='neighborhood'
    neighborhood.hidden=true
    neighborhood.tabIndex=-1
    $('list').before(neighborhood)
    function explore(block){
      const nodes=el('div'),heading=el('h3','Chain neighbors of #'+block.height)
      nodes.className='rail'
      const close=el('button','Close chain view')
      close.onclick=()=>{
        neighborhood.hidden=true
        neighborhood.replaceChildren()
        $('find').focus()
      }
      neighborhood.replaceChildren(heading,el('p','Full ledger · Arrows follow stored previous digests. This view does not change your filter.'),nodes,el('p',block.record),close)
      let prior=null
      for(const height of [block.height-1,block.height,block.height+1]){
        const item=byHeight.get(height)
        if(!item)continue
        if(prior){
          const linked=item.previous===prior.digest
          const edge=el('strong',linked?'← Linked':'× Mismatch')
          edge.title='Block #'+height+' references '+String(item.previous).slice(0,12)
          nodes.append(edge)
        }
        const tile=el('button','#'+height+' · '+item.proposer+' · '+item.digest.slice(0,8))
        tile.setAttribute('aria-label','Explore block '+height)
        tile.disabled=item===block
        tile.title=item.digest
        tile.onclick=()=>explore(item)
        nodes.append(tile)
        prior=item
      }
      neighborhood.hidden=false
      neighborhood.focus()
      neighborhood.scrollIntoView({block:'nearest'})
    }
    const proposer=el('select')
    proposer.setAttribute('aria-label','Filter by proposer')
    function indexLedger(){
      byHeight.clear()
      for(const b of state.blocks)byHeight.set(b.height,b)
      const selected=proposer.value
      const authors=new Set(state.blocks.map(b=>b.proposer).filter(Boolean))
      if(selected)authors.add(selected)
      proposer.replaceChildren()
      option(proposer,'All proposers','')
      for(const id of [...authors].sort())option(proposer,'Proposer '+id,id)
      proposer.value=selected
    }
    indexLedger()
    const restore=el('button','Return to filtered ledger')
    restore.hidden=true
    restore.className='minor'
    $('find').after(proposer,restore)
    const breakdown=el('details'),authorsPanel=el('div')
    breakdown.append(el('summary','Proposer activity'),authorsPanel)
    $('list').before(breakdown)
    const stats=el('details'),totals=el('div'),exportStats=el('button','Download activity JSON')
    stats.id='ledgerStats'
    stats.append(el('summary','Records and validator participation'),totals,exportStats)
    breakdown.after(stats)
    function analyzeRecords(blocks){
      const records=new Set(),votes={A:0,B:0,C:0}
      let unanimous=0,unknown=0
      for(const b of blocks){
        records.add(b.record)
        let ids
        try{ids=JSON.parse(b.votes)}catch{}
        if(!Array.isArray(ids)||ids.length<2||new Set(ids).size!==ids.length||
          !ids.every(id=>typeof id==='string'&&Object.hasOwn(votes,id))){
          unknown++
          continue
        }
        for(const id of ids)votes[id]++
        if(ids.length===3)unanimous++
      }
      const total=blocks.length,known=total-unknown
      totals.replaceChildren(el('p',total+' matching blocks · '+records.size+' distinct records · '+(total-records.size)+' repeated entries'))
      totals.append(el('p',unanimous+' unanimous · '+(known-unanimous)+' two votes · '+unknown+' unavailable'))
      for(const [id,n] of Object.entries(votes)){
        const label='Validator '+id+' · '+n+' of '+known
        const bar=el('progress')
        bar.max=known||1
        bar.value=n
        bar.setAttribute('aria-label',label)
        totals.append(el('small',label),el('br'),bar,el('br'))
      }
      exportStats.disabled=!total
      exportStats.onclick=()=>save('ledger-activity.json',JSON.stringify({
        query:$('find').value,proposer:proposer.value||null,blocks:total,
        distinctRecords:records.size,repeatedEntries:total-records.size,
        unanimous,twoVotes:known-unanimous,unknown,votes
      },null,2),'application/json')
    }
    let shown,offset=0
    const limit=50,controls=el('div'),range=el('span')
    const back=el('button','Previous page')
    back.className='minor'
    back.onclick=()=>{offset-=limit;draw()}
    const forward=el('button','Next page')
    forward.className='minor'
    forward.onclick=()=>{offset+=limit;draw()}
    controls.className='rail'
    const firstPage=el('button','First page'),lastPage=el('button','Last page')
    firstPage.className=lastPage.className='minor'
    firstPage.onclick=()=>{offset=0;draw()}
    lastPage.onclick=()=>{offset=Math.floor((shown.length-1)/limit)*limit;draw()}
    range.setAttribute('role','status')
    const savePage=el('button','Save current page')
    savePage.onclick=()=>{
      const records=shown.slice(offset,offset+limit)
      if(records.length)save('ledger-page-'+(offset/limit+1)+'.json',JSON.stringify(records,null,2),'application/json')
    }
    const page=el('input')
    page.type='number'
    page.min='1'
    page.setAttribute('aria-label','Ledger page number')
    page.style.width='6em'
    const jump=el('button','Go to page')
    jump.className='minor'
    jump.onclick=()=>{
      if(!page.value||!page.reportValidity()){page.focus();return}
      offset=(page.valueAsNumber-1)*limit
      draw()
      $('list').querySelector('summary')?.focus()
    }
    page.required=true
    page.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();jump.click()}}
    controls.append(firstPage,back,range,forward,lastPage,page,jump,savePage)
    $('list').before(controls)
    const overview=el('details'),histogram=el('div'),caption=el('p')
    overview.id='density'
    overview.append(el('summary','Ledger overview'),caption,histogram)
    histogram.style.cssText='display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,100px),1fr));gap:6px'
    $('list').before(overview)
    function density(){
      histogram.replaceChildren()
      if(!shown.length){caption.textContent='No blocks match these filters.';return}
      const heights=[...byHeight.keys()]
      const min=heights.reduce((a,b)=>Math.min(a,b))
      const max=heights.reduce((a,b)=>Math.max(a,b))
      const step=Math.ceil((max-min+1)/24)
      const bins=Array.from({length:Math.ceil((max-min+1)/step)},()=>[])
      for(const block of shown)bins[Math.floor((block.height-min)/step)].push(block)
      caption.textContent=shown.length+' of '+heights.length+' blocks · Choose a range to explore its first match in the current sort order.'
      bins.forEach((matches,i)=>{
        const lo=min+i*step,hi=Math.min(max,lo+step-1)
        const label='#'+lo+(hi===lo?'':'–'+hi)
        const pick=el('button',label+' · '+matches.length)
        pick.className='minor'
        pick.disabled=!matches.length
        pick.title=matches.length?'Explore #'+matches[0].height:'No matches'
        pick.style.backgroundImage='linear-gradient(to right,rgba(60,160,150,.28) '+100*matches.length/(hi-lo+1)+'%,transparent 0)'
        pick.onclick=()=>explore(matches[0])
        histogram.append(pick)
      })
    }
    // Parse votes and build histogram buttons only for expanded panels.
    function renderStats(){
      if(stats.open)return analyzeRecords(shown)
      totals.replaceChildren()
      exportStats.disabled=true
      exportStats.onclick=null
    }
    function renderDensity(){
      if(overview.open)return density()
      histogram.replaceChildren()
      caption.textContent=''
    }
    stats.ontoggle=renderStats
    overview.ontoggle=renderDensity
    // Search text belongs to a single ledger snapshot.
    const searchText=new Map()
    function matchesText(block,term){
      if(!term)return true
      if(!searchText.has(block)){
        searchText.set(block,[block.height,block.record,block.digest].join(' ').toLowerCase())
      }
      return searchText.get(block).includes(term)
    }
    function render(start=0){
      const term=$('find').value.trim().toLowerCase()
      // Accept the en dash used in the overview and copyable status line.
      // Keep literal record and digest searches unchanged.
      const onward=/^#(\d+)\s*[-–]$/.exec(term)
      const range=onward||/^#(\d+)(?:\s*[-–]\s*#?(\d+))?$/.exec(term)
      const first=Number(range?.[1]),last=onward?Infinity:Number(range?.[2]??range?.[1])
      shown=state.blocks.filter(b=>(!proposer.value||b.proposer===proposer.value)&&(range?b.height>=first&&b.height<=last:
        matchesText(b,term)))
      if($('order').value==='asc')shown.reverse()
      offset=Math.min(start,Math.floor(Math.max(0,shown.length-1)/limit)*limit)
      renderStats()
      renderDensity()
      $('save').disabled=!shown.length
      // Report the full filtered selection, including off-screen pages.
      let low=Infinity,high=-Infinity
      const authors=new Map()
      for(const b of shown){
        low=Math.min(low,b.height)
        high=Math.max(high,b.height)
        if(b.proposer)authors.set(b.proposer,(authors.get(b.proposer)||0)+1)
      }
      authorsPanel.replaceChildren()
      breakdown.hidden=!authors.size
      for(const [id,n] of [...authors].sort((a,b)=>b[1]-a[1]||String(a[0]).localeCompare(String(b[0])))){
        const active=proposer.value===String(id)
        const pick=el('button',(active?'Clear proposer ':'Filter proposer ')+id+' · '+n+' of '+shown.length)
        const bar=el('progress')
        bar.max=shown.length;bar.value=n;bar.setAttribute('aria-label','Share for '+id)
        pick.onclick=()=>{proposer.value=active?'':String(id);changeSelection();proposer.focus()}
        authorsPanel.append(pick,bar,el('br'))
      }
      const span=shown.length?' · Heights #'+low+'–#'+high+' · Distinct proposers: '+authors.size:''
      feedback(first>last?'Start with the smaller height.':shown.length+' matching records'+span)
      draw()
    }
    const chainView=el('details'),strip=el('div')
    chainView.append(el('summary','Block map · current page'),strip)
    strip.className='rail'
    $('list').before(chainView)
    const comparison=el('section'),clear=el('button','Clear pinned block')
    comparison.setAttribute('aria-live','polite')
    comparison.tabIndex=-1
    comparison.hidden=true
    chainView.before(comparison)
    let pinned=null
    clear.onclick=()=>{
      pinned=null
      comparison.hidden=true
      comparison.replaceChildren()
      draw()
      $('list').querySelector('summary')?.focus()
    }
    // Keep the starting page across a chain of adjacent-block jumps.
    function rememberLedger(b){
      if(!restore.hidden)return
      const saved={term:$('find').value,author:proposer.value,order:$('order').value,offset}
      restore.hidden=false
      restore.onclick=()=>{
        $('find').value=saved.term
        proposer.value=saved.author
        $('order').value=saved.order
        restore.hidden=true
        restore.onclick=null
        render(saved.offset)
        const target=$('list').children[shown.findIndex(x=>x.height===b.height)-saved.offset]?.querySelector('details')
        if(target){target.open=true;target.querySelector('summary').focus()}
      }
    }
    function addDetailControls(details,b){
      details.append(el('p',b.localCreatedUtc?'Local creation time (unsigned) · '+b.localCreatedUtc+' UTC':'Creation time unavailable'))
      details.append(el('p',b.signature+'\nVotes: '+b.votes));
      details.append(el('p','Previous digest · '+(b.previous||'First block')))
      const compare=el('button',pinned?'Compare with #'+b.height:'Pin block #'+b.height)
      compare.className='minor'
      compare.disabled=pinned===b
      compare.onclick=()=>{
        if(!pinned){
          pinned=b
          comparison.hidden=false
          comparison.replaceChildren(el('h3','Pinned block #'+b.height),el('p','Choose another block on any page.'),clear)
          draw()
        }else{
          const [low,high]=[pinned,b].sort((x,y)=>x.height-y.height)
          const gap=high.height-low.height
          // Compare the whole inclusive span regardless of pagination or search.
          const span=state.blocks.filter(x=>x.height>=low.height&&x.height<=high.height)
            .sort((a,b)=>a.height-b.height)
          const authors=new Set(span.map(x=>x.proposer).filter(Boolean))
          const download=el('button','Export block range')
          download.onclick=()=>save('blocks-'+low.height+'-'+high.height+'.json',
            JSON.stringify(span,null,2),'application/json')
          comparison.replaceChildren(el('h3','Pinned block #'+pinned.height+' vs #'+b.height),
            el('p','Height difference · '+gap),
            el('p','Full range · '+span.length+' blocks · '+authors.size+' known proposers'),download,
            el('p',gap===1?(high.previous===low.digest?'Matching previous digest':'Previous digest differs'):'Non-adjacent blocks'),
            ...[pinned,b].map(x=>el('p','#'+x.height+' · '+(x.proposer||'Unknown')+' · '+x.record)),clear)
        }
        comparison.focus()
      }
      const inspect=el('button','Explore links #'+b.height)
      inspect.onclick=()=>explore(b)
      details.append(compare,inspect)
      for(const n of [b.height-1,b.height+1]){
        if(!byHeight.has(n))continue
        const jump=el('button',(n<b.height?'Previous':'Next')+' #'+n)
        jump.className='minor'
        jump.onclick=()=>{
          rememberLedger(b)
          proposer.value=''
          $('find').value='#'+n
          render()
          $('list').querySelector('summary')?.focus()
        }
        details.append(jump)
      }
      details.append(button('Download block #'+b.height,async()=>{
        save('block-'+b.height+'.json',JSON.stringify(b,null,2),'application/json')
      }))
      if(shown.length!==state.blocks.length){
        const context=el('button','Show in full ledger')
        context.className='minor'
        context.onclick=()=>{
          rememberLedger(b)
          proposer.value=''
          $('find').value=''
          const index=state.blocks.findIndex(record=>record.height===b.height)
          const position=$('order').value==='asc'?state.blocks.length-index-1:index
          render(Math.floor(position/limit)*limit)
          const target=$('list').children[position%limit].querySelector('details')
          target.open=true
          target.querySelector('summary').focus()
          target.scrollIntoView({block:'center'})
        }
        details.append(context)
      }
    }
    function draw(){
      chainView.hidden=!shown.length
      page.max=String(Math.max(1,Math.ceil(shown.length/limit)))
      page.value=String(1+Math.floor(offset/limit))
      controls.hidden=shown.length<=limit
      firstPage.disabled=back.disabled=offset===0
      lastPage.disabled=forward.disabled=offset+limit>=shown.length
      range.textContent=(offset+1)+'–'+Math.min(offset+limit,shown.length)+' of '+shown.length
      renderList(shown.slice(offset,offset+limit),b=>{
        const row=card('list','Block '+b.height,b.record+'\n'+b.digest);
        const details=el('details');
        const summary=el('summary','Signature & votes · Block #'+b.height)
        details.append(summary)
        // Create controls only on first expansion, including opens from the block map.
        details.ontoggle=()=>{
          if(!details.open)return
          details.ontoggle=null
          addDetailControls(details,b)
        }
        row.append(details);
      });
      drawMap()
    }
    function drawMap(){
      strip.replaceChildren()
      if(!chainView.open)return
      let previous
      shown.slice(offset,offset+limit).forEach((b,i)=>{
        const row=$('list').children[i],details=row.querySelector('details')
        const tile=el('button','#'+b.height+' · '+(b.proposer||'Unknown'))
        tile.className='minor'
        tile.onclick=()=>{
          details.open=true
          details.querySelector('summary').focus()
          row.scrollIntoView({block:'center'})
        }
        if(previous){
          const [lo,hi]=previous.height<b.height?[previous,b]:[b,previous]
          const contiguous=hi.height===lo.height+1
          const link=el('span',contiguous?(hi.previous===lo.digest?'↔':'Mismatch'):'…')
          link.setAttribute('aria-label',contiguous?(hi.previous===lo.digest?'Matching previous digest':'Digest mismatch'):'Filtered gap')
          strip.append(link)
        }
        previous=b
        strip.append(tile)
      })
    }
    chainView.ontoggle=drawMap
    function changeSelection(){
      restore.hidden=true
      restore.onclick=null
      render()
    }
    render()
    watchSnapshot(()=>api(),latest=>{
      state=latest
      $('count').textContent=state.chain.valid?state.chain.count+' verified blocks':'Check failed'
      searchText.clear()
      indexLedger()
      pinned=null
      for(const panel of [comparison,neighborhood]){
        panel.hidden=true
        panel.replaceChildren()
      }
      restore.hidden=true
      restore.onclick=null
      render(offset)
    })
    $('find').oninput=$('order').onchange=proposer.onchange=changeSelection
    $('save').onclick=()=>save('ledger.json',JSON.stringify(shown,null,2),'application/json');
  }else{
    let snapshot;
    const show=chain=>{
      const verified=chain.valid?chain.count:chain.at
      snapshot={...chain,checked:new Date().toISOString(),verified,
        uncheckedAfterFailure:chain.valid?0:chain.count-verified-1,
        scope:'Local ledger with simulated votes'};
      $('verdict').textContent=chain.valid?(chain.count?chain.count+' verified blocks':'No records yet'):'Failed at height '+chain.at;
      $('detail').textContent=chain.valid
        ?(chain.count?'Tip · '+chain.tip:'Append a record in the explorer or inspect your local history.')
        :verified+' verified before failure · '+snapshot.uncheckedAfterFailure+' later blocks unchecked'
      $('detail').append(el('p',snapshot.scope+' · '+verified+' of '+chain.count+' verified'))
      $('count').textContent=snapshot.checked;
    };
    // Use one queue for startup, manual checks and changes from other tabs.
    // The verification endpoint returns the verdict without copying the block list.
    async function readReport(){
      $('check').disabled=true
      $('save').disabled=true
      $('verdict').textContent='Checking stored records…'
      $('detail').textContent=''
      $('count').textContent=''
      try{
        return await api('verify',{})
      }catch(error){
        $('check').disabled=false
        $('verdict').textContent='Verification unavailable'
        $('detail').textContent='Retry the check before downloading a report.'
        throw error
      }
    }
    refreshing=true
    watchSnapshot(readReport,chain=>{
      show(chain)
      $('check').disabled=false
      $('save').disabled=false
      feedback('Updated')
    })
    $('check').onclick=()=>{refreshing=true;refreshView()}
    $('save').onclick=()=>save('verification.json',JSON.stringify(snapshot,null,2),'application/json');
  }

}
openView()


