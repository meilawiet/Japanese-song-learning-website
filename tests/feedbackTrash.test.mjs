import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createElement as h, Fragment} from 'react'
import {transformWithEsbuild} from 'vite'
import {contrast, DARK_COLORS, LIGHT_COLORS} from '../src/lib/themePalette.js'
import {markSongAllLearned} from '../src/lib/studyStats.js'
import * as icons from 'lucide-react'

const source=file=>readFileSync(new URL('../src/'+file,import.meta.url),'utf8')
const app=source('App.jsx')
const path='我的 → 设置 → 数据管理 → 歌曲回收站'
const nodes=tree=>Array.isArray(tree)?tree.flatMap(nodes):tree?.props?[tree,...nodes(tree.props.children)]:[]
const content=tree=>Array.isArray(tree)?tree.map(content).join(''):tree?.props?content(tree.props.children):String(tree??'')

// 运行组件本身，注入可观察的模拟焦点、事件和数据层，不连接设备。
async function mount(name,props,extra={}){
  const window=new EventTarget(), document=new EventTarget()
  document.body={}
  const slots=[],effects=[]
  let cursor=0,tree,portal
  const controls=[0,1].map(()=>({focus(){document.activeElement=this}}))
  // 只注入设置页使用的图标，避免模块默认导出和同名全局对象影响运行。
  const usedIcons=Object.fromEntries(['ArrowLeft','X','UserRound','BookOpen','KeyRound','Palette','Database','Info','ChevronRight','Languages'].map(key=>[key,icons[key]]))
  const injected={...usedIcons,window,document,h,Fragment,useModalScrollLock(){},
    useState(initial){
      const i=cursor++
      slots[i]??={value:typeof initial==='function'?initial():initial}
      return [slots[i].value,value=>{slots[i].value=value}]
    },
    useRef(initial){return slots[cursor++]??={current:initial}},
    useEffect(fn,deps){
      const i=cursor++,prev=slots[i]
      if(prev&&deps?.every((value,index)=>Object.is(value,prev.deps[index])))return
      effects.push(()=>{prev?.cleanup?.();slots[i]={deps,cleanup:fn()}})
    },
    createPortal(value,target){portal=target;return value},
    Capacitor:{isNativePlatform:()=>true},loadAiSettings:()=>({}),getAiStatus:async()=>null,
    loadAiSettingsFromDevice:async()=>({}),SongTrashPanel:()=>null,...extra}
  const raw=source('components/'+name+'.jsx').replace(/^import .*$/gm,'').replace('export default function','function')
  const {code}=await transformWithEsbuild(raw,name+'.jsx',{loader:'jsx',jsx:'transform',jsxFactory:'h',jsxFragment:'Fragment'})
  const Component=Function(...Object.keys(injected),code+';return '+name)(...Object.values(injected))
  function render(){
    cursor=0
    tree=Component(props)
    for(const node of nodes(tree)){
      if(node.props.ref)node.props.ref.current={focus(){},querySelector:()=>controls[0],querySelectorAll:()=>controls,contains:target=>controls.includes(target)}
    }
    effects.splice(0).forEach(fn=>fn())
    return tree
  }
  render();await new Promise(resolve=>setImmediate(resolve));render()
  return {render,controls,document,portal:()=>portal,find:fn=>nodes(tree).find(fn),
    button:label=>nodes(tree).find(n=>n.type==='button'&&content(n)===label),
    back(){const event=new Event('uta:navigate-back',{cancelable:true});window.dispatchEvent(event);render();return event.defaultPrevented},
    close(){slots.forEach(slot=>slot.cleanup?.())}}
}

test('删除确认、两种成功提示和实际快捷操作均提供恢复路径，逐层返回设置',async()=>{
  const dialog=await mount('DeleteSongDialog',{song:{title:'测试曲'}})
  assert.ok(content(dialog.render()).includes('确定删除《测试曲》吗？歌曲、音频及关联学习数据将移入本机回收站，保留 30 天。可在「'+path+'」恢复；到期自动清理。'))
  dialog.close()
  assert.match(app,/toast.action \? 7000 : 2600/)
  assert.match(app,/initialTab=\{demoSettingsTab==='trash'\?'data':demoSettingsTab\} initialDataTab=\{demoSettingsTab==='trash'\?'trash':null\}/)
  const statement=app.slice(app.indexOf('setToast(IS_ANDROID_APP ? {',app.indexOf('原提示仅写')),app.indexOf("setDeletingSongId('')",app.indexOf('原提示仅写')))
  for(const warning of [false,true]){
    let notice,route,opened
    Function('IS_ANDROID_APP','cleanupWarning','setToast','setDemoSettingsTab','setSettingsOpen',statement)(
      true,warning,value=>notice=value,value=>route=value,value=>opened=value)
    assert.ok(notice.message.includes(path))
    assert.ok(notice.message.includes('30 天'))
    assert.equal(notice.message.includes('清理异常'),warning)
    assert.equal(notice.label,'查看回收站')
    notice.action()
    assert.equal(route,'trash');assert.equal(opened,true)
    const ui=await mount('SettingsDialog',{initialTab:'data',initialDataTab:route,onClose(){opened=false}})
    const title=()=>content(ui.find(n=>n.type==='h2'))
    assert.equal(title(),'歌曲回收站')
    assert.equal(ui.back(),true);assert.equal(title(),'数据管理')
    assert.equal(ui.back(),true);assert.equal(title(),'设置')
    assert.equal(ui.back(),false) // 目录的第三次系统返回由 App 关闭。
    assert.match(app,/if \(settingsOpen\) \{ setSettingsOpen\(false\); return \}/)
    ui.close()
  }
})

