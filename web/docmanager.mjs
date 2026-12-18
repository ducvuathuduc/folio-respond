import {btn,esc,field,icon,search,stamp,tabs} from './ui.mjs'
import {download} from './store.mjs'

const defaults={folder:'',tags:[],ndaRequired:false,allowAttachment:true,reminderDays:14}
const fields=['title','text','scope','entity','expires',...Object.keys(defaults)]
const versionLimit=10
const dayMillis=86400000
const today=()=>new Date().toISOString().slice(0,10)
const asDays=(from,to)=>(Date.parse(to)-Date.parse(from))/dayMillis
const value=(source,key)=>source[key]??defaults[key]??''
const snapshot=source=>Object.fromEntries(fields.map(key=>[key,value(source,key)]))

export function docValues(form){
 const tags=new Map()
 for(const entry of (form.docTags??'').split(',')){
  const tag=entry.trim().slice(0,40)
  if(tag&&!tags.has(tag.toLowerCase()))tags.set(tag.toLowerCase(),tag)
 }
 const days=form.docReminderDays?.trim() ? Number(form.docReminderDays) : defaults.reminderDays
 return {folder:(form.docFolder??'').trim().slice(0,80),tags:[...tags.values()].slice(0,12),
  ndaRequired:form.docNdaRequired==='on',allowAttachment:form.docAllowAttachment==='on',
  reminderDays:Number.isInteger(days)&&days>=0&&days<=365?days:defaults.reminderDays}
}

export function docFields(source={}){
 return `<div class="twocol">${field('Folder','docFolder',source.folder,'maxlength=80 placeholder="e.g. Compliance"')}
 ${field('Tags (comma separated)','docTags',value(source,'tags').join(', '),'maxlength=480')}</div>
 <div class="doc-form-options"><label><input type="checkbox" name="docNdaRequired"${source.ndaRequired?' checked':''}> NDA required</label>
 <label><input type="checkbox" name="docAllowAttachment"${value(source,'allowAttachment')?' checked':''}> Allow attachment</label></div>
 ${field('In-app reminder days before expiry (0 turns it off)','docReminderDays',value(source,'reminderDays'),'type=number min=0 max=365 step=1')}`
}

export function sameDocument(a,b){
 return fields.every(key=>key==='tags'
  ? JSON.stringify(value(a,key))===JSON.stringify(value(b,key)) : value(a,key)===value(b,key))
}

function citedRows(db,id){
 return (db?.books??[]).flatMap(book=>book.rows.filter(row=>row.draft?.sourceId===id)
  .map(row=>({book:book.id,row:row.row})))
}

export function withDocHistory(previous,next,db){
 const versions=previous ? [{...snapshot(previous),revision:previous.revision??1,updated:previous.updated},
  ...(previous.versions??[])].slice(0,versionLimit):[]
 return {...next,versions,updated:new Date().toISOString(),lastImpact:previous?citedRows(db,previous.id):[]}
}

export function documentStatus(source,date=today()){
 const days=asDays(date,source.expires)
 if(days<0)return 'expired'
 return days<=30?'soon':'active'
}

const attr=(name,val)=>val===undefined?'':` data-${name}="${esc(val)}"`
const action=(name,label,{id,folder,row,revision,iconName,style='btn',selected}={})=>
 `<button type="button" class="${style}" data-doc="${name}"${attr('id',id)}${attr('folder',folder)}${attr('row',row)}${attr('revision',revision)}${selected?' aria-current="true"':''}>${iconName?icon(iconName):''}${esc(label)}</button>`
const badges=source=>[...(source.tags??[]),...(source.ndaRequired?['NDA required']:[]),
 ...(source.allowAttachment===false?['Internal use']:[])].map(tag=>`<span class="doc-tag">${esc(tag)}</span>`).join('')
const folderName=folder=>folder||'Unfiled'
const foldersFor=sources=>[...new Set(sources.map(s=>value(s,'folder')))].sort((a,b)=>folderName(a).localeCompare(folderName(b)))
const match=(query,source)=>[source.title,source.text,source.entity,source.folder,...(source.tags??[])]
 .join(' ').toLowerCase().includes(query.trim().toLowerCase())
