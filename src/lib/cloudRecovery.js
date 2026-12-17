// 跨 IndexedDB / localStorage 的写入不能共用事务。只保存本次操作会改写的原数据，
// 在写入前等待恢复点事务完成；只有所有写入成功才移除恢复点。
export function journal(action='read',point){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open('uta-cloud-recovery',1)
    request.onupgradeneeded=()=>request.result.createObjectStore('journal')
    request.onerror=()=>reject(request.error)
    request.onsuccess=()=>{
      const db=request.result
      try{
        const tx=db.transaction('journal',action==='read'?'readonly':'readwrite')
        const store=tx.objectStore('journal')
        const query=action==='read'?store.get('pending'):action==='finish'?store.delete('pending'):store.add(point,'pending')
        tx.oncomplete=()=>{db.close();resolve(query.result)}
        tx.onabort=()=>{db.close();reject(tx.error||Error('无法保存同步恢复点。'))}
      }catch(error){db.close();reject(error)}
    }
  })
}

// 重启后优先还原，失败时仍保留原恢复点。先释放本次新写入的键，避免配额已满时无法恢复。
export async function recoverPending({store=journal,storage,replaceSongs,restoreExtras,clearSecret}){
  const point=await store()
  if(!point)return false
  if(point.version!==1||!point.before||typeof point.before!=='object'||(point.songs!==null&&!Array.isArray(point.songs)))
    throw Error('同步恢复点格式异常，请保留应用数据。')
  const entries=Object.entries(point.before)
  for(const [key,value] of entries)if(storage.getItem(key)!==value)storage.removeItem(key)
  if(point.songs)await replaceSongs(point.songs)
  if(point.previous)await restoreExtras(point.previous)
  for(const [key,value] of entries){
    if(value===null)storage.removeItem(key)
    else if(storage.getItem(key)!==value)storage.setItem(key,value)
  }
  await store('finish')
  if(point.previous)await clearSecret().catch(()=>{})
  return true
}

export async function protectedImport(operation,options){
  const {store=journal,storage,saveSecret,clearSecret}=options
  if(await store())throw Error('上次同步尚未恢复，请重新打开应用。')
  let prepared=false,full=false
  const prepare=async ({before,songs,previous})=>{
    const point={version:1,before,songs,created:Date.now()}
    full=!!previous
    try{
      if(previous){
        // 密钥保留在设备加密区，临时密钥只在本次会话中使用。
        const {api_key,...ai}=previous.extras.ai||{}
        await saveSecret(ai.rememberKey?api_key||'':'')
        point.previous={avatar:previous.avatar,extras:{...previous.extras,ai}}
      }
      if(Object.entries(before).some(([k,v])=>storage.getItem(k)!==v))throw Error('本机数据已变化，请重新预览。')
      await store('begin',point)
      prepared=true
    }catch(error){
      if(full)await clearSecret().catch(()=>{})
      if(error.name==='QuotaExceededError')throw Error('空间不足，无法建立恢复点，未导入云端数据。')
      throw error
    }
  }
  try{
    const result=await operation(prepare)
    if(prepared)await store('finish')
    if(full)await clearSecret().catch(()=>{})
    return result
  }catch(error){
    if(prepared){
      try{await recoverPending(options)}
      catch{throw Object.assign(Error('原数据恢复未完成，请腾出空间并重新打开应用。'),{recoveryRequired:true})}
    }
    throw error
  }
}
