/* Kompas Strażnika – prototyp PWA. Dane: data.json. Bez frameworków, działa offline. */
(() => {
  'use strict';
  const $ = (s, el = document) => el.querySelector(s);
  const view = $('#view');
  let DB = null, INDEX = [];

  const store = {
    get(k, d) { try { const v = localStorage.getItem('kompas:' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem('kompas:' + k, JSON.stringify(v)); } catch { /* brak pamięci – ignoruj */ } }
  };

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ---------- wyszukiwanie ---------- */
  const norm = s => String(s || '').toLowerCase()
    .replace(/ł/g, 'l').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/¹/g, '1')
    .replace(/\b([a-z]{1,2})[\s-]+(\d{1,2}[a-z]?)\b/g, '$1$2')   // B-36, b 36 -> b36
    .replace(/[^a-z0-9§]+/g, ' ').trim();
  const tokens = s => norm(s).split(' ').filter(t => t && !STOP.has(t)).map(t => SYN[t] || t);
  const STOP = new Set(['art', 'w', 'z', 'na', 'i', 'o', 'do', 'za', 'czy', 'moge', 'ukarac', 'ust', 'pkt', 'zw', 'sie', 'jest', 'kw', 'k']);
  const SYN = { parkowanie: 'postoj', parkuje: 'postoj', zaparkowal: 'postoj', auto: 'pojazd', samochod: 'pojazd', smieci: 'zasmiecanie',
    halas: 'spokoj', glosno: 'spokoj', impreza: 'spokoj', piwo: 'alkohol', picie: 'alkohol', pies: 'zwierz', psa: 'zwierz',
    smycz: 'zwierz', kaganiec: 'zwierz', fajka: 'papieros', palenie: 'papieros', koperta: 'niepelnosprawn', inwalida: 'niepelnosprawn',
    pasy: 'przejscie', pasach: 'przejscie', pasow: 'przejscie', zebra: 'przejscie', hulajnoga: 'hulajnog', rowerzysta: 'rower', gaz: 'spb', paralizator: 'spb', kajdanki: 'spb' };

  function buildIndex() {
    INDEX = [];
    ARTS = new Set();
    const add = (item, type, fields, artFields) => {
      const weighted = [];
      fields.forEach(([txt, w]) => tokens(txt).forEach(t => weighted.push([t, w, stem(t)])));
      artFields.forEach(([txt, w, main]) => artNums(txt).forEach((n, i) => {
        weighted.push(['a' + n, i === 0 && main ? w + 2 : w]);
        if (main) ARTS.add(n);
      }));
      INDEX.push({ item, type, weighted, title: norm(item.tytul), phrases: (item.potoczne || []).map(norm) });
    };
    DB.wpisy.forEach(w => add(w, 'wpis', [
      [w.tytul, 3], [(w.potoczne || []).join(' '), 3], [(w.znaki || []).join(' '), 5], [w.podstawa, 4], [w.opis, 1]
    ], [[w.podstawa, 6, true], [w.sm?.podstawa, 2], [w.ustawaInaczej, 2]]));
    DB.kafle.forEach(k => add(k, 'kafel', [[k.tytul, 3], [(k.potoczne || []).join(' '), 3], [(k.punkty || []).join(' '), 1],
      [(k.sytuacje || []).map(s => s.s).join(' '), 2], [(k.sytuacje || []).map(s => s.p).join(' '), 1]],
      [[k.tytul, 5], [(k.punkty || []).join(' '), 2]]));
  }

  /* numery artykułów: „art. 43¹”, „art. 145a”, „art. 77‒79”, „art. 92–94” -> 431/43, 145a/145, 77, 78, 79 */
  let ARTS = new Set();
  function artNums(txt) {
    const out = [], s = String(txt || '');
    const re = /art\.?\s*(\d+)([a-z]?)([¹²³⁴⁵⁶⁷⁸⁹]?)(?:\s*[‒–-]\s*(\d+)(?![\d.]))?/gi;
    let m;
    while ((m = re.exec(s))) {
      const n = +m[1], suf = m[2].toLowerCase(), sup = m[3] ? '¹²³⁴⁵⁶⁷⁸⁹'.indexOf(m[3]) + 1 : '';
      out.push(String(n) + (suf || sup));
      if (suf || sup) out.push(String(n));
      if (m[4] && +m[4] > n && +m[4] - n <= 20) for (let k = n + 1; k <= +m[4]; k++) out.push(String(k));
    }
    return [...new Set(out)];
  }
  const isNum = t => /^\d+[a-z]?$/.test(t);
  /* prosty rdzeń polskich końcówek: wraki/wraków/wrakiem -> wrak, piecach -> piec */
  const SUF = ['owie', 'ach', 'ami', 'ego', 'emu', 'ych', 'ymi', 'ich', 'imi', 'iem', 'iej', 'ow', 'om', 'em', 'ej', 'ie', 'a', 'e', 'i', 'y', 'u', 'o'];
  const stem = t => {
    if (t.length < 4 || isNum(t)) return t;
    for (const x of SUF) if (t.endsWith(x) && t.length - x.length >= 3) return t.slice(0, -x.length);
    return t;
  };

  function search(q, plain) {
    const qt = tokens(q), nq = norm(q), numOnly = !plain && qt.length > 0 && qt.every(isNum);
    if (!qt.length) return [];
    const scored = INDEX.map(e => {
      let total = 0, hits = 0;
      for (const t of qt) {
        let best = 0;
        const ts = stem(t);
        for (const [w, wt, ws] of e.weighted) {
          if (isNum(t)) {   // numery: tylko dokładnie (14 ≠ 145); w zapytaniu z samych numerów – tylko numery artykułów
            if (w === 'a' + t) best = Math.max(best, wt * 2);
            else if (w === t && !numOnly) best = Math.max(best, wt);
            continue;
          }
          if (w === t) best = Math.max(best, wt * 2);
          else if (w.startsWith(t) && t.length >= 2) best = Math.max(best, wt * 1.3);
          else if (t.length >= 4 && w.includes(t)) best = Math.max(best, wt);
          else if (ws && ts.length >= 3 && ws === ts) best = Math.max(best, wt * 1.6);   // formy odmiany
          else if (ws && ts.length >= 4 && w.startsWith(ts)) best = Math.max(best, wt * 1.1);
        }
        if (best) { hits++; total += best; }
      }
      // całe zapytanie = potoczna nazwa lub początek tytułu -> wyżej
      if (nq.length >= 4 && e.title.startsWith(nq)) total += 14;
      else if (nq.length >= 4 && e.phrases.some(p => p === nq)) total += 12;
      else if (nq.length >= 4 && e.phrases.some(p => p.startsWith(nq))) total += 5;
      return { e, total, hits };
    }).filter(r => r.hits);
    const all = scored.filter(r => r.hits === qt.length);
    const res = (all.length ? all : scored).sort((a, b) => b.total - a.total);
    if (!res.length && numOnly) return search(q, true);   // np. numer uchwały
    return res.map(r => r.e);
  }

  function emptyMsg(qv) {
    const qt = tokens(qv), nums = qt.filter(isNum);
    if (nums.length === 1 && qt.length === 1) {
      const n = parseInt(nums[0], 10), all = [...ARTS].filter(isNum).map(a => [a, parseInt(a, 10)]).filter(([a, v]) => String(v) === a);
      const near = all.sort((x, y) => Math.abs(x[1] - n) - Math.abs(y[1] - n) || x[1] - y[1]).slice(0, 4).sort((x, y) => x[1] - y[1]);
      return `<div class="empty">Brak wpisu z art. ${esc(nums[0])} w bazie aplikacji.<br><span class="small">Baza obejmuje wykroczenia, za które SM może nałożyć mandat, i najważniejsze przepisy o straży – nie cały kodeks.</span></div>
        ${near.length ? `<p class="muted small">Najbliższe artykuły w bazie:</p><div class="chips">${near.map(([a]) => `<button class="chip" data-q="art. ${esc(a)}">art. ${esc(a)}</button>`).join('')}</div>` : ''}`;
    }
    return `<div class="empty">Brak wyników dla „${esc(qv)}”.<br><span class="small">Tego może jeszcze nie być w bazie prototypu.</span></div>`;
  }

  /* ---------- fragmenty UI ---------- */
  const kwotaTxt = k => {
    if (!k || k.typ === 'brak') return '<span class="amount none">brak stawki w taryfikatorze</span>';
    if (k.typ === 'widelki') return `<span class="amount">${k.min}–${k.max} zł</span>`;
    return `<span class="amount">${k.min} zł</span>`;
  };
  const pktTxt = p => !p ? '' : p.brak ? '0 pkt' : p.max ? `${p.liczba}–${p.max} pkt` : `${p.liczba} pkt`;
  const pktBadge = p => p ? `<span class="badge pkt${p.brak ? ' zero' : ''}" title="Punkty karne">${pktTxt(p)}</span>` : '';
  // 'nie' z wyjątkiem i 'czesc' = uprawnienie warunkowe -> żółte „Zależy”
  const smState = w => { const m = w.sm?.moze; return m === 'tak' ? 'tak' : (m === 'nie' && !w.sm.wyjatek) ? 'nie' : 'zalezy'; };
  const verdict = w => ({
    tak: '<span class="verdict tak">✓ SM może ukarać</span>',
    nie: '<span class="verdict nie">✕ Poza uprawnieniami SM</span>',
    zalezy: '<span class="verdict zalezy">± Zależy – zobacz warunki</span>'
  })[smState(w)];
  const signBadge = code => (DB.znakiGrafiki || []).includes(code)
    ? `<span class="signimg"><img src="icons/znaki/${esc(code)}.svg" alt="Znak ${esc(code)}" loading="lazy"><small>${esc(code)}</small></span>`
    : `<span class="sign${/^[PDT]/.test(code) ? ' p' : ''}">${esc(code)}</span>`;
  const openQ = x => (x.sprawdz || []).length;
  const statusBadge = x => openQ(x)
    ? `<span class="badge warn">Sprawdź i powiedz mi (${openQ(x)})</span>`
    : '<span class="badge ok">✓ sprawdzone z aktami</span>';
  const checksHtml = x => `
      ${openQ(x) ? `<h2>Sprawdź i powiedz mi</h2>${x.sprawdz.map(q => `<div class="note ask"><b>?</b> ${esc(q)}</div>`).join('')}` : ''}
      ${(x.sprawdzono || []).length ? `<h2>Sprawdzono w akcie</h2><ul class="checks">${x.sprawdzono.map(c => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}`;

  const cardWpis = w => `
    <button class="card" data-open="${esc(w.id)}">
      <div class="signrow">${w.znaki?.length && w.kat === 'znaki' ? signBadge(w.znaki[0]) : ''}
        <div><h3>${esc(w.tytul)}</h3><div class="law">${esc(w.podstawa)}</div></div></div>
      <div class="row">${verdict(w)}${smState(w) === 'nie' ? '' : kwotaTxt(w.kwota)}${pktBadge(w.pkt)}</div>
      ${openQ(w) ? `<div class="row"><span class="badge warn">Sprawdź i powiedz mi (${openQ(w)})</span></div>` : ''}
    </button>`;
  const vMini = w => ({ tak: '<span class="verdict tak mini" title="SM może ukarać">✓</span>',
    nie: '<span class="verdict nie mini" title="Poza uprawnieniami SM">✕</span>',
    zalezy: '<span class="verdict zalezy mini" title="Zależy – zobacz warunki">±</span>' })[smState(w)];
  const byId = id => DB.wpisy.find(x => x.id === id);
  const grupaOf = id => (DB.grupy || []).find(g => g.id === id);
  const cardGrupa = (g, hit) => `
    <div class="card grupa">
      <button class="ghead" data-grupa="${esc(g.id)}"><h3>${esc(g.tytul)}</h3>
        <div class="law">${esc(g.podstawa)} · ${g.czlonkowie.length} ${g.czlonkowie.length < 5 ? 'pozycje' : 'pozycji'} – dotknij, by zobaczyć całość</div></button>
      <div class="pars">${g.czlonkowie.map(([id, par]) => { const w = byId(id); if (!w) return ''; return `
        <button class="par${hit && hit.has(id) ? ' hit' : ''}" data-grupa="${esc(g.id)}" data-focus="${esc(id)}">
          <span class="plabel">${esc(par)}</span>
          <span class="ptitle">${esc(w.tytul)}</span>
          <span class="pmeta">${vMini(w)}${smState(w) === 'nie' ? '' : kwotaTxt(w.kwota)}${pktBadge(w.pkt)}${openQ(w) ? `<span class="badge warn">? ${openQ(w)}</span>` : ''}</span>
        </button>`; }).join('')}</div>
    </div>`;
  // lista z łączeniem paragrafów: członkowie grupy -> jedna karta w miejscu pierwszego trafienia
  const listCards = (items, hit) => { const seen = new Set(); return items.map(x => {
    const type = x.type || 'wpis', it = x.item || x;
    if (type === 'kafel') return cardKafel(it);
    if (it.grupa && grupaOf(it.grupa)) { if (seen.has(it.grupa)) return ''; seen.add(it.grupa); return cardGrupa(grupaOf(it.grupa), hit); }
    return cardWpis(it); }).filter(Boolean); };
  const cardKafel = k => `
    <button class="card" data-kafel="${esc(k.id)}">
      <h3>${esc(k.tytul)}</h3><div class="law">${k.sekcja === 'spb' ? 'Środki przymusu bezpośredniego' : 'Nowy strażnik'}</div>
    </button>`;
  const srcList = ids => `<ul class="src">${ids.map(id => DB.zrodla[id]).filter(Boolean)
    .map(z => z.url ? `<li><a href="${esc(z.url)}" target="_blank" rel="noopener">${esc(z.nazwa)}</a></li>` : `<li>${esc(z.nazwa)}</li>`).join('')}</ul>`;

  /* ---------- widoki ---------- */
  const KATS = { parkowanie: 'Zatrzymanie i postój', znaki: 'Znaki', porzadek: 'Porządek publiczny', piesi: 'Piesi', rowery: 'Rowery i hulajnogi',
    komunikacja: 'Komunikacja (inne)', bezpieczenstwo: 'Bezpieczeństwo osób i mienia', instytucje: 'Instytucje i legitymowanie', osoba: 'Osoba i zdrowie', lesne: 'Las i pole', szczegolne: 'Ustawy szczególne', miejscowe: 'Wrocław – prawo miejscowe' };
  let lastQuery = '';

  const views = {
    quiz() { quizView(); },
    szukaj() {
      view.innerHTML = `
        <div class="search"><input id="q" type="search" inputmode="search" autocomplete="off" enterkeyhint="search"
          placeholder="art. 145, B-36, pies bez smyczy…" value="${esc(lastQuery)}" aria-label="Szukaj"></div>
        <div id="res"></div>`;
      const q = $('#q'), res = $('#res');
      const render = () => {
        lastQuery = q.value;
        const r = search(q.value);
        if (!q.value.trim()) {
          res.innerHTML = `<p class="muted small">Wpisz numer artykułu, kod znaku, potoczną nazwę albo całe zdanie.</p>
            <div class="chips">${['parkowanie na chodniku', 'B-36', 'art. 145', 'piwo w parku', 'pies bez smyczy', 'koperta', 'hulajnoga na chodniku', 'B-2']
              .map(s => `<button class="chip" data-q="${esc(s)}">${esc(s)}</button>`).join('')}</div>
            <p class="disclaimer">Nieoficjalne narzędzie szkoleniowe. Wynik jest pomocniczy, decyzja należy do Ciebie. Zawsze sprawdź aktualny tekst aktu.</p>`;
          return;
        }
        const cards = listCards(r, new Set(r.filter(e => e.type === 'wpis').map(e => e.item.id))), n = cards.length;
        res.innerHTML = n
          ? `<p class="muted small">${n} ${n === 1 ? 'wynik' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 > 20) ? 'wyniki' : 'wyników'}</p><div class="list">${cards.join('')}</div>`
          : emptyMsg(q.value);
      };
      q.addEventListener('input', render);
      res.addEventListener('click', e => { const c = e.target.closest('[data-q]'); if (c) { q.value = c.dataset.q; render(); } });
      render();
      if (!lastQuery && matchMedia('(min-width:700px)').matches) q.focus();
    },

    glowna() {
      const open = [...DB.wpisy, ...DB.kafle].filter(openQ), nq = open.reduce((n, x) => n + openQ(x), 0);
      const ver = DB.zmiany.find(z => /^Aplikacja v/.test(z.tytul)) || DB.zmiany[0];
      const sc = DB.sciaga;
      const gr = k => !k || k.typ === 'brak' ? '<span class="muted">zob.</span>' : k.typ === 'widelki' ? `${k.min}–${k.max}` : `${k.min}`;
      const pk = (w, r) => !w.pkt ? '–' : w.pkt.brak ? '0' : w.pkt.max ? `${w.pkt.liczba}–${w.pkt.max}` : `${w.pkt.liczba}`;
      view.innerHTML = `
        <a class="stat" href="#pytania"><b>${nq}</b><span>otwartych pytań „Sprawdź i powiedz mi”<small>w ${open.length} wpisach – dotknij, by przejrzeć listę</small></span><i aria-hidden="true">›</i></a>
        ${ver ? `<a class="answer ver" href="#zmiany"><div class="law">Najnowsza wersja · v${esc(DB.wersja)} · ${esc(ver.data)}</div>
          <h3>${esc(ver.tytul.replace(/^Aplikacja v[\d.]+:\s*/, '').replace(/^./, c => c.toUpperCase()))}</h3><p class="small">${esc(ver.opis)}</p><span class="small more">Wszystkie zmiany ›</span></a>` : ''}
        ${sc ? `<h2>${esc(sc.tytul)}</h2><p class="small muted" style="margin:-4px 0 8px">${esc(sc.opis)}</p>
        <div class="sciaga" role="table" aria-label="${esc(sc.tytul)}">
          <div class="srow shead" role="row"><span>Kod</span><span>Wykroczenie / kwalifikacja</span><span>Grzywna</span><span>Pkt</span></div>
          ${sc.wiersze.map(r => { const w = byId(r.id); if (!w) return ''; return `
          <button class="srow" role="row" data-open="${esc(r.id)}">
            <span class="skod">${esc(r.kod || '–')}</span>
            <span class="swykr"><b>${esc(r.wykr)}</b><small>${esc(r.kwal)}${r.przepis ? ` w zw. z ${esc(r.przepis)}` : ''}</small></span>
            <span class="sgr">${gr(w.kwota)}</span>
            <span class="spkt">${pk(w, r)}</span>
          </button>`; }).join('')}
        </div><p class="disclaimer">Grzywna w zł. „zob.” – brak sztywnej stawki, szczegóły po dotknięciu. Punkty tylko dla kierującego pojazdem silnikowym, motorowerem lub tramwajem.</p>` : ''}`;
    },

    mandaty() {
      const sel = store.get('kat', 'wszystkie');
      const kats = ['wszystkie', ...Object.keys(KATS)];
      const items = DB.wpisy.filter(w => sel === 'wszystkie' || w.kat === sel);
      view.innerHTML = `<h1>Mandaty</h1>
        <div class="chips">${kats.map(k => `<button class="chip" data-kat="${k}" aria-pressed="${k === sel}">${k === 'wszystkie' ? 'Wszystkie' : KATS[k]}</button>`).join('')}</div>
        <div class="list">${listCards(items).join('')}</div>
        <p class="disclaimer">Kwoty podajemy tylko wtedy, gdy wynikają z taryfikatora. Gdy brak sztywnej stawki, aplikacja pisze to wprost.</p>`;
    },

    znaki() {
      const items = DB.wpisy.filter(w => w.znaki?.length).sort((a, b) => a.znaki[0].localeCompare(b.znaki[0], 'pl', { numeric: true }));
      view.innerHTML = `<h1>Znaki drogowe</h1>
        <p class="muted small">Znak → wykroczenie → uprawnienie (art. 129b PoRD) → mandat.</p>
        <div class="list">${items.map(w => `
          <button class="card" data-open="${esc(w.id)}"><div class="signrow">${signBadge(w.znaki[0])}
            <div><h3>${esc(w.tytul)}</h3><div class="law">${esc(w.podstawa)}</div></div></div>
            <div class="row">${verdict(w)}${smState(w) === 'nie' ? '' : kwotaTxt(w.kwota)}</div>
            ${openQ(w) ? `<div class="row"><span class="badge warn">Sprawdź i powiedz mi (${openQ(w)})</span></div>` : ''}</button>`).join('')}</div>`;
    },

    ustawa() {
      const k = DB.kafle.filter(x => x.sekcja === 'usg'), src = DB.zrodla.usg || {};
      view.innerHTML = `<h1>Ustawa o strażach gminnych</h1>
        <p class="small muted" style="margin:-6px 0 10px">Najważniejsze przepisy w punktach. ${src.url ? `<a href="${esc(src.url)}" target="_blank" rel="noopener">${esc(src.nazwa)}</a>` : esc(src.nazwa || '')}</p>
        <div class="chips jump usgjump">${k.map(x => `<button class="chip" data-jump="sec-${esc(x.id)}">${esc(x.tytul.replace(/ \(.*\)$/, ''))}</button>`).join('')}</div>
        ${k.map(x => `<section class="answer usgsec" id="sec-${esc(x.id)}"><h2>${esc(x.tytul)}</h2>
          <ul>${x.punkty.map(p => `<li>${esc(p)}</li>`).join('')}</ul>
          ${x.id === 'usg-spb' ? `<button class="btn" data-kafel="spb-katalog" style="width:100%;margin-top:6px">Środki przymusu bezpośredniego – szczegóły</button>` : ''}</section>`).join('')}
        <p class="disclaimer">Sprawdzono z tekstem ustawy: ${esc(DB.dataBazy)}. Zawsze sprawdź aktualny tekst aktu.</p>`;
    },

    nowy() {
      const k = DB.kafle.filter(x => x.sekcja === 'nowy');
      view.innerHTML = `<h1>Nowy strażnik</h1><div class="tiles">${k.map(x => `
        <button class="tile" data-kafel="${esc(x.id)}"><b>${esc(x.tytul)}</b><span>${x.punkty.length} punktów</span></button>`).join('')}
        <button class="tile" data-kafel="spb-katalog"><b>Środki przymusu bezpośredniego</b><span>katalog dla SM</span></button></div>`;
    },

    wiecej() {
      const city = store.get('miasto', 'wroclaw');
      view.innerHTML = `<h1>Więcej</h1>
        <div class="tiles">
          <a class="tile" href="#znaki" style="text-decoration:none"><b>Znaki drogowe</b><span>znak → wykroczenie → mandat</span></a>
          <button class="tile" data-kafel="spb-katalog"><b>Środki przymusu bezpośredniego</b><span>katalog, zasady</span></button>
          <a class="tile" href="#miejscowe" style="text-decoration:none"><b>Prawo miejscowe</b><span>Wrocław</span></a>
          <button class="tile" data-kafel="odpady-luzne"><b>Luźne śmieci</b><span>kto odpowiada i z czego</span></button>
          <button class="tile" data-kafel="odpady-system"><b>Odpady we Wrocławiu</b><span>gabaryty, PSZOK, zgłoszenia</span></button>
          <a class="tile" href="#zmiany" style="text-decoration:none"><b>Zmiany w prawie</b><span>${DB.zmiany.length} pozycje</span></a>
          <a class="tile" href="#zrodla" style="text-decoration:none"><b>Źródła</b><span>tylko oficjalne</span></a>
          <a class="tile" href="#pytania" style="text-decoration:none"><b>Sprawdź i powiedz mi</b><span>${[...DB.wpisy, ...DB.kafle].reduce((n, x) => n + openQ(x), 0)} otwartych pytań</span></a>
        </div>
        <h2>Moje miasto</h2>
        <select id="city"><option value="wroclaw"${city === 'wroclaw' ? ' selected' : ''}>Wrocław</option><option value="brak"${city === 'brak' ? ' selected' : ''}>Tylko przepisy krajowe</option></select>
        <h2>O aplikacji</h2>
        <button class="btn" id="show-start" style="width:100%;background:var(--card);color:var(--ink);border:1px solid var(--line);margin-bottom:8px">Pokaż ekran powitalny</button>
        <p class="small">Nieoficjalne narzędzie informacyjne i szkoleniowe grupy aplikantów. Nie jest powiązane ze Strażą Miejską, Strażą Gminną ani organem administracji. Nie jest wiążącą wykładnią prawa. Bez konta, bez reklam, bez śledzenia, bez AI w działaniu. Wyniki pochodzą z zapisanej bazy.</p>
        <p class="small muted">Baza: ${esc(DB.wersja)} z dnia ${esc(DB.dataBazy)} · ${DB.wpisy.length} wpisów, ${DB.kafle.length} kafli</p>`;
      $('#city').addEventListener('change', e => store.set('miasto', e.target.value));
      $('#show-start').onclick = () => { $('#start').hidden = false; };
    },

    miejscowe() {
      const akty = (DB.miejscowe || []).map(m => `
        <div class="answer"><div class="law">${esc(m.akt)}</div><h3 style="margin:4px 0">${esc(m.nazwa)}</h3>
        <p class="small" style="margin:4px 0">${esc(m.stan)}</p>
        <p class="small" style="margin:4px 0"><b>Sankcja i uprawnienie:</b> ${esc(m.sankcja)}</p>
        ${m.sprawdz ? `<div class="note ask"><b>Sprawdź i powiedz mi:</b> ${esc(m.sprawdz.replace(/^Sprawdź i powiedz mi:\s*/, ''))}</div>` : ''}
        ${srcList(m.zrodla)}</div>`).join('');
      const wpisy = DB.wpisy.filter(w => w.kat === 'miejscowe');
      view.innerHTML = `<h1>Prawo miejscowe – Wrocław</h1>
        <p class="small">Mandat za naruszenie przepisów porządkowych z aktów prawa miejscowego: § 2 ust. 1 pkt 21 rozp. MSWiA; za regulamin czystości – pkt 5 (u.c.p.g.); za uchwałę antysmogową – pkt 7 (POŚ).</p>
        <h2>Odpady i luźne śmieci</h2><div class="tiles">${DB.kafle.filter(x => x.sekcja === 'odpady').map(x => `
          <button class="tile" data-kafel="${esc(x.id)}"><b>${esc(x.tytul)}</b><span>${x.sytuacje ? x.sytuacje.length + ' sytuacji' : x.punkty.length + ' punktów'}</span></button>`).join('')}</div>
        <h2>Obowiązki i zakazy</h2><div class="list">${listCards(wpisy).join('')}</div>
        <h2>Akty</h2><div class="list">${akty}</div>
        <p class="small"><a href="https://edzienniki.duw.pl/" target="_blank" rel="noopener">Dziennik Urzędowy Województwa Dolnośląskiego</a></p>`;
    },

    zmiany() {
      view.innerHTML = `<h1>Zmiany w prawie</h1><div class="list">${DB.zmiany.map(z => `
        <div class="answer"><div class="law">${esc(z.data)}</div><h3 style="margin:4px 0">${esc(z.tytul)}</h3>
        <p class="small" style="margin:4px 0 6px">${esc(z.opis)}</p>${srcList(z.zrodla)}</div>`).join('')}</div>`;
    },

    pytania() {
      const items = [...DB.wpisy, ...DB.kafle].filter(openQ);
      view.innerHTML = `<h1>Sprawdź i powiedz mi</h1>
        <p class="small muted">Tych rzeczy nie dało się jednoznacznie potwierdzić w tekście aktu. Odpowiedz, a poprawię bazę.</p>
        <div class="list">${items.map(x => `<button class="card" ${x.sekcja ? `data-kafel="${esc(x.id)}"` : `data-open="${esc(x.id)}"`}>
          <h3>${esc(x.tytul)}</h3>${x.sprawdz.map(q => `<p class="small" style="margin:6px 0 0">? ${esc(q)}</p>`).join('')}</button>`).join('')}</div>`;
    },

    zrodla() {
      view.innerHTML = `<h1>Źródła</h1><p class="small muted">${esc(DB.zasada)}</p>${srcList(Object.keys(DB.zrodla))}`;
    }
  };

  /* ---------- szczegóły ---------- */
  const sheet = $('#sheet'), sheetC = $('#sheet-content');
  function openSheet(html) { sheetC.innerHTML = html; sheet.hidden = false; sheet.querySelector('.sheet-body').scrollTop = 0; }
  function closeSheet() { sheet.hidden = true; }
  sheet.addEventListener('click', e => { if (e.target.closest('[data-close]')) closeSheet(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });

  function showWpis(id) {
    const w = byId(id); if (!w) return;
    if (w.grupa && grupaOf(w.grupa)) return showGrupa(w.grupa, id);
    openSheet(wpisBody(w));
  }
  function showGrupa(gid, focus) {
    const g = grupaOf(gid); if (!g) return;
    const mem = g.czlonkowie.map(([id, par]) => [byId(id), par]).filter(([w]) => w);
    openSheet(`<h2 id="sheet-title" style="margin-top:0">${esc(g.tytul)}</h2>
      <div class="law" style="margin-bottom:8px">${esc(g.podstawa)} – wszystkie pozycje w jednym miejscu</div>
      <div class="chips jump">${mem.map(([w, par]) => `<button class="chip" data-jump="par-${esc(w.id)}">${esc(par)}</button>`).join('')}</div>
      ${mem.map(([w, par]) => `<section class="parsec" id="par-${esc(w.id)}"><div class="parlabel">${esc(par)}</div>${wpisBody(w, true)}</section>`).join('')}`);
    if (focus) { const el = document.getElementById('par-' + focus); if (el) { el.scrollIntoView({ block: 'start' }); el.classList.add('focus'); } }
  }
  function wpisBody(w, sub) {
    const k = w.kwota || {};
    const st = smState(w), big = st === 'nie' ? 'Nie' : st === 'zalezy' ? 'Zależy' : k.typ === 'brak' ? 'Brak stawki' : k.typ === 'widelki' ? `${k.min}–${k.max} zł` : `${k.min} zł`;
    return `
      ${w.znaki?.length ? `<div class="signrow" style="margin-bottom:8px">${w.znaki.map(signBadge).join('')}</div>` : ''}
      ${sub ? `<h3 class="partitle">${esc(w.tytul)}</h3>` : `<h2 id="sheet-title" style="margin-top:0">${esc(w.tytul)}</h2>`}
      <div class="answer">
        <div class="law">Czy mogę ukarać?</div>
        <div class="big">${esc(big)}</div>
        ${verdict(w)}
        ${w.sm.wyjatek ? `<p class="small" style="margin:8px 0 0"><b>Kiedy tak:</b> ${esc(w.sm.wyjatek)}</p>` : ''}
      </div>
      <dl class="kv">
        <dt>Podstawa</dt><dd>${esc(w.podstawa)}</dd>
        <dt>Uprawnienie SM</dt><dd>${esc(w.sm.podstawa)}</dd>
        <dt>Kwota</dt><dd>${kwotaTxt(k)}${k.lp ? ` <span class="law">(${esc(k.lp)})</span>` : ''}${w.ustawaInaczej ? `<br><span class="law">Ustawa mówi inaczej – notka na dole</span>` : ''}</dd>
        ${w.pkt ? `<dt>Punkty karne</dt><dd><b>${pktTxt(w.pkt)}</b>${w.pkt.kod ? ` <span class="law">(kod ${esc(w.pkt.kod)})</span>` : ''}</dd>` : ''}
      </dl>
      ${w.pkt?.brak ? `<div class="note"><b>Punkty:</b> ${esc(w.pkt.brak)}</div>` : ''}
      ${w.pkt?.uwaga ? `<div class="note"><b>Punkty:</b> ${esc(w.pkt.uwaga)}</div>` : ''}
      ${w.pkt && !w.pkt.brak ? `<p class="small muted" style="margin:6px 0 0">Punkty tylko dla kierującego pojazdem silnikowym, motorowerem lub tramwajem (rozp. MSWiA 2026 poz. 724).</p>` : ''}
      ${k.recydywa ? `<p class="small" style="margin:8px 0 0"><b>Recydywa:</b> ${k.recydywa} zł (art. 38 § 2 k.w., wg taryfikatora)</p>` : ''}
      ${k.uwaga ? `<div class="note"><b>Uwaga:</b> ${esc(k.uwaga)}</div>` : ''}
      ${w.praktyka ? `<div class="note prak"><b>Praktyka:</b> ${esc(w.praktyka)}</div>` : ''}
      <h2>Na czym polega</h2><p style="margin:0">${esc(w.opis)}</p>
      ${w.warunki?.length ? `<h2>Warunki i wskazówki</h2><ul class="points">${w.warunki.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      ${checksHtml(w)}
      <h2>Źródła</h2>${srcList(w.zrodla)}
      ${w.ustawaInaczej ? `<div class="note lawdiff"><b>Ustawa mówi inaczej:</b> ${esc(w.ustawaInaczej)}<br><span class="small">Kwota u góry według kolejności źródeł: mandatownik → ustawa → inne materiały (sprostowania prowadzącego bazę mają pierwszeństwo).</span></div>` : ''}
      <div class="meta">${statusBadge(w)} · sprawdzono: ${esc(DB.dataBazy)} · Zawsze sprawdź aktualny tekst aktu. Decyzja należy do Ciebie.</div>`;
  }
  function showKafel(id) {
    const k = DB.kafle.find(x => x.id === id); if (!k) return;
    openSheet(`<h2 id="sheet-title" style="margin-top:0">${esc(k.tytul)}</h2>
      <div class="answer"><ul class="points">${k.punkty.map(p => `<li>${esc(p)}</li>`).join('')}</ul></div>
      ${(k.sytuacje || []).map(s => `<div class="answer sit"><h3>${esc(s.s)}</h3>
        <p class="small"><b>${esc((k.etykiety || [])[0] || 'Kto odpowiada')}:</b> ${esc(s.k)}</p><p class="small"><b>${esc((k.etykiety || [])[1] || 'Z czego')}:</b> ${esc(s.p)}</p>
        ${s.w && s.w.length ? `<div class="chips">${s.w.map(id => DB.wpisy.find(w => w.id === id)).filter(Boolean).map(w => `<button class="chip" data-open="${esc(w.id)}">${esc(w.tytul)}</button>`).join('')}</div>` : ''}</div>`).join('')}
      ${k.uwaga ? `<div class="note"><b>Uwaga:</b> ${esc(k.uwaga)}</div>` : ''}
      ${checksHtml(k)}
      <h2>Źródła</h2>${srcList(k.zrodla)}
      <div class="meta">${statusBadge(k)} · sprawdzono: ${esc(DB.dataBazy)}</div>`);
  }
  document.addEventListener('click', e => {
    const j = e.target.closest('[data-jump]'); if (j) { const el = document.getElementById(j.dataset.jump); if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' }); return; }
    const g = e.target.closest('[data-grupa]'); if (g) return showGrupa(g.dataset.grupa, g.dataset.focus);
    const o = e.target.closest('[data-open]'); if (o) return showWpis(o.dataset.open);
    const t = e.target.closest('[data-kafel]'); if (t) return showKafel(t.dataset.kafel);
    const k = e.target.closest('[data-kat]'); if (k) { store.set('kat', k.dataset.kat); views.mandaty(); }
  });

  /* ---------- quiz szkoleniowy ---------- */
  // dane: quiz.json {c:[{q,a[3],k,alt?,w?}], o:[{q,s,p[],w?}]}; postęp: 0 = do poprawy, 1 = raz dobrze, 2 = umiem
  let QD = null, QS = { v: 'home' }, QP = { c: {}, o: {} };
  const QK = 'quiz-straznika-1';
  try { const x = JSON.parse(localStorage.getItem(QK)); if (x && x.c && x.o) QP = x; } catch {}
  const qSave = () => { try { localStorage.setItem(QK, JSON.stringify(QP)); } catch {} };
  const qMark = (t, i, ok) => { QP[t][i] = ok ? Math.min(2, (QP[t][i] || 0) + 1) : 0; qSave(); };
  const qMix = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const qIds = t => QD[t].map((_, i) => i), qRank = v => v === 0 ? 0 : v === undefined ? 1 : v === 1 ? 2 : 3;
  const qPick = (t, n) => qMix(qIds(t)).sort((x, y) => qRank(QP[t][x]) - qRank(QP[t][y])).slice(0, n);
  const qBad = t => qIds(t).filter(i => QP[t][i] === 0);
  const qGood = (q, x) => x === q.k || (q.alt !== undefined && x === q.alt);
  const qCls = v => v === 0 ? 'x' : v === 1 ? 's1' : v === 2 ? 's2' : '';
  const qNm = v => v === 0 ? 'do poprawy' : v === 1 ? 'raz dobrze' : v === 2 ? 'umiem' : 'nowe';
  const qStart = (v, q) => { QS = { v, q, k: 0, ord: q.map(() => qMix([0, 1, 2])), a: [], hit: 0, n: q.length, t: [], sh: 0 }; qDraw(); scrollTo(0, 0); };
  const qWarn = q => q.w ? `<div class="note"><b>Uwaga.</b> ${esc(q.w)}</div>` : '';
  const qTop = (a, b) => `<div class="qz-top"><span class="muted small">${a} z ${b}</span><button class="qz-link" data-qgo="home">Zakończ</button></div>
    <div class="qz-bar"><i style="width:${a / b * 100}%"></i></div>`;
  const qMap = t => `<div class="qz-map">${qIds(t).map(i => `<button data-qone="${t}" data-qi="${i}" class="${qCls(QP[t][i])}" aria-label="Pytanie ${i + 1}, ${qNm(QP[t][i])}">${i + 1}</button>`).join('')}</div>`;
  const qAns = (q, o, f) => `<div class="qz-ans">${o.map((x, j) => `<button data-qx="${x}" ${f(x)}><b>${'abc'[j]}</b><span>${esc(q.a[x])}</span></button>`).join('')}</div>`;

  async function quizView() {
    if (!QD) {
      view.innerHTML = '<div class="empty">Wczytuję pytania…</div>';
      try { QD = await (await fetch('quiz.json', { cache: 'no-cache' })).json(); }
      catch { view.innerHTML = '<div class="empty">Nie udało się wczytać pytań. Otwórz aplikację raz z dostępem do sieci.</div>'; return; }
      if ((location.hash || '').slice(1) !== 'quiz') return;
    }
    qDraw();
  }
  function qDraw() {
    const V = { home: qHome, learn: qLearn, exam: qExam, res: qRes, open: qOpen, end: qEnd };
    (V[QS.v] || qHome)();
  }
  function qHome() {
    const kn = t => qIds(t).filter(i => QP[t][i] === 2).length, bc = qBad('c'), bo = qBad('o');
    view.innerHTML = `<h1>Quiz strażnika</h1>
      <p class="muted small" style="margin-top:-6px">Pytania z materiałów szkoleniowych: ${QD.c.length} testowych (a/b/c) i ${QD.o.length} otwartych.</p>
      <div class="list">
        <button class="card qz-go primary" data-qgo="learn"><h3>Ucz się: 10 pytań</h3><span>Od razu widzisz odpowiedź, błędy wracają w rundzie</span></button>
        <button class="card qz-go" data-qgo="open"><h3>Pytania otwarte: 5 kart</h3><span class="law">Odpowiadasz z pamięci i odhaczasz punkty</span></button>
        <button class="card qz-go" data-qgo="e60"><h3>Próbny egzamin: ${QD.c.length} pytań</h3><span class="law">Wynik i omówienie na końcu</span></button>
        ${bc.length ? `<button class="card qz-go" data-qgo="bc"><div class="row" style="margin:0"><h3 style="margin:0">Popraw błędy: test</h3><span class="verdict nie">${bc.length}</span></div></button>` : ''}
        ${bo.length ? `<button class="card qz-go" data-qgo="bo"><div class="row" style="margin:0"><h3 style="margin:0">Popraw błędy: otwarte</h3><span class="verdict nie">${bo.length}</span></div></button>` : ''}
      </div>
      <h2>Test: umiesz ${kn('c')} z ${QD.c.length}</h2>
      <div class="qz-leg"><span><i></i>nowe</span><span><i class="x"></i>do poprawy</span><span><i class="s1"></i>raz dobrze</span><span><i class="s2"></i>umiem (2× z rzędu)</span></div>
      ${qMap('c')}
      <h2>Otwarte: umiesz ${kn('o')} z ${QD.o.length}</h2>${qMap('o')}
      <p class="disclaimer">Dotknij numeru, żeby otworzyć pytanie. Klucz pochodzi z materiałów szkoleniowych; pytania, w których rozmija się z przepisami albo jest niejasny, mają żółtą uwagę. Postęp zapisuje się tylko na tym urządzeniu.</p>
      <div class="qz-act">${QS.rst ? '<button class="btn qz-sec" data-qgo="wipe">Tak, usuń postęp</button><button class="btn qz-sec" data-qgo="keep">Anuluj</button>' : '<button class="btn qz-sec" data-qgo="rst">Wyczyść postęp</button>'}</div>`;
  }
  function qLearn() {
    const q = QD.c[QS.q[QS.k]], x = QS.a[QS.k], dn = x !== undefined;
    view.innerHTML = qTop(QS.k + 1, QS.q.length) + `<p class="qz-q">${esc(q.q)}</p>` +
      qAns(q, QS.ord[QS.k], y => dn ? `disabled class="${qGood(q, y) ? 'ok' : y === x ? 'no' : ''}"` : '') +
      (dn ? `<p class="qz-fb ${qGood(q, x) ? 'g">Dobrze.' : `r">Źle. Poprawna: ${esc(q.a[q.k])}.`}</p>${qWarn(q)}
        <div class="qz-act"><button class="btn primary" data-qgo="next">${QS.k + 1 < QS.q.length ? 'Dalej' : 'Zakończ rundę'}</button></div>` : '');
  }
  function qExam() {
    const q = QD.c[QS.q[QS.k]], x = QS.a[QS.k];
    view.innerHTML = qTop(QS.k + 1, QS.n) + `<p class="qz-q">${esc(q.q)}</p>` +
      qAns(q, QS.ord[QS.k], y => y === x ? 'class="sel" aria-pressed="true"' : '') +
      `<div class="qz-act">${QS.k ? '<button class="btn qz-sec" data-qgo="back">Wstecz</button>' : ''}<button class="btn primary" data-qgo="enext">${QS.k + 1 < QS.n ? (x === undefined ? 'Pomiń' : 'Dalej') : 'Zakończ i sprawdź'}</button></div>`;
  }
  function qRes() {
    const r = QS.q.map((i, k) => ({ q: QD.c[i], i, x: QS.a[k] })), h = r.filter(z => qGood(z.q, z.x)).length, b = r.filter(z => !qGood(z.q, z.x) || z.q.w);
    view.innerHTML = `<div class="answer qz-score"><div class="big">${h}/${QS.n}</div><p class="muted">${Math.round(h / QS.n * 100)}% poprawnych odpowiedzi</p>
      <button class="btn primary" data-qgo="home">Wróć do startu quizu</button></div>` +
      (b.length ? '<h2>Omówienie</h2>' : '') + b.map(z => { const g = qGood(z.q, z.x); return `<div class="answer"><h3 style="margin:0 0 6px;font-size:15px">${z.i + 1}. ${esc(z.q.q)}</h3>
        <p class="small ${g ? 'qz-g' : 'qz-r'}" style="margin:3px 0">Twoja odpowiedź: ${z.x == null ? 'brak' : esc(z.q.a[z.x])}</p>${g ? '' : `<p class="small qz-g" style="margin:3px 0">Poprawna: ${esc(z.q.a[z.q.k])}</p>`}${qWarn(z.q)}</div>`; }).join('');
  }
  function qOpen() {
    const q = QD.o[QS.q[QS.k]], t = QS.t || [];
    view.innerHTML = qTop(QS.k + 1, QS.q.length) + `<p class="qz-q">${esc(q.q)}</p>` + (QS.sh ?
      `<p class="muted small">${q.s ? esc(q.s) + ' · ' : ''}Zaznacz punkty, które udało Ci się podać: ${t.length} z ${q.p.length}</p>
       <div class="qz-ans">${q.p.map((p, j) => `<button data-qt="${j}" aria-pressed="${t.includes(j)}" class="${t.includes(j) ? 'ok' : ''}"><b>${t.includes(j) ? '✓' : '○'}</b><span>${esc(p)}</span></button>`).join('')}</div>${qWarn(q)}
       <div class="qz-act"><button class="btn qz-sec" data-qgo="o0">Do powtórki</button><button class="btn primary" data-qgo="o1">Umiem</button></div>` :
      `<p class="muted small">Odpowiedz na głos lub w myślach. Punktów w odpowiedzi: ${q.p.length}</p>
       <div class="qz-act"><button class="btn primary" data-qgo="show">Pokaż odpowiedź</button></div>`);
  }
  function qEnd() {
    view.innerHTML = `<div class="answer qz-score"><div class="big">${QS.hit}/${QS.n}</div><p class="muted">${QS.t0 === 'o' ? 'Tyle kart umiesz.' : 'Tyle dobrych odpowiedzi za pierwszym razem.'}</p>
      <div class="qz-act"><button class="btn qz-sec" data-qgo="home">Start quizu</button><button class="btn primary" data-qgo="${QS.t0 === 'o' ? 'open' : 'learn'}">Następna runda</button></div></div>`;
  }
  function qOd(ok) { qMark('o', QS.q[QS.k], ok); QS.hit += ok; QS.k++; QS.sh = 0; QS.t = []; if (QS.k >= QS.q.length) QS = { v: 'end', hit: QS.hit, n: QS.n, t0: 'o' }; }
  const QG = {
    home: () => { QS = { v: 'home' }; }, learn: () => qStart('learn', qPick('c', 10)), open: () => qStart('open', qPick('o', 5)),
    e60: () => qStart('exam', qMix(qIds('c'))), bc: () => qStart('learn', qMix(qBad('c'))), bo: () => qStart('open', qMix(qBad('o'))),
    rst: () => { QS.rst = 1; }, keep: () => { QS.rst = 0; }, wipe: () => { QP = { c: {}, o: {} }; qSave(); QS = { v: 'home' }; },
    next: () => { QS.k++; if (QS.k >= QS.q.length) QS = { v: 'end', hit: QS.hit, n: QS.n, t0: 'c' }; }, back: () => { QS.k--; },
    enext: () => { if (QS.k + 1 < QS.n) QS.k++; else { QS.q.forEach((i, k) => qMark('c', i, qGood(QD.c[i], QS.a[k]))); QS.v = 'res'; } },
    show: () => { QS.sh = 1; QS.t = []; }, o1: () => qOd(1), o0: () => qOd(0)
  };
  view.addEventListener('click', e => {
    if (!QD || (location.hash || '').slice(1) !== 'quiz') return;
    const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
    if (d.qgo) { QG[d.qgo](); qDraw(); if (!['rst', 'keep'].includes(d.qgo)) scrollTo(0, 0); return; }
    if (d.qone) return qStart(d.qone === 'c' ? 'learn' : 'open', [+d.qi]);
    if (d.qt) { const j = +d.qt; QS.t = QS.t.includes(j) ? QS.t.filter(z => z !== j) : [...QS.t, j]; qDraw(); return; }
    if (d.qx !== undefined && !b.disabled) {
      const x = +d.qx; QS.a[QS.k] = x;
      if (QS.v === 'learn') { const i = QS.q[QS.k], ok = qGood(QD.c[i], x); qMark('c', i, ok); if (ok) { if (QS.k < QS.n) QS.hit++; } else { QS.q.push(i); QS.ord.push(qMix([0, 1, 2])); } }
      qDraw(); if (QS.v === 'learn') $('[data-qgo=next]')?.scrollIntoView({ block: 'nearest' });
    }
  });

  /* ---------- routing ---------- */
  const TAB_OF = { znaki: 'wiecej', miejscowe: 'wiecej', zmiany: 'wiecej', zrodla: 'wiecej', pytania: 'wiecej' };
  function route() {
    const name = (location.hash || '#glowna').slice(1);
    const fn = views[name] || views.szukaj;
    closeSheet();
    fn();
    const tab = TAB_OF[name] || (views[name] ? name : 'glowna');
    document.querySelectorAll('.tabs a').forEach(a => a.dataset.tab === tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
    window.scrollTo(0, 0);
  }

  /* ---------- start ---------- */
  async function init() {
    try {
      const r = await fetch('data.json', { cache: 'no-cache' });
      DB = await r.json();
    } catch (err) {
      view.innerHTML = '<div class="empty">Nie udało się wczytać bazy. Otwórz aplikację raz z dostępem do sieci.</div>';
      return;
    }
    $('#baza-info').textContent = `baza ${DB.dataBazy} · ${DB.wpisy.length} wpisów`;
    buildIndex();
    // każde uruchomienie aplikacji zaczyna się od ekranu Start (bez dopisywania historii)
    try { history.replaceState(null, '', location.pathname + location.search + '#glowna'); } catch { location.hash = '#glowna'; }
    addEventListener('hashchange', route);
    route();
    $('#start-ok').onclick = () => { $('#start').hidden = true; store.set('start', true); $('#q')?.focus?.(); };
    if (!store.get('start', false)) $('#start').hidden = false;
    try {
      if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
        // nowa wersja: zaraz po uruchomieniu przeładuj sam; w trakcie pracy pokaż pasek do odświeżenia
        const had = !!navigator.serviceWorker.controller, t0 = Date.now(); let done = false;
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          if (!had || done) return; done = true;
          if (Date.now() - t0 < 15000) return location.reload();
          const b = document.createElement('button'); b.className = 'upd'; b.textContent = 'Jest nowa wersja aplikacji – dotknij, aby odświeżyć';
          b.onclick = () => location.reload(); document.body.appendChild(b);
        });
        navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
          document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
        }).catch(() => {});
      }
    } catch { /* sandbox */ }
  }
  init();
})();
