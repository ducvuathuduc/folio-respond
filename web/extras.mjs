import { download } from './store.mjs';
import {releasable} from './disclosure.mjs'

const groups = [
  { title:'Company overview', icon:'building-2', fields:[
    ['summary','Company overview','Describe your company and what it provides.',true],
    ['website','Company website','https://example.com'],
    ['securityEmail','Security contact','security@example.com']
  ] },
  { title:'Security controls', icon:'shield-check', fields:[
    ['compliance','Compliance and certifications','Describe current certifications or attestations.',true],
    ['dataProtection','Data protection','Summarize how customer data is protected.',true],
    ['accessControl','Access control','Describe identity and access controls.',true]
  ] },
  { title:'Privacy and operations', icon:'lock-keyhole', fields:[
    ['privacy','Privacy practices','Summarize your privacy practices.',true],
    ['incidentResponse','Incident response','Describe your incident response process.',true],
    ['continuity','Business continuity','Summarize recovery and continuity practices.',true]
  ] }
];
const fields = groups.flatMap(group => group.fields);
const options = new WeakMap();
const state = db => {
  if (!options.has(db)) options.set(db, {});
  return options.get(db);
};
const extra = db => db.extra ?? {};
const local = db => db.extra ??= {};
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
}[char]));
const findById = (items, id) => items?.find(item => String(item.id) === String(id));
const dateFmt = value => {
  const date = new Date(value);
  return value && Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat('en', {
    month:'short', day:'numeric', year:'numeric', timeZone:'UTC'
  }).format(date) : '—';
};
const today = () => {
  const date = new Date();
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-');
};
const current = (item, asOf = today()) => !item.expires || item.expires.slice(0,10) >= asOf;
const validSources = (db, asOf = today(), room) => (db.sources ?? []).filter(item =>
  releasable(item,room?.ndaConfirmed,asOf) && (!room?.revisions||room.revisions[item.id]===item.revision));
const checked = (items, value) => items?.includes(String(value)) ? ' checked' : '';
const attr = (name, value) => value == null ? '' : ` data-${name}="${esc(value)}"`;
const button = (ctx, name, label, {icon,primary,id,disabled} = {}) =>
  `<button type="button" class="${primary ? 'primary' : 'btn'} ex-button" data-x="${name}"${attr('id',id)}${disabled ? ' disabled' : ''}>${icon ? ctx.icon(icon) : ''}${esc(label)}</button>`;
const header = (title, text, actions = '') => `<div class="ex-header"><div><h1>${esc(title)}</h1><p>${esc(text)}</p></div><div class="ex-actions">${actions}</div></div>`;
const card = (title, icon, body, ctx, desc = '') => `<section class="ex-card">
  <div class="ex-card-head">${ctx.icon(icon)}<div><h2>${esc(title)}</h2>${desc ? `<p>${esc(desc)}</p>` : ''}</div></div>
  <div class="ex-card-body">${body}</div></section>`;
const input = ([key,label,placeholder,long], value = '', type = 'text') => `<label class="ex-field"><span>${esc(label)}</span>
  ${long ? `<textarea rows="3" data-field="${key}" placeholder="${esc(placeholder)}">${esc(value)}</textarea>` :
    `<input type="${type}" data-field="${key}" value="${esc(value)}" placeholder="${esc(placeholder)}">`}</label>`;
const checklist = (key, value, items, label) => `<label class="ex-check"><input type="checkbox" data-ex-select="${key}" value="${esc(value)}"${checked(items,value)}><span>${label}</span></label>`;
const empty = (ctx, icon, title, desc) => `<div class="ex-empty">${ctx.icon(icon)}<strong>${esc(title)}</strong><span>${esc(desc)}</span></div>`;
const inPanel = body => `<div class="ex-page">${body}</div>`;
const badge = (text, green = false) => `<span class="ex-badge${green ? ' ex-green' : ''}">${esc(text)}</span>`;

