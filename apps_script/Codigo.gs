/**
 * @OnlyCurrentDoc
 * ↑ 権限を「このスプレッドシートだけ」に絞る(Google の高度な保護プログラムでも承認しやすくするため)。消さないこと。
 *
 * Fuel Stock — Google Apps Script (バックエンド v1.7.1)
 * 保存先: このスクリプトを「拡張機能 > Apps Script」から開いたスプレッドシート
 *
 * スクリプト プロパティ(プロジェクトの設定 > スクリプト プロパティ。公開ファイルには絶対に書かない):
 *   - ACTIVATION_CODE : 記録担当(現場チーフ)のコード。記録の追加・修正・削除・予定の実績化に加え、タンク容量・使い道選択肢・クイック数量の設定も可能
 *   - MASTER_CODE     : 上位管理者(マスター)のコード。上記すべてに加え、ロック解除、監査ログ閲覧、コード変更、アーカイブが可能
 *                       ※ MASTER_CODE が未設定の間は、ACTIVATION_CODE でログインした画面から初回設定できる
 *   - FAIL_COUNT      : 連続コード誤入力の回数(自動管理)
 *   - LOCKED          : '1' のとき記録担当コードでのログインをロック(5回連続ミスで発動。MASTER_CODE でのロック解除が必要)
 *   - LOCK_UNTIL      : MASTER_CODE 未設定時のみ使う一時ロック解除時刻(ms)
 *
 * 通信方式(v1.7.0〜):
 *   - 読み取り(action=list)は認証不要(doGet / doPost 両対応)
 *   - 認証・書き込み系(check, add, edit, del, used, cfg, unlock, set_code, audit, archive)は doPost(JSON ボディ)で受ける
 *     (URL クエリにトークンを残さないため。Content-Type: text/plain;charset=utf-8 で CORS プリフライトなし)
 *
 * シート構成:
 *   - mov         : 現在運用中の記録(id, tipo, data, litros, nota, destino, criado, quem, comb, preco, medido, odometro, editado)
 *   - config      : 設定と繰越残高(chave, valor, explicação)
 *   - audit       : 改ざん・変更・削除・設定・ロックの監査履歴(追記専用。記録担当からは消せない)
 *   - mov_arquivo : アーカイブ(繰越整理)された古い記録の保管先(削除せずここに移す)
 */
var SH_MOV = 'mov', SH_CFG = 'config', SH_AUD = 'audit', SH_ARC = 'mov_arquivo';
var HEAD = ['id', 'tipo', 'data', 'litros', 'nota', 'destino', 'criado', 'quem', 'comb', 'preco', 'medido', 'odometro', 'editado'];
var HEAD_AUD = ['ts', 'data_hora', 'acao', 'papel', 'quem', 'id_alvo', 'comb', 'antes', 'depois'];
var TIPOS = ['compra', 'uso', 'reserva', 'ajuste'];
var COMBS = ['gasoleo', 'gasolina']; // 空欄(古い記録)は gasoleo として読む
var MAX_FAILS = 5;
var TZ = 'Africa/Maputo';

function sheet_(name, header) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(name);
  if (!sh) { sh = ss.insertSheet(name); sh.appendRow(header); sh.setFrozenRows(1); }
  var last = sh.getLastColumn();
  if (last < header.length) sh.getRange(1, last + 1, 1, header.length - last).setValues([header.slice(last)]);
  return sh;
}
function movSheet_() { return sheet_(SH_MOV, HEAD); }
function audSheet_() { return sheet_(SH_AUD, HEAD_AUD); }
function arcSheet_() { return sheet_(SH_ARC, HEAD); }

/* 設定シート(config)。人が読んで手で直せる形を維持する:
     chave                | valor   | explicação
     capacidade_gasoleo   | 600     | タンクの容量 (L)。0 = 未設定
     capacidade_gasolina  | 200
     saldo_gasoleo        | 0       | アーカイブ済みの繰越残高 (L)。0 のときは省略可
     saldo_gasolina       | 0
     rapido               | 20      | 入力画面の「+20」などのボタン(行ごとに1つ)
     destino              | Viatura | 使い道の選択肢(行ごとに1つ)。「その他」で書かれたものも自動でここに足される */
