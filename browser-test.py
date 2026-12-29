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
 p=b.new_page()
 p.set_default_timeout(4500)
 errors=[]
 p.on('pageerror',lambda e:errors.append(str(e)))
 p.goto(url)
 click=p.click
 def see(selector,text):
  p.locator(selector).filter(has_text=text).first.wait_for()
 click('#B');click('#C');click('#add')
 see('#status','Choose at least two')
 click('#B');click('#add')
 see('#count','1 verified')
 click('#add')
 see('#count','2 verified')
 p.goto(url+'/verify')
 click('#check');see('#verdict','2 verified')
 p.goto(url+'/ledger')
 see('#list','Block 1')
 for width in [360,1280]:
  p.set_viewport_size({'width':width,'height':820})
  for path in ['']+routes.split():
   p.goto(url+'/'+path)
   p.wait_for_function("document.querySelector('#count').textContent.length>0")
   assert p.evaluate('document.documentElement.scrollWidth<=innerWidth'),(path,width)
 assert not errors,errors
 q=b.new_page()
 q.goto(url)
 assert q.evaluate("!localStorage.getItem(storageKey)||localStorage.getItem(storageKey)!=="+repr(p.evaluate("localStorage.getItem(storageKey)")))
 p.on('dialog',lambda d:d.accept())
 with p.expect_navigation():click('#eraseLocal')
 b.close()
 print('PASS',name)