function profile(ctx) {
  const {db} = ctx;
  const data = extra(db).profile ?? {};
  const editing = state(db).profile;
  const actions = editing ? button(ctx,'x-cancel','Cancel') + button(ctx,'x-profile-save','Save profile',{primary:true}) :
    button(ctx,'x-profile-edit','Edit profile',{primary:true,icon:'pencil'});
  return inPanel(`<div data-ex-editor>${header('Security Profile','Maintain the security information your team uses to respond to customers.',actions)}
    <div class="ex-stack">${groups.map(group => card(group.title, group.icon, `<div class="ex-fields">${group.fields.map(field => editing
      ? input(field,data[field[0]]) : `<div class="ex-field"><span>${esc(field[1])}</span><div class="ex-value">${esc(data[field[0]] || '—')}</div></div>`).join('')}</div>`,ctx)).join('')}</div></div>`);
}

const trustSettings = db => extra(db).trust ?? { title:`${db.company || 'Company'} Trust Center`, heading:'', fields:[] };
const sharedFields = (db, settings) => fields.filter(([key]) =>
  settings.fields?.includes(key) && extra(db).profile?.[key]
);
const trustMarkup = (db, settings) => `<header><small>${esc(db.company || 'Security')}</small><h1>${esc(settings.title)}</h1>${settings.heading ? `<p>${esc(settings.heading)}</p>` : ''}</header>
  ${sharedFields(db, settings).map(([key,label]) => `<section><h2>${esc(label)}</h2><p>${esc(extra(db).profile[key])}</p></section>`).join('')}`;
export function trustHtml(db, settings = trustSettings(db)) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
  <title>${esc(settings.title)}</title><style>body{font:16px system-ui,sans-serif;max-width:740px;margin:0 auto;padding:36px 20px;color:#243128;background:#f6f8f6}header,section{background:#fff;border:1px solid #dfe6df;padding:24px;margin-bottom:16px;border-radius:8px}h1,h2,p{margin:0}h1,h2{margin-bottom:8px}h2{font-size:18px}p{white-space:pre-wrap;overflow-wrap:anywhere}small{display:block;color:#3c663c;margin-bottom:8px}</style></head><body><main>${trustMarkup(db,settings)}</main></body></html>`;
}

function trust(ctx) {
  const {db} = ctx;
  const settings = trustSettings(db);
  const eligible = fields.filter(([key]) => extra(db).profile?.[key]);
  const actions = button(ctx,'x-trust-download','Export HTML',{icon:'download'}) + button(ctx,'x-trust-save','Save draft',{primary:true});
  const editing = input(['title','Page title','Company Trust Center'],settings.title) +
    input(['heading','Introduction','Describe what visitors will find on this page.',true],settings.heading) +
    `<div class="ex-field"><span>Public profile fields</span><div class="ex-checklist">${eligible.map(([key,label]) =>
      checklist('fields',key,settings.fields,esc(label))).join('') || '<p>Add information to Security Profile to select fields here.</p>'}</div></div>`;
  const preview = `<div class="ex-trust-preview">${trustMarkup(db, settings)}</div>`;
  return inPanel(`<div data-ex-editor>${header('Trust Pages','Choose which profile fields to include in a local HTML export.',actions)}
    <div class="ex-two">${card('Page settings','shield-check',`<div class="ex-stack">${editing}</div>`,ctx)}
    ${card('Saved preview','eye',preview,ctx,'Save the draft to update this preview.')}</div></div>`);
}

const matches = (customer, name) => [customer.name,...(customer.aliases ?? [])].some(value => value.toLowerCase() === name?.trim().toLowerCase());
function allCustomers(db) {
  const customers = [...(extra(db).customers ?? [])];
  for (const book of db.books ?? []) {
    const name = book.customer?.trim();
    if (name && !customers.some(customer => matches(customer,name))) customers.push({id:`book:${name}`,name});
  }
  return customers.sort((a,b) => a.name.localeCompare(b.name));
}

export function roomContents(db, room, asOf) {
  if (!current(room, asOf ?? today())) return null;
  const documents = validSources(db, asOf, room).filter(doc => room.documents.includes(String(doc.id)));
  return [room.title, `Customer: ${room.customer}`, room.expires ? `Expires: ${room.expires}` : 'No expiration',
    ...documents.map(doc => `\n${doc.title}${doc.revision ? ` · Revision ${doc.revision}` : ''}\n${doc.text ?? ''}`)].join('\n');
}

