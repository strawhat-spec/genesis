"""Run python browser-test.py after node browser-build.mjs with Playwright Chromium."""
from playwright.sync_api import sync_playwright
import threading,http.server,os
from pathlib import Path
name='genesis'
routes='ledger verify'
class Handler(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
 def do_GET(self):
  if self.path[1:] in routes.split():self.path+='.html'
  self.path='/public'+self.path
  super().do_GET()
 def end_headers(self):
  for line in Path('public/_headers').read_text().splitlines()[1:]:
   key,val=line.strip().split(': ',1)
   self.send_header(key,val)
  super().end_headers()
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler)
threading.Thread(target=server.serve_forever,daemon=True).start()
url='http://127.0.0.1:'+str(server.server_port)
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.getenv('CHROME_BIN'))
 # Restore only committed data, never an existing workspace or another tab's draft.
 import hashlib,json,copy
 source=b.new_context().new_page()
 source.goto(url)
 source.evaluate("()=>api('blocks',{record:'Backup test',votes:['A','B'],tip:''})")
 source.fill('#record','draft excluded')
 original=source.evaluate('JSON.parse(localStorage.getItem(storageKey))')
 source.click('#workspaceBackup summary')
 with source.expect_download() as saved:source.click('#saveBackup')
 data=json.loads(saved.value.path().read_text())
 assert data['workspace']==original and 'draft excluded' not in json.dumps(data)
 def upload(target,body,expected):
  target.set_input_files('#backupFile',{'name':'test.json','mimeType':'application/json','buffer':json.dumps(body).encode()})
  target.locator('#backupStatus').filter(has_text=expected).wait_for(timeout=6000)
 upload(source,data,'already contains')
 assert source.is_disabled('#restoreBackup')
 assert source.evaluate('JSON.parse(localStorage.getItem(storageKey))')==original
 # A clear in a second tab during validation must cancel the download.
 peer=source.context.new_page()
 peer.goto(url)
 downloads=[]
 source.on('download',lambda d:downloads.append(d))
 source.evaluate("""()=>{
   const validate=validateBackup
   validateBackup=async db=>{
     await new Promise(resolve=>{window.resumeValidation=resolve;document.body.dataset.checking="yes"})
     return validate(db)
   }
 }""")
 source.click('#saveBackup')
 source.locator("body[data-checking=yes]").wait_for(timeout=4000)
 peer.evaluate('localStorage.removeItem(storageKey)')
 source.evaluate('resumeValidation()')
 source.locator('#backupStatus').filter(has_text='Workspace changed').wait_for(timeout=3500)
 assert not downloads
 source.context.close()
 fresh=b.new_context(viewport={'width':360,'height':820})
 dest=fresh.new_page()
 dest.goto(url)
 dest.click('#workspaceBackup summary')
 assert dest.evaluate('document.documentElement.scrollWidth<=innerWidth')
 upload(dest,{**data,'format':'other'},'Wrong application')
 upload(dest,{**data,'checksum':'corrupt'},'checksum mismatch')
 bad=copy.deepcopy(data)
 bad['workspace']['blocks'][0]['record']='Edited after signing'
 reason='Ledger verification failed'
 raw=json.dumps(bad['workspace'],separators=(',',':'),ensure_ascii=False)
 bad['checksum']=hashlib.sha256((bad['format']+'\n'+raw).encode()).hexdigest()
 upload(dest,bad,reason)
 assert dest.is_disabled('#restoreBackup') and dest.evaluate('localStorage.getItem(storageKey)===null')
 upload(dest,data,'Ready to restore')
 concurrent=fresh.new_page()
 concurrent.goto(url)
 concurrent.fill('#record','keep me')
 dest.click('#restoreBackup')
 dest.locator('#backupStatus').filter(has_text='already contains').wait_for()
 assert dest.evaluate('localStorage.getItem(storageKey)===null')
 assert concurrent.input_value('#record')=='keep me'
 concurrent.click('#discardDraft')
 concurrent.close()
 # A navigation interruption must not leave a restore armed in a cached page.
 upload(dest,data,'Ready to restore')
 dest.evaluate("dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}))")
 assert dest.is_disabled('#restoreBackup')
 assert dest.evaluate('localStorage.getItem(storageKey)===null')
 # Cancel even while waiting for a different client to release the write lock.
 upload(dest,data,'Ready to restore')
 dest.evaluate("""()=>{navigator.locks.request(storageKey,()=>new Promise(resolve=>{
   window.unlockRestore=resolve
   document.body.dataset.locked='yes'
 }))}""")
 dest.locator('body[data-locked=yes]').wait_for(timeout=4000)
 dest.click('#restoreBackup')
 dest.click('#cancelRestore')
 dest.evaluate('unlockRestore()')
 dest.locator('#backupFile:enabled').wait_for(timeout=4000)
 assert dest.is_disabled('#restoreBackup')
 assert dest.evaluate('localStorage.getItem(storageKey)===null')
 # A silently dropped write must not navigate to an apparently restored workspace.
 upload(dest,data,'Ready to restore')
 dest.evaluate("""()=>{
   const save=Storage.prototype.setItem
   Storage.prototype.setItem=function(){Storage.prototype.setItem=save}
 }""")
 dest.click('#restoreBackup')
 dest.locator('#backupStatus').filter(has_text='Storage did not confirm').wait_for(timeout=4000)
 assert dest.is_disabled('#restoreBackup')
 assert dest.evaluate('localStorage.getItem(storageKey)===null')
 upload(dest,data,'Ready to restore')
 dest.evaluate('''()=>{
   const save=Storage.prototype.setItem
   Storage.prototype.setItem=function(){Storage.prototype.setItem=save;throw new DOMException('Full','QuotaExceededError')}
 }''')
 dest.click('#restoreBackup')
 dest.locator('#backupStatus').filter(has_text='Insufficient storage').wait_for()
 assert dest.evaluate('localStorage.getItem(storageKey)===null')
 assert dest.is_enabled('#restoreBackup')
 # Retry must use the checked snapshot, without re-reading the file.
 with dest.expect_navigation():dest.click('#restoreBackup')
 assert dest.evaluate('JSON.parse(localStorage.getItem(storageKey))')==original
 assert dest.evaluate('!Object.keys(localStorage).some(key=>key.startsWith(draftPrefix))')
 # Preserve damaged storage for manual recovery without certifying it as a backup.
 damaged='{"truncated":"測'
 dest.evaluate('(text)=>localStorage.setItem(storageKey,text)',damaged)
 dest.click('#workspaceBackup summary')
 dest.click('#saveBackup')
 dest.locator('#recoverRaw').wait_for(timeout=4000)
 with dest.expect_download() as raw_file:dest.click('#recoverRaw')
 assert raw_file.value.suggested_filename.endswith('.txt')
 assert raw_file.value.path().read_text()==damaged
 assert dest.evaluate('localStorage.getItem(storageKey)')==damaged
 dest.click('#saveBackup')
 dest.locator('#recoverRaw').wait_for(timeout=4000)
 dest.evaluate('localStorage.removeItem(storageKey)')
 dest.click('#recoverRaw')
 dest.locator('#backupStatus').filter(has_text='Workspace changed').wait_for(timeout=4000)
 # Invalid input must invalidate the previous preview before it can be restored.
 upload(dest,data,'Ready to restore')
 dest.set_input_files('#backupFile',{'name':'broken.json','mimeType':'application/json','buffer':b'{"data":'})
 dest.locator('#backupStatus').filter(has_text='Invalid backup file').wait_for(timeout=4000)
 assert dest.is_disabled('#restoreBackup')
 assert dest.evaluate('localStorage.getItem(storageKey)===null')
 fresh.close()
 p=b.new_page()
 p.set_default_timeout(4500)
 errors=[]
 p.on('pageerror',lambda e:errors.append(str(e)))
 p.goto(url)
 click=p.click
 def see(selector,text):
  p.locator(selector).filter(has_text=text).first.wait_for()
 assert p.evaluate("""async()=>{
   const initial=localStorage.getItem(storageKey)
   for(const votes of [['A','A'],['A','B','B'],['C','D'],['A'],null]){
     try{await api('blocks',{record:'trial',votes,tip:''});return false}
     catch(e){if(!e.message.includes('distinct validators'))return false}
   }
   return initial===localStorage.getItem(storageKey)
 }""")
 click('#scenarios summary')
 see('#scenarios','3 of 3')
 p.uncheck('#C')
 see('#scenarios','1 of 3')
 see('#scenarios','C offline · Quorum')
 see('#scenarios','A offline · Blocked')
 p.uncheck('#B')
 see('#scenarios','0 of 3')
 assert p.locator('#blocks button').count()==0
 p.check('#B');p.check('#C')
 click('#scenarios summary')
 click('#B');click('#C');click('#add')
 see('#status','Choose at least two')
 click('#B');click('#add')
 see('#count','1 verified')
 click('#add')
 see('#count','2 verified')
 p.fill('#quickSearch','#0')
 p.select_option('#quickScope','B')
 see('#quickCount','No matching blocks')
 p.select_option('#quickScope','A')
 assert p.locator('#blocks button:visible').count()==1
 click('#blocks button:visible')
 see('#results','Block 0')
 click('#quickReset')
 assert p.locator('#blocks button:visible').count()==2
 assert '2 verified' in p.inner_text('#count')
 p.goto(url+'/verify')
 click('#check');see('#verdict','2 verified')
 see('#detail','2 of 2 verified')
 import json
 with p.expect_download() as report: click('#save')
 snapshot=json.loads(report.value.path().read_text())
 assert snapshot['verified']==2 and snapshot['uncheckedAfterFailure']==0
 assert 'simulated votes' in snapshot['scope']
 p.goto(url+'/ledger')
 see('#list','Block 1')
 p.fill('#find','#1')
 assert p.locator('#list article').count()==1
 click('#list summary')
 click('button:text("Previous #0")')
 see('#list','Block 0')
 click('#list summary')
 with p.expect_download() as block: click('button:text("Download block #0")')
 import json
 record=json.loads(block.value.path().read_text())
 assert record['height']==0 and record['digest'] and record['signature']
 from datetime import datetime
 datetime.strptime(record['localCreatedUtc'],'%Y-%m-%d %H:%M:%S')
 assert 'Local creation time (unsigned) · '+record['localCreatedUtc']+' UTC' in p.inner_text('#list')
 assert p.evaluate('''async()=>{const {blocks}=JSON.parse(localStorage.getItem(storageKey))
   for(const block of blocks)delete block.localCreatedUtc
   return (await checkBlocks(blocks)).valid
 }''')
 click('button:text("Next #1")')
 see('#list','Block 1')
 p.fill('#find','#100')
 assert p.is_disabled('#save')
 result=p.evaluate('''async()=>{const blocks=[]
 for(let i=0;i<1000;i++){
   const pair=await crypto.subtle.generateKey('Ed25519',false,['sign','verify'])
   const b={height:i,previous:blocks.at(-1)?.digest||'',proposer:'ABC'[i%3],record:i<101?'Sample':'測'.repeat(1000),votes:'["A","B"]',public:hex(await crypto.subtle.exportKey('raw',pair.publicKey))}
   b.signature=hex(await crypto.subtle.sign('Ed25519',pair.privateKey,payload(b)))
   b.digest=hex(await crypto.subtle.digest('SHA-256',payload(b)))
   blocks.push(b)
 }
 localStorage.setItem(storageKey,JSON.stringify({blocks}))
 const verified=await checkBlocks(blocks);return verified.valid?verified.count:0}''')
 assert result==1000
 # Exercise a full-size Unicode backup and verify the final record after restore.
 p.click('#workspaceBackup summary')
 with p.expect_download(timeout=60000) as large:p.click('#saveBackup')
 archive=large.value.path()
 assert 2000000<archive.stat().st_size<=6000000,archive.stat().st_size
 restored=b.new_page(viewport={'width':360,'height':820})
 restored.goto(url)
 restored.click('#workspaceBackup summary')
 restored.set_input_files('#backupFile',archive)
 restored.locator('#backupStatus').filter(has_text='Ready to restore').wait_for(timeout=60000)
 assert 'workspace limit' in restored.inner_text('#backupStatus')
 assert restored.evaluate('document.documentElement.scrollWidth<=innerWidth')
 with restored.expect_navigation():restored.click('#restoreBackup')
 assert restored.evaluate('localStorage.getItem(storageKey)')==p.evaluate('localStorage.getItem(storageKey)')
 assert restored.evaluate('''async()=>{const {chain,blocks}=await api('recent')
   return chain.valid&&chain.count===1000&&blocks[0].height===999
 }''')
 restored.close()
 p.click('#workspaceBackup summary')
 p.evaluate('''()=>{const {blocks}=JSON.parse(localStorage.getItem(storageKey))
 localStorage.setItem(storageKey,JSON.stringify({blocks:blocks.slice(0,101)}))}''')
 # A mobile read-only view must follow updates and erasure from another tab.
 import json
 tabs=b.new_context(viewport={'width':360,'height':820})
 writer=tabs.new_page()
 writer.goto(url)
 reader=tabs.new_page()
 reader.set_default_timeout(5500)
 writer.evaluate('(data)=>localStorage.setItem(storageKey,data)',p.evaluate("localStorage.getItem(storageKey)"))
 report_tab=tabs.new_page()
 report_tab.set_default_timeout(5500)
 report_tab.goto(url+'/verify')
 report_tab.locator('#verdict').filter(has_text='101 verified').wait_for()
 reader.goto(url+'/ledger')
 blocked=tabs.new_page()
 blocked.set_default_timeout(5500)
 blocked.add_init_script('''const read=Storage.prototype.getItem
 Storage.prototype.getItem=function(...args){
   if(!window.allowed)throw new DOMException('Denied','SecurityError')
   return read.apply(this,args)
 }''')
 blocked.goto(url+'/ledger')
 blocked.locator('#retryRead').wait_for()
 blocked.evaluate('window.allowed=true')
 blocked.click('#retryRead')
 blocked.locator('#count').filter(has_text='101').wait_for()
 assert blocked.locator('#list article').count()==50
 blocked.close()

 reader.locator('#count').filter(has_text='101 verified').wait_for()
 reader.locator('#list summary').first.click()
 reader.locator('#list').filter(has_text='Creation time unavailable').wait_for()
 reader.fill('#find','#1-')
 reader.select_option('#order','asc')
 reader.click('button:text-is("Last page")')
 # A burst during a failed read must still fetch the newest version.
 reader.evaluate('''()=>{
   const original=api
   api=(...args)=>{
     api=original
     return new Promise((resolve,reject)=>{window.failRead=()=>reject(Error('blocked'))})
   }
   dispatchEvent(new StorageEvent('storage',{key:storageKey}))
 }''')
 writer.evaluate('''()=>{const db=JSON.parse(localStorage.getItem(storageKey))
 db.blocks.length=62
 localStorage.setItem(storageKey,JSON.stringify(db))}''')
 reader.evaluate('''()=>{
   for(let i=0;i<4;i++)dispatchEvent(new StorageEvent('storage',{key:storageKey}))
   failRead()
 }''')
 reader.locator('#count').filter(has_text='62 verified').wait_for()
 assert reader.input_value('#find')=='#1-' and reader.input_value('#order')=='asc'
 assert reader.locator('#list article').count()==11
 assert reader.locator('[aria-label="Matching previous digest"]').count()==0
 with reader.expect_download() as refreshed: reader.click('#save')
 assert [row['height'] for row in json.loads(refreshed.value.path().read_text())]==list(range(1,62))
 assert reader.evaluate('document.documentElement.scrollWidth<=innerWidth')
 # A persistent read failure blocks stale results, with retry in place.
 reader.evaluate('''()=>{
   const original=Storage.prototype.getItem
   window.allowStorage=()=>{Storage.prototype.getItem=original}
   Storage.prototype.getItem=()=>{throw new DOMException('Denied','SecurityError')}
   dispatchEvent(new StorageEvent('storage',{key:storageKey}))
 }''')
 reader.locator('#retryRead').wait_for()
 assert reader.locator('.work').evaluate('el=>el.inert')
 reader.evaluate('allowStorage()')
 reader.click('#retryRead')
 reader.locator('#retryRead').wait_for(state='hidden')
 assert reader.input_value('#find')=='#1-'
 assert reader.locator('#list article').count()==11

 report_tab.locator('#verdict').filter(has_text='62 verified').wait_for()
 with report_tab.expect_download() as updated: report_tab.click('#save')
 assert json.loads(updated.value.path().read_text())['verified']==62
 writer.evaluate('localStorage.clear()')
 report_tab.locator('#verdict').filter(has_text='No records yet').wait_for()
 with report_tab.expect_download() as empty: report_tab.click('#save')
 assert json.loads(empty.value.path().read_text())['verified']==0
 reader.locator('#save:disabled').wait_for(state='attached')
 assert reader.locator('#list article').count()==0
 writer.evaluate('(data)=>localStorage.setItem(storageKey,data)',p.evaluate("localStorage.getItem(storageKey)"))
 assert writer.evaluate('''async()=>{
   const {chain}=await api('recent')
   await api('blocks',{record:'After upgrade',votes:['A','B'],tip:chain.tip})
   const updated=await api('recent')
   return updated.chain.valid&&updated.chain.count===102&&!!updated.blocks[0].localCreatedUtc
 }''')
 tabs.close()
 recent=p.evaluate("""async()=>{
   const {chain,blocks}=await api('recent')
   return [chain.valid,chain.count,blocks.map(b=>b.height)]
 }""")
 assert recent==[True,101,list(range(100,90,-1))]
 assert p.evaluate("async()=> (await api('state')).blocks.length")==101
 p.reload()
 see('#list','Block 100')
 assert p.locator('#list article').count()==50
 assert not p.locator('#list details button').count()
 # A collapsed panel should not build a histogram or compute vote totals.
 assert p.locator('#density button').count()==0
 assert p.locator('#ledgerStats progress').count()==0
 # Pasted height ranges from the status line must round-trip across pages.
 import json
 displayed=p.inner_text('#status').split('Heights ')[1].split(' ·')[0]
 assert displayed=='#0–#100'
 p.fill('#find',displayed)
 assert p.locator('#list article').count()==50,p.inner_text('#status')
 click('button:text("Last page")')
 with p.expect_download() as last: click('button:text("Save current page")')
 assert [b['height'] for b in json.loads(last.value.path().read_text())]==[0]
 with p.expect_download() as selected: click('#save')
 assert [b['height'] for b in json.loads(selected.value.path().read_text())]==list(range(100,-1,-1))
 p.fill('#find','#100–#0')
 see('#status','Start with the smaller height.')
 p.fill('#find','#98–')
 assert p.locator('#list article').count()==3
 p.fill('#find','')
 summary=p.get_by_text('Signature & votes · Block #100',exact=True)
 summary.focus()
 summary.press('Enter')
 p.locator('#list button:text-is("Download block #100")').wait_for()
 assert p.locator('#list details:has(button)').count()==1
 summary.press('Enter')
 summary.press('Enter')
 assert p.locator('#list button:text-is("Download block #100")').count()==1
 click('#density summary')
 see('#density','101 of 101 blocks')
 assert p.locator('#density button').count()<=24
 p.fill('#find','#98-100')
 click('#ledgerStats summary')
 see('#ledgerStats','3 matching blocks')
 with p.expect_download() as stats: click('#ledgerStats button')
 metrics=json.loads(stats.value.path().read_text())
 assert metrics['blocks']==3 and metrics['query']=='#98-100'
 assert metrics['twoVotes']+metrics['unanimous']==3
 assert sum(metrics['votes'].values())==6+metrics['unanimous']
 p.fill('#find','#500')
 assert p.is_disabled('#ledgerStats button')
 p.fill('#find','#98-100')
 click('#ledgerStats summary')
 see('#density','3 of 101 blocks')
 assert p.locator('#density button:enabled').count()==2
 p.locator('#density button:enabled').last.click()
 see('#neighborhood','Chain neighbors of #100')
 click('button:text("Close chain view")')
 assert p.input_value('#find')=='#98-100'
 p.fill('#find','')
 click('#density summary')
 p.fill('#find','#5-10')
 assert p.locator('#density button').count()==0
 assert p.locator('#ledgerStats progress').count()==0
 click('#density summary')
 see('#density','6 of 101 blocks')
 click('#ledgerStats summary')
 see('#ledgerStats','6 matching blocks')
 click('#ledgerStats summary')
 click('#density summary')
 p.fill('#find','')
 click('summary:text("Block map")')
 p.locator('[aria-label="Matching previous digest"]').nth(48).wait_for()
 assert p.locator('[aria-label="Matching previous digest"]').count()==49
 click('button:text("#99 · A")')
 assert p.locator('#list details[open] summary:focus').count()==1
 click('button:text-is("Explore links #99")')
 see('#neighborhood','Chain neighbors of #99')
 assert p.locator('#neighborhood strong').all_inner_texts()==['← Linked','← Linked']
 p.get_by_role('button',name='Explore block 100',exact=True).click()
 assert p.locator('#neighborhood strong').count()==1
 p.get_by_role('button',name='Explore block 99',exact=True).click()
 click('button:text("Close chain view")')
 assert p.is_hidden('#neighborhood')
 click('button:text-is("Pin block #99")')
 click('button:text("Next page")')
 p.locator('#list summary').first.click()
 click('button:text-is("Compare with #50")')
 see('section[aria-live]','Height difference · 49')
 see('section[aria-live]','Full range · 50 blocks')
 with p.expect_download() as span:click('button:text("Export block range")')
 import json
 assert [b['height'] for b in json.loads(span.value.path().read_text())]==list(range(50,100))
 see('section[aria-live]','Non-adjacent blocks')
 click('button:text("Clear pinned block")')
 assert not p.locator('button:text("Clear pinned block")').count()
 click('button:text("First page")')
 click('summary:text("Block map")')
 proposer=p.get_by_label('Filter by proposer')
 see('#status','Heights #0–#100 · Distinct proposers: 3')
 click('summary:text("Proposer activity")')
 click('button:text("Filter proposer A · 34 of 101")')
 assert proposer.input_value()=='A'
 click('button:text("Clear proposer A")')
 assert proposer.input_value()==''
 proposer.select_option('A')
 see('#status','Heights #0–#99 · Distinct proposers: 1')
 with p.expect_download() as chosen: click('#save')
 matches=json.loads(chosen.value.path().read_text())
 assert matches and len(matches)<101 and all(row['proposer']=='A' for row in matches)
 p.fill('#find','#30-60')
 click('#list summary >> nth=0')
 click('button:text("Show in full ledger") >> visible=true')
 assert p.input_value('#find')==''
 click('button:text("Return to filtered ledger")')
 assert p.input_value('#find')=='#30-60' and proposer.input_value()=='A'
 assert p.locator('#list article').count()==11
 assert p.locator('#list details[open] summary:focus').count()==1
 p.fill('#find','')
 proposer.select_option('')
 jump=p.get_by_label('Ledger page number')
 jump.fill('2')
 jump.press('Enter')
 assert p.locator('#list h3').first.inner_text()=='Block 50'
 jump.fill('4')
 click('button:text("Go to page")')
 assert p.locator('#list h3').first.inner_text()=='Block 50'
 click('button:text("Last page")')
 assert p.is_disabled('button:text("Last page")')
 assert p.locator('#list h3').first.inner_text()=='Block 0'
 click('button:text("First page")')
 assert p.is_disabled('button:text("First page")')
 assert p.locator('#list h3').first.inner_text()=='Block 100'
 click('button:text("Next page")')
 see('#list','Block 50')
 with p.expect_download() as page: click('button:text("Save current page")')
 assert [r['height'] for r in json.loads(page.value.path().read_text())]==list(range(50,0,-1))
 with p.expect_download() as all_rows: click('#save')
 assert len(json.loads(all_rows.value.path().read_text()))==101
 click('button:text("Next page")')
 assert p.locator('#list article').count()==1
 assert p.is_disabled('button:text("Next page")')
 p.select_option('#order','asc')
 assert p.locator('#list h3').first.inner_text()=='Block 0'
 with p.expect_download() as ordered: click('#save')
 assert [b['height'] for b in json.loads(ordered.value.path().read_text())]==list(range(101))
 p.fill('#find','#98-')
 with p.expect_download() as tail: click('#save')
 assert [b['height'] for b in json.loads(tail.value.path().read_text())]==[98,99,100]
 p.fill('#find','#101-')
 assert p.is_disabled('#save')
 p.fill('#find','#80-2')
 assert p.is_disabled('#save')
 p.fill('#find','#02-#80')
 with p.expect_download() as subset: click('#save')
 assert [r['height'] for r in json.loads(subset.value.path().read_text())]==list(range(2,81))
 # Follow two adjacent blocks without losing the original page and selection.
 click('button:text("Next page")')
 click('#list summary >> nth=0')
 click('button:text-is("Previous #51")')
 assert p.is_visible('button:text("Return to filtered ledger")')
 click('#list summary')
 click('button:text-is("Previous #50")')
 click('button:text("Return to filtered ledger")')
 assert p.input_value('#find')=='#02-#80'
 assert p.locator('#list details[open] summary:focus').inner_text().endswith('#52')
 with p.expect_download() as page: click('button:text("Save current page")')
 assert [r['height'] for r in json.loads(page.value.path().read_text())]==list(range(52,81))
 p.fill('#find','#100')
 see('#list','Block 100')
 click('#list summary')
 click('button:text("Show in full ledger")')
 assert p.input_value('#find')==''
 assert p.locator('#list details[open] summary:focus').count()==1
 assert p.locator('#list h3').first.inner_text()=='Block 100'
 p.select_option('#order','desc')
 assert p.is_hidden('button:text("Return to filtered ledger")')
 p.fill('#find','#12')
 click('#list summary')
 click('button:text("Show in full ledger")')
 assert p.locator('#list article:has(details[open]) h3').inner_text()=='Block 12'
 assert p.locator('#list article').count()==50
 for width in [360,1280]:
  p.set_viewport_size({'width':width,'height':820})
  for path in ['']+routes.split():
   p.goto(url+'/'+path)
   p.locator('#count:not(:empty)').wait_for(state='attached')
   assert p.evaluate('document.documentElement.scrollWidth<=innerWidth'),(path,width)
 assert not errors,errors
 # A proposal is recovered without signing or appending it automatically.
 r=b.new_page()
 r.goto(url)
 r.fill('#record','Old candidate')
 r.evaluate("""()=>{
   const save=Storage.prototype.setItem
   window.resumeWrites=()=>{Storage.prototype.setItem=save}
   Storage.prototype.setItem=function(key,value){
     if(key.startsWith(draftPrefix))throw new DOMException('Full','QuotaExceededError')
     return save.call(this,key,value)
   }
 }""")
 r.fill('#record','Unsubmitted candidate')
 r.uncheck('#C')
 assert r.is_visible('#retryDraft')
 r.click('#retryDraft')
 assert r.is_visible('#retryDraft')
 r.evaluate('resumeWrites()')
 r.click('#retryDraft')
 assert r.is_hidden('#retryDraft')
 r.reload()
 assert r.input_value('#record')=='Unsubmitted candidate' and not r.is_checked('#C')
 r.uncheck('#B');r.uncheck('#C')
 r.reload()
 assert r.input_value('#record')=='Unsubmitted candidate'
 assert r.is_checked('#A') and not r.is_checked('#B') and not r.is_checked('#C')
 r.locator('#count').filter(has_text='0 verified blocks').wait_for()
 r.click('#add')
 r.locator('#status').filter(has_text='Choose at least two').wait_for()
 r.reload()
 assert r.input_value('#record')=='Unsubmitted candidate'
 r.check('#B')
 r.click('#add')
 r.locator('#count').filter(has_text='1 verified block').wait_for()
 assert r.evaluate("draftRead('proposal')===null")
 r.reload()
 assert r.input_value('#record')=='Document review completed'
 assert r.is_checked('#A') and r.is_checked('#B') and r.is_checked('#C')
 r.fill('#record','discard this')
 r.click('#discardDraft')
 assert r.input_value('#record')=='Document review completed'
 assert r.evaluate("draftRead('proposal')===null")
 r.close()
 # A stale tab must neither overwrite nor discard another editor's saved value.
 shared=b.new_context()
 first=shared.new_page()
 first.goto(url)
 other=first.context.new_page()
 other.goto(url)
 first.fill('#record','first tab draft')
 other.fill('#record','older tab edit')
 other.locator('#draftStatus').filter(has_text='another tab').wait_for(timeout=4000)
 pending=other.input_value('#record')
 other.click('#discardDraft')
 assert other.input_value('#record')==pending
 other.reload()
 assert other.input_value('#record')==first.input_value('#record')
 other.click('#discardDraft')
 assert other.evaluate("draftRead('proposal')===null")
 other.close()
 shared.close()
 q=b.new_page()
 q.goto(url)
 assert q.evaluate("!localStorage.getItem(storageKey)||localStorage.getItem(storageKey)!=="+repr(p.evaluate("localStorage.getItem(storageKey)")))
 p.on('dialog',lambda d:d.accept())
 with p.expect_navigation():click('#eraseLocal')
 b.close()
 print('PASS',name)