const dueFor=(source,date)=>{
 const days=asDays(date,source.expires)
 const limit=value(source,'reminderDays')
 return limit>0&&days>=0&&days<=limit
}
const expiryLabel=(source,date)=>source.expires
 ? (documentStatus(source,date)==='expired'?'Expired ':'Valid through ')+source.expires : 'No expiry'

function documentRow(source,date){
 const id=source.id
 const status=documentStatus(source,date)
 const tags=badges(source)
 return `<li class="doc-library-row"><button type="button" class="docrow doc-library-edit" data-edit-source="${esc(id)}">
 <span class="fileicon">${icon('file-text')}</span><span><strong>${esc(source.title)}</strong><small>${esc(source.text?.slice(0,220))}</small></span>
 <span class="doc-library-meta"><span>${esc(folderName(source.folder))} · v${esc(source.revision??1)}</span>
 <small class="doc-expiry" data-expiry="${status}">${esc(expiryLabel(source,date))}</small></span></button>
 <div class="doc-library-row-actions">${action('preview','Preview',{id,iconName:'eye'})}
 ${action('impact','Impact',{id,iconName:'list-checks'})}
 ${source.versions?.length?action('versions','Versions',{id,iconName:'history'}):''}</div>
 ${tags?`<div class="doc-tags">${tags}</div>`:''}</li>`
}

export function documents(db,ui){
 const sources=db.sources??[]
 const date=ui.docToday??today()
 const active=ui.tab!=='expired'&&ui.tab!=='soon'
 const filtered=sources.filter(source=>{
  const status=documentStatus(source,date)
  return (active?status!=='expired':status===ui.tab)&&match(ui.q??'',source)
   &&(ui.docFolder===undefined||ui.docFolder===value(source,'folder'))
   &&(!ui.docFrom||(source.expires&&source.expires>=ui.docFrom))
   &&(!ui.docTo||(source.expires&&source.expires<=ui.docTo))
 })
 const reminders=sources.filter(s=>dueFor(s,date)).sort((a,b)=>a.expires.localeCompare(b.expires))
 const events=(db.events??[]).filter(e=>e.documentId||/^(Added|Revised|Removed) .+ · \d+ affected$/s.test(e.text??'')).slice(0,6)
 return `<div class="doc-library"><div class="homebar doc-library-bar">
 ${tabs([['active','Active'],['soon','Expiring soon'],['expired','Expired']],active?'active':ui.tab)}
 <div class="actions">${search('Search documents',ui.q??'')}${btn('source','Add document','plus','primary')}</div></div>
 <div class="groups doc-library-content"><div class="doc-filters">
 ${action('folders',ui.docFolder===undefined?'All folders':folderName(ui.docFolder),{iconName:'folder-open'})}
 ${action('dates',ui.docFrom||ui.docTo?`Expiry ${ui.docFrom||'Any date'} – ${ui.docTo||'Any date'}`:'Expiry dates',{iconName:'calendar-days'})}
 ${ui.docFrom||ui.docTo?action('clear-dates','Clear dates'):''}</div>
 ${reminders.length?`<section class="doc-reminders sheet"><h2>${icon('bell')} Expiry reminders (${reminders.length})</h2>
 <ul>${reminders.map(s=>`<li>${action('preview',s.title,{id:s.id,style:'doc-link'})}<span>${esc(s.expires)}</span></li>`).join('')}</ul></section>`:''}
 <section><h2>Evidence documents (${filtered.length})</h2><ul class="sheet doc-library-list">
 ${filtered.map(s=>documentRow(s,date)).join('')||'<li class="empty">No documents found.</li>'}</ul></section>
 <section class="doc-audit"><h2>Recent document edits</h2><ul class="sheet doc-library-list">
 ${events.map(e=>`<li><span>${esc(e.text)}</span><time datetime="${esc(e.time)}">${esc(stamp(e.time))}</time></li>`).join('')||'<li class="empty">No document edits recorded.</li>'}</ul></section></div></div>`
}

function impactBody(source,db){
 const all=[...citedRows(db,source.id),...(source.lastImpact??[])]
 const groups=db.books.flatMap(book=>{
  const affected=book.rows.filter(row=>all.some(link=>link.book===book.id&&link.row===row.row))
  return affected.length?`<section class="doc-impact-book"><h3>${action('book',book.title,{id:book.id,style:'doc-link'})}</h3>
  <ul>${affected.map(row=>`<li>${action('row',`Row ${row.row} · ${row.question}`,{id:book.id,row:row.row,style:'doc-link'})}</li>`).join('')}</ul></section>`:[]
 })
 return `<p>Current citations and rows linked before the latest edit.</p>${groups.join('')||'<p>No questionnaire rows are linked to this document.</p>'}`
}