function roomEditor(ctx, room) {
  const {db} = ctx;
  const knownNames = allCustomers(db).map(item => item.name);
  const names = Array.from(new Set([room.customer,...knownNames])).filter(Boolean);
  const docs = validSources(db, today(), {ndaConfirmed:true});
  const body = `<div class="ex-fields">${input(['title','Room name','Security review'],room.title)}
    <label class="ex-field"><span>Customer</span><input data-field="customer" list="ex-room-customers" value="${esc(room.customer)}" placeholder="Customer name"><datalist id="ex-room-customers">${names.map(name => `<option value="${esc(name)}"></option>`).join('')}</datalist></label>
    ${input(['expires','Expiration date (optional)',''],room.expires,'date')}</div>
    <div class="ex-field"><span>Documents</span><div class="ex-checklist">${docs.map(doc => checklist('documents',doc.id,room.documents,
      `<strong>${esc(doc.title)}</strong>${doc.revision ? `<small>Revision ${esc(doc.revision)}${doc.ndaRequired?' · Requires NDA':''}</small>` : ''}`)).join('') || '<p>Add a current document to include it in a room.</p>'}</div></div>
    ${docs.some(doc=>doc.ndaRequired)?checklist('nda','confirmed',[],'I verified an NDA covering these documents and this customer'):''}
    <div class="ex-actions">${button(ctx,'x-cancel','Cancel')}${button(ctx,'x-room-save','Save room',{primary:true,id:room.id,disabled:!docs.length})}</div>`;
  return card(room.id ? 'Edit data room' : 'New data room','archive',`<div class="ex-stack" data-ex-editor>${body}</div>`,ctx);
}

function rooms(ctx) {
  const {db} = ctx;
  const all = extra(db).rooms ?? [];
  const session = state(db);
  const editor = session.room === 'new' ? {} : findById(all,session.room);
  const selected = findById(all,session.roomPreview);
  const docs = selected && current(selected) ? validSources(db,today(),selected).filter(doc => selected.documents.includes(String(doc.id))) : [];
  const table = all.length ? `<table><thead><tr><th>Name</th><th>Customer</th><th>Expiration</th><th>Status</th><th>Actions</th></tr></thead><tbody>
    ${all.map(room => `<tr><td><strong>${esc(room.title)}</strong></td><td>${esc(room.customer)}</td><td>${dateFmt(room.expires)}</td>
      <td>${current(room) ? badge('Active',true) : badge('Expired')}</td><td><div class="ex-actions">
        ${button(ctx,'x-room-preview','View',{id:room.id})}${button(ctx,'x-room-edit','Edit',{id:room.id})}</div></td></tr>`).join('')}</tbody></table>`
    : empty(ctx,'archive','No data rooms','Create a room to gather evidence for a customer.');
  const preview = selected ? card(selected.title,'archive',`<div class="ex-stack"><p>${esc(selected.customer)} · ${selected.expires ? `Expires ${dateFmt(selected.expires)}` : 'No expiration'}</p>
    ${docs.length ? `<ul class="ex-docs">${docs.map(doc => `<li><strong>${esc(doc.title)}</strong><div class="ex-value">${esc(doc.text)}</div></li>`).join('')}</ul>` :
      `<p>${current(selected) ? 'No current documents in this room.' : 'This data room has expired.'}</p>`}
    <div class="ex-actions">${button(ctx,'x-room-download','Download evidence',{id:selected.id,icon:'download',disabled:!docs.length})}${button(ctx,'x-cancel','Close')}</div></div>`,ctx) : '';
  return inPanel(`${header('Data Rooms','Collect evidence for a customer and download a local copy.',button(ctx,'x-room-new','New data room',{icon:'plus',primary:true}))}
    <div class="ex-stack">${editor ? roomEditor(ctx,editor) : ''}${preview}<section class="ex-card ex-table">${table}</section></div>`);
}

