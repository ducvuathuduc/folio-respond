import {test} from 'node:test'
import assert from 'node:assert/strict'
import * as readback from '../web/readback.mjs'
const sample="How long is customer data retained after account closure? Draft response. Customer data is deleted within 30 days after account closure."
test('readback is limited to the exact public example, never a user string or derived filename',async()=>{
 assert.equal(typeof readback.sampleFile,'function')
 assert.equal(await readback.sampleFile(sample,true,1),'/readback/5e2696022008ee73be893648.wav')
 for(const args of [[sample,false,1],[sample,true,1.3],[sample.replace('30 days','14 days'),true,1],['Private source',true,1]])assert.equal(await readback.sampleFile(...args),null)
})