const sourceText=text=>`<pre class="doc-source-text">${esc(text)}</pre>`
const describe=(source,date)=>[source.entity,source.scope==='provider'?'Service provider':'Company',
 folderName(source.folder),expiryLabel(source,date),source.ndaRequired?'NDA required':'',
 source.allowAttachment===false?'Internal use':''].filter(Boolean).join(' · ')
const comparePanel=(source,date,title)=>`<div><h3>${esc(title)}</h3><strong>${esc(source.title)}</strong><p>${esc(describe(source,date))}</p>
 <div class="doc-tags">${badges(source)}</div>${sourceText(source.text)}</div>`

export async function docAction(name,el,ctx){
 const {db,ui,render,form,close,openBook,sourceDialog}=ctx
 const {id,folder,row,revision}=el.dataset
 if(name==='book')return openBook(id)
 if(name==='row')return openBook(id,Number(row))
 if(name==='folders')return form('Filter by folder',`<div class="doc-folder-list">
 ${action('folder','All folders',{selected:ui.docFolder===undefined,iconName:'folders'})}
 ${foldersFor(db.sources).map(folder=>action('folder',folderName(folder),{folder,selected:ui.docFolder===folder,iconName:'folder'})).join('')}</div>`)
 if(name==='folder'){
  ui.docFolder=folder
  close();return render(false)
 }
 if(name==='dates')return form('Filter by expiry date',`<div class="twocol">
 ${field('From','docFrom',ui.docFrom,'type=date')}${field('Through','docTo',ui.docTo,'type=date')}</div>`,
  'Apply',f=>{
   if(f.docFrom&&f.docTo&&f.docFrom>f.docTo)throw Error('Choose an end date on or after the start date.')
   ui.docFrom=f.docFrom
   ui.docTo=f.docTo
   close();render(false)
  })
 if(name==='clear-dates'){
  ui.docFrom='';ui.docTo=''
  return render(false)
 }
 const source=db.sources.find(item=>String(item.id)===id)
 if(!source)return
 const date=ui?.docToday??today()
 if(name==='edit')return sourceDialog(source)
 if(name==='download')return download(`${source.title} - v${source.revision??1}.txt`,source.text,'text/plain;charset=utf-8')
 if(name==='impact')return form(`Questionnaire impact · ${source.title}`,impactBody(source,db))
 if(name==='preview')return form(source.title,`<p>Version ${esc(source.revision??1)} · ${esc(describe(source,date))}</p>
 <div class="doc-tags">${badges(source)}</div>${sourceText(source.text)}<div class="actions doc-dialog-actions">
 ${action('download','Download text',{id,iconName:'download'})}${action('edit','Edit document',{id,iconName:'pencil'})}
 ${source.versions?.length?action('versions','Version history',{id,iconName:'history'}):''}${action('impact','Questionnaire impact',{id,iconName:'list-checks'})}</div>`)
 if(name==='versions')return form(`Version history · ${source.title}`,`<p>Current version ${esc(source.revision??1)}${source.updated?` · ${esc(stamp(source.updated))}`:''}</p>
 <p>Compare against one of the last ${versionLimit} versions.</p><ul class="doc-version-list">${(source.versions??[]).map(version=>
  `<li>${action('compare',`Compare version ${version.revision}`,{id,revision:version.revision})}${version.updated?`<time>${esc(stamp(version.updated))}</time>`:''}</li>`).join('')||'<li>No earlier versions are available.</li>'}</ul>`)
 if(name==='compare'){
  const version=source.versions?.find(item=>String(item.revision)===revision)
  if(version)return form(`Compare versions · ${source.title}`,`<div class="doc-compare">
   ${comparePanel(version,date,`Previous · v${version.revision}`)}${comparePanel(source,date,`Current · v${source.revision}`)}</div>
   <div class="actions doc-dialog-actions">${action('versions','Version history',{id,iconName:'history'})}</div>`)
 }
}