function customers(ctx) {
  const {db} = ctx;
  const all = allCustomers(db);
  const id = state(db).customer;
  const customer = id === 'new' ? {} : findById(all,id);
  const table = all.length ? `<table><thead><tr><th>Customer</th><th>Contact</th><th>Questionnaires</th><th>Actions</th></tr></thead><tbody>
    ${all.map(item => {
      const books = (db.books ?? []).filter(book => matches(item,book.customer));
      return `<tr><td><strong>${esc(item.name)}</strong></td><td>${esc(item.contact || item.email || '—')}${item.contact && item.email ? `<small>${esc(item.email)}</small>` : ''}</td>
        <td><div class="ex-links">${books.map(book => `<button type="button" data-x="x-book"${attr('id',book.id)}>${esc(book.title)} ${ctx.icon('arrow-up-right')}</button>`).join('') || '—'}</div></td>
        <td>${button(ctx,'x-customer-edit','Edit',{id:item.id})}</td></tr>`;
    }).join('')}</tbody></table>` : empty(ctx,'building-2','No customers','Add a customer to record their contact information.');
  const editor = customer ? card(customer.name ? 'Edit customer' : 'New customer','building-2',`<div class="ex-stack" data-ex-editor><div class="ex-fields">
    ${input(['name','Customer name','Company name'],customer.name)}${input(['contact','Contact name','Full name'],customer.contact)}
    ${input(['email','Contact email','name@example.com'],customer.email,'email')}</div>
    <div class="ex-actions">${button(ctx,'x-cancel','Cancel')}${button(ctx,'x-customer-save','Save customer',{primary:true,id:customer.id})}</div></div>`,ctx) : '';
  return inPanel(`${header('Customers','Manage contact details and open questionnaires associated with each customer.',button(ctx,'x-customer-new','New customer',{icon:'plus',primary:true}))}
    <div class="ex-stack">${editor}<section class="ex-card ex-table">${table}</section></div>`);
}

function analytics(ctx) {
  const {db} = ctx;
  const books = db.books ?? [];
  const rows = books.flatMap(book => book.rows ?? []);
  const statuses = ['approved','pending','gap','stale'].map(key => ({
    key, count:rows.filter(row => row.status === key).length
  }));
  const percent = count => rows.length ? Math.round(count / rows.length * 100) : 0;
  const complete = books.filter(book => book.completed).length;
  const summaries = [['Questionnaires',books.length,'files'], ['Completed',complete,'circle-check'],
    ['Question rows',rows.length,'list-checks'], ['Review coverage',percent(statuses[0].count + statuses[2].count) + '%','chart-no-axes-column-increasing']];
  const recent = [...books].filter(book => book.updated).sort((a,b) => String(b.updated).localeCompare(String(a.updated))).slice(0,6);
  const history = (db.events ?? []).slice(0,8);
  return inPanel(`${header('Analytics','Review questionnaire progress and activity in this workspace.')}
    <div class="ex-stack">
      <div class="ex-metrics">${summaries.map(([label,value,icon]) => `<section class="ex-card ex-metric"><span>${ctx.icon(icon)}${esc(label)}</span><strong>${esc(value)}</strong></section>`).join('')}</div>
      <div class="ex-two">
        ${card('Question status','chart-no-axes-column',`<ul class="ex-bars">${statuses.map(({key,count}) => `<li><div><strong>${key}</strong><span>${count}</span></div><progress value="${count}" max="${rows.length || 1}" aria-label="${key} rows"></progress></li>`).join('')}</ul>`,ctx)}
        ${card('Recently updated','history',recent.length ? `<ul class="ex-history">${recent.map(book => `<li><span><button type="button" class="ex-link" data-x="x-book"${attr('id',book.id)}>${esc(book.title)}</button><small>${esc(book.customer)}</small></span><time>${dateFmt(book.updated)}</time></li>`).join('')}</ul>`
          : empty(ctx,'history','No recent updates','Questionnaire updates will appear here.'),ctx)}
      </div>
      ${card('Activity history','list',history.length ? `<ul class="ex-history">${history.map(event => `<li><span>${esc(event.text)}${event.title ? `<small>${esc(event.title)}</small>` : ''}</span><time>${dateFmt(event.time)}</time></li>`).join('')}</ul>` :
        empty(ctx,'list','No recorded activity','Workspace activity will appear here.'),ctx)}
    </div>`);
}

export function extras(page, ctx) {
  switch (page) {
    case 'profile': return profile(ctx);
    case 'trust': return trust(ctx);
    case 'rooms': return rooms(ctx);
    case 'analytics': return analytics(ctx);
    case 'customers': return customers(ctx);
    default: return '';
  }
}