test('单首和清空共用真实遮罩、取消默认焦点、Tab 循环、返回恢复焦点、仅确认执行',async()=>{
  const calls=[]
  const entry={id:'id',song:{title:'示例'},deletedAt:0,audioBytes:0,estimatedBytes:0,extras:{},memberships:[]}
  const ui=await mount('SongTrashPanel',{},{
    purgeExpiredTrash:async()=>{},listSongTrash:async()=>[entry],remainingTrashDays:()=>29,
    clearSongTrash:async()=>calls.push('all'),deleteSongTrash:async id=>calls.push(id)})
  for(const [open,confirm,expected] of [['彻底删除','确认彻底删除','id'],['清空回收站','确认清空','all']]){
    const trigger={isConnected:true,focus(){ui.document.activeElement=this}}
    const show=()=>{ui.button(open).props.onClick({currentTarget:trigger});ui.render()}
    show()
    assert.equal(ui.portal(),ui.document.body)
    assert.equal(ui.find(n=>n.props.role==='alertdialog').props['aria-modal'],'true')
    assert.equal(ui.document.activeElement,ui.controls[0])
    for(const index of [1,0]){
      const tab=Object.assign(new Event('keydown',{cancelable:true}),{key:'Tab',shiftKey:!!index})
      ui.document.dispatchEvent(tab);assert.ok(tab.defaultPrevented)
      assert.equal(ui.document.activeElement,ui.controls[index])
    }
    const before=calls.length
    assert.ok(ui.back());assert.equal(ui.document.activeElement,trigger)
    assert.equal(calls.length,before);assert.equal(ui.button(confirm),undefined)
    show();ui.button('取消').props.onClick();ui.render();assert.equal(calls.length,before)
    show();const task=ui.button(confirm).props.onClick();ui.render()
    assert.ok(ui.button(confirm).props.disabled);assert.ok(ui.back())
    await task;ui.render()
    assert.equal(calls.at(-1),expected);assert.equal(calls.length,before+1)
  }
  ui.close()
})

test('全部掌握提示符合操作契约，撤销仅恢复当前歌曲的原记录',()=>{
  // 执行真实处理函数，覆盖首次标记和已有部分掌握记录两种情况。
  const handler=app.match(/  function markAllLinesLearned\(\) \{[\s\S]*?\n  \}/)[0]
  const markAll=Function('activeSong','learnedBySong','markSongAllLearned','setLearnedBySong','setToast',handler+'\nmarkAllLinesLearned()')
  const song={id:'song',title:'示例',lines:[{id:1},{id:2}]}
  for(const before of [{},{song:[2]}]){
    let learned=before,notice
    markAll(song,before,markSongAllLearned,update=>learned=update(learned),value=>notice=value)
    assert.deepEqual(learned.song,[1,2])
    assert.equal(notice.message,'已将《示例》全部 2 句标记为已掌握。')
    assert.equal(notice.label,'撤销')
    assert.equal(typeof notice.action,'function')
    learned={...learned,other:[3]}
    notice.action()
    assert.deepEqual(learned,{...before,other:[3]})
    assert.equal(notice,'已撤销全部掌握标记。')
  }
})

test('空态和卡片主题规范，壁纸只改背景，危险确认保持对比度',async()=>{
  const ui=await mount('SongTrashPanel',{},{purgeExpiredTrash:async()=>{},listSongTrash:async()=>[]})
  assert.match(content(ui.render()),/回收站为空。删除的歌曲会在这里保留 30 天/)
  assert.ok(ui.button('清空回收站').props.disabled);ui.close()
  const css=source('android-ui/secondary.css')
  assert.match(css,/song-trash-card \{\s*padding:16px; border-radius:var\(--ref-radius\); border:1px solid var\(--ref-line\)/)
  assert.match(css,/song-trash-dialog button \{\s*border-radius:10px; min-height:48px/)
  assert.match(css,/song-trash-backdrop \{\s*position:fixed; inset:0/)
  assert.match(css,/border-radius:24px; background:var\(--ref-surface\)/)
  assert.match(css,/song-trash-card \{ background:rgba\(var\(--uta-surface-rgb\),var\(--uta-card-opacity/)
  // 实际配色分别校验浅色、深色和最终危险实底。
  const colors=[...css.matchAll(/--trash-danger:(#[a-f0-9]{6})/g)].map(match=>match[1])
  assert.match(css,/data-uta-mode=dark.*--trash-danger:/)
  assert.ok(contrast(colors[0],LIGHT_COLORS.surface)>=4.5)
  assert.ok(contrast(colors[1],DARK_COLORS.surface)>=4.5)
  assert.ok(contrast(css.match(/song-trash-confirm \{ background:(#[a-f0-9]{6})/)[1],'#ffffff')>=4.5)
  assert.match(css,/toast-action button \{ pointer-events:auto/)
})
