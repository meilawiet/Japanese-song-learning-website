'use strict';
const $ = selector => document.querySelector(selector);
const menu = $('.menu');
function showMenu(open) {
  $('#nav').classList.toggle('open',open);
  menu.setAttribute('aria-expanded',String(open));
}
menu.onclick = () => showMenu(!$('#nav').classList.contains('open'));
document.addEventListener('click', event => {
  if (!menu.contains(event.target)) showMenu(false);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && $('#nav').classList.contains('open')) {
    showMenu(false);
    menu.focus();
  }
});

const audio = $('#sound');
const play = $('#toggle');
const seek = $('#bar');
const repeat = $('#repeat');
const reading = $('#reading');
const speed = $('#rate');
const modes = ['假名','罗马音','原文'];
const speeds = [1,.75,.5,.25];
let mode = 0;
let frame;
function draw() {
  const t = audio.currentTime;
  seek.value = t;
  seek.style.setProperty('--fill',(t/Number(seek.max)*100)+'%');
  $('#now').textContent = '0:0'+t.toFixed(1);
  seek.setAttribute('aria-valuetext',t.toFixed(1)+' 秒');
}
function tick() {
  draw();
  if (!audio.paused) frame = requestAnimationFrame(tick);
}
function start() {
  audio.play().catch(error => {
    if (error.name !== 'AbortError') $('#cn').textContent='示例音频未加载，请检查网站文件';
  });
}
function playing(active) {
  play.setAttribute('aria-label',active?'暂停':'播放');
  $('#toggle use').setAttribute('href',active?'#pause':'#play');
  cancelAnimationFrame(frame);
  if (active) tick();
}
audio.onplay = () => playing(true);
audio.onpause = () => playing(false);
audio.ontimeupdate = draw;
audio.onended = () => { audio.currentTime=0; draw(); };
play.onclick = () => audio.paused ? start() : audio.pause();
$('#restart').onclick = () => {audio.currentTime=0; start();};
$('#translation').onclick = () => {
  const hide = $('#cn').classList.toggle('hidden');
  $('#translation').setAttribute('aria-pressed',String(!hide));
  $('#translation').title = hide?'显示译文':'隐藏译文';
};
seek.oninput = () => { audio.currentTime = +seek.value; draw(); };
repeat.onclick = () => {
  audio.loop = !audio.loop;
  repeat.setAttribute('aria-pressed',String(audio.loop));
  repeat.title = audio.loop?'取消单句循环':'单句循环';
};
const kana = $('#jp').innerHTML;
reading.onclick = () => {
  mode = (mode+1)%modes.length;
  reading.firstChild.nodeValue = modes[mode];
  $('#jp').classList.toggle('romaji',mode===1);
  $('#jp').innerHTML=[kana,'<ruby>君が持ってきた漫画<rt>kimi ga motte kita manga</rt></ruby>','君が持ってきた漫画'][mode];
};

// Every screenshot starts with an embedded preview. Never discard it on a failed request.
const previewImages = [...document.querySelectorAll('.shot img[data-full]')];
const jobs = new Map();
function upgrade(image) {
  if (image.dataset.ready || jobs.has(image)) return;
  const job = (async () => {
    for (const delay of [0,1000,4000]) {
      if (delay) await new Promise(resolve=>setTimeout(resolve,delay));
      const full = new Image();
      full.src = image.dataset.full + (delay ? '?retry='+delay : '');
      try {
        await full.decode();
        image.src = full.src;
        image.dataset.ready = 'true';
        if (viewer.open && captures[active].querySelector('img')===image) large.src=full.src;
        return;
      } catch {
        // Keep the embedded preview in both the page and the viewer.
      }
    }
  })();
  jobs.set(image,job);
  job.finally(()=>jobs.delete(image));
}
if ('IntersectionObserver' in window) {
  const observer = new IntersectionObserver(entries=>{
    for (const entry of entries) {
      if (entry.isIntersecting) {
        observer.unobserve(entry.target);
        upgrade(entry.target);
      }
    }
  },{rootMargin:'180px'});
  previewImages.forEach(img=>observer.observe(img));
}
window.addEventListener('online',()=>{
  previewImages.filter(img=>img.getClientRects().length).forEach(upgrade);
});