var DEF_DEST = ['Viatura', 'Gerador'], DEF_RAP = [20, 50, 100, 200];
var EXPL = {
  capacidade_gasoleo: 'Capacidade do tanque de gasóleo (L). 0 = não definida',
  capacidade_gasolina: 'Capacidade do tanque de gasolina (L). 0 = não definida',
  saldo_gasoleo: 'Saldo inicial / arquivado de gasóleo (L)',
  saldo_gasolina: 'Saldo inicial / arquivado de gasolina (L)',
  rapido: 'Botão de quantidade rápida no formulário (L), um por linha',
  destino: 'Opção de destino (um por linha). Os escritos em «Outro» são acrescentados aqui'
};

function cfgSheet_() {
  var sh = sheet_(SH_CFG, ['chave', 'valor', 'explicação']);
  if (sh.getLastRow() < 2) {
    writeCfg_({ dest: DEF_DEST.slice(), cap: { gasoleo: 1000, gasolina: 0 }, saldo: { gasoleo: 0, gasolina: 0 }, rapido: DEF_RAP.slice() }, sh);
  }
  return sh;
}
function readCfg_(sh) {
  sh = sh || cfgSheet_();
  var v = sh.getDataRange().getValues();
  var cfg = { dest: [], cap: { gasoleo: 0, gasolina: 0 }, saldo: { gasoleo: 0, gasolina: 0 }, rapido: [] };
  var old = null, hasG = false, hasD = false, hasR = false;
  for (var i = 1; i < v.length; i++) {
    var k = String(v[i][0] || '').trim(), x = v[i][1];
    if (k === 'destino') { hasD = true; var d = String(x || '').trim(); if (d && !hasDest_(cfg.dest, d)) cfg.dest.push(d); }
    else if (k === 'rapido') { hasR = true; var r = round1_(x); if (r > 0 && cfg.rapido.indexOf(r) < 0) cfg.rapido.push(r); }
    else if (k === 'capacidade_gasoleo') { hasG = true; cfg.cap.gasoleo = Math.max(0, Number(x) || 0); }
    else if (k === 'capacidade_gasolina') cfg.cap.gasolina = Math.max(0, Number(x) || 0);
    else if (k === 'saldo_gasoleo') cfg.saldo.gasoleo = round1_(Number(x) || 0);
    else if (k === 'saldo_gasolina') cfg.saldo.gasolina = round1_(Number(x) || 0);
    else if (k === 'capacidade') old = Number(x) || 0; // v1.5 以前の互換
  }
  if (!hasG && old) cfg.cap.gasoleo = old;
  if (!hasD) cfg.dest = DEF_DEST.slice();
  if (!hasR || !cfg.rapido.length) cfg.rapido = DEF_RAP.slice();
  return cfg;
}
function writeCfg_(cfg, sh) {
  sh = sh || cfgSheet_();
  cfg.saldo = cfg.saldo || { gasoleo: 0, gasolina: 0 };
  var rows = [
    ['capacidade_gasoleo', cfg.cap.gasoleo || 0, EXPL.capacidade_gasoleo],
    ['capacidade_gasolina', cfg.cap.gasolina || 0, EXPL.capacidade_gasolina]
  ];
  if (cfg.saldo.gasoleo) rows.push(['saldo_gasoleo', round1_(cfg.saldo.gasoleo), EXPL.saldo_gasoleo]);
  if (cfg.saldo.gasolina) rows.push(['saldo_gasolina', round1_(cfg.saldo.gasolina), EXPL.saldo_gasolina]);
  cfg.rapido.forEach(function (r, i) { rows.push(['rapido', r, i ? '' : EXPL.rapido]); });
  cfg.dest.forEach(function (d, i) { rows.push(['destino', txt_(d, 40), i ? '' : EXPL.destino]); });
  sh.getRange(1, 1, 1, 3).setValues([['chave', 'valor', 'explicação']]);
  var last = sh.getLastRow();
  if (last > 1) sh.getRange(2, 1, last - 1, Math.max(3, sh.getLastColumn())).clearContent();
  sh.getRange(2, 1, rows.length, 3).setValues(rows);
  sh.getRange(2, 2, rows.length, 1).setHorizontalAlignment('left');
}

