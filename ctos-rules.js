/* Reads the text of a CTOS / MyCTOS PDF with fixed rules. No AI, nothing leaves the device.
   Ported from ys-client-manager/src/ctos.js (localFacts / localFacilities).
   Expects text where table cells on one line are separated by " | " (see readPdf in index.html). */
(function () {
  const toNum = (v) => {
    if (v === null || v === undefined || v === '') return null;
    const s = String(v).replace(/[, ]|RM/gi, '');
    return /^\d+(\.\d+)?$/.test(s) ? Number(s) : null;
  };
  const BAD_STATUS = /default|recovery|legal|written|bad|blacklist/i;
  const AMOUNT = /\b\d{1,3}(?:,\d{3})*\.\d{2}\b/g;
  const CARD = /^(CRDTCARD|CHRGCARD)$/i;
  const FAC_NAME = {
    HSLNFNCE: 'Housing loan', PCPASCAR: 'Car hire purchase', PCOMVEHI: 'Vehicle hire purchase',
    PELNFNCE: 'Personal loan', OTLNFNCE: 'Other loan', OVRDRAFT: 'Overdraft', RVOLVCRD: 'Revolving credit',
    TRMLOAN: 'Term loan', CRDTCARD: 'Credit card', CHRGCARD: 'Charge card',
  };
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthBack = (from, i) => {
    if (!from || !/^\d{4}-\d{2}$/.test(from)) return null;
    let [y, m] = from.split('-').map(Number);
    m -= i;
    while (m < 1) { m += 12; y--; }
    return MON[m - 1] + ' ' + y;
  };

  // CCRIS facility list ("Outstanding Credit" part of CCRIS DETAILS)
  //   1 | 11-11-2014 | Own | [Bank] | 4,000.00 (limit) | [collateral]
  //   O | CRDTCARD | 3,763.00 (balance) | 30-06-2025 | 0.00 (instalment) | MTH | 00 | 0 0 0 ... (arrears, newest first)
  function facilities(t) {
    const details = t.match(/CCRIS DETAILS([\s\S]*?)(?:REMARK LEGEND|CCRIS DERIVATIVES|$)/i);
    if (!details) return [];
    let sec = details[1];
    const out = sec.match(/Outstanding Credit[^\n]*\n([\s\S]*?)(?:\n(?:Special Attention Account|Credit Application Permohonan)|$)/i);
    if (out) sec = out[1];
    const lines = sec.split('\n').map((l) => l.trim()).filter(Boolean);
    const isHead = (l) => /^\d{1,2}\s*\|\s*\d{2}-\d{2}-\d{4}/.test(l);
    const isDetail = (l) => /^[A-Z]\s*\|\s*[A-Z]{6,10}\b/.test(l);
    const isLoose = (l) => !l.includes('|') && !/\d/.test(l) && !/^(total|outstanding|balance)/i.test(l);
    const blocks = [];
    let pre = [];
    let cur = null;
    for (const l of lines) {
      if (isHead(l)) { cur = { head: l, name: [...pre], detail: null }; blocks.push(cur); pre = []; }
      else if (isDetail(l) && cur && !cur.detail) cur.detail = l;
      else if (isLoose(l)) { if (cur && !cur.detail) cur.name.push(l); else pre.push(l); }
      else if (/^total/i.test(l)) break;
    }
    return blocks.map((b) => {
      const head = b.head.split('|').map((c) => c.trim());
      const det = (b.detail || '').split('|').map((c) => c.trim());
      const ci = head.findIndex((c) => /^(own|joint|sole|guarantor|partner(ship)?|director)$/i.test(c));
      const nameCells = head.slice(ci >= 0 ? ci + 1 : 2).filter((c) => !/\d/.test(c));
      const lender = [...b.name.slice(0, 1), ...nameCells, ...b.name.slice(1)].join(' ').replace(/\s+/g, ' ').trim() || null;
      const limit = toNum((b.head.match(AMOUNT) || []).pop());
      const amts = (b.detail || '').match(AMOUNT) || [];
      const upd = (b.detail || '').match(/\b(\d{2})-(\d{2})-(\d{4})\b/) || [];
      const inst = toNum(amts[1]);
      const last = det[det.length - 1] || '';
      const conduct = det.length > 2 && /^(?:\d|-)(?:\s+(?:\d|-)){3,11}$/.test(last)
        ? last.split(/\s+/).map((x) => (x === '-' ? 0 : Number(x))) : [];
      return {
        lender, code: (det[1] || '').toUpperCase(), capacity: ci >= 0 ? head[ci] : null,
        outstanding: toNum(amts[0]), limit, instalment: inst > 0 ? inst : null,
        conduct, from: upd[3] ? upd[3] + '-' + upd[2] : null,
      };
    }).filter((f) => f.outstanding !== null || f.limit !== null);
  }

  function tradeRefs(t) {
    const lines = t.split('\n');
    const refs = [];
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^(\d+)\.\s*\|\s*(.*?)\s*\|?\s*(PERSONAL|BUSINESS|NON[- ]PERSONAL|[A-Z ]{4,20})\s*\|\s*(\d{4}-\d{2}-\d{2})\s*\|\s*([\d,]+\.\d{2})\s*$/);
      if (!m) continue;
      const before = lines[i - 1] && !/\|/.test(lines[i - 1]) && !/^\d+\./.test(lines[i - 1]) ? lines[i - 1].trim() : '';
      const after = lines[i + 1] && !/\|/.test(lines[i + 1]) && !/^\d+\./.test(lines[i + 1]) && lines[i + 1].length < 40 ? lines[i + 1].trim() : '';
      refs.push({ who: [before, after].filter(Boolean).join(' ') || 'A creditor', amount: toNum(m[5]) });
    }
    return refs;
  }

  window.ctosRules = function (text, opt) {
    opt = opt || {};
    const maxUtil = opt.util || 80, maxApps = opt.apps == null ? 3 : opt.apps;
    const t = String(text || '');
    const yn = (re) => { const m = t.match(re); return m ? /^(Y|YES)$/i.test(m[1]) : null; };
    const num = (re) => { const m = t.match(re); return m ? Number(m[1]) : null; };
    const rm = (n) => 'RM' + Math.round(n).toLocaleString('en-MY');

    const nameM = t.match(/@ the request of ([A-Z][A-Z@'./\- ]{2,80}?)\s*\(/i)
      || t.match(/^Name\s+Nama\s*\|\s*(.+)$/m)
      || t.match(/^Name(?: of (?:Subject|Customer))?\s*[:|]\s*(.+)$/mi);

    const saa = yn(/Special Attention Account\s*\n\s*(Y|N|YES|NO)\b/i) ?? yn(/Special Attention Accounts?[^\n]*\n\s*BNM\s*\|\s*(YES|NO)\b/i);
    const legalAction = yn(/Legal Action Taken\s*\n\s*(Y|N|YES|NO)\b/i);
    const bankrupt = yn(/Bankruptcy Proceedings Record[\s\S]{0,120}?\b(YES|NO)\b/i);
    const trs = tradeRefs(t);
    const hasTradeSection = /trade refere/i.test(t);

    const appsTotal = num(/-\s*Total Jumlah\s*\|\s*(?:BNM\s*\|\s*)?(\d+)/i);
    const appsApproved = num(/Approved Diluluskan\s*\|\s*(\d+)/i) ?? num(/Approved in past 12 months\s*\n\s*(\d+)/i);
    const appsPending = num(/Pending Dalam Pertimbangan\s*\|\s*(\d+)/i);
    const apps = appsTotal ?? (appsApproved !== null || appsPending !== null ? (appsApproved || 0) + (appsPending || 0) : null);

    const utilM = t.match(/utili[sz]ation[^\n%]{0,120}?(\d{1,3}(?:\.\d{1,2})?)\s*%/i);
    const util = utilM ? Number(utilM[1]) : null;

    const facs = facilities(t).filter((f) => !/guarantor/i.test(f.capacity || ''));
    const worst = (f) => (f.conduct.length ? Math.max(...f.conduct.slice(0, 12)) : 0);
    const snapshotArrears = yn(/\b(YES|NO|Y|N)\s*\n\s*-\s*Installments in arrears in past 12 months/i);
    let late = null;
    if (facs.some((f) => f.conduct.length)) late = Math.max(0, ...facs.map(worst));
    else if (snapshotArrears === false) late = 0;

    const lateFacs = facs.filter((f) => worst(f) > 0);
    const lateDetail = lateFacs.map((f) => (FAC_NAME[f.code] || f.code || 'Facility') + (f.lender ? ' (' + f.lender + ')' : '') + ': ' + worst(f) + ' month' + (worst(f) === 1 ? '' : 's')).join('; ');

    const cards = facs.filter((f) => CARD.test(f.code)).map((f) => {
      const earlier = f.conduct.slice(1, 12);
      const pastMax = earlier.length ? Math.max(...earlier) : 0;
      const pastIdx = pastMax > 0 ? earlier.indexOf(pastMax) + 1 : -1;
      const when = pastIdx > 0 ? monthBack(f.from, pastIdx) : null;
      return {
        bank: f.lender || 'Card', limit: f.limit, outstanding: f.outstanding,
        late: f.conduct.length ? f.conduct[0] : null,
        past_late: pastMax > 0 ? pastMax + ' month' + (pastMax === 1 ? '' : 's') + (when ? ' in ' + when : '') : '',
      };
    });
    const pl = facs.filter((f) => f.code === 'PELNFNCE').map((f) => ({
      bank: f.lender || 'Personal loan', instalment: f.instalment, outstanding: f.outstanding,
      late: f.conduct.length ? worst(f) : null,
    }));

    const statuses = [...t.matchAll(/Account Status\s+Status Akaun\s*\|\s*(.+)/gi)].map((m) => m[1].trim()).filter((s) => BAD_STATUS.test(s));
    const other = [];
    if (statuses.length) other.push('Account status: ' + statuses[0].slice(0, 30));

    const legal = legalAction || bankrupt ? 'yes' : legalAction === false || bankrupt === false ? 'no' : '';
    const legalDetail = [legalAction ? 'Legal action taken' : '', bankrupt ? 'Bankruptcy record' : ''].filter(Boolean).join('; ');
    const trade = trs.length ? 'yes' : hasTradeSection ? 'no' : '';
    const tradeDetail = trs.map((r) => r.who + (r.amount ? ' ' + rm(r.amount) : '')).join('; ');

    // Plain-English summary, one bullet per problem with what to ask next
    const S = [], short = [];
    if (late >= 2) { S.push('Paid late up to ' + late + ' months. Ask why, and if it is cleared now.'); short.push('late payments'); }
    else if (late === 1) { S.push('One month late in the past year. Ask if it is settled.'); short.push('a late payment'); }
    if (saa === true) { S.push('Has a Special Attention Account. Banks see this as high risk.'); short.push('SAA'); }
    if (trade === 'yes') { S.push('A creditor reported unpaid debt. Ask them to settle and get a release letter.'); short.push('a trade reference'); }
    if (legal === 'yes') { S.push('Has a legal case or bankruptcy record. Check the details first.'); short.push('a legal case'); }
    if (util !== null && util > maxUtil) { S.push('Cards are ' + util + '% used. Ask if they can pay them down first.'); short.push('high card use'); }
    if (apps !== null && apps > maxApps) { S.push(apps + ' credit applications in 12 months. Ask which banks they tried.'); short.push('many applications'); }
    const found = !!(facs.length || apps !== null || saa !== null || legal || trade || util !== null);
    if (!S.length && found) S.push('No red flags found by the rules.');
    const verdict = !found ? '' : short.length
      ? 'Watch out for ' + (short.length > 1 ? short.slice(0, -1).join(', ') + ' and ' + short[short.length - 1] : short[0]) + '.'
      : 'Clean record based on what the rules could read.';

    const missing = [];
    if (late === null) missing.push('late payment');
    if (apps === null) missing.push('applications');
    if (saa === null) missing.push('SAA');
    if (!trade) missing.push('trade reference');
    if (!legal) missing.push('legal case');
    if (util === null) missing.push('card utilisation %');

    return {
      found, name: nameM ? nameM[1].trim() : null,
      late, late_detail: lateDetail, apps, saa: saa === null ? '' : saa ? 'yes' : 'no',
      trade, trade_detail: tradeDetail, legal, legal_detail: legalDetail,
      cards, pl, util, other_flags: other, verdict, summary: S.slice(0, 4), missing,
    };
  };
})();
