import React,{useState} from 'react'
import {fileKey} from '../lib/cloudSync.js'
import {externalSource,selectionKey,sourceId,spaceText} from '../lib/cloudHistory.js'

// 每次只操作一个来源。默认不勾选，切换来源清空选择，再单独核对所选清单。
export function OtherBackups({files,pending,locked,remove,cancel}){
  const groups=new Map()
  for(const f of files){
    const id=sourceId(f.name)||'legacy'
    if(!groups.has(id))groups.set(id,[])
    groups.get(id).push(f)
  }
  const [source,setSource]=useState(()=>groups.keys().next().value)
  const [keys,setKeys]=useState(new Set())
  const [review,setReview]=useState(false)
  const group=groups.get(source)||[]
  const selected=group.filter(f=>keys.has(selectionKey(f))&&pending?.key!==fileKey(f))
  const amount=selected.reduce((total,f)=>total+f.size,0)
  return <section className="dav-other">
    <h3>{review?'核对将删除的备份':'旧版与其他设备备份'}</h3>
    <p>删除后所有设备都无法再从这些备份恢复。这里看不到其他设备的保留标记。音频和图片不受影响。</p>
    <label className="dav-input">来源
      <select disabled={locked||review} value={source} onChange={e=>{setSource(e.target.value);setKeys(new Set())}}>
        {[...groups].map(([id,items])=><option key={id} value={id}>{externalSource(items[0].name)} · {items.length} 份</option>)}
      </select>
    </label>
    <div className="dav-actions">
      <button type="button" disabled={locked} onClick={review?()=>setReview(false):cancel}>{review?'返回修改':'取消选择'}</button>
      <button type="button" className={review?'dav-permanent':'dav-primary'} disabled={locked||!selected.length}
        onClick={()=>review?remove(selected):setReview(true)}>{review?'删除所选':'核对所选'} · {selected.length} 份</button>
    </div>
    <p role="status">已选 {selected.length} 份 · {spaceText(amount)}，该来源将剩 {group.length-selected.length} 份</p>
    {(review?selected:group).map(f=><label className="dav-other-item" key={selectionKey(f)}>
      {!review&&<input type="checkbox" disabled={locked||pending?.key===fileKey(f)} checked={keys.has(selectionKey(f))}
        onChange={e=>{
          const next=new Set(keys),key=selectionKey(f)
          if(e.target.checked)next.add(key)
          else next.delete(key)
          setKeys(next)
        }}/>}
      <span>{new Date(f.modified).toLocaleString('zh-CN')}{f===group[0]?' · 来源最新':''}
        <small>{f.name.startsWith('UTA4-')?'精简':'兼容'} · {spaceText(f.size)} · {f.name.slice(-19,-11)}{pending?.key===fileKey(f)?' · 待核对':''}</small>
      </span>
    </label>)}
  </section>
}
