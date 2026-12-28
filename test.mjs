import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
const code=readFileSync(new URL('./index.html',import.meta.url),'utf8').split('<script>')[1].split('</script>')[0].split('\ninit()')[0]
await vm.runInNewContext(code+'\n(async()=>{'+"await assert.rejects(add([],'a',['A','A']))\nlet first=await add([],'a',['A','B']);assert.equal(first.hash.length,64)\nassert.equal((await add([first],'b',['B','C'])).previous,first.hash)\nassert.equal((await add([],'a',['A','B'])).hash,first.hash)" +'})()', {assert,crypto:globalThis.crypto,TextEncoder})
console.log('genesis core tests passed')