const tabs = [...document.querySelectorAll('[data-view]')];
const utaShots = [...document.querySelectorAll('[data-image]')];
let captures = utaShots;
const viewer = $('#viewer');
const large = $('#large');
let active = 0;
function showShot(id) {
  for (const button of tabs) button.setAttribute('aria-pressed',String(button.dataset.view===id));
  for (const item of document.querySelectorAll('.winframe .shot')) {
    item.hidden=item.dataset.image!==id;
    if (!item.hidden) upgrade(item.querySelector('img'));
  }
}
for (const button of tabs) button.onclick=()=>showShot(button.dataset.view);
function showLarge(i) {
  active=(i+captures.length)%captures.length;
  const image = captures[active].querySelector('img');
  large.src=image.src;
  upgrade(image);
  large.alt=image.alt;
  $('#viewer-title').textContent=image.alt;
  $('#number').textContent=(active+1)+' / '+captures.length;
  large.classList.remove('expanded');
  $('.full').scrollTo(0,0);
  if(!viewer.open) viewer.showModal();
}
function openGallery(items,index) {
  captures = items;
  viewer.classList.toggle('single',items.length===1);
  showLarge(index);
}
utaShots.forEach((item,i)=>item.onclick=()=>openGallery(utaShots,i));
$('#momo-shot').onclick=()=>openGallery([$('#momo-shot')],0);
$('.close').onclick=()=>viewer.close();
viewer.onclick=e=>{if(e.target===viewer) viewer.close();};
$('.viewer-nav button:first-child').onclick=()=>showLarge(active-1);
$('.viewer-nav button:last-child').onclick=()=>showLarge(active+1);
viewer.onkeydown=e=>{
  if (captures.length<2) return;
  if (e.key==='ArrowLeft') showLarge(active-1);
  if (e.key==='ArrowRight') showLarge(active+1);
};
large.onclick=()=>large.classList.toggle('expanded');
let startX;
large.addEventListener('touchstart',e=>{startX=e.touches[0].clientX;},{passive:true});
large.addEventListener('touchend',e=>{
  const dx=startX-e.changedTouches[0].clientX;
  if (captures.length>1 && Math.abs(dx)>55 && !large.classList.contains('expanded')) showLarge(active+Math.sign(dx));
},{passive:true});

speed.onclick = () => {
  const value = speeds[(speeds.indexOf(audio.playbackRate)+1)%speeds.length];
  audio.playbackRate = value;
  speed.textContent = (value===1?'1.0':value)+'×';
  speed.setAttribute('aria-label','当前 '+value+' 倍速，点击切换');
};

// Keep the verified links in the HTML as a fallback. Only update from
// matching, stable, full-size packages in the project's own releases.
async function refreshDownloads() {
  const project = 'meilawiet/Japanese-song-learning-website';
  const res = await fetch('https://api.github.com/repos/'+project+'/releases?per_page=50');
  if (!res.ok) return;
  const releases = await res.json();
  for (const os of ['win','apk']) {
    const windows = os === 'win';
    const tag = windows ? /^windows-v(\d+\.\d+\.\d+)$/ : /^v(\d+\.\d+\.\d+)$/;
    const ext = windows ? 'ZIP' : 'APK';
    const currentVersion = $('[data-info='+os+']').textContent.match(/[\d.]+/)[0];
    let best = currentVersion;
    let asset;
    for (const release of releases) {
      const version = release.tag_name.match(tag)?.[1];
      if (release.draft || release.prerelease || !version ||
          version.localeCompare(best,'en',{numeric:true})<=0) continue;
      const file = windows?'UTA-'+version+'-Windows-x64.zip':'UTA-Android-'+version+'.apk';
      const expected = 'https://github.com/'+project+'/releases/download/'+release.tag_name+'/'+file;
      const match = release.assets.find(a => a.name===file && a.browser_download_url===expected && a.state==='uploaded' && a.size>0);
      if (match) { best=version; asset=match; }
    }
    if (!asset) continue;
    document.querySelectorAll('[data-os='+os+']').forEach(a => a.href=asset.browser_download_url);
    document.querySelectorAll('[data-info='+os+']').forEach(s => {
      s.textContent='v'+best+'　·　'+ext+'　·　'+(asset.size/1048576).toFixed(1)+' MB';
    });
  }
}
if (location.protocol==='https:') refreshDownloads().catch(()=>{});