// 使い道の重複は、大文字・小文字とアクセント記号を区別せずに判定する
function fold_(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim(); }
function key_(s) { return fold_(s).toLowerCase().replace(/\s+/g, ' '); }
function hasDest_(list, d) { var k = key_(d); return list.some(function (x) { return key_(x) === k; }); }
function learnDest_(d) {
  d = String(d || '').trim();
  if (!d || d === 'Outro') return;
  var sh = cfgSheet_(), cfg = readCfg_(sh);
  if (hasDest_(cfg.dest, d)) return;
  sh.appendRow(['destino', txt_(d, 40), '']);
}

/* ---------- 日付・数値・文字整形 ---------- */
function today_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'); }
function nowStr_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss'); }
function fmtDate_(v) {
  if (Object.prototype.toString.call(v) === '[object Date]') return Utilities.formatDate(v, TZ, 'yyyy-MM-dd');
  return String(v || '').replace(/^'/, '').slice(0, 10);
}
function cleanDate_(s) { s = String(s || '').replace(/^'/, '').slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : today_(); }
function cleanId_(s) { s = String(s || ''); return /^[A-Za-z0-9_-]{4,40}$/.test(s) ? s : ''; }
function txt_(s, n) { return String(s == null ? '' : s).replace(/^[=+\-@]/, "'$&").slice(0, n); }
function round1_(x) { return Math.round(Number(x) * 10) / 10; }
function comb_(s) { return COMBS.indexOf(s) >= 0 ? s : 'gasoleo'; }
function preco_(s) { var n = Math.round(Number(s) * 100) / 100; return n > 0 ? n : ''; }
function newId_() { return Utilities.getUuid().slice(0, 8); }

/* ---------- 2階層認証 & 5回失敗ロック ---------- */
function props_() { return PropertiesService.getScriptProperties(); }
function hasMaster_(pr) { pr = pr || props_(); return !!fold_(pr.getProperty('MASTER_CODE')); }
function isLocked_(pr) {
  pr = pr || props_();
  if (pr.getProperty('LOCKED') === '1') return true;
  var until = Number(pr.getProperty('LOCK_UNTIL')) || 0;
  if (until > Date.now()) return true;
  if (until > 0) { pr.deleteProperty('LOCK_UNTIL'); pr.setProperty('FAIL_COUNT', '0'); }
  return false;
}
function authState_(pr) {
  pr = pr || props_();
  return { hasMaster: hasMaster_(pr), locked: isLocked_(pr) };
}
function auth_(token) {
  var pr = props_();
  var tk = fold_(token);
  if (!tk) return { ok: false, error: 'auth', auth: authState_(pr) };
  var mCode = fold_(pr.getProperty('MASTER_CODE'));
  var aCode = fold_(pr.getProperty('ACTIVATION_CODE'));

  // 1. 上位管理者(MASTER_CODE)はロック中でも常に通る
  if (mCode && tk === mCode) {
    return { ok: true, role: 'master', hasMaster: true, needsMaster: false, locked: isLocked_(pr) };
  }
  // 2. ロック中は記録担当コードでも拒否(上位管理者の解除が必要)
  if (isLocked_(pr)) {
    return { ok: false, error: 'locked', locked: true, auth: authState_(pr) };
  }
  // 3. 記録担当コード(ACTIVATION_CODE)。MASTER_CODE 未設定の間だけは初回設定のため master 相当として扱う
  if (aCode && tk === aCode) {
    if ((Number(pr.getProperty('FAIL_COUNT')) || 0) > 0) pr.setProperty('FAIL_COUNT', '0');
    var hm = !!mCode;
    return { ok: true, role: hm ? 'chief' : 'master', hasMaster: hm, needsMaster: !hm, locked: false };
  }
  // 4. 不一致: 失敗回数を加算し、5回に達したらロックして監査ログに残す
  var fails = (Number(pr.getProperty('FAIL_COUNT')) || 0) + 1;
  pr.setProperty('FAIL_COUNT', String(fails));
  var lockedNow = false;
  if (fails >= MAX_FAILS) {
    lockedNow = true;
    if (mCode) pr.setProperty('LOCKED', '1');
    else pr.setProperty('LOCK_UNTIL', String(Date.now() + 15 * 60 * 1000)); // MASTER_CODE 未設定時の締め出し防止(15分保護)
    logAudit_('lock', '—', '', '', '', '', '5 tentativas falhadas (' + nowStr_() + ')');
  }
  return {
    ok: false,
    error: lockedNow ? 'locked' : 'auth',
    locked: lockedNow,
    left: Math.max(0, MAX_FAILS - fails),
    auth: authState_(pr)
  };
}

/* ---------- 監査ログ(追記専用) ---------- */
function fmtMovSummary_(m) {
  if (!m) return '';
  var parts = ['[' + m.tipo + ']', m.data, (m.litros >= 0 && m.tipo === 'ajuste' ? '+' : '') + m.litros + ' L'];
  if (m.tipo === 'ajuste' && m.medido !== '' && m.medido != null) parts.push('medido:' + m.medido + ' L');
  if (m.tipo === 'compra' && m.preco > 0) parts.push(m.preco + ' MT/L');
  if (m.destino) parts.push('dest:' + m.destino);
  if (m.odometro) parts.push('odo:' + m.odometro);
  if (m.nota) parts.push('nota:' + m.nota);
  if (m.quem) parts.push('por:' + m.quem);
  return parts.join(' | ');
}
function logAudit_(acao, papel, quem, idAlvo, comb, antes, depois) {
  try {
    audSheet_().appendRow([
      Date.now(),
      "'" + nowStr_(),
      String(acao || ''),
      String(papel || ''),
      txt_(quem || '', 30),
      txt_(idAlvo || '', 40),
      String(comb || ''),
      txt_(antes || '', 300),
      txt_(depois || '', 300)
    ]);
  } catch (e) {}
}
function readAudit_(limit) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SH_AUD);
  if (!sh || sh.getLastRow() < 2) return [];
  var last = sh.getLastRow(), n = Math.min(limit || 200, last - 1);
  var start = last - n + 1;
  var v = sh.getRange(start, 1, n, HEAD_AUD.length).getValues(), out = [];
  for (var i = v.length - 1; i >= 0; i--) {
    out.push({
      ts: Number(v[i][0]) || 0,
      dh: String(v[i][1] || '').replace(/^'/, ''),
      acao: String(v[i][2] || ''),
      papel: String(v[i][3] || ''),
      quem: String(v[i][4] || ''),
      id: String(v[i][5] || ''),
      comb: String(v[i][6] || ''),
      antes: String(v[i][7] || ''),
      depois: String(v[i][8] || '')
    });
  }
  return out;
}

/* ---------- 記録データの読み書き ---------- */
function rowToMov_(r) {
  var med = (r[10] === '' || r[10] == null) ? null : Number(r[10]);
  if (med !== null && isNaN(med)) med = null;
  return {
    id: String(r[0]),
    tipo: String(r[1] || ''),
    data: fmtDate_(r[2]),
    litros: Number(r[3]) || 0,
    nota: String(r[4] || ''),
    destino: String(r[5] || ''),
    criado: Number(r[6]) || 0,
    quem: String(r[7] || ''),
    comb: comb_(r[8]),
    preco: Number(r[9]) || 0,
    medido: med,
    odometro: String(r[11] || ''),
    editado: String(r[12] || '')
  };
}
function readAll_() {
  var v = movSheet_().getDataRange().getValues(), movs = [];
  for (var i = 1; i < v.length; i++) {
    if (!v[i][0]) continue;
    movs.push(rowToMov_(v[i]));
  }
  var cfg = readCfg_();
  return { ok: true, movs: movs, cfg: cfg, cap: cfg.cap.gasoleo || 1000, auth: authState_() };
}
// 指定した日付・作成時刻の直前時点での帳簿残高を出す(過去の棚卸し記録をあとから修正しても、それ以降の入出庫を巻き込まないため)
function bookBefore_(comb, data, criado, excludeId) {
  var cfg = readCfg_(), s = (cfg.saldo && Number(cfg.saldo[comb])) || 0;
  var v = movSheet_().getDataRange().getValues();
  var crLim = Number(criado) || Infinity;
  for (var i = 1; i < v.length; i++) {
    var rid = String(v[i][0] || '');
    if (!rid || (excludeId && rid === String(excludeId))) continue;
    if (comb_(v[i][8]) !== comb) continue;
    var tp = v[i][1];
    if (tp !== 'compra' && tp !== 'uso' && tp !== 'ajuste') continue;
    var dt = fmtDate_(v[i][2]), cr = Number(v[i][6]) || 0;
    if (dt < data || (dt === data && cr <= crLim)) {
      var l = Number(v[i][3]) || 0;
      if (tp === 'compra') s += l;
      else if (tp === 'uso') s -= l;
      else if (tp === 'ajuste') s += l;
    }
  }
  return round1_(s);
}
function findRow_(id) {
  var sh = movSheet_(), lr = sh.getLastRow();
  if (lr < 2) return 0;
  var v = sh.getRange(1, 1, lr, 1).getValues();
  for (var i = 1; i < v.length; i++) if (String(v[i][0]) === String(id)) return i + 1;
  return 0;
}

/* ---------- リクエスト処理本体 ---------- */
function handle_(p, isPost) {
  p = p || {};
  var action = String(p.action || 'list');
  if (action === 'list') return readAll_();

  // トークンを伴う操作は POST のみ受け付ける(URL クエリへのコード露出と GET 経由の総当たりを防止)
  if (!isPost) return { ok: false, error: 'post_only' };

  var au = auth_(p.token);
  if (action === 'check') {
    return au.ok
      ? { ok: true, role: au.role, hasMaster: au.hasMaster, needsMaster: au.needsMaster, locked: au.locked, auth: authState_() }
      : au;
  }
  if (!au.ok) return au;

  var actor = txt_(p.quem, 30);

  if (action === 'add' || action === 'edit') {
    var tipo = String(p.tipo || ''), comb = comb_(p.comb);
    if (TIPOS.indexOf(tipo) < 0) return { ok: false, error: 'bad' };

    var id = cleanId_(p.id), row = id ? findRow_(id) : 0;
    var medido = '', litros = round1_(p.litros);

    var data = cleanDate_(p.data);
    var refCriado = Number(p.criado) || Date.now();
    if (action === 'edit' && row) {
      refCriado = Number(movSheet_().getRange(row, 7).getValue()) || refCriado;
    }

    if (tipo === 'ajuste') {
      var mVal = round1_(p.medido);
      if (isNaN(mVal) || mVal < 0 || mVal >= 1e7) return { ok: false, error: 'bad' };
      medido = mVal;
      // その棚卸し時点までの帳簿残高との差分を算出(過去の棚卸しを修正しても後続の使用分が消えない)
      var baseStock = bookBefore_(comb, data, refCriado, action === 'edit' ? id : '');
      litros = round1_(mVal - baseStock);
    } else {
      if (!(litros > 0) || litros >= 1e7) return { ok: false, error: 'bad' };
    }
    var nota = txt_(p.nota, 120);
    var destino = (tipo === 'uso' || tipo === 'reserva') ? txt_(String(p.destino || '').trim(), 40) : '';
    var preco = tipo === 'compra' ? preco_(p.preco) : '';
    var odo = (tipo === 'uso' || tipo === 'reserva') ? txt_(String(p.odometro || '').trim(), 24) : '';

    if (action === 'add') {
      if (!row) {
        var finalId = id || newId_();
        var newRow = [finalId, tipo, "'" + data, litros, nota, destino, Number(p.criado) || Date.now(), actor, comb, preco, medido, odo, ''];
        movSheet_().appendRow(newRow);
        logAudit_(tipo === 'ajuste' ? 'ajuste' : 'add', au.role, actor, finalId, comb, '', fmtMovSummary_(rowToMov_(newRow)));
      }
    } else {
      if (!row) return { ok: false, error: 'not_found' };
      var sh = movSheet_();
      var oldVals = sh.getRange(row, 1, 1, HEAD.length).getValues()[0];
      var beforeObj = rowToMov_(oldVals);
      // 元の作成日時(criado)と元の記録者(quem)は保持し、修正日時と修正者を editado に残す
      var origQuem = String(oldVals[7] || '') || actor;
      var editStamp = nowStr_().slice(0, 16) + (actor ? ' · ' + actor : '');
      var updatedRow = [beforeObj.id, tipo, "'" + data, litros, nota, destino, Number(oldVals[6]) || Date.now(), origQuem, comb, preco, medido, odo, txt_(editStamp, 60)];
      sh.getRange(row, 1, 1, HEAD.length).setValues([updatedRow]);
      logAudit_('edit', au.role, actor || origQuem, beforeObj.id, comb, fmtMovSummary_(beforeObj), fmtMovSummary_(rowToMov_(updatedRow)));
    }
    if ((tipo === 'uso' || tipo === 'reserva') && p.novo && destino) learnDest_(destino);
    var res = readAll_(); res.role = au.role; return res;
  }

  if (action === 'del') {
    var r = findRow_(p.id);
    if (r) {
      var shD = movSheet_();
      var delVals = shD.getRange(r, 1, 1, HEAD.length).getValues()[0];
      var delObj = rowToMov_(delVals);
      shD.deleteRow(r);
      logAudit_('del', au.role, actor || delObj.quem, delObj.id, delObj.comb, fmtMovSummary_(delObj), '(eliminado)');
    }
    var resD = readAll_(); resD.role = au.role; return resD;
  }

  if (action === 'used') {
    var rw = findRow_(p.id);
    if (rw) {
      var shU = movSheet_();
      var x = shU.getRange(rw, 1, 1, HEAD.length).getValues()[0];
      var oldRes = rowToMov_(x);
      if (oldRes.tipo === 'reserva') {
        shU.deleteRow(rw);
        var nid = cleanId_(p.nid) || newId_();
        if (!findRow_(nid)) {
          var uLit = p.litros != null && round1_(p.litros) > 0 ? round1_(p.litros) : oldRes.litros;
          var uDest = p.destino != null ? txt_(String(p.destino).trim(), 40) : oldRes.destino;
          var uNota = p.nota != null ? txt_(p.nota, 120) : oldRes.nota;
          if (uNota.indexOf('(reserva)') < 0) uNota = txt_((uNota ? uNota + ' (reserva)' : '(reserva)'), 120);
          var uOdo = p.odometro != null ? txt_(String(p.odometro).trim(), 24) : oldRes.odometro;
          var uComb = p.comb ? comb_(p.comb) : oldRes.comb;
          var uQuem = actor || oldRes.quem;
          var uRow = [nid, 'uso', "'" + cleanDate_(p.data), uLit, uNota, uDest, Date.now(), uQuem, uComb, '', '', uOdo, ''];
          shU.appendRow(uRow);
          if (p.novo && uDest) learnDest_(uDest);
          logAudit_('used', au.role, uQuem, nid, uComb, fmtMovSummary_(oldRes), fmtMovSummary_(rowToMov_(uRow)));
        }
      }
    }
    var resU = readAll_(); resU.role = au.role; return resU;
  }

  // タンク容量・使い道選択肢・クイック数量ボタンの設定は記録担当(chief)・上位管理者(master)の両方が変更可(変更履歴は audit に残す)
  if (action === 'cap') { // 旧版互換
    var cs = cfgSheet_(), cc = readCfg_(cs), vCap = Number(p.litros);
    if (vCap >= 0) { cc.cap.gasoleo = vCap; writeCfg_(cc, cs); logAudit_('cfg', au.role, actor, 'cap:gasoleo', 'gasoleo', '', String(vCap)); }
    var resCap = readAll_(); resCap.role = au.role; return resCap;
  }

  if (action === 'cfg') {
    var sh2 = cfgSheet_(), cf = readCfg_(sh2), k = p.k, val = String(p.v == null ? '' : p.v).trim(), okc = true, bef = '', aft = '';
    if (k === 'dest+') {
      if (val && val !== 'Outro' && !hasDest_(cf.dest, val)) { cf.dest.push(val.slice(0, 40)); aft = '+ ' + val; }
    } else if (k === 'dest-') {
      bef = '- ' + val; cf.dest = cf.dest.filter(function (x) { return key_(x) !== key_(val); });
    } else if (k === 'cap') {
      var n = round1_(val);
      if (COMBS.indexOf(p.comb) >= 0 && n >= 0 && n < 1e7) { bef = String(cf.cap[p.comb]); cf.cap[p.comb] = n; aft = String(n); }
      else okc = false;
    } else if (k === 'rapido') {
      var rs = [];
      val.split(/[,;\s]+/).forEach(function (x) { var r = round1_(x); if (r > 0 && r < 1e6 && rs.indexOf(r) < 0) rs.push(r); });
      if (rs.length) { bef = cf.rapido.join(','); cf.rapido = rs.slice(0, 8); aft = cf.rapido.join(','); } else okc = false;
    } else okc = false;
    if (okc) {
      writeCfg_(cf, sh2);
      logAudit_('cfg', au.role, actor, String(k) + (p.comb ? ':' + p.comb : ''), p.comb || '', bef, aft);
      var resC = readAll_(); resC.role = au.role; return resC;
    }
    return { ok: false, error: 'bad' };
  }

  // ---------- ここから下は上位管理者(master)専用(ロック解除・コード管理・監査ログ・アーカイブ) ----------
  if (au.role !== 'master') return { ok: false, error: 'forbidden' };

  if (action === 'unlock') {
    var prU = props_();
    prU.setProperty('LOCKED', '0');
    prU.setProperty('FAIL_COUNT', '0');
    prU.deleteProperty('LOCK_UNTIL');
    logAudit_('unlock', 'master', actor, '', '', 'locked', 'unlocked');
    return { ok: true, auth: authState_(prU) };
  }

  if (action === 'set_code') {
    var prC = props_(), kind = String(p.kind || ''), nc = String(p.newCode || '').trim();
    if (fold_(nc).length < 4 || nc.length > 64) return { ok: false, error: 'short_code' };
    if (kind === 'master') {
      var curAct = fold_(prC.getProperty('ACTIVATION_CODE'));
      if (curAct && fold_(nc) === curAct) return { ok: false, error: 'same_code' };
      prC.setProperty('MASTER_CODE', nc);
      logAudit_('code', 'master', actor, 'MASTER_CODE', '', '', 'MASTER_CODE definido/alterado');
      return { ok: true, role: 'master', hasMaster: true, needsMaster: false, auth: authState_(prC) };
    }
    if (kind === 'chief') {
      var curMas = fold_(prC.getProperty('MASTER_CODE'));
      if (curMas && fold_(nc) === curMas) return { ok: false, error: 'same_code' };
      prC.setProperty('ACTIVATION_CODE', nc);
      prC.setProperty('LOCKED', '0');
      prC.setProperty('FAIL_COUNT', '0');
      prC.deleteProperty('LOCK_UNTIL');
      logAudit_('code', 'master', actor, 'ACTIVATION_CODE', '', '', 'ACTIVATION_CODE alterado e desbloqueado');
      return { ok: true, auth: authState_(prC) };
    }
    return { ok: false, error: 'bad' };
  }

  if (action === 'audit') {
    return { ok: true, logs: readAudit_(Number(p.limit) || 200), auth: authState_() };
  }

  if (action === 'archive') {
    var cutoff = cleanDate_(p.before);
    var shM = movSheet_(), allV = shM.getDataRange().getValues();
    if (allV.length < 2) return { ok: true, archived: 0, movs: [], cfg: readCfg_(), auth: authState_() };
    var keep = [HEAD], arc = [], delta = { gasoleo: 0, gasolina: 0 };
    for (var i = 1; i < allV.length; i++) {
      if (!allV[i][0]) continue;
      var rowPad = allV[i].slice(0, HEAD.length);
      while (rowPad.length < HEAD.length) rowPad.push('');
      var tp = String(rowPad[1] || ''), dt = fmtDate_(rowPad[2]);
      // 使用予定(reserva)は未来・未処理なのでアーカイブしない
      if (tp !== 'reserva' && dt < cutoff) {
        arc.push(rowPad);
        var cb = comb_(rowPad[8]), lt = Number(rowPad[3]) || 0;
        if (tp === 'compra') delta[cb] += lt;
        else if (tp === 'uso') delta[cb] -= lt;
        else if (tp === 'ajuste') delta[cb] += lt;
      } else {
        rowPad[2] = "'" + dt;
        keep.push(rowPad);
      }
    }
    if (arc.length) {
      var shA = arcSheet_();
      var startA = shA.getLastRow() + 1;
      for (var j = 0; j < arc.length; j++) arc[j][2] = "'" + fmtDate_(arc[j][2]);
      shA.getRange(startA, 1, arc.length, HEAD.length).setValues(arc);

      var shCf = cfgSheet_(), cfA = readCfg_(shCf);
      var beforeS = 'gasoleo:' + cfA.saldo.gasoleo + ', gasolina:' + cfA.saldo.gasolina;
      cfA.saldo.gasoleo = round1_((cfA.saldo.gasoleo || 0) + delta.gasoleo);
      cfA.saldo.gasolina = round1_((cfA.saldo.gasolina || 0) + delta.gasolina);
      writeCfg_(cfA, shCf);

      shM.clearContents();
      shM.getRange(1, 1, keep.length, HEAD.length).setValues(keep);
      logAudit_('archive', 'master', actor, '< ' + cutoff, '', beforeS,
        'arquivados:' + arc.length + ' | gasoleo:' + cfA.saldo.gasoleo + ', gasolina:' + cfA.saldo.gasolina);
    }
    var resA = readAll_(); resA.archived = arc.length; resA.role = au.role; return resA;
  }

  return { ok: false, error: 'unknown' };
}

function respond_(out) {
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  var p = (e && e.parameter) || {}, out;
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    out = handle_(p, false);
  } catch (err) {
    out = { ok: false, error: String(err) };
  } finally {
    try { lock.releaseLock(); } catch (e2) {}
  }
  return respond_(out);
}

function doPost(e) {
  var p = {}, out;
  try {
    if (e && e.postData && e.postData.contents) p = JSON.parse(e.postData.contents);
  } catch (parseErr) {
    return respond_({ ok: false, error: 'bad_json' });
  }
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    out = handle_(p, true);
  } catch (err) {
    out = { ok: false, error: String(err) };
  } finally {
    try { lock.releaseLock(); } catch (e2) {}
  }
  return respond_(out);
}
