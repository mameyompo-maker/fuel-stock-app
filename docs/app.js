(function(){
'use strict';
var CFG=window.FUEL_CONFIG, I18N=window.I18N;
var $=function(id){return document.getElementById(id)};
var LS=window.localStorage;
var nl=(navigator.language||'').slice(0,2);
var lang=LS.getItem('fuel_lang')||(nl==='ja'?'ja':nl==='en'?'en':'pt');
if(!I18N[lang]) lang='pt';
var DEMO=!CFG.ENDPOINT;

/* 状態
   base  … サーバー(デモなら端末)から最後に受け取った記録
   Q     … まだ送っていない操作。端末に保存され、アプリを閉じても消えない
   movs  … base に Q を重ねたもの(画面に出すのはこれ) */
var S={base:[],movs:[],cap:1000,code:LS.getItem('fuel_code')||'',admin:false,tipo:'compra',filtro:'todos',
       loaded:false,err:false,online:true,sendErr:'',errKind:'',sending:null,editId:null,capEdit:false,
       nome:LS.getItem('fuel_nome')||''};
var Q=loadJSON('fuel_queue',[]);
(function(){var c=loadJSON('fuel_cache',null);if(c&&c.movs){S.base=c.movs;S.cap=+c.cap||1000;S.loaded=true;S.cached=c.at}})();

function loadJSON(k,d){try{var v=JSON.parse(LS.getItem(k)||'null');return v==null?d:v}catch(e){return d}}
function saveQ(){LS.setItem('fuel_queue',JSON.stringify(Q))}
function saveCache(){LS.setItem('fuel_cache',JSON.stringify({movs:S.base,cap:S.cap,at:Date.now()}))}

function t(k,v){var s=(I18N[lang]&&I18N[lang][k])||I18N.pt[k]||k;if(v)for(var x in v)s=s.split('{'+x+'}').join(v[x]);return s}
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
var LOC={ja:'ja-JP',pt:'pt-MZ',en:'en-GB'};
function fmtL(n){return (Math.round(n*10)/10).toLocaleString(LOC[lang],{maximumFractionDigits:1})}
function ymd(d){return d.getFullYear()+'-'+('0'+(d.getMonth()+1)).slice(-2)+'-'+('0'+d.getDate()).slice(-2)}
function today(){return ymd(new Date())}
function fmtD(s){var p=String(s).split('-');if(p.length!==3)return s;var d=new Date(+p[0],+p[1]-1,+p[2]);return d.toLocaleDateString(LOC[lang],{year:'numeric',month:'short',day:'numeric'})}
function fmtM(s){var p=String(s).split('-');var d=new Date(+p[0],+p[1]-1,1);return d.toLocaleDateString(LOC[lang],{year:'numeric',month:'short'})}
function hhmm(ts){var d=ts?new Date(ts):new Date();return ('0'+d.getHours()).slice(-2)+':'+('0'+d.getMinutes()).slice(-2)}
function uid(){return (Date.now().toString(36)+Math.random().toString(36).slice(2,8)).slice(-12)}

/* 数の読み取り(JatLog と同じ規則): 4,4 / 4.4 / ４，４ はすべて 4.4。同じ記号が2回以上なら桁区切り */
function num(s){
  s=String(s==null?'':s).replace(/[０-９]/g,function(c){return String.fromCharCode(c.charCodeAt(0)-0xFEE0)}).replace(/，/g,',').replace(/．/g,'.').replace(/[\s']/g,'');
  if(!s)return NaN;
  var nd=(s.match(/\./g)||[]).length,nc=(s.match(/,/g)||[]).length;
  if(nd&&nc){var dec=s.lastIndexOf('.')>s.lastIndexOf(',')?'.':',';s=s.split(dec==='.'?',':'.').join('');s=s.replace(',','.')}
  else if(nc>1||nd>1){s=s.split(nc>1?',':'.').join('')}
  else s=s.replace(',','.');
  return /^-?\d*\.?\d+$/.test(s)?parseFloat(s):NaN;
}

/* ---------- 記録の操作(端末側でも同じ規則で重ねる) ---------- */
function applyOp(movs,a,p){
  if(a==='add'){if(!movs.some(function(m){return m.id===p.id}))movs.push({id:p.id,tipo:p.tipo,data:p.data,litros:+p.litros,nota:p.nota||'',destino:p.destino||'',quem:p.quem||'',criado:p.criado||Date.now()})}
  else if(a==='del'){movs=movs.filter(function(m){return m.id!==p.id})}
  else if(a==='edit'){movs=movs.map(function(m){return m.id!==p.id?m:{id:m.id,tipo:p.tipo,data:p.data,litros:+p.litros,nota:p.nota||'',destino:p.destino||'',quem:p.quem||m.quem||'',criado:m.criado}})}
  else if(a==='used'){
    var r=movs.filter(function(m){return m.id===p.id&&m.tipo==='reserva'})[0];
    if(r){movs=movs.filter(function(m){return m.id!==p.id});movs.push({id:p.nid||uid(),tipo:'uso',data:p.data||today(),litros:r.litros,nota:((r.nota||'')+' '+t('usedNote')).trim(),destino:r.destino,quem:p.quem||r.quem||'',criado:Date.now()})}
  }
  return movs;
}
function recompute(){var m=S.base.slice();Q.forEach(function(it){m=applyOp(m,it.a,it.p)});S.movs=m}
function pendingIds(){var o={};Q.forEach(function(it){if(it.p&&it.p.id)o[it.p.id]=1});return o}

/* ---------- 通信 ---------- */
function api(action,p){
  p=p||{};
  if(DEMO){
    return new Promise(function(res){
      var d=loadJSON('fuel_demo',{movs:[],cap:1000}),ok=(p.token==='demo');
      if(action==='list') return res({ok:true,movs:d.movs,cap:d.cap});
      if(action==='check') return res({ok:ok});
      if(!ok) return res({ok:false,error:'auth'});
      if(action==='cap')d.cap=+p.litros;else d.movs=applyOp(d.movs,action,p);
      LS.setItem('fuel_demo',JSON.stringify(d));res({ok:true,movs:d.movs,cap:d.cap});
    });
  }
  var q=['action='+encodeURIComponent(action)];
  for(var k in p)q.push(encodeURIComponent(k)+'='+encodeURIComponent(p[k]));
  return fetch(CFG.ENDPOINT+(CFG.ENDPOINT.indexOf('?')<0?'?':'&')+q.join('&'),{redirect:'follow'}).then(function(r){return r.json()});
}

/* ---------- 計算 ---------- */
function calc(){
  var stock=0,resv=0,use14=0,lim=new Date();lim.setDate(lim.getDate()-14);var limS=ymd(lim);
  S.movs.forEach(function(m){
    if(m.tipo==='compra')stock+=+m.litros;
    else if(m.tipo==='uso'){stock-=+m.litros;if(m.data>=limS)use14+=+m.litros}
    else if(m.tipo==='reserva')resv+=+m.litros;
  });
  var plans=S.movs.filter(function(m){return m.tipo==='reserva'}).sort(function(a,b){return a.data<b.data?-1:a.data>b.data?1:(a.criado||0)-(b.criado||0)});
  var bal=stock,minBal=0,firstShort=null;
  plans.forEach(function(p){bal-=+p.litros;p.bal=bal;if(bal<minBal){minBal=bal}if(bal<0&&!firstShort)firstShort=p});
  return{stock:stock,resv:resv,avail:stock-resv,avg:use14/14,plans:plans,short:firstShort?{date:firstShort.data,l:-minBal}:null};
}
function months(){
  var o={};
  S.movs.forEach(function(m){if(m.tipo==='reserva')return;var k=String(m.data).slice(0,7);o[k]=o[k]||{c:0,u:0};if(m.tipo==='compra')o[k].c+=+m.litros;else o[k].u+=+m.litros});
  return Object.keys(o).sort().reverse().slice(0,6).map(function(k){return{m:k,c:o[k].c,u:o[k].u}});
}

/* ---------- 描画 ---------- */
function render(){
  recompute();
  document.documentElement.lang=lang;
  document.querySelectorAll('[data-t]').forEach(function(e){e.textContent=t(e.getAttribute('data-t'))});
  document.querySelectorAll('[data-tph]').forEach(function(e){e.placeholder=t(e.getAttribute('data-tph'))});
  var box=$('idiomas');box.innerHTML='';
  [['pt','PT'],['en','EN'],['ja','日本語']].forEach(function(l){var b=document.createElement('button');b.type='button';b.textContent=l[1];if(l[0]===lang)b.className='on';b.onclick=function(){lang=l[0];LS.setItem('fuel_lang',l[0]);render()};box.appendChild(b)});
  document.title=t('title');
  $('ver').textContent='v'+CFG.VERSAO;

  /* 上の帯: 圏外 / 読み込み */
  var bn=$('banner');
  if(!S.online&&!DEMO){bn.className='banner error';bn.textContent=t('offline')+(S.cached&&!Q.length?' · '+t('cachedAt',{time:hhmm(S.cached)}):'');bn.hidden=false}
  else if(S.err){bn.className='banner error';bn.textContent=t('bannerErr');bn.hidden=false}
  else if(!S.loaded){bn.className='banner info';bn.textContent=t('bannerLoad');bn.hidden=false}
  else if(DEMO){bn.className='banner info';bn.textContent=t('bannerDemo');bn.hidden=false}
  else bn.hidden=true;

  /* 送信の状態(1行) */
  var sb=$('sync');
  if(S.sending){sb.className='sync warn';sb.innerHTML=esc(t('sending',{a:S.sending.a,b:S.sending.b}))}
  else if(Q.length){sb.className='sync warn';sb.innerHTML='<span>'+esc(t('pending',{n:Q.length}))+'</span><button class="sm fuelbtn" id="btnSend">'+esc(t('sendNow'))+'</button>'}
  else if(S.loaded&&!DEMO&&S.online){sb.className='sync ok';sb.textContent=t('allSent')}
  else sb.className='sync';
  sb.hidden=!sb.className.match(/warn|ok/);
  var se=$('sendErr');
  if(S.sendErr){se.hidden=false;se.innerHTML=esc(S.sendErr)+(S.errKind==='server'?' <button class="sm light" id="btnDrop">'+esc(t('dropFirst'))+'</button>':'')}
  else se.hidden=true;

  var c=calc(),cap=S.cap||1;
  $('vStock').innerHTML=esc(fmtL(c.stock))+' <small>L</small>';
  $('vResv').innerHTML=esc(fmtL(c.resv))+' <small>L</small>';
  var av=$('vAvail');av.innerHTML=esc(fmtL(c.avail))+' <small>L</small>';av.className='big num'+(c.avail<0?' bad':'');
  $('vCap').textContent=fmtL(S.cap)+' L';$('vCapT').textContent=fmtL(S.cap)+' L';
  $('vPct').textContent=Math.round(c.stock/cap*100)+'%';
  var fp=Math.max(0,Math.min(100,c.stock/cap*100));
  $('tFuel').style.height=fp+'%';
  var rp=c.stock>0?Math.max(0,Math.min(100,Math.min(c.resv,c.stock)/c.stock*100)):0;
  $('tResv').style.height=rp+'%';
  $('vCover').textContent=c.avg>0?t('coverDays',{d:Math.max(0,Math.floor(c.stock/c.avg)),a:fmtL(c.avg)}):t('coverNone');
  /* 見通しの箱は常に出す: 足りないときは赤、足りているときは黄色 */
  var al=$('alerta'),at=$('alertTxt'),bad=true;
  if(c.short)at.textContent=t('alertShort',{date:fmtD(c.short.date),l:fmtL(c.short.l)});
  else if(c.stock<0)at.textContent=t('negStock');
  else if(c.stock>S.cap)at.textContent=t('over100');
  else{at.textContent=c.plans.length?t('allCovered'):t('noPlans');bad=false}
  al.className='alert '+(bad?'bad':'ok');

  $('btnCap').hidden=!S.admin||S.capEdit;$('capEdit').hidden=!S.capEdit;
  $('pForm').hidden=!S.admin;
  $('adminOff').hidden=S.admin;$('adminOn').hidden=!S.admin;
  if(document.activeElement!==$('fNome'))$('fNome').value=S.nome;
  if(document.activeElement!==$('fNomeIn')&&!$('fNomeIn').value)$('fNomeIn').value=S.nome;
  $('fNome').classList.toggle('need',S.admin&&!S.nome);
  $('wDest').hidden=(S.tipo==='compra');
  $('pForm').classList.remove('t-compra','t-uso','t-reserva');$('pForm').classList.add('t-'+S.tipo);
  document.querySelectorAll('#seg button').forEach(function(b){b.className=b.getAttribute('data-tipo')===S.tipo?'on':''});
  document.querySelectorAll('#filtro button').forEach(function(b){b.className=b.getAttribute('data-f')===S.filtro?'on':''});
  if(!$('fData').value)$('fData').value=today();
  $('pForm').classList.toggle('editing',!!S.editId);
  $('formTitle').textContent=S.editId?t('editTitle'):t('newRecord');
  $('btnSave').textContent=S.editId?t('update'):t('save');
  $('btnCancel').hidden=!S.editId;
  dateWarn();
  var vis=$('fCode').type==='text',eb=$('btnEye');eb.setAttribute('aria-pressed',vis?'true':'false');eb.title=t(vis?'hideCode':'showCode');eb.setAttribute('aria-label',eb.title);
  preview(c);

  var td=today(),pend=pendingIds(),h='';
  c.plans.forEach(function(p){
    var neg=p.bal<0,pd=pend[p.id],dd=String(p.data).split('-');
    var tag=(p.data<td?'<span class="tag late">'+esc(t('late'))+'</span>':(p.data===td?'<span class="tag">'+esc(t('today'))+'</span>':''))
      +(pd?'<span class="tag warn">'+esc(t('notSent'))+'</span>':'');
    h+='<li class="'+(pd?'pend':'')+(S.editId===p.id?' sel':'')+'">'
      +'<div><div class="d num">'+esc(dd.length===3?dd[2]+'/'+dd[1]:p.data)+'</div><div class="mut">'+esc(wday(p.data))+'</div></div>'
      +'<div><b class="num">'+esc(fmtL(p.litros))+' L</b> · '+esc(destName(p.destino))+tag
      +(p.nota||p.quem?'<div class="mut">'+esc([p.nota,p.quem].filter(Boolean).join(' · '))+'</div>':'')
      +(S.admin?'<div class="acts"><button class="sm go" data-act="used" data-id="'+esc(p.id)+'">'+esc(t('markUsed'))+'</button>'+editDel(p.id)+'</div>':'')
      +'</div>'
      +'<div class="after num'+(neg?' bad':'')+'">'+esc(neg?t('short'):t('remain'))+'<br>'+esc(fmtL(Math.abs(p.bal)))+' L</div></li>';
  });
  $('lResv').innerHTML=h||'<li class="empty">'+esc(t('noPlans'))+'</li>';

  var list=S.movs.filter(function(m){return m.tipo!=='reserva'&&(S.filtro==='todos'||m.tipo===S.filtro)}).sort(function(a,b){return a.data<b.data?1:a.data>b.data?-1:(b.criado||0)-(a.criado||0)}).slice(0,200);
  if(list.length){
    var L={d:t('date'),k:t('kind'),x:t('dest')+' · '+t('note'),l:t('liters'),q:t('nameLbl').replace(/\s*[(（].*$/,'')};
    h='<table class="hist stack"><thead><tr><th>'+esc(L.d)+'</th><th>'+esc(L.k)+'</th><th>'+esc(L.x)+'</th><th class="r">'+esc(L.l)+'</th><th>'+esc(L.q)+'</th>'+(S.admin?'<th></th>':'')+'</tr></thead><tbody>';
    list.forEach(function(m){
      var buy=m.tipo==='compra',pd=pend[m.id];
      var det=[buy?'':destName(m.destino),m.nota].filter(Boolean).join(' · ');
      h+='<tr class="'+(pd?'pend':'')+(S.editId===m.id?' sel':'')+'">'
        +'<td data-l="'+esc(L.d)+'" class="num">'+esc(fmtD(m.data))+'</td>'
        +'<td data-l="'+esc(L.k)+'">'+esc(buy?t('fBuy'):t('fUse'))+(pd?' <span class="tag warn">'+esc(t('notSent'))+'</span>':'')+'</td>'
        +'<td data-l="'+esc(L.x)+'">'+esc(det)+'</td>'
        +'<td data-l="'+esc(L.l)+'" class="r num '+(buy?'plus':'minus')+'">'+(buy?'+':'−')+esc(fmtL(m.litros))+' L</td>'
        +'<td data-l="'+esc(L.q)+'">'+esc(m.quem||'')+'</td>'
        +(S.admin?'<td><div class="acts">'+editDel(m.id)+'</div></td>':'')+'</tr>';
    });
    $('lHist').innerHTML=h+'</tbody></table>';
  }else $('lHist').innerHTML='<p class="hint">'+esc(t('noHist'))+'</p>';

  var ms=months();
  if(ms.length){
    h='<table class="mtab"><thead><tr><th>'+esc(t('month'))+'</th><th>'+esc(t('fBuy'))+'</th><th>'+esc(t('fUse'))+'</th></tr></thead><tbody>';
    ms.forEach(function(r){h+='<tr><td>'+esc(fmtM(r.m))+'</td><td class="plus num">+'+esc(fmtL(r.c))+'</td><td class="minus num">−'+esc(fmtL(r.u))+'</td></tr>'});
    $('lMes').innerHTML=h+'</tbody></table>';
  }else $('lMes').innerHTML='<p class="hint">'+esc(t('noHist'))+'</p>';
}
function editDel(id){return '<button class="sm" data-act="edit" data-id="'+esc(id)+'">'+esc(t('editBtn'))+'</button><button class="sm danger" data-act="del" data-id="'+esc(id)+'">'+esc(t('del'))+'</button>'}
function wday(s){var p=String(s).split('-');if(p.length!==3)return '';return new Date(+p[0],+p[1]-1,+p[2]).toLocaleDateString(LOC[lang],{weekday:'short'})}
function destName(d){return d==='Viatura'?t('destCar'):d==='Gerador'?t('destGen'):d==='Outro'?t('destOther'):(d||'')}

/* 入力中に結果を先に見せる */
function preview(c){
  var el=$('pv'),l=num($('fLitros').value);
  if(!(l>0)||S.editId){el.hidden=true;return}
  c=c||calc();
  if(S.tipo==='compra')el.innerHTML=esc(t('stock'))+' '+esc(fmtL(c.stock))+' → <b>'+esc(fmtL(c.stock+l))+' L</b>'+(c.stock+l>S.cap?' <span class="bad">'+esc(t('overCap'))+'</span>':'');
  else if(S.tipo==='uso')el.innerHTML=esc(t('stock'))+' '+esc(fmtL(c.stock))+' → <b class="'+(c.stock-l<0?'bad':'')+'">'+esc(fmtL(c.stock-l))+' L</b>';
  else el.innerHTML=esc(t('available'))+' '+esc(fmtL(c.avail))+' → <b class="'+(c.avail-l<0?'bad':'')+'">'+esc(fmtL(c.avail-l))+' L</b>';
  el.hidden=false;
}

/* 購入・使用の日付が今日より先なら、打ち間違いかもしれないので知らせる(止めはしない) */
function dateWarn(){var d=$('fData').value;$('dWarn').hidden=!(S.tipo!=='reserva'&&d&&d>today())}

/* 記録を CSV で保存(Excel で文字化けしないよう BOM を付ける。数式として読まれないよう先頭の = + - @ を無害にする) */
function csvCell(v,txt){v=String(v==null?'':v);if(txt&&/^[=+\-@]/.test(v))v="'"+v;return /[",\n\r;]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v}
function exportCsv(){
  var rows=[[t('date'),t('kind'),t('liters'),t('dest'),t('note'),t('nameLbl').replace(/\s*[(（].*$/,'')]];
  var tn={compra:t('fBuy'),uso:t('fUse'),reserva:t('plan')};
  S.movs.slice().sort(function(a,b){return a.data<b.data?-1:a.data>b.data?1:(a.criado||0)-(b.criado||0)}).forEach(function(m){
    rows.push([m.data,tn[m.tipo]||m.tipo,m.litros,destName(m.destino),m.nota,m.quem]);
  });
  var body=rows.map(function(r){return r.map(function(v,i){return csvCell(v,i!==2)}).join(',')}).join('\r\n');
  var a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\ufeff'+body],{type:'text/csv;charset=utf-8'}));
  a.download='combustivel_'+today()+'.csv';document.body.appendChild(a);a.click();
  setTimeout(function(){URL.revokeObjectURL(a.href);a.remove()},1000);
}

/* ---------- 動作 ---------- */
function load(){
  return api('list').then(function(r){
    if(r&&r.ok&&r.movs){S.base=r.movs;if(r.cap)S.cap=+r.cap;S.loaded=true;S.err=false;S.online=true;S.cached=Date.now();saveCache()}
    else S.err=true;
  }).catch(function(){S.online=false;if(!S.loaded)S.err=false}).then(function(){render();return flush()});
}
function checkAdmin(){
  if(!S.code){S.admin=false;return Promise.resolve()}
  return api('check',{token:S.code}).then(function(r){
    S.admin=!!(r&&r.ok);
    if(!S.admin){LS.removeItem('fuel_code');S.code='';if(Q.length){S.sendErr=t('errAuth',{time:hhmm()});S.errKind='auth'}}
  }).catch(function(){S.admin=!!S.code});
}
function msg(text,err){var b=$('banner');b.className='banner '+(err?'error':'info');b.textContent=text;b.hidden=false;if(!err)setTimeout(render,2200)}

/* 書き込みは必ず一度キューに入れてから送る。圏外ならキューに残り、電波が戻ると送られる */
function mut(a,p){
  if(S.nome&&a!=='del'&&a!=='cap')p.quem=S.nome;
  Q.push({a:a,p:p,t:Date.now()});saveQ();render();
  return flush();
}
var flushing=null;
function flush(){
  if(flushing)return flushing;
  if(!Q.length||!S.code)return Promise.resolve();
  var total=Q.length,done=0;
  S.sending={a:0,b:total};
  flushing=new Promise(function(resolve){
    function step(){
      if(!Q.length){S.sending=null;S.sendErr='';S.errKind='';flushing=null;render();return resolve()}
      var it=Q[0],p={};for(var k in it.p)p[k]=it.p[k];p.token=S.code;
      S.sending={a:done,b:total};render();
      var req=it.a==='cap'?api('cap',p):api(it.a,p);
      req.then(function(r){
        if(r&&r.ok){Q.shift();saveQ();done++;S.online=true;if(r.movs){S.base=r.movs;if(r.cap)S.cap=+r.cap;S.cached=Date.now();saveCache()}return step()}
        S.sending=null;flushing=null;
        if(r&&r.error==='auth'){S.sendErr=t('errAuth',{time:hhmm()});S.errKind='auth';S.admin=false;LS.removeItem('fuel_code');S.code=''}
        else{S.sendErr=t('errServer',{time:hhmm(),e:(r&&r.error)||'?'});S.errKind='server'}
        render();resolve();
      }).catch(function(){S.sending=null;flushing=null;S.online=false;S.sendErr='';S.errKind='';render();resolve()});
    }
    step();
  });
  return flushing;
}

function clearForm(){S.editId=null;$('fLitros').value='';$('fNota').value='';$('fData').value=today()}
function startEdit(id){
  var m=S.movs.filter(function(x){return x.id===id})[0];if(!m)return;
  S.editId=id;S.tipo=m.tipo;$('fData').value=m.data;$('fLitros').value=String(m.litros);$('fNota').value=m.nota||'';
  if(m.destino)$('fDest').value=m.destino;
  render();$('pForm').scrollIntoView({behavior:'smooth',block:'start'});
}

var armed={};
document.addEventListener('click',function(e){
  var b=e.target.closest('button');if(!b)return;
  if(b.id==='btnSend'){S.sendErr='';flush();return}
  if(b.id==='btnDrop'){Q.shift();saveQ();S.sendErr='';S.errKind='';render();flush();return}
  if(b.hasAttribute('data-tipo')&&b.parentNode.id==='seg'){S.tipo=b.getAttribute('data-tipo');render();return}
  if(b.hasAttribute('data-f')){S.filtro=b.getAttribute('data-f');render();return}
  if(b.hasAttribute('data-q')){var cur=num($('fLitros').value)||0;$('fLitros').value=String(cur+(+b.getAttribute('data-q')));preview();return}
  var act=b.getAttribute('data-act');
  if(act){
    var id=b.getAttribute('data-id');
    if(act==='del'){
      if(!armed[id]){armed[id]=1;b.textContent=t('confirm');setTimeout(function(){delete armed[id];if(b.isConnected)b.textContent=t('del')},4000);return}
      delete armed[id];if(S.editId===id)clearForm();mut('del',{id:id});
    }else if(act==='used'){mut('used',{id:id,nid:uid(),data:today()})}
    else if(act==='edit'){startEdit(id)}
  }
});
$('fLitros').addEventListener('input',function(){preview()});
var saving=false;
$('btnSave').onclick=function(){
  if(saving)return; /* 二度押しで同じ記録が2件にならないように */
  if(!S.nome){msg(t('needName'),true);$('fNome').focus();return} /* 誰の記録か分かるように、名前がないと保存しない */
  var l=num($('fLitros').value);
  if(!(l>0)){msg(t('needLiters'),true);$('fLitros').focus();return}
  var p={tipo:S.tipo,data:$('fData').value||today(),litros:Math.round(l*10)/10,nota:$('fNota').value.trim().slice(0,120),destino:S.tipo==='compra'?'':$('fDest').value};
  if(S.editId){p.id=S.editId;mut('edit',p)}else{p.id=uid();p.criado=Date.now();mut('add',p)}
  saving=true;$('btnSave').disabled=true;setTimeout(function(){saving=false;$('btnSave').disabled=false},900);
  clearForm();render();msg(S.online||DEMO?t('saved'):t('savedOffline'));
};
$('btnCancel').onclick=function(){clearForm();render()};
$('btnCap').onclick=function(){S.capEdit=true;$('fCap').value=String(S.cap);render();$('fCap').focus()};
$('btnCapNo').onclick=function(){S.capEdit=false;render()};
$('btnCapOk').onclick=function(){var v=num($('fCap').value);if(!(v>0))return;S.capEdit=false;S.cap=v;mut('cap',{litros:v})};
$('fNome').addEventListener('change',function(){var v=$('fNome').value.trim().slice(0,30);if(!v){msg(t('needName'),true);$('fNome').value=S.nome;return}S.nome=v;LS.setItem('fuel_nome',v);render()});
var checking=false;
function codeDone(){checking=false;var b=$('btnCode');b.disabled=false;b.textContent=t('activate');$('fCode').type='password'}
$('btnCode').onclick=function(){
  /* 管理者モードに入るには名前が必要(誰が記録したか残すため) */
  var nm=$('fNomeIn').value.trim().slice(0,30);
  if(!nm){msg(t('needName'),true);$('fNomeIn').classList.add('need');$('fNomeIn').focus();return}
  var code=$('fCode').value.trim();if(!code||checking)return;
  S.nome=nm;LS.setItem('fuel_nome',nm);
  checking=true;$('btnCode').disabled=true;$('btnCode').textContent=t('checking');
  api('check',{token:code}).then(function(r){codeDone();
    if(r&&r.ok){S.code=code;LS.setItem('fuel_code',code);S.admin=true;S.sendErr='';$('fCode').value='';render();flush()}
    else msg(t('badCode'),true);
  }).catch(function(){
    codeDone();
    /* 圏外では確かめられないので仮に通す。送信のときにサーバーが判定する(JatLog と同じ) */
    S.code=code;LS.setItem('fuel_code',code);S.admin=true;$('fCode').value='';render();msg(t('codeOffline'),true);
  });
};
$('btnEye').onclick=function(){var f=$('fCode');f.type=f.type==='password'?'text':'password';render();f.focus()};
$('btnCsv').onclick=exportCsv;
$('fData').addEventListener('input',dateWarn);$('fData').addEventListener('change',dateWarn);
/* Enter で実行(日本語入力の変換確定の Enter は除く) */
function onEnter(el,fn){el.addEventListener('keydown',function(e){if(e.key==='Enter'&&!e.isComposing&&e.keyCode!==229){e.preventDefault();fn()}})}
onEnter($('fCode'),function(){$('btnCode').click()});
onEnter($('fNomeIn'),function(){$('fCode').focus()});
$('fNomeIn').addEventListener('input',function(){this.classList.remove('need')});
onEnter($('fLitros'),function(){$('btnSave').click()});
onEnter($('fNota'),function(){$('btnSave').click()});
document.addEventListener('keydown',function(e){if(e.key==='Escape'&&S.editId){clearForm();render()}});
$('btnOut').onclick=function(){LS.removeItem('fuel_code');S.code='';S.admin=false;clearForm();render()};
$('btnReload').onclick=function(){
  var p=(navigator.serviceWorker&&navigator.serviceWorker.getRegistrations)?navigator.serviceWorker.getRegistrations().then(function(rs){return Promise.all(rs.map(function(r){return r.update().catch(function(){})}))}):Promise.resolve();
  p.then(function(){return window.caches?caches.keys().then(function(ks){return Promise.all(ks.map(function(k){return caches.delete(k)}))}):0}).then(function(){location.reload()});
};

render();
checkAdmin().then(load);
if('serviceWorker' in navigator&&location.protocol.indexOf('http')===0){navigator.serviceWorker.register('sw.js').catch(function(){})}
if(navigator.storage&&navigator.storage.persist){navigator.storage.persist().catch(function(){})}
document.addEventListener('visibilitychange',function(){if(!document.hidden)load()});
/* パソコンで開きっぱなしにしても、ほかの人の記録が5分ごとに反映されるように */
setInterval(function(){if(!document.hidden&&!flushing&&navigator.onLine!==false)load()},300000);
window.addEventListener('online',function(){S.online=true;load()});
window.addEventListener('offline',function(){S.online=false;render()});
})();
