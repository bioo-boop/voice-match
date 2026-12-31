// 녹음과 불러온 파일은 이 변수들(메모리)에만 있다. 저장하거나 전송하는 코드는 두지 않는다.
(function () {
  const $ = id => document.getElementById(id);
  const MAX_SEC = 8;
  const MINE = { id: 'mine', name: '내 목록', lines: [] };
  let character, line;
  const LABEL = { timbre: '음색', pitch: '음높이', phonation: '발성', prosody: '억양·속도' };
  const MESSAGES = [[95, '거의 똑같아요!'], [85, '놀라울 정도로 비슷해요!'], [70, '꽤 닮았어요!'],
    [50, '조금 더 연습해 보세요!'], [0, '아직 연습이 필요해요!']];

  let ctx, ref, refFeat, mine = null, loaded = null, playing = null, rec = null, last = null;

  function audio() {
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state !== 'running') ctx.resume();
    return ctx;
  }
  function stopPlay() { if (playing) { playing.onended = null; playing.stop(); playing = null; } }
  function play(x) {
    stopPlay();
    const c = audio(), b = c.createBuffer(1, x.length, VM.SR), s = c.createBufferSource();
    b.copyToChannel(x, 0);
    s.buffer = b; s.connect(c.destination); s.onended = () => { playing = null; };
    s.start(); playing = s;
  }
  async function to16k(buffer) {
    const o = new OfflineAudioContext(1, Math.max(1, Math.ceil(buffer.duration * VM.SR)), VM.SR);
    const s = o.createBufferSource();
    s.buffer = buffer; s.connect(o.destination); s.start();
    return (await o.startRendering()).getChannelData(0);
  }
  function status(text, error) {
    $('status').textContent = text;
    $('status').classList.toggle('error', !!error);
  }
  function drawWave(canvas, x, from, to) {
    const g = canvas.getContext('2d'), w = canvas.width, h = canvas.height;
    g.clearRect(0, 0, w, h);
    for (let i = 0; i < w; i += 5) {
      const a = Math.floor(i / w * x.length), b = Math.floor((i + 5) / w * x.length);
      let p = 0;
      for (let j = a; j < b; j++) p = Math.max(p, Math.abs(x[j]));
      const t = i / w * x.length / VM.SR;
      g.fillStyle = from === undefined || (t >= from && t <= to) ? '#5b43c4' : '#d5cdf0';
      const y = Math.max(3, p * h);
      g.fillRect(i, (h - y) / 2, 3, y);
    }
  }

  function setReference(x, script) {
    const error = VM.check(x);
    const f = error ? null : VM.extract(x);
    if (error || f.voicedCount < 8) return error || '이 구간에서 목소리를 찾지 못했어요. 다른 구간을 골라 주세요.';
    ref = x; refFeat = f;
    $('script').textContent = script;
    return null;
  }

  // ---------- 녹음 ----------
  const WORKLET = `registerProcessor('pcm', class extends AudioWorkletProcessor {
    process(i) { if (i[0][0]) this.port.postMessage(i[0][0].slice()); return true; } });`;

  async function startRec() {
    stopPlay();
    mine = null;
    if (!navigator.mediaDevices || !window.AudioWorkletNode)
      return status('이 브라우저에서는 녹음할 수 없어요. 최신 Chrome이나 Safari로 열어 주세요.', true);
    $('rec').disabled = true;
    let stream;
    try {
      const c = audio();
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
      if (!c.pcmReady) {
        const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
        await c.audioWorklet.addModule(url);
        URL.revokeObjectURL(url);
        c.pcmReady = true;
      }
      const src = c.createMediaStreamSource(stream), node = new AudioWorkletNode(c, 'pcm');
      rec = { stream, src, node, chunks: [], length: 0, peaks: [] };
      const me = rec;
      node.port.onmessage = e => {
        if (rec !== me) return;
        me.chunks.push(e.data); me.length += e.data.length;
        let p = 0;
        for (const v of e.data) p = Math.max(p, Math.abs(v));
        me.peaks.push(p);
        if (me.length / c.sampleRate >= MAX_SEC) stopRec();
      };
      src.connect(node);
      node.connect(c.destination); // 출력은 무음이며, 처리가 계속 돌게 하려고 연결한다
      $('rec').classList.add('on');
      $('rec').setAttribute('aria-label', '녹음 끝내고 점수 보기');
      $('listen').disabled = true;
      requestAnimationFrame(liveWave);
    } catch (e) {
      if (stream) stream.getTracks().forEach(t => t.stop());
      rec = null;
      status(e.name === 'NotAllowedError' ? '마이크가 막혀 있어요. 주소창의 마이크 권한을 허용해 주세요.'
        : e.name === 'NotFoundError' ? '마이크를 찾지 못했어요. 연결을 확인해 주세요.'
        : '녹음을 시작하지 못했어요. 다시 눌러 주세요.', true);
    }
    $('rec').disabled = false;
  }

  function liveWave() {
    if (!rec) return;
    const cv = $('wave'), g = cv.getContext('2d'), n = cv.width / 5, p = rec.peaks;
    g.clearRect(0, 0, cv.width, cv.height);
    g.fillStyle = '#e5484d';
    for (let i = 0; i < n; i++) {
      const a = p.length - (n - i) * 3;
      const v = a < 0 ? 0 : Math.max(p[a] || 0, p[a + 1] || 0, p[a + 2] || 0);
      const y = Math.max(3, Math.min(1, v * 1.5) * cv.height);
      g.fillRect(i * 5, (cv.height - y) / 2, 3, y);
    }
    status((rec.length / ctx.sampleRate).toFixed(1) + '초 · 다시 누르면 점수가 나와요');
    requestAnimationFrame(liveWave);
  }

  function release() {
    const r = rec;
    rec = null;
    if (!r) return null;
    r.stream.getTracks().forEach(t => t.stop());
    r.src.disconnect(); r.node.disconnect(); r.node.port.onmessage = null;
    $('rec').classList.remove('on');
    $('rec').setAttribute('aria-label', '녹음 시작');
    $('listen').disabled = false;
    return r;
  }

  async function stopRec() {
    const r = release();
    if (!r) return;
    if (!r.length) return status('소리가 들어오지 않았어요. 다시 녹음해 주세요.', true);
    $('rec').disabled = true;
    status('채점하고 있어요');
    const b = ctx.createBuffer(1, r.length, ctx.sampleRate), d = b.getChannelData(0);
    let o = 0;
    for (const c of r.chunks) { d.set(c, o); o += c.length; }
    try { grade(await to16k(b)); }
    catch (e) { console.error(e); status('채점하지 못했어요. 다시 녹음해 주세요.', true); }
    $('rec').disabled = false;
  }

  // ---------- 채점과 결과 ----------
  function grade(x) {
    drawWave($('wave'), x);
    const error = VM.check(x);
    if (error) return status(error, true);
    const f = VM.extract(x);
    if (f.voicedCount < 8) return status('목소리를 찾지 못했어요. 조용한 곳에서 다시 녹음해 주세요.', true);
    mine = x;
    showResult(VM.compare(refFeat, f));
  }

  function tip(r) {
    const [worst, score] = Object.entries(r.scores).filter(e => e[0] !== 'prosody').sort((a, b) => a[1] - b[1])[0], d = r.detail;
    if (score >= 85) return '목소리 톤이 고르게 비슷해요.';
    if (worst === 'pitch') return `목소리를 ${Math.max(1, Math.round(Math.abs(d.pitchDiff)))}반음쯤 ${d.pitchDiff < 0 ? '높여' : '낮춰'} 보세요.`;
    if (worst === 'phonation') return d.tiltDiff < 0 ? '더 또렷하고 힘 있게 소리 내 보세요.' : '힘을 조금 빼고 부드럽게 소리 내 보세요.';
    return '입 모양과 소리를 내는 위치를 바꿔 보세요.';
  }

  function showResult(r) {
    last = { title: character.name + ' · ' + line.name, total: r.total, scores: r.scores, message: MESSAGES.find(m => r.total >= m[0])[1] };
    $('what').textContent = last.title;
    $('message').textContent = last.message;
    $('tip').textContent = tip(r);
    $('bars').innerHTML = Object.keys(LABEL).map(k => {
      const v = Math.round(r.scores[k]);
      return `<div class="bar"><span>${LABEL[k]}</span><i><svg viewBox="0 0 100 10" preserveAspectRatio="none"><rect width="${v}" height="10" fill="#5b43c4"/></svg></i><em>${v}</em></div>`;
    }).join('');
    $('play').hidden = true; $('result').hidden = false;
    scrollTo(0, 0);
    // 점수는 한 번만 올라가고 멈춘다
    $('total').textContent = r.total;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t0 = performance.now();
    (function up(t) {
      const p = Math.max(0, Math.min(1, (t - t0) / 900));
      $('total').textContent = Math.round(r.total * (1 - (1 - p) ** 3));
      if (p < 1) requestAnimationFrame(up);
    })(t0);
  }

  function again() {
    stopPlay();
    mine = null; last = null;
    $('wave').getContext('2d').clearRect(0, 0, 640, 120);
    status('버튼을 누르고 따라 해 보세요');
    $('result').hidden = true; $('play').hidden = false;
    scrollTo(0, 0);
  }

  // 결과 이미지에는 점수만 들어가고 음성은 들어가지 않는다.
  function card() {
    const c = document.createElement('canvas'), g = c.getContext('2d');
    c.width = c.height = 1080;
    g.fillStyle = '#fff8ec'; g.fillRect(0, 0, 1080, 1080);
    g.textAlign = 'center';
    const text = (s, y, size, color) => {
      g.fillStyle = color || '#2d2350';
      g.font = `800 ${size}px system-ui, "Malgun Gothic", sans-serif`;
      g.fillText(s, 540, y);
    };
    text('VOICE MATCH', 130, 48);
    text(last.total + '점', 430, 260, '#5b43c4');
    text(last.message, 540, 60);
    text(last.title.length > 22 ? last.title.slice(0, 21) + '…' : last.title, 605, 36, '#6b628a');
    Object.keys(LABEL).forEach((k, i) => {
      const y = 670 + i * 85, v = Math.round(last.scores[k]);
      g.textAlign = 'left'; g.font = '700 38px system-ui, "Malgun Gothic", sans-serif';
      g.fillStyle = '#2d2350'; g.fillText(LABEL[k], 150, y); g.fillText(v, 880, y);
      g.fillStyle = '#e9e2ff'; g.fillRect(360, y - 28, 480, 28);
      g.fillStyle = '#5b43c4'; g.fillRect(360, y - 28, 4.8 * v, 28);
      g.textAlign = 'center';
    });
    return new Promise(ok => c.toBlob(b => ok(new File([b], 'voice-match.png', { type: 'image/png' })), 'image/png'));
  }
  async function save() {
    const url = URL.createObjectURL(await card()), a = document.createElement('a');
    a.href = url; a.download = 'voice-match.png'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  async function share() {
    const file = await card();
    if (!navigator.canShare || !navigator.canShare({ files: [file] })) return save();
    try { await navigator.share({ files: [file], text: `VOICE MATCH ${last.total}점!` }); }
    catch (e) { if (e.name !== 'AbortError') save(); }
  }

  // ---------- 캐릭터와 도전 고르기 ----------
  function button(label, on, click, icon) {
    const b = document.createElement('button');
    if (icon) b.innerHTML = `<svg aria-hidden="true"><use href="#c-${icon}"/></svg>`;
    b.append(label);
    b.setAttribute('aria-pressed', on);
    b.onclick = click;
    return b;
  }
  function choose(c, l) {
    if (rec) return;
    stopPlay();
    const x = c === MINE ? l.audio.slice(Math.floor(l.from * VM.SR), Math.floor(l.to * VM.SR)) : VM.voice(c, l);
    const error = setReference(x, c === MINE ? l.name : l.script);
    character = c; line = l; mine = null;
    $('hero').setAttribute('href', '#c-' + c.id);
    $('tabs').replaceChildren(...[...CHARACTERS, ...(MINE.lines.length ? [MINE] : [])]
      .map(k => button(k.name, k === c, () => choose(k, k.lines[0]), k.id)));
    $('lines').replaceChildren(...c.lines.map(k => button(k.name, k === l, () => choose(c, k))));
    $('wave').getContext('2d').clearRect(0, 0, 640, 120);
    $('listen').disabled = $('rec').disabled = !!error;
    if (error) { $('script').textContent = l.name; $('own').open = true; }
    status(error ? '이 구간은 원본으로 쓸 수 없어요. 아래에서 구간을 바꿔 주세요.' : '버튼을 누르고 따라 해 보세요', error);
    $('cut').hidden = c !== MINE;
    if (c === MINE) {
      loaded = l.audio;
      $('from').max = $('to').max = l.audio.length / VM.SR;
      $('from').value = l.from; $('to').value = l.to; $('line').value = l.name;
      drawCut();
    }
    return !error;
  }

  // ---------- 내 파일 ----------
  function cutRange() { return [+$('from').value, +$('to').value]; }
  function drawCut() {
    const [a, b] = cutRange();
    $('fromOut').textContent = a.toFixed(2) + '초'; $('toOut').textContent = b.toFixed(2) + '초';
    drawWave($('refwave'), loaded, a, b);
  }
  $('file').onchange = async e => {
    const files = [...e.target.files], added = [], failed = [];
    if (!files.length) return;
    status('파일을 읽고 있어요');
    for (const f of files) {
      try {
        if (f.size > 50e6) throw new Error('size');
        const x = await to16k(await audio().decodeAudioData(await f.arrayBuffer()));
        added.push({ name: f.name.replace(/\.[^.]+$/, '').slice(0, 40), audio: x, from: 0, to: Math.min(x.length / VM.SR, MAX_SEC) });
      } catch (err) { failed.push(f.name); }
    }
    e.target.value = '';
    MINE.lines.push(...added);
    const good = added.length ? choose(MINE, added[0]) : true;
    if (failed.length) status('읽지 못한 파일: ' + failed.join(', ') + ' (50MB 이하 mp3, wav, m4a로 해 보세요)', true);
    else if (good) { status(added.length + '개를 불러왔어요. 듣고 따라 해 보세요'); scrollTo(0, 0); }
  };
  $('from').oninput = () => { if (+$('from').value > +$('to').value - .3) $('to').value = +$('from').value + .3; drawCut(); };
  $('to').oninput = () => { if (+$('to').value < +$('from').value + .3) $('from').value = +$('to').value - .3; drawCut(); };
  $('apply').onclick = () => {
    const [a, b] = cutRange();
    if (b - a > MAX_SEC + .01) return status(MAX_SEC + '초 이하로 골라 주세요.', true);
    line.from = a; line.to = b; line.name = $('line').value.trim() || line.name;
    if (!choose(MINE, line)) return;
    play(ref);
    scrollTo(0, 0);
  };

  $('listen').onclick = $('hearRef').onclick = () => play(ref);
  $('hearMine').onclick = () => mine && play(mine);
  $('rec').onclick = () => rec ? stopRec() : startRec();
  $('again').onclick = again;
  $('save').onclick = save;
  $('share').onclick = share;
  // 페이지를 떠나면 마이크를 끄고 음성을 비운다
  addEventListener('pagehide', () => { release(); stopPlay(); mine = null; loaded = null; MINE.lines = []; });
  addEventListener('pageshow', e => { if (e.persisted) location.reload(); });

  choose(CHARACTERS[0], CHARACTERS[0].lines[0]);
})();
