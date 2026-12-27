import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {createLearningBackup} from '../src/lib/learningBackup.js'
import {createCloudBackup} from '../src/lib/cloudBackup.js'
import {packCompact} from '../src/lib/cloudCompact.js'
import {snapshotName} from '../src/lib/desktopHistory.js'

const [root,output]=process.argv.slice(2)
const fixture=name=>JSON.parse(readFileSync(root+'/fixtures/'+name+'.json','utf8'))
const {song,expected}=fixture('one-song')
const image=kind=>fixture('android-pair').files.find(f=>f.name.startsWith('_uta-'+kind+'-')).base64
song.artworkUrl='data:image/jpeg;base64,'+image('cover')
const avatar=new Blob([Buffer.from(image('avatar'),'base64')],{type:'image/png'})
const state={progress:{learnedBySong:{[song.id]:expected.learned},favoriteSongIds:[],reviewItems:[],corrections:{},meaningOverrides:{}},
  annotations:{},aiReviews:{},sentenceExplanations:{},artworkOverrides:{}}
const extras={profile:{nickname:'Windows Test'},chats:[],ai:{base_url:'',model:''},
  studyStats:{version:1,totalMs:60000,days:['2026-12-24']},
  syncV2:{version:1,lines:[{song:song.id,line:0,text:song.lines[0].text,rev:1}],lists:[],words:[]}}
const v3=createCloudBackup(createLearningBackup([],state),{...extras,catalog:{version:2,songs:[song]}},avatar)
const {file,assets}=await packCompact({state,extras,avatar},[song])
const storage={getItem:()=> 'w'+'a'.repeat(32)}
const files=[]
for(const [name,blob] of [[snapshotName(storage),v3],[snapshotName(storage,true),file],...assets]){
  const bytes=Buffer.from(await blob.arrayBuffer())
  files.push({name,size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),base64:bytes.toString('base64')})
}
writeFileSync(output,JSON.stringify({producer:'windows',files},null,2),{flag:'wx'})
