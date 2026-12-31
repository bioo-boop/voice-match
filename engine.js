// VOICE MATCH 채점 엔진. 입력은 모두 16kHz 모노 Float32Array. 랜덤값을 쓰지 않는다.
(function () {
  const SR = 16000, HOP = 160, NFFT = 512, YIN_W = 512, TAU_MAX = 200, TAU_MIN = 13;
  const VERSION = 'dsp-0.3';

  // 톤 중심 비중. 억양과 속도는 거의 반영하지 않는다.
  const WEIGHTS = { timbre: 0.45, pitch: 0.25, phonation: 0.25, prosody: 0.05 };

  // 거리 → 점수 기준점. good = 95점, base = 40점.
  // 합성음으로 잡은 임시값이며, 실제 녹음을 모으면 다시 맞춰야 한다.
  const CALIBRATION = {
    timbre: { good: 2.5, base: 11 },
    pitch: { good: 1, base: 9 },
    prosody: { good: 0.6, base: 4 },
    phonation: { good: 0.3, base: 1.6 },
  };

  const median = a => {
    if (!a.length) return 0;
    const s = Array.from(a).sort((x, y) => x - y), m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  const quantile = (a, q) => {
    const s = Array.from(a).sort((x, y) => x - y);
    return s[Math.min(s.length - 1, Math.floor(q * s.length))];
  };
  const mean = a => a.reduce((x, y) => x + y, 0) / (a.length || 1);

  function frameDb(x) {
    const out = [];
    for (let i = 0; i + 400 <= x.length; i += HOP) {
      let e = 0;
      for (let j = 0; j < 400; j++) e += x[i + j] * x[i + j];
      out.push(10 * Math.log10(e / 400 + 1e-10));
    }
    return out;
  }

  function trim(x) {
    const db = frameDb(x);
    if (!db.length) return x.slice(0, 0);
    const th = Math.max(quantile(db, 0.98) - 32, -60);
    let a = db.findIndex(v => v > th), b = db.length - 1;
    if (a < 0) return x.slice(0, 0);
    while (b > a && db[b] <= th) b--;
    return x.slice(Math.max(0, a * HOP - 320), Math.min(x.length, b * HOP + 400 + 320));
  }

  function normalize(x) {
    let e = 0;
    for (const v of x) e += v * v;
    const g = 0.1 / Math.sqrt(e / x.length + 1e-12);
    return x.map(v => v * g);
  }

  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = -2 * Math.PI / len;
      for (let k = 0; k < len / 2; k++) {
        const c = Math.cos(ang * k), s = Math.sin(ang * k);
        for (let i = k; i < n; i += len) {
          const j = i + len / 2;
          const r = re[j] * c - im[j] * s, m = re[j] * s + im[j] * c;
          re[j] = re[i] - r; im[j] = im[i] - m; re[i] += r; im[i] += m;
        }
      }
    }
  }

  const NMEL = 26, NCEP = 12;
  const melBank = (() => {
    const mel = f => 2595 * Math.log10(1 + f / 700), inv = m => 700 * (10 ** (m / 2595) - 1);
    const lo = mel(80), hi = mel(7600), pts = [];
    for (let i = 0; i < NMEL + 2; i++) pts.push(inv(lo + (hi - lo) * i / (NMEL + 1)) * NFFT / SR);
    return Array.from({ length: NMEL }, (_, m) => {
      const w = [];
      for (let k = 0; k <= NFFT / 2; k++) {
        const v = Math.min((k - pts[m]) / (pts[m + 1] - pts[m]), (pts[m + 2] - k) / (pts[m + 2] - pts[m + 1]));
        if (v > 0) w.push([k, v]);
      }
      return w;
    });
  })();
  const win = Float32Array.from({ length: 400 }, (_, i) => 0.54 - 0.46 * Math.cos(2 * Math.PI * i / 399));

  // YIN: 주기성이 가장 뚜렷한 지연값으로 F0를 구한다.
  function yin(x, start) {
    const d = new Float64Array(TAU_MAX + 1), c = new Float64Array(TAU_MAX + 1);
    let run = 0;
    c[0] = 1;
    for (let t = 1; t <= TAU_MAX; t++) {
      let s = 0;
      for (let j = 0; j < YIN_W; j++) {
        const v = (x[start + j] || 0) - (x[start + j + t] || 0);
        s += v * v;
      }
      d[t] = s; run += s;
      c[t] = run > 0 ? s * t / run : 1;
    }
    let best = -1;
    for (let t = TAU_MIN; t < TAU_MAX; t++) {
      if (c[t] < 0.15) {
        while (t + 1 < TAU_MAX && c[t + 1] < c[t]) t++;
        best = t; break;
      }
    }
    if (best < 0) {
      best = TAU_MIN;
      for (let t = TAU_MIN; t < TAU_MAX; t++) if (c[t] < c[best]) best = t;
    }
    const a = c[best - 1], b = c[best], e = c[best + 1], den = a - 2 * b + e;
    const shift = den > 1e-12 ? Math.max(-0.5, Math.min(0.5, 0.5 * (a - e) / den)) : 0;
    return { f0: SR / (best + shift), ap: Math.max(b, 0) };
  }

  function extract(raw) {
    const x = normalize(trim(raw));
    const db = frameDb(x), top = quantile(db, 0.95), frames = [];
    for (let i = 0; i < db.length; i++) {
      const s = i * HOP, re = new Float64Array(NFFT), im = new Float64Array(NFFT);
      for (let j = 0; j < 400; j++) re[j] = (x[s + j] - 0.97 * (x[s + j - 1] || 0)) * win[j];
      fft(re, im);
      const p = new Float64Array(NFFT / 2 + 1);
      for (let k = 0; k < p.length; k++) p[k] = re[k] * re[k] + im[k] * im[k];
      const lm = melBank.map(w => Math.log(w.reduce((a, [k, v]) => a + v * p[k], 0) + 1e-4));
      const cep = [];
      for (let n = 1; n <= NCEP; n++) {
        let v = 0;
        for (let m = 0; m < NMEL; m++) v += lm[m] * Math.cos(Math.PI * n * (m + 0.5) / NMEL);
        cep.push(v * Math.sqrt(2 / NMEL));
      }
      let low = 1e-6, high = 1e-6;
      for (let k = 3; k < 160; k++) if (k < 32) low += p[k]; else high += p[k];
      const y = yin(x, s), voiced = y.ap < 0.25 && db[i] > top - 30;
      const r = Math.min(0.999, Math.max(0.01, 1 - y.ap));
      frames.push({
        cep, db: db[i], voiced, st: voiced ? 12 * Math.log2(y.f0 / 100) : null,
        hnr: 10 * Math.log10(r / (1 - r)), tilt: 10 * Math.log10(high / low),
      });
    }
    // 한두 프레임짜리 옥타브 오류 제거
    const st = frames.map((f, i) => f.voiced
      ? median(frames.slice(Math.max(0, i - 3), i + 4).filter(g => g.voiced).map(g => g.st)) : null);
    frames.forEach((f, i) => { f.st = st[i]; });
    const v = frames.filter(f => f.voiced), sts = v.map(f => f.st);
    const cepMean = Array.from({ length: NCEP }, (_, n) => mean(frames.map(f => f.cep[n])));
    // 대사 전체의 평균 음색. 말한 순서와 속도에 영향을 받지 않는다.
    const loud = frames.filter(f => f.db > top - 25);
    const tone = Array.from({ length: NCEP }, (_, n) => mean(loud.map(f => f.cep[n])));
    return {
      frames, cepMean, tone, duration: x.length / SR, voicedCount: v.length,
      voicedRatio: v.length / (frames.length || 1),
      medianSt: median(sts), rangeSt: v.length ? quantile(sts, 0.9) - quantile(sts, 0.1) : 0,
      hnr: median(v.map(f => f.hnr)), tilt: median(v.map(f => f.tilt)), dbTop: top,
    };
  }

  // 점수를 낼 수 없는 녹음을 먼저 거른다.
  function check(raw) {
    let peak = 0, clip = 0;
    for (const v of raw) { const a = Math.abs(v); if (a > peak) peak = a; if (a > 0.99) clip++; }
    if (peak < 0.01) return '소리가 너무 작아요. 마이크에 조금 더 가까이 말해 주세요.';
    if (clip / raw.length > 0.02) return '소리가 너무 커서 깨졌어요. 마이크에서 조금 떨어져 주세요.';
    if (trim(raw).length / SR < 0.3) return '너무 짧아요. 조금 더 길게 소리 내 주세요.';
    return null;
  }

  // 말하는 속도 차이를 맞춘다. 평균을 뺀 MFCC로 정렬해 마이크 차이의 영향을 줄인다.
  function align(A, B) {
    const n = A.frames.length, m = B.frames.length, D = new Float64Array(n * m).fill(Infinity);
    const band = Math.max(20, 0.3 * m);
    const cost = (i, j) => {
      let s = 0;
      for (let k = 0; k < NCEP; k++) {
        const v = A.frames[i].cep[k] - A.cepMean[k] - B.frames[j].cep[k] + B.cepMean[k];
        s += v * v;
      }
      return Math.sqrt(s) + 0.1 * Math.abs((A.frames[i].db - A.dbTop) - (B.frames[j].db - B.dbTop));
    };
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
      if (Math.abs(j - i * m / n) > band) continue;
      const p = i || j ? Math.min(
        i ? D[(i - 1) * m + j] : Infinity, j ? D[i * m + j - 1] : Infinity,
        i && j ? D[(i - 1) * m + j - 1] : Infinity) : 0;
      D[i * m + j] = p + cost(i, j);
    }
    const path = [];
    let i = n - 1, j = m - 1;
    for (;;) {
      path.push([i, j]);
      if (!i && !j) break;
      const d = i && j ? D[(i - 1) * m + j - 1] : Infinity;
      const u = i ? D[(i - 1) * m + j] : Infinity, l = j ? D[i * m + j - 1] : Infinity;
      if (d <= u && d <= l) { i--; j--; } else if (u <= l) i--; else j--;
    }
    return path.reverse();
  }

  function toScore(d, { good, base }) {
    const k = (2.944 + 0.405) / (base - good);
    return 100 / (1 + Math.exp(-(2.944 - k * (d - good))));
  }

  function compare(A, B, weights = WEIGHTS) {
    const path = align(A, B), loud = [], f0 = [], en = [];
    let either = 0;
    for (const [i, j] of path) {
      const a = A.frames[i], b = B.frames[j], ea = a.db - A.dbTop, eb = b.db - B.dbTop;
      if (ea > -25 || eb > -25) {
        let s = 0;
        for (let k = 0; k < NCEP; k++) s += (a.cep[k] - b.cep[k]) ** 2;
        loud.push(Math.sqrt(s));
        en.push(Math.abs(Math.max(ea, -30) - Math.max(eb, -30)));
      }
      if (a.voiced || b.voiced) either++;
      if (a.voiced && b.voiced) f0.push(((a.st - A.medianSt) - (b.st - B.medianSt)) ** 2);
    }
    const contour = f0.length ? Math.sqrt(mean(f0)) : 6;
    const mismatch = 1 - f0.length / (either || 1);
    const durRatio = B.duration / A.duration;
    const pitchDiff = B.medianSt - A.medianSt;
    const distance = {
      // 시간축을 맞춘 음색 거리(MCD-DTW 방식)와 평균 음색 거리를 반씩 쓴다
      timbre: 0.5 * mean(loud) + 0.5 * Math.hypot(...A.tone.map((v, k) => v - B.tone[k])),
      pitch: Math.abs(pitchDiff),
      prosody: 0.6 * contour + 3 * Math.abs(Math.log2(durRatio)) + 0.12 * mean(en) + 2 * mismatch,
      phonation: 2 * Math.abs(A.voicedRatio - B.voicedRatio) + Math.abs(A.hnr - B.hnr) / 10 + Math.abs(A.tilt - B.tilt) / 10,
    };
    const scores = {};
    for (const k in distance) scores[k] = toScore(distance[k], CALIBRATION[k]);
    // 톤 세 항목은 가중 기하평균으로 묶어, 하나가 크게 어긋나면 다른 항목이 메워 주지 못하게 한다
    const tone = ['timbre', 'pitch', 'phonation'], wt = tone.reduce((a, k) => a + weights[k], 0);
    const toneScore = Math.exp(tone.reduce((a, k) => a + weights[k] / wt * Math.log(Math.max(scores[k], 5)), 0));
    const total = wt * toneScore + weights.prosody * scores.prosody;
    return {
      version: VERSION, total: Math.round(total), scores, distance,
      detail: { pitchDiff, durRatio, tiltDiff: B.tilt - A.tilt, hnrDiff: B.hnr - A.hnr },
    };
  }

  // 시험용 합성음. 실제 인물이나 캐릭터의 음성을 쓰지 않는다.
  function synth({ f0 = t => 400, dur = 1.2, formant = 1, breath = 0.02, vowels = ['a', 'i'], seed = 1, syllables = false }) {
    const F = { a: [850, 1400, 2900], i: [320, 2500, 3200], u: [350, 1000, 2600], e: [550, 2000, 2800], o: [500, 900, 2700] };
    const n = Math.floor(dur * SR), src = new Float32Array(n), out = new Float32Array(n);
    let ph = 0, s = seed;
    const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647 * 2 - 1;
    for (let i = 0; i < n; i++) {
      const f = f0(i / n);
      ph += f / SR;
      let v = 0;
      for (let h = 1; h * f < 7000 && h < 60; h++) v += Math.sin(2 * Math.PI * h * ph) / h;
      src[i] = v * 0.4 + rnd() * breath;
    }
    for (let q = 0; q < 3; q++) {
      let y1 = 0, y2 = 0;
      for (let i = 0; i < n; i++) {
        const p = i / n * vowels.length, a = Math.min(vowels.length - 1, Math.floor(p)), b = Math.min(vowels.length - 1, a + 1);
        const mix = Math.max(0, (p - a - 0.7) / 0.3);
        const fr = (F[vowels[a]][q] * (1 - mix) + F[vowels[b]][q] * mix) * formant;
        const r = Math.exp(-Math.PI * (80 + 50 * q) / SR), w = 2 * Math.PI * fr / SR;
        const y = (1 - r) * src[i] + 2 * r * Math.cos(w) * y1 - r * r * y2;
        y2 = y1; y1 = y;
        out[i] += y / (1 + q * 0.6);
      }
    }
    let pk = 0;
    for (let i = 0; i < n; i++) {
      out[i] *= Math.min(1, i / 480, (n - i) / 960);
      if (syllables) { // 음절 사이를 살짝 끊는다
        const p = i / n * vowels.length % 1;
        out[i] *= 0.15 + 0.85 * Math.min(1, p / 0.12, (1 - p) / 0.2);
      }
      pk = Math.max(pk, Math.abs(out[i]));
    }
    return out.map(v => v / pk * 0.6);
  }

  const SAMPLE = { f0: t => 430 + 330 * Math.sin(Math.PI * Math.min(1, t * 1.15)), dur: 1.1, formant: 1.15, vowels: ['i', 'i', 'a'] };

  // characters.js의 도전 과제를 소리로 만든다. change로 시험용 변형을 줄 수 있다.
  function voice(character, line, change = {}) {
    const { formant, breath, tremble = 0 } = character.voice, N = line.n.length;
    const f0 = t => {
      const p = t * N, a = Math.min(N - 1, Math.floor(p)), b = Math.min(N - 1, a + 1);
      const mix = Math.max(0, (p - a - 0.75) / 0.25);
      return (line.n[a] * (1 - mix) + line.n[b] * mix) * (1 + tremble * Math.sin(2 * Math.PI * 6 * t * line.dur)) * (change.pitch || 1);
    };
    return synth({ f0, dur: line.dur * (change.slow || 1), formant: formant * (change.formant || 1),
      breath: change.breath || breath, vowels: line.v.split(''), seed: change.seed || 1, syllables: true });
  }

  window.VM = { voice, SR, VERSION, WEIGHTS, extract, check, compare, synth, trim, SAMPLE };
})();
