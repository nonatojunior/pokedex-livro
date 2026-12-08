/* Pokédex — O Livro
 * Livro folheável com todos os Pokémon, organizado por Temporada (Geração)
 * e, dentro de cada uma, por categoria (tipo primário). Dados: https://pokeapi.co/
 */
(() => {
  'use strict';

  const API = 'https://pokeapi.co/api/v2/';
  const ART = id => `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/${id}.png`;
  const SPRITE = id => `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/${id}.png`;
  const CACHE_KEY = 'pokebook-structure-v2';
  const CACHE_TTL = 7 * 24 * 3600 * 1000;

  // ---------- Dicionários pt-BR ----------
  const TYPES = {
    normal:   ['Normal',    '#A8A77A'], fire:     ['Fogo',      '#EE8130'],
    water:    ['Água',      '#6390F0'], grass:    ['Planta',    '#7AC74C'],
    electric: ['Elétrico',  '#E3B70A'], ice:      ['Gelo',      '#73CEC9'],
    fighting: ['Lutador',   '#C22E28'], poison:   ['Venenoso',  '#A33EA1'],
    ground:   ['Terrestre', '#C9A443'], flying:   ['Voador',    '#A98FF3'],
    psychic:  ['Psíquico',  '#F95587'], bug:      ['Inseto',    '#A6B91A'],
    rock:     ['Pedra',     '#B6A136'], ghost:    ['Fantasma',  '#735797'],
    dragon:   ['Dragão',    '#6F35FC'], dark:     ['Sombrio',   '#705746'],
    steel:    ['Aço',       '#9A9AB8'], fairy:    ['Fada',      '#D685AD'],
  };
  const TYPE_ORDER = Object.keys(TYPES);
  const tName = t => (TYPES[t] || [cap(t)])[0];
  const tColor = t => (TYPES[t] || [0, '#999'])[1];

  const STATS = {
    hp: 'PS', attack: 'Ataque', defense: 'Defesa',
    'special-attack': 'Atq. Esp.', 'special-defense': 'Def. Esp.', speed: 'Velocidade',
  };
  const HABITATS = {
    cave: 'Caverna', forest: 'Floresta', grassland: 'Pradaria', mountain: 'Montanha',
    rare: 'Raro', 'rough-terrain': 'Terreno acidentado', sea: 'Mar', urban: 'Urbano', 'waters-edge': 'Beira d’água',
  };
  const REGIONS = {
    kanto: 'Kanto', johto: 'Johto', hoenn: 'Hoenn', sinnoh: 'Sinnoh', unova: 'Unova',
    kalos: 'Kalos', alola: 'Alola', galar: 'Galar', hisui: 'Hisui', paldea: 'Paldea',
  };
  const GEN_COLORS = ['#c0392b', '#c9a227', '#2e86c1', '#7d3c98', '#34495e', '#1abc9c', '#e67e22', '#8e44ad', '#d35400', '#16a085'];
  const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];

  // ---------- Utilidades ----------
  function cap(s) {
    return String(s).split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  }
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const idFromUrl = url => Number(url.replace(/\/$/, '').split('/').pop());
  const pad = n => String(n).padStart(4, '0');
  const $ = id => document.getElementById(id);

  // Fila de requisições com concorrência limitada (prioridade = vai para a frente)
  const queue = [];
  let active = 0;
  function limited(fn, priority) {
    return new Promise((res, rej) => {
      const job = { fn, res, rej };
      priority ? queue.unshift(job) : queue.push(job);
      pump();
    });
  }
  function pump() {
    while (active < 6 && queue.length) {
      const { fn, res, rej } = queue.shift();
      active++;
      fn().then(res, rej).finally(() => { active--; pump(); });
    }
  }

  const memo = new Map();
  function getJSON(path, priority = false) {
    const url = path.startsWith('http') ? path : API + path;
    if (memo.has(url)) return memo.get(url);
    const p = limited(async () => {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`HTTP ${r.status} em ${url}`);
      return r.json();
    }, priority);
    memo.set(url, p);
    p.catch(() => memo.delete(url));
    return p;
  }

  function pickLang(entries, field, langs = ['pt-BR', 'pt', 'es', 'en']) {
    for (const l of langs) {
      const e = entries.find(x => x.language.name === l);
      if (e) return e[field];
    }
    return '';
  }

  // ---------- Estrutura do livro ----------
  let gens = [];          // [{id, region, species:[{id,name}], start, typePages:[]}]
  let types = {};         // id -> [tipo1, tipo2]
  let pages = [];         // descritores de página
  const pageById = {};    // id da espécie -> índice da página
  const nameIndex = [];   // [{id, name}]

  async function loadStructure() {
    try {
      const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
      if (cached && Date.now() - cached.t < CACHE_TTL) return cached.data;
    } catch { /* ignora cache corrompido */ }

    setLoader('Consultando as temporadas na PokeAPI…');
    const genList = await getJSON('generation?limit=100');
    const typeList = await getJSON('type?limit=100');

    let done = 0;
    const total = genList.results.length + typeList.results.length;
    const tick = () => setLoader(`Montando o livro… (${++done}/${total})`);

    const genData = await Promise.all(genList.results.map(g => getJSON(g.url).then(d => { tick(); return d; })));
    const typeData = await Promise.all(typeList.results
      .filter(t => TYPES[t.name])
      .map(t => getJSON(t.url).then(d => { tick(); return d; })));

    const typeMap = {};
    for (const t of typeData) {
      for (const p of t.pokemon) {
        const id = idFromUrl(p.pokemon.url);
        if (id >= 10000) continue; // formas alternativas
        (typeMap[id] ||= [])[p.slot - 1] = t.name;
      }
    }

    const data = {
      types: typeMap,
      gens: genData
        .sort((a, b) => a.id - b.id)
        .map(g => ({
          id: g.id,
          region: g.main_region ? g.main_region.name : '',
          species: g.pokemon_species
            .map(s => ({ id: idFromUrl(s.url), name: s.name }))
            .sort((a, b) => a.id - b.id),
        })),
    };
    try { localStorage.setItem(CACHE_KEY, JSON.stringify({ t: Date.now(), data })); } catch { /* cota cheia */ }
    return data;
  }

  function buildPages(data) {
    types = data.types;
    gens = data.gens;
    pages = [{ k: 'cover' }, { k: 'toc' }];

    gens.forEach((g, gi) => {
      g.idx = gi;
      g.color = GEN_COLORS[gi % GEN_COLORS.length];
      g.start = pages.length;
      pages.push({ k: 'gen', g });
      pages.push({ k: 'genIndex', g });
      g.typePages = [];
      for (const t of TYPE_ORDER) {
        const list = g.species.filter(s => ((types[s.id] || [])[0] || 'normal') === t);
        if (!list.length) continue;
        g.typePages.push({ t, page: pages.length, count: list.length });
        pages.push({ k: 'type', g, t, list });
        for (const s of list) {
          pageById[s.id] = pages.length;
          pages.push({ k: 'poke', g, t, id: s.id, name: s.name });
          nameIndex.push(s);
        }
      }
    });
    pages.push({ k: 'end' });
    nameIndex.sort((a, b) => a.id - b.id);
  }

  // ---------- Dados por Pokémon (carregamento sob demanda) ----------
  const pokeCache = new Map(); // id -> {pokemon, species, chain} | Promise

  function loadPoke(id, priority = false) {
    if (pokeCache.has(id)) return Promise.resolve(pokeCache.get(id));
    const p = (async () => {
      const [pokemon, species] = await Promise.all([
        getJSON(`pokemon/${id}`, priority),
        getJSON(`pokemon-species/${id}`, priority),
      ]);
      const chain = species.evolution_chain ? await getJSON(species.evolution_chain.url, priority) : null;
      const [tr, abilities] = await Promise.all([
        translateSpecies(id, species, priority),
        translateAbilities(pokemon, priority),
      ]);
      const data = { pokemon, species, chain, tr, abilities };
      pokeCache.set(id, data);
      return data;
    })();
    pokeCache.set(id, p);
    p.catch(() => pokeCache.delete(id));
    return p;
  }
  // ---------- Tradução das descrições para português ----------
  // A PokeAPI quase não tem textos em pt-BR; quando faltam, o texto em inglês
  // é traduzido no navegador e guardado em cache (localStorage).
  const TR_KEY = 'pokebook-translations-v1';
  let trCache = {};
  try { trCache = JSON.parse(localStorage.getItem(TR_KEY) || '{}'); } catch { trCache = {}; }
  let trSaveTimer = null;
  function saveTr() {
    clearTimeout(trSaveTimer);
    trSaveTimer = setTimeout(() => {
      try { localStorage.setItem(TR_KEY, JSON.stringify(trCache)); } catch { /* cota cheia */ }
    }, 500);
  }

  function cleanText(s) {
    return (s || '').replace(/[\f\n\r­]+/g, ' ').replace(/\s+/g, ' ').trim();
  }

  // Traduz várias linhas numa só requisição (uma linha por texto)
  function translateLines(lines, priority) {
    const text = lines.join('\n');
    return limited(async () => {
      const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=pt-BR&dt=t&q=${encodeURIComponent(text)}`;
      const r = await fetch(url);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      return j[0].map(x => x[0]).join('').split('\n').map(s => s.trim());
    }, priority);
  }

  // Habilidades: cache próprio por habilidade (várias espécies compartilham a mesma)
  const AB_KEY = 'pokebook-abilities-v2';
  let abCache = {};
  try { abCache = JSON.parse(localStorage.getItem(AB_KEY) || '{}'); } catch { abCache = {}; }

  // Traduz a partir do nome em inglês, que nos testes errou menos que o espanhol
  // (ex.: "Fuga" em espanhol virava "Vazamento"; "Run Away" vira "Fugir").
  async function translateAbilities(pokemon, priority) {
    const slugs = [...new Set(pokemon.abilities.map(a => a.ability.name))].filter(s => !abCache[s]);
    if (slugs.length) {
      try {
        const out = await translateLines(slugs.map(cap), priority);
        slugs.forEach((s, i) => {
          const t = out[i] || cap(s);
          abCache[s] = t.charAt(0).toUpperCase() + t.slice(1);
        });
        try { localStorage.setItem(AB_KEY, JSON.stringify(abCache)); } catch { /* cota cheia */ }
      } catch { /* tradutor indisponível: mostra o nome original */ }
    }
    return pokemon.abilities.map(a => abCache[a.ability.name] || cap(a.ability.name));
  }

  async function translateSpecies(id, sp, priority) {
    if (trCache[id]) return trCache[id];
    const ptGenus = pickLang(sp.genera, 'genus', ['pt-BR', 'pt']);
    const ptFlavor = cleanText(pickLang(sp.flavor_text_entries, 'flavor_text', ['pt-BR', 'pt']));
    // espanhol primeiro: "Pokémon Semilla" já tem a ordem de palavras do português
    const enGenus = pickLang(sp.genera, 'genus', ['es', 'en']);
    const enFlavor = cleanText(pickLang(sp.flavor_text_entries, 'flavor_text', ['en', 'es']));
    let genus = ptGenus, flavor = ptFlavor;
    const pending = [!genus && enGenus ? 'g' : null, !flavor && enFlavor ? 'f' : null].filter(Boolean);
    if (pending.length) {
      try {
        const out = await translateLines(pending.map(k => (k === 'g' ? enGenus : enFlavor)), priority);
        pending.forEach((k, i) => {
          // "Transformação Pokémon" -> "Pokémon Transformação"
          if (k === 'g') genus = (out[i] || enGenus).replace(/^(.+?)\s+Pok[eé]mon$/i, 'Pokémon $1');
          else flavor = out[i] || enFlavor;
        });
      } catch {
        // tradução indisponível: mostra o original sem guardar em cache
        return { genus: genus || enGenus, flavor: flavor || enFlavor };
      }
    }
    const res = { genus, flavor };
    trCache[id] = res;
    saveTr();
    return res;
  }

  const pokeReady = id => { const v = pokeCache.get(id); return v && !(v instanceof Promise) ? v : null; };

  // ---------- Capa: batalha simulada entre dois Pokémon ----------
  // A cada batalha, dois Pokémon aleatórios do livro se enfrentam. O dano usa os
  // atributos base reais (ataque x defesa); os golpes são sorteados da lista do Pokémon.
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const BURSTS = ['POW!', 'BAM!', 'KABOOM!', 'ZAP!', 'WHAM!', 'CRASH!', 'BOOM!'];
  const battle = { token: 0, a: null, b: null, msg: 'Preparando a batalha…', fx: null, seq: 0 };
  const moveTr = new Map();

  function coverHTML() {
    const hp = side => `
      <div class="hpbox ${side === 'a' ? 'ally' : 'foe'}" data-side="${side}">
        <div class="hp-name"></div><div class="hp-types"></div>
        <div class="hp-bar"><i></i></div><div class="hp-num"></div>
      </div>`;
    return `
      <div class="pg cover anime">
        <div class="cv-sky"></div><div class="cv-lines"></div><div class="cv-dots"></div>
        <header class="cv-title"><h1>POKÉDEX</h1><h2>O Livro de Todas as Temporadas</h2></header>
        <div class="arena">
          ${hp('b')}
          <div class="fighter foe"><span class="ground"></span><img alt="" data-side="b"></div>
          <div class="vs">VS</div>
          <div class="fighter ally"><span class="ground"></span><img alt="" data-side="a"></div>
          ${hp('a')}
          <div class="fx"></div>
        </div>
        <div class="msgbox"><span></span></div>
        <footer class="cv-foot">
          <span>${nameIndex.length} Pokémon · ${gens.length} temporadas</span>
          <button class="cv-btn" data-newbattle title="Sortear outros dois Pokémon">⚔ Nova batalha</button>
          <span class="open-hint">Clique para abrir ➜</span>
        </footer>
      </div>`;
  }

  function hpColor(f) {
    const r = f.hp / f.max;
    return r > .5 ? '#4cd964' : r > .2 ? '#ffcc00' : '#ff3b30';
  }

  // Aplica o estado da batalha em todas as cópias da capa (página e folha animada)
  function syncBattle() {
    document.querySelectorAll('.cover.anime').forEach(cv => {
      cv.querySelector('.msgbox span').textContent = battle.msg;
      for (const side of ['a', 'b']) {
        const f = battle[side];
        const box = cv.querySelector(`.hpbox[data-side="${side}"]`);
        const img = cv.querySelector(`img[data-side="${side}"]`);
        box.classList.toggle('on', !!f);
        img.classList.toggle('on', !!f);
        if (!f) { img.removeAttribute('src'); delete img.dataset.id; continue; }
        if (img.dataset.id !== String(f.id)) {
          img.dataset.id = f.id;
          img.src = ART(f.id);
          img.alt = f.name;
          img.onerror = () => { img.onerror = null; img.src = SPRITE(f.id); };
          box.querySelector('.hp-name').textContent = f.name;
          box.querySelector('.hp-types').innerHTML = f.types
            .map(t => `<span class="badge" style="--tc:${tColor(t)}">${tName(t)}</span>`).join('');
        }
        const bar = box.querySelector('.hp-bar i');
        bar.style.width = `${(f.hp / f.max) * 100}%`;
        bar.style.background = hpColor(f);
        box.querySelector('.hp-num').textContent = `PS ${f.hp} / ${f.max}`;
      }
      // efeitos: só recriados quando mudam, para as animações CSS rodarem do início
      const arena = cv.querySelector('.arena');
      const fxEl = cv.querySelector('.fx');
      if (fxEl.dataset.seq === String(battle.seq)) return;
      fxEl.dataset.seq = battle.seq;
      const fx = battle.fx;
      arena.removeAttribute('data-fx');
      cv.classList.remove('impact');
      void arena.offsetWidth; // reinicia animações
      if (!fx) { fxEl.innerHTML = ''; return; }
      arena.dataset.fx = `${fx.phase}-${fx.side}`;
      const target = fx.side === 'a' ? 'b' : 'a';
      if (fx.phase === 'attack') {
        fxEl.innerHTML = `<div class="proj from-${fx.side}" style="--c:${fx.color}"></div>`;
      } else if (fx.phase === 'hit') {
        cv.classList.add('impact');
        fxEl.innerHTML = `
          <div class="burst at-${target}">${fx.burst}${fx.crit ? '<small>CRÍTICO!</small>' : ''}</div>`;
      } else fxEl.innerHTML = '';
    });
  }

  function setBattle(msg, fx) {
    battle.msg = msg;
    battle.fx = fx || null;
    battle.seq++;
    syncBattle();
  }

  async function makeFighter(id) {
    const d = await loadPoke(id, true);
    const st = Object.fromEntries(d.pokemon.stats.map(s => [s.stat.name, s.base_stat]));
    const max = st.hp * 2 + 60;
    const pool = d.pokemon.moves.map(m => m.move.name);
    const picks = [];
    while (pool.length && picks.length < 4) picks.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
    const need = picks.filter(m => !moveTr.has(m));
    if (need.length) {
      try {
        const out = await translateLines(need.map(cap), true);
        need.forEach((m, i) => moveTr.set(m, out[i] || cap(m)));
      } catch { /* sem tradução: usa o nome original */ }
    }
    const moves = picks.map(m => moveTr.get(m) || cap(m));
    return {
      id,
      name: pickLang(d.species.names, 'name', ['pt-BR', 'en']) || cap(d.pokemon.name),
      types: d.pokemon.types.map(t => t.type.name),
      atk: Math.max(st.attack, st['special-attack']),
      def: (st.defense + st['special-defense']) / 2,
      spe: st.speed,
      hp: max, max,
      moves: moves.length ? moves : ['Investida'],
    };
  }

  const coverVisible = () => !document.hidden && !!document.querySelector('.cover.anime');

  async function runBattle() {
    const token = ++battle.token;
    const alive = () => token === battle.token;
    battle.a = battle.b = null;
    setBattle('Preparando a batalha…');

    let a, b;
    try {
      const i = Math.floor(Math.random() * nameIndex.length);
      let j = Math.floor(Math.random() * (nameIndex.length - 1));
      if (j >= i) j++;
      [a, b] = await Promise.all([makeFighter(nameIndex[i].id), makeFighter(nameIndex[j].id)]);
    } catch {
      if (alive()) setBattle('Não foi possível carregar a batalha. Clique em “Nova batalha”.');
      return;
    }
    if (!alive()) return;
    battle.a = a; battle.b = b;
    setBattle(`${b.name} desafia ${a.name} para uma batalha!`);
    await sleep(2000);

    let turn = a.spe >= b.spe ? 'a' : 'b';
    while (alive()) {
      if (!coverVisible()) { await sleep(500); continue; }
      const att = battle[turn], tk = turn === 'a' ? 'b' : 'a', tgt = battle[tk];
      const move = att.moves[Math.floor(Math.random() * att.moves.length)];
      setBattle(`${att.name} usou ${move}!`, { phase: 'attack', side: turn, color: tColor(att.types[0]) });
      await sleep(650);
      if (!alive()) return;

      if (Math.random() < 0.08) {
        setBattle(`${tgt.name} desviou do ataque!`, { phase: 'miss', side: turn });
      } else {
        const crit = Math.random() < 0.15;
        let dmg = tgt.max * (0.13 + Math.random() * 0.14) * Math.sqrt(att.atk / tgt.def);
        if (crit) dmg *= 1.6;
        tgt.hp = Math.max(0, Math.round(tgt.hp - Math.max(8, dmg)));
        const burst = BURSTS[Math.floor(Math.random() * BURSTS.length)];
        setBattle(crit ? `${att.name} usou ${move}! Golpe crítico!` : `${att.name} usou ${move}!`,
          { phase: 'hit', side: turn, burst, crit });
      }
      await sleep(1200);
      if (!alive()) return;

      if (tgt.hp <= 0) {
        setBattle(`${tgt.name} desmaiou! ${att.name} venceu a batalha!`, { phase: 'faint', side: tk });
        await sleep(3500);
        if (alive()) runBattle();
        return;
      }
      setBattle(battle.msg);
      turn = tk;
      await sleep(450);
    }
  }

  // ---------- Evoluções ----------
  function evoHow(details) {
    if (!details || !details.length) return '';
    return details.slice(0, 2).map(d => {
      const parts = [];
      const tr = d.trigger && d.trigger.name;
      if (tr === 'level-up') parts.push(d.min_level ? `Nv. ${d.min_level}` : 'Subir de nível');
      else if (tr === 'use-item' && d.item) parts.push(`Usar ${cap(d.item.name)}`);
      else if (tr === 'trade') parts.push('Troca');
      else if (tr === 'shed') parts.push('Vaga livre na equipe');
      else if (tr) parts.push(cap(tr));
      if (d.held_item) parts.push(`segurando ${cap(d.held_item.name)}`);
      if (d.trade_species) parts.push(`por ${cap(d.trade_species.name)}`);
      if (d.min_happiness) parts.push('amizade alta');
      if (d.min_affection) parts.push('afeição alta');
      if (d.min_beauty) parts.push('beleza alta');
      if (d.time_of_day === 'day') parts.push('de dia');
      if (d.time_of_day === 'night') parts.push('à noite');
      if (d.time_of_day === 'dusk') parts.push('ao entardecer');
      if (d.known_move) parts.push(`sabendo ${cap(d.known_move.name)}`);
      if (d.known_move_type) parts.push(`golpe ${tName(d.known_move_type.name)}`);
      if (d.location) parts.push(`em ${cap(d.location.name)}`);
      if (d.gender === 1) parts.push('fêmea');
      if (d.gender === 2) parts.push('macho');
      if (d.needs_overworld_rain) parts.push('com chuva');
      if (d.party_species) parts.push(`com ${cap(d.party_species.name)} na equipe`);
      if (d.party_type) parts.push(`com tipo ${tName(d.party_type.name)} na equipe`);
      if (d.relative_physical_stats === 1) parts.push('Atq > Def');
      if (d.relative_physical_stats === -1) parts.push('Atq < Def');
      if (d.relative_physical_stats === 0) parts.push('Atq = Def');
      if (d.turn_upside_down) parts.push('console invertido');
      return parts.join(', ');
    }).join(' / ');
  }

  function evoStages(chain) {
    const stages = [];
    (function walk(node, depth) {
      (stages[depth] ||= []).push({ id: idFromUrl(node.species.url), name: node.species.name, how: evoHow(node.evolution_details) });
      node.evolves_to.forEach(n => walk(n, depth + 1));
    })(chain.chain, 0);
    return stages;
  }

  function evoHTML(data, currentId) {
    if (!data.chain) return '<div class="evo-none">Sem dados de evolução.</div>';
    const stages = evoStages(data.chain);
    if (stages.length === 1) return '<div class="evo-none">Este Pokémon não possui evoluções.</div>';
    const item = s => {
      const pg = pageById[s.id];
      const attrs = pg != null ? `data-goto="${pg}"` : '';
      return `<a class="evo-item ${s.id === currentId ? 'current' : ''}" ${attrs} title="${esc(cap(s.name) + (s.how ? " — " + s.how : ""))}">
        <img src="${SPRITE(s.id)}" alt="" loading="lazy" onerror="this.onerror=null;this.src='${ART(s.id)}'">
        <span><span class="nm">${esc(cap(s.name))}</span>${s.how ? `<br><span class="how">${esc(s.how)}</span>` : ''}</span>
      </a>`;
    };
    return `<div class="evo-row">${stages.map((st, i) => {
      const cls = st.length > 4 ? 'many' : st.length > 1 ? 'multi' : '';
      return `${i ? '<span class="evo-arrow">➜</span>' : ''}<div class="evo-stage ${cls}">${st.map(item).join('')}</div>`;
    }).join('')}</div>`;
  }

  // ---------- Renderização de páginas ----------
  const genLabel = g => `Temporada ${ROMAN[g.idx] || g.id}`;
  const runHead = (g, t) => `<div class="run-head"><span>${genLabel(g)} · ${esc(REGIONS[g.region] || cap(g.region))}</span><span>${t ? 'Tipo ' + tName(t) : ''}</span></div>`;
  const folio = p => `<div class="folio">— ${p} —</div>`;

  function pageHTML(p) {
    const d = pages[p];
    if (!d) return null;
    switch (d.k) {
      case 'cover': return coverHTML();

      case 'toc': return `
        <div class="pg toc">
          <h2>Sumário</h2>
          <p class="sub">As temporadas (gerações) do mundo Pokémon</p>
          <ol>${gens.map(g => `
            <li><span class="roman" style="color:${g.color}">${ROMAN[g.idx]}</span>
              <a data-goto="${g.start}">${genLabel(g)} — ${esc(REGIONS[g.region] || cap(g.region))}</a>
              <span class="cnt">${g.species.length} Pokémon</span><span class="dots"></span>
              <a data-goto="${g.start}">p. ${g.start}</a></li>`).join('')}
          </ol>
          <p class="about">Cada temporada é dividida em categorias pelo <b>tipo primário</b> de cada Pokémon.
            Em cada página você encontra tipos, medidas, atributos base, habilidades, descrição da Pokédex
            e a <b>linha evolutiva em ordem sequencial</b> — clique em qualquer evolução para ir até ela.</p>
          ${folio(p)}
        </div>`;

      case 'gen': {
        const g = d.g;
        return `
        <div class="pg gen-title" style="--gc:${g.color}">
          <div class="label">${genLabel(g)}</div>
          <div class="big">${ROMAN[g.idx]}</div>
          <h2>Geração ${ROMAN[g.idx]}</h2>
          <div class="region">Região de ${esc(REGIONS[g.region] || cap(g.region))}</div>
          <div class="orn"></div>
          <div class="stats">
            <div><b>${g.species.length}</b>Pokémon</div>
            <div><b>${g.typePages.length}</b>Categorias</div>
            <div><b>Nº ${g.species[0] ? g.species[0].id : '-'}–${g.species.length ? g.species[g.species.length - 1].id : '-'}</b>Numeração</div>
          </div>
          ${folio(p)}
        </div>`;
      }

      case 'genIndex': {
        const g = d.g;
        return `
        <div class="pg gen-index">
          ${runHead(g)}
          <h2>Categorias</h2>
          <div class="types-grid">${g.typePages.map(tp => `
            <a data-goto="${tp.page}" style="--tc:${tColor(tp.t)}">
              <b>${tName(tp.t)}</b><span class="n">${tp.count} · p. ${tp.page}</span></a>`).join('')}
          </div>
          ${folio(p)}
        </div>`;
      }

      case 'type': {
        const { g, t, list } = d;
        return `
        <div class="pg type-div" style="--tc:${tColor(t)}">
          ${runHead(g, t)}
          <div class="banner"><h2>Tipo ${tName(t)}</h2><span>${list.length} Pokémon<br>${genLabel(g)}</span></div>
          <div class="plist ${list.length > 36 ? 'dense' : ''}">${list.map(s => `
            <a data-goto="${pageById[s.id]}"><img src="${SPRITE(s.id)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">
              <span><span class="no">${pad(s.id)}</span> ${esc(cap(s.name))}</span></a>`).join('')}
          </div>
          ${folio(p)}
        </div>`;
      }

      case 'poke': return pokeHTML(p, d);

      case 'end': return `
        <div class="pg back-cover">
          <h2>Fim</h2>
          <p>Dados fornecidos pela PokeAPI (pokeapi.co).</p>
          <p><a data-goto="1">Voltar ao sumário</a></p>
        </div>`;
    }
    return '';
  }

  function pokeHTML(p, d) {
    const data = pokeReady(d.id);
    const head = runHead(d.g, d.t);
    if (!data) {
      loadPoke(d.id, true).then(() => refreshPage(p)).catch(err => {
        document.querySelectorAll(`[data-page="${p}"]`).forEach(el => {
          el.innerHTML = `<div class="pg">${head}<div class="err">Não foi possível carregar ${esc(cap(d.name))}.<br><small>${esc(err.message)}</small><br>
            <button data-retry="${p}">Tentar novamente</button></div>${folio(p)}</div>`;
        });
      });
      return `
        <div class="pg poke" style="--tc:${tColor(d.t)}">
          ${head}
          <div class="top"><span class="num">Nº ${pad(d.id)}</span><h2>${esc(cap(d.name))}</h2></div>
          <div class="hero"><div class="art"><img src="${ART(d.id)}" alt=""></div>
            <div class="facts"><div class="skel" style="height:20px;width:60%;margin-bottom:10px"></div>
              <div class="skel" style="height:120px"></div></div></div>
          <div class="skel" style="height:50px;margin:12px 0"></div>
          <div class="skel" style="height:110px"></div>
          ${folio(p)}
        </div>`;
    }

    const { pokemon: pk, species: sp } = data;
    const name = pickLang(sp.names, 'name', ['pt-BR', 'en']) || cap(d.name);
    const genus = data.tr ? data.tr.genus : pickLang(sp.genera, 'genus');
    const flavor = data.tr ? data.tr.flavor : cleanText(pickLang(sp.flavor_text_entries, 'flavor_text'));
    const typesHTML = pk.types.map(t => `<span class="badge" style="--tc:${tColor(t.type.name)}">${tName(t.type.name)}</span>`).join('');
    const flags = [
      sp.is_legendary && '<span class="badge flag">Lendário</span>',
      sp.is_mythical && '<span class="badge flag myth">Mítico</span>',
      sp.is_baby && '<span class="badge flag baby">Bebê</span>',
    ].filter(Boolean).join('');
    const total = pk.stats.reduce((a, s) => a + s.base_stat, 0);
    const stats = pk.stats.map(s => `
      <span>${STATS[s.stat.name] || cap(s.stat.name)}</span><span class="v">${s.base_stat}</span>
      <span class="bar"><i style="width:${Math.min(100, s.base_stat / 2.55)}%;background:${statColor(s.base_stat)}"></i></span>`).join('');
    const abilities = pk.abilities.map((a, i) =>
      `${esc((data.abilities && data.abilities[i]) || cap(a.ability.name))}${a.is_hidden ? ' <em>(oculta)</em>' : ''}`).join(', ');
    const gender = sp.gender_rate < 0 ? 'Sem gênero' : `♂ ${100 - sp.gender_rate * 12.5}% · ♀ ${sp.gender_rate * 12.5}%`;
    const eggs = sp.egg_groups.map(e => cap(e.name)).join(', ') || '—';

    return `
      <div class="pg poke" style="--tc:${tColor(d.t)}">
        ${head}
        <div class="top"><span class="num">Nº ${pad(d.id)}</span><h2>${esc(name)}</h2><span class="genus">${esc(genus)}</span></div>
        <div class="hero">
          <div class="art"><img src="${ART(d.id)}" alt="${esc(name)}" onerror="this.onerror=null;this.src='${SPRITE(d.id)}'"></div>
          <div class="facts">
            <div class="badges">${typesHTML}${flags}</div>
            <dl>
              <dt>Altura</dt><dd>${(pk.height / 10).toLocaleString('pt-BR')} m</dd>
              <dt>Peso</dt><dd>${(pk.weight / 10).toLocaleString('pt-BR')} kg</dd>
              <dt>Habitat</dt><dd>${sp.habitat ? (HABITATS[sp.habitat.name] || cap(sp.habitat.name)) : '—'}</dd>
              <dt>Gênero</dt><dd>${gender}</dd>
              <dt>Captura</dt><dd>${sp.capture_rate} / 255</dd>
              <dt>Ovos</dt><dd>${esc(eggs)}</dd>
              <dt>Exp. base</dt><dd>${pk.base_experience ?? '—'}</dd>
            </dl>
          </div>
        </div>
        ${flavor ? `<p class="desc">${esc(flavor)}</p>` : ''}
        <h4>Atributos base</h4>
        <div class="stats-grid">${stats}
          <span class="total">Total</span><span class="v total">${total}</span><span></span></div>
        <h4>Habilidades</h4>
        <div class="abil">${abilities}</div>
        <div class="evo"><h4>Linha evolutiva</h4>${evoHTML(data, d.id)}</div>
        ${folio(p)}
      </div>`;
  }

  function statColor(v) {
    if (v < 50) return '#e57373';
    if (v < 80) return '#f0b04f';
    if (v < 110) return '#c8c84a';
    if (v < 140) return '#7cc46a';
    return '#3fa7a0';
  }

  function fillFace(el, p) {
    const html = p >= 0 ? pageHTML(p) : null;
    el.classList.toggle('empty', html == null);
    el.dataset.page = html == null ? '' : p;
    el.innerHTML = html || '';
    if (p === 0) syncBattle();
  }

  function refreshPage(p) {
    document.querySelectorAll(`[data-page="${p}"]`).forEach(el => { el.innerHTML = pageHTML(p); });
  }

  // ---------- Livro / folhear ----------
  // Cada virada cria "folhas" 3D animadas quadro a quadro (requestAnimationFrame),
  // com luz e sombra que mudam conforme o ângulo, sombra projetada na página de
  // baixo, folheio rápido de várias folhas em saltos longos e arrastar com o mouse/dedo.
  const book = $('book'), wrap = $('bookWrap');
  const leftEl = $('pageLeft'), rightEl = $('pageRight');
  let single = false;
  let spread = 0;
  let busy = false;      // há uma virada em andamento
  let queued = null;     // próximo destino pedido durante a virada
  let drag = null;       // estado do arraste manual
  let suppressClick = false;

  const FLIP_MS = 1000, RIFFLE_MS = 560, RIFFLE_GAP = 95;
  const maxSpread = () => single ? pages.length - 1 : Math.floor(pages.length / 2);
  const toSpread = p => single ? p : Math.floor((p + 1) / 2);
  const leftOf = s => single ? -1 : 2 * s - 1;
  const rightOf = s => single ? s : 2 * s;
  const clamp01 = x => Math.max(0, Math.min(1, x));
  const ease = x => x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  const pageW = () => single ? 550 : 550;

  function renderSpread() {
    fillFace(leftEl, leftOf(spread));
    fillFace(rightEl, rightOf(spread));
    afterChange();
  }

  // Cria uma folha. front/back = índice de página, ou null para papel em branco.
  function makeLeaf(front, back, order) {
    const el = document.createElement('div');
    el.className = 'leaf';
    el.innerHTML = '<div class="face front"></div><div class="face back"></div>';
    const [f, b] = el.children;
    for (const [face, p] of [[f, front], [b, back]]) {
      if (p == null) face.classList.add('blank');
      else fillFace(face, p);
      face.insertAdjacentHTML('beforeend', '<div class="lit"></div><div class="curl"></div>');
    }
    el.order = order;
    el.cast = document.createElement('div');
    el.cast.className = 'cast';
    book.appendChild(el.cast);
    book.appendChild(el);
    return el;
  }

  function removeLeaf(el) { el.cast.remove(); el.remove(); }

  // a = 0 (folha deitada à direita) … 180 (deitada à esquerda)
  function setLeafAngle(el, a) {
    const t = a / 180, s = Math.sin(t * Math.PI);
    // a folha "levanta" do papel e se curva levemente no meio da virada
    el.style.transform = `translateZ(${s * 26}px) rotateY(${-a}deg) skewY(${-s * 1.6}deg)`;
    // ordem de empilhamento: quem ainda está à direita fica por cima na ordem inversa
    el.style.zIndex = a < 90 ? 200 - el.order : 200 + el.order;
    if (single) el.style.opacity = a > 95 ? clamp01(1 - (a - 95) / 60) : 1;

    // luz: a frente escurece ao se afastar da luz; o verso clareia ao assentar
    const d = clamp01(a / 90), e = clamp01((180 - a) / 90);
    const [litF, curlF] = el.children[0].querySelectorAll('.lit, .curl');
    const [litB, curlB] = el.children[1].querySelectorAll('.lit, .curl');
    litF.style.background = `linear-gradient(to right, rgba(0,0,0,${.06 + d * .3}) 0%, rgba(0,0,0,${d * .12}) 35%, rgba(0,0,0,${d * .45}) 100%)`;
    litB.style.background = `linear-gradient(to left, rgba(0,0,0,${.06 + e * .3}) 0%, rgba(0,0,0,${e * .12}) 35%, rgba(0,0,0,${e * .45}) 100%)`;
    // faixa de brilho que corre pela folha, simulando a curvatura do papel
    const hx = 30 + t * 50;
    curlF.style.background = `linear-gradient(to right, transparent ${hx - 22}%, rgba(255,255,255,${s * .38}) ${hx}%, rgba(0,0,0,${s * .16}) ${hx + 14}%, transparent ${hx + 30}%)`;
    curlB.style.background = `linear-gradient(to left, transparent ${108 - hx - 22}%, rgba(255,255,255,${s * .3}) ${108 - hx}%, rgba(0,0,0,${s * .16}) ${108 - hx + 14}%, transparent ${108 - hx + 30}%)`;

    // sombra projetada sobre a página de baixo, logo além da borda da folha
    const W = pageW(), spine = single ? 0 : W;
    const edge = spine + W * Math.cos(t * Math.PI);
    const sw = s * W * .5;
    const c = el.cast.style;
    c.opacity = single && a > 90 ? 0 : 1;
    c.width = `${sw}px`;
    c.zIndex = 150;
    if (a <= 90) {
      c.left = `${edge}px`;
      c.background = `linear-gradient(to right, rgba(0,0,0,${s * .38}), rgba(0,0,0,0))`;
    } else {
      c.left = `${edge - sw}px`;
      c.background = `linear-gradient(to left, rgba(0,0,0,${s * .38}), rgba(0,0,0,0))`;
    }
  }

  function animateLeaf(el, from, to, ms, delay = 0) {
    return new Promise(res => {
      setLeafAngle(el, from);
      const start = performance.now() + delay;
      const step = now => {
        const k = clamp01((now - start) / ms);
        setLeafAngle(el, from + (to - from) * ease(k));
        k < 1 ? requestAnimationFrame(step) : res();
      };
      requestAnimationFrame(step);
    });
  }

  // Monta as folhas de uma virada de `from` para `target` (sem animar).
  function prepareFlip(from, target, count) {
    const fwd = target > from;
    const leaves = [];
    for (let i = 0; i < count; i++) {
      const first = i === 0, last = i === count - 1;
      let front = null, back = null;
      if (fwd) {
        if (first) front = rightOf(from);
        if (last && !single) back = leftOf(target);
      } else {
        if (first && !single) back = leftOf(from);
        if (last) front = rightOf(target);
      }
      leaves.push(makeLeaf(front, back, i));
    }
    // páginas fixas que ficam por baixo das folhas
    if (fwd) fillFace(rightEl, rightOf(target));
    else if (!single) fillFace(leftEl, leftOf(target));
    leaves.forEach(l => setLeafAngle(l, fwd ? 0 : 180));
    return leaves;
  }

  function finishFlip(leaves, target) {
    leaves.forEach(removeLeaf);
    spread = target;
    renderSpread();
  }

  async function flipTo(target) {
    target = Math.max(0, Math.min(maxSpread(), target));
    if (busy || drag) { queued = target; return; }
    if (target === spread) return;
    busy = true;
    const from = spread, fwd = target > from;
    const count = Math.min(Math.abs(target - from), 6);
    const leaves = prepareFlip(from, target, count);
    spread = target;
    afterChange();
    playFlipSound(count);
    const fast = count > 1;
    await Promise.all(leaves.map((l, i) => {
      const ms = fast && i < count - 1 ? RIFFLE_MS : (fast ? RIFFLE_MS + 250 : FLIP_MS);
      return animateLeaf(l, fwd ? 0 : 180, fwd ? 180 : 0, ms, i * RIFFLE_GAP);
    }));
    finishFlip(leaves, target);
    busy = false;
    if (queued != null) { const q = queued; queued = null; flipTo(q); }
  }

  // ---------- Arrastar a página com o mouse ou o dedo ----------
  function pointerAngle(x) {
    const r = book.getBoundingClientRect();
    if (single) return (1 - clamp01((x - r.left) / r.width)) * 180;
    const W = r.width / 2, ratio = Math.max(-1, Math.min(1, (x - (r.left + W)) / W));
    return Math.acos(ratio) * 180 / Math.PI;
  }

  function bindDrag() {
    let start = null;
    book.addEventListener('pointerdown', e => {
      if (busy || e.button !== 0) return;
      if (e.target.closest('a, button, input, [data-goto]')) return;
      const page = e.target.closest('.page');
      if (!page || page.classList.contains('empty')) return;
      let fwd = page === rightEl;
      if (single) {
        const r = page.getBoundingClientRect();
        fwd = e.clientX - r.left > r.width * 0.3;
      }
      start = { x: e.clientX, y: e.clientY, fwd, id: e.pointerId };
    });

    book.addEventListener('pointermove', e => {
      if (!start || e.pointerId !== start.id) return;
      if (!drag) {
        if (Math.abs(e.clientX - start.x) < 10 || Math.abs(e.clientX - start.x) < Math.abs(e.clientY - start.y)) return;
        const target = spread + (start.fwd ? 1 : -1);
        if (target < 0 || target > maxSpread()) { start = null; return; }
        book.setPointerCapture(e.pointerId);
        const [leaf] = prepareFlip(spread, target, 1);
        drag = { leaf, from: spread, target, fwd: start.fwd, a: start.fwd ? 0 : 180, hist: [] };
        book.classList.add('dragging');
        playFlipSound(1, 0.6);
      }
      drag.a = pointerAngle(e.clientX);
      if (drag.fwd && !single) drag.a = Math.max(drag.a, 2);
      setLeafAngle(drag.leaf, drag.a);
      drag.hist.push([e.timeStamp, e.clientX]);
      if (drag.hist.length > 5) drag.hist.shift();
    });

    const end = async e => {
      if (!start || (e && e.pointerId !== start.id)) return;
      start = null;
      if (!drag) return;
      const d = drag;
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 0);
      book.classList.remove('dragging');
      // velocidade do gesto (px/ms): um "peteleco" também vira a página
      const h = d.hist, v = h.length > 1 ? (h[h.length - 1][1] - h[0][1]) / Math.max(1, h[h.length - 1][0] - h[0][0]) : 0;
      const limit = single ? 60 : 90;
      const done = d.fwd ? (d.a > limit || v < -0.6) : (d.a < 180 - limit || v > 0.6);
      const goal = done === d.fwd ? 180 : 0;
      const ms = 250 + Math.abs(goal - d.a) / 180 * 600;
      busy = true;
      await animateLeaf(d.leaf, d.a, goal, ms);
      if (done) finishFlip([d.leaf], d.target);
      else finishFlip([d.leaf], d.from); // volta: restaura as páginas originais
      drag = null;
      busy = false;
      if (queued != null) { const q = queued; queued = null; flipTo(q); }
    };
    book.addEventListener('pointerup', end);
    book.addEventListener('pointercancel', end);
  }

  // ---------- Som de papel (sintetizado, sem arquivos) ----------
  let audioCtx = null, noiseBuf = null;
  let soundOn = localStorage.getItem('pokebook-sound') !== 'off';
  function playFlipSound(count = 1, vol = 1) {
    if (!soundOn) return;
    try {
      audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
      if (!noiseBuf) {
        noiseBuf = audioCtx.createBuffer(1, audioCtx.sampleRate * 0.6, audioCtx.sampleRate);
        const ch = noiseBuf.getChannelData(0);
        for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
      }
      const n = Math.min(count, 6);
      for (let i = 0; i < n; i++) {
        const t0 = audioCtx.currentTime + i * (RIFFLE_GAP / 1000);
        const dur = n > 1 ? 0.22 : 0.42;
        const src = audioCtx.createBufferSource();
        src.buffer = noiseBuf;
        const bp = audioCtx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.Q.value = 0.9;
        bp.frequency.setValueAtTime(3200, t0);
        bp.frequency.exponentialRampToValueAtTime(900, t0 + dur);
        const g = audioCtx.createGain();
        const peak = 0.22 * vol * (n > 1 ? 0.7 : 1);
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(peak, t0 + dur * 0.25);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        src.connect(bp).connect(g).connect(audioCtx.destination);
        src.start(t0, Math.random() * 0.15, dur + 0.05);
      }
    } catch { /* áudio indisponível */ }
  }
  function updateSoundBtn() {
    const b = $('btnSound');
    if (!b) return;
    b.textContent = soundOn ? '🔊' : '🔇';
    b.title = soundOn ? 'Som de folhear: ligado' : 'Som de folhear: desligado';
  }

  // espessura das pilhas de folhas de cada lado, conforme o avanço no livro
  function updateStacks() {
    const prog = maxSpread() ? spread / maxSpread() : 0;
    const layers = (n, dir) => {
      const out = [];
      for (let i = 1; i <= n; i++) out.push(`${dir * i * 1.5}px ${i * 0.6}px 0 ${i % 2 ? '#e8dcc0' : '#f6efdc'}`);
      out.push(`${dir * (n * 1.5 + 4)}px ${n * 0.6 + 6}px 16px rgba(0,0,0,.45)`);
      return out.join(', ');
    };
    leftEl.style.boxShadow = layers(Math.round(1 + prog * 7), -1);
    rightEl.style.boxShadow = layers(Math.round(1 + (1 - prog) * 7), 1);
  }

  const next = () => flipTo(spread + 1);
  const prev = () => flipTo(spread - 1);
  const goPage = p => flipTo(toSpread(p));

  function afterChange() {
    const l = leftOf(spread), r = rightOf(spread);
    const vis = [l, r].filter(p => p >= 0 && p < pages.length);
    const lbl = vis.map(p => p === 0 ? 'Capa' : p === pages.length - 1 ? 'Contracapa' : p).join('–');
    updateStacks();
    $('pageInfo').textContent = `Pág. ${lbl} de ${pages.length - 1}`;

    // aba ativa
    const cur = vis.length ? vis[vis.length - 1] : 0;
    let g = -1;
    gens.forEach((gg, i) => { if (cur >= gg.start) g = i; });
    document.querySelectorAll('#tabs button').forEach((b, i) => b.classList.toggle('active', i === g));

    // pré-carrega as próximas páginas
    const base = Math.max(0, Math.min(...vis.concat([pages.length])));
    for (let p = base - 2; p <= base + 8; p++) {
      const d = pages[p];
      if (d && d.k === 'poke') loadPoke(d.id).catch(() => {});
    }
    if (location.hash !== `#p${cur}`) history.replaceState(null, '', `#p${cur}`);
  }

  // ---------- Layout responsivo ----------
  function layout() {
    const wasSingle = single;
    const stage = $('stage');
    const vw = stage.clientWidth, vh = stage.clientHeight;
    single = vw < 820 || vw / vh < 1.05;
    book.classList.toggle('single', single);
    wrap.classList.toggle('single', single);
    const bw = (single ? 550 : 1100) + (single ? 0 : 100);
    const bh = 720 + (single ? 44 : 0);
    const scale = Math.min((vw - 24) / bw, (vh - 16) / bh, 1.25);
    wrap.style.transform = `scale(${scale})${single ? ' translateY(22px)' : ' translateX(-45px)'}`;
    if (wasSingle !== single && pages.length) {
      const cur = wasSingle ? spread : Math.max(0, rightOf(spread) < pages.length ? rightOf(spread) : leftOf(spread));
      spread = toSpread(single ? cur : cur);
      renderSpread();
    }
  }

  // ---------- Interação ----------
  function bindEvents() {
    book.addEventListener('click', e => {
      if (suppressClick) return;
      const retry = e.target.closest('[data-retry]');
      if (retry) { e.stopPropagation(); refreshPage(Number(retry.dataset.retry)); return; }
      if (e.target.closest('[data-newbattle]')) { runBattle(); return; }
      const link = e.target.closest('[data-goto]');
      if (link) { e.preventDefault(); goPage(Number(link.dataset.goto)); return; }
      const page = e.target.closest('.page');
      if (!page || page.classList.contains('empty')) return;
      if (single) {
        const r = page.getBoundingClientRect();
        (e.clientX - r.left < r.width * 0.3) ? prev() : next();
      } else page === rightEl ? next() : prev();
    });

    document.addEventListener('keydown', e => {
      if (e.target.tagName === 'INPUT') return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown') next();
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') prev();
      else if (e.key === 'Home') flipTo(0);
      else if (e.key === 'End') flipTo(maxSpread());
    });

    bindDrag();
    updateSoundBtn();
    $('btnSound').onclick = () => {
      soundOn = !soundOn;
      localStorage.setItem('pokebook-sound', soundOn ? 'on' : 'off');
      updateSoundBtn();
      if (soundOn) playFlipSound(1);
    };

    $('btnNext').onclick = next;
    $('btnPrev').onclick = prev;
    $('btnFirst').onclick = () => flipTo(0);
    $('btnToc').onclick = () => goPage(1);

    $('searchForm').addEventListener('submit', e => {
      e.preventDefault();
      const q = $('searchInput').value.trim().toLowerCase();
      if (!q) return;
      const num = parseInt(q.replace(/^#|^nº\s*/i, ''), 10);
      let hit = !isNaN(num) && pageById[num] != null ? num : null;
      if (hit == null) {
        const clean = q.replace(/^\d+\s*[-·]\s*/, '').replace(/\s+/g, '-');
        const s = nameIndex.find(x => x.name === clean) || nameIndex.find(x => x.name.startsWith(clean)) || nameIndex.find(x => x.name.includes(clean));
        if (s) hit = s.id;
      }
      if (hit != null) { goPage(pageById[hit]); $('searchInput').blur(); }
      else $('searchInput').animate([{ transform: 'translateX(-6px)' }, { transform: 'translateX(6px)' }, { transform: 'none' }], 250);
    });

    window.addEventListener('resize', layout);
  }

  function buildChrome() {
    $('tabs').innerHTML = gens.map(g => `
      <button style="--gc:${g.color}" data-gen="${g.idx}"
        title="${genLabel(g)} — ${esc(REGIONS[g.region] || cap(g.region))} · ${g.species.length} Pokémon · p. ${g.start}">
        <b>${ROMAN[g.idx]}</b><small>${esc(REGIONS[g.region] || '')}</small><i>${g.species.length}</i></button>`).join('');
    $('tabs').addEventListener('click', e => {
      const b = e.target.closest('[data-gen]');
      if (b) goPage(gens[Number(b.dataset.gen)].start);
    });
    $('pokeList').innerHTML = nameIndex.map(s => `<option value="${pad(s.id)} - ${esc(cap(s.name))}">`).join('');
  }

  function setLoader(msg) { $('loaderText').textContent = msg; }

  // ---------- Início ----------
  async function init() {
    try {
      const data = await loadStructure();
      buildPages(data);
    } catch (err) {
      setLoader('Não foi possível conectar à PokeAPI. Verifique sua internet e recarregue a página.');
      console.error(err);
      return;
    }
    buildChrome();
    bindEvents();
    $('loader').classList.add('hidden');
    wrap.classList.remove('hidden');
    const m = location.hash.match(/^#p(\d+)$/);
    layout();
    spread = m ? Math.min(maxSpread(), toSpread(Number(m[1]))) : 0;
    renderSpread();
    runBattle();
  }

  init();
})();
