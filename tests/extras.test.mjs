import { test } from 'node:test';
import assert from 'node:assert/strict';
import { action, extras, trustHtml, roomContents } from '../web/extras.mjs';

const makeDb = () => ({ company:'Atlas Labs', sources:[
  { id:'current', title:'Current', text:'Evidence', expires:'2099-07-06', revision:'3' },
  { id:'lapsed', title:'Old', text:'Secret old value', expires:'2000-01-01' }
], books:[{ id:'b1', title:'Audit', customer:'Acme', rows:[{status:'approved'}, {status:'gap'}, {status:'pending'}, {status:'stale'}], completed:false }],
events:[{ text:'Approved response', title:'Audit', time:'2026-12-17T03:00:00Z' }] });

function setup(db = makeDb()) {
  const calls = [];
  const ctx = { db, icon:() => '', render:() => {}, notify:value => calls.push(value),
    save:async () => calls.push('saved'), openBook:id => calls.push(id) };
  return { db, ctx, calls };
}

const button = (dataset, values = {}, selected = {}) => ({ dataset, closest:() => ({
  querySelector:selector => ({ value:values[selector.match(/"(.*)"/)?.[1]] ?? '' }),
  querySelectorAll:selector => (selected[selector.match(/"(.*)"/)?.[1]] ?? []).map(value => ({value}))
}) });

test('trust export escapes company, title and profile fields and omits unselected and unknown fields', () => {
  const { db, ctx } = setup();
  db.company = '<iframe>';
  db.extra = { profile:{summary:'<script>alert(1)</script>', securityEmail:'internal@example.com', hidden:'private'} };
  const html = trustHtml(db, { title:'<img onerror=alert(1)>', heading:'&', fields:['summary','hidden','__proto__'] });
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /&lt;img onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(html, /<script>|<iframe>|<img|internal@example|private/);
  assert.match(extras('trust',ctx), /Export HTML/);
});

test('room export contains currently valid selected documents and enforces the room expiry', () => {
  const db = makeDb();
  const room = {title:'Review', customer:'Acme', documents:['current','lapsed','missing'], expires:'2099-07-04'};
  const contents = roomContents(db, room, '2099-07-04');
  assert.match(contents, /Current.*Revision 3[\s\S]*Evidence/);
  assert.doesNotMatch(contents, /Secret old value/);
  assert.equal(roomContents(db, room, '2099-07-05'), null);
});

test('profile, trust, and room actions save only local extra fields', async () => {
  const { db, ctx, calls } = setup();
  await action('x-profile-save', button({}, {summary:'Local summary'}), ctx);
  await action('x-trust-save', button({}, {title:'Share page'}, {fields:['summary','fake']}), ctx);
  await action('x-room-save', button({}, {title:'Review',customer:'Acme'}, {documents:['current','lapsed']}), ctx);
  assert.deepEqual(db.extra.trust.fields, ['summary']);
  assert.deepEqual(db.extra.rooms[0].documents, ['current']);
  assert.match(extras('profile',ctx), /Local summary/);
  assert.equal(calls.filter(call => call === 'saved').length, 3);
  assert.deepEqual(Object.keys(db).sort(), ['books','company','events','extra','sources']);
});

test('renaming an inferred customer preserves workbook links and analytics counts the visible rows', async () => {
  const { db, ctx, calls } = setup();
  await action('x-customer-save', button({id:'book:Acme'}, {name:'Acme North',contact:'Alex',email:'alex@example.com'}), ctx);
  const html = extras('customers', ctx);
  assert.match(html, /Acme North/);
  assert.match(html, /Audit/);
  assert.equal(db.books[0].customer, 'Acme');
  await action('x-book', button({id:'b1'}), ctx);
  assert.equal(calls.at(-1), 'b1');
  const analytics = extras('analytics', ctx);
  assert.match(analytics, /Review coverage/);
  assert.match(analytics, /50%/);
  assert.match(analytics, /Approved response/);
  assert.match(analytics, /Dec 17, 2026/);
});