const filename = value => value.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'') || 'folio';

export async function action(name, el, ctx) {
  const {db,render,notify,save,openBook} = ctx;
  const id = el.dataset.id;
  const session = state(db);
  const editor = el.closest('[data-ex-editor]');
  const field = key => editor?.querySelector(`[data-field="${key}"]`)?.value.trim() ?? '';
  const items = key => [...(editor?.querySelectorAll(`[data-ex-select="${key}"]:checked`) ?? [])].map(item => item.value);
  const commit = async message => {
    await save();
    options.delete(db);
    render();
    notify(message);
  };
  const draft = () => ({
    title:field('title'),
    heading:field('heading'),
    fields:items('fields').filter(key => fields.some(([fieldKey]) => fieldKey === key) && extra(db).profile?.[key])
  });

  switch (name) {
    case 'x-book': return openBook(id);
    case 'x-cancel': options.delete(db); return render();
    case 'x-profile-edit': session.profile = true; return render();
    case 'x-profile-save':
      local(db).profile = Object.fromEntries(fields.map(([key]) => [key,field(key)]));
      return commit('Security profile saved.');
    case 'x-trust-save': {
      const settings = draft();
      if (!settings.title) return notify('Enter a page title.');
      local(db).trust = settings;
      return commit('Trust page draft saved.');
    }
    case 'x-trust-download': {
      const settings = draft();
      if (!settings.title) return notify('Enter a page title.');
      download(`${filename(settings.title)}.html`,trustHtml(db,settings),'text/html;charset=utf-8');
      return notify('Trust page downloaded.');
    }
    case 'x-room-new': options.set(db,{room:'new'}); return render();
    case 'x-room-edit': options.set(db,{room:id}); return render();
    case 'x-room-preview': options.set(db,{roomPreview:id}); return render();
    case 'x-room-save': {
      const title = field('title');
      const customer = field('customer');
      const expires = field('expires');
      const selected = items('documents');
      const ndaConfirmed=items('nda').includes('confirmed')
      const available=validSources(db,today(),{ndaConfirmed}).filter(doc=>selected.includes(String(doc.id)))
      const documents=available.map(doc=>String(doc.id))
      if(validSources(db,today(),{ndaConfirmed:true}).some(doc=>doc.ndaRequired&&selected.includes(String(doc.id)))&&!ndaConfirmed)return notify('Confirm NDA coverage or remove restricted documents.')
      if (!title || !customer) return notify('Enter a room name and customer.');
      if (!documents.length) return notify('Select at least one current document.');
      if (expires && expires < today()) return notify('Select an expiration date of today or later.');
      const revisions=Object.fromEntries(available.map(doc=>[doc.id,doc.revision]))
      const room = {id:id || crypto.randomUUID(),title,customer,documents,expires,ndaConfirmed,revisions};
      local(db).rooms = [...(extra(db).rooms ?? []).filter(item => item.id !== id),room];
      return commit('Data room saved.');
    }
    case 'x-room-download': {
      const room = findById(extra(db).rooms,id);
      if (!room || !current(room) || !validSources(db,today(),room).some(doc => room.documents.includes(String(doc.id))))
        return notify('This room has no current evidence to download.');
      download(`${filename(room.title)}-evidence.txt`,roomContents(db,room),'text/plain;charset=utf-8');
      return notify('Evidence downloaded.');
    }
    case 'x-customer-new': options.set(db,{customer:'new'}); return render();
    case 'x-customer-edit': options.set(db,{customer:id}); return render();
    case 'x-customer-save': {
      const customerName = field('name');
      const email = field('email');
      if (!customerName) return notify('Enter a customer name.');
      if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return notify('Enter a valid contact email.');
      const all = allCustomers(db);
      if (all.some(item => item.id !== id && matches(item,customerName))) return notify('A customer with that name already exists.');
      const old = findById(all,id);
      const aliases = [...new Set([...(old?.aliases ?? []),old?.name])].filter(alias => alias && alias !== customerName);
      const customer = {id:id || crypto.randomUUID(),name:customerName,contact:field('contact'),email,aliases};
      local(db).customers = [...(extra(db).customers ?? []).filter(item => item.id !== id),customer];
      return commit('Customer saved.');
    }
  }
}
