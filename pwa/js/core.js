/* حسابات المشي: دوال نقية يستعملها التطبيق وتختبرها tests/core.test.js */
(function (root, api) {
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.WalkCore = api;
})(this, (() => {
  /* خطة المشية: إحماء اختياري، ثم تبادل Slow/Fast، ثم تهدئة. الأزمنة بالثواني */
  function buildPlan({ slow, fast, total, ease }) {
    const warm = ease * 60, end = warm + total * 60, plan = [];
    if (warm) plan.push({ phase:'warm', start:0, len:warm });
    for (let t = warm, n = 0; t < end; n++) {
      const phase = n % 2 ? 'fast' : 'slow';
      const len = Math.min((phase === 'fast' ? fast : slow) * 60, end - t);
      plan.push({ phase, start:t, len }); t += len;
    }
    if (warm) plan.push({ phase:'cool', start:end, len:warm });
    return { plan, total: end + warm };
  }

  /* الدورة = Slow ثم Fast */
  function cycleAt(plan, index) {
    const total = Math.ceil(plan.filter(p => p.phase === 'slow' || p.phase === 'fast').length / 2);
    const seen = plan.slice(0, index + 1).filter(p => p.phase === 'slow').length;
    return { current: Math.min(seen, total), total };
  }

  const fastSeconds = (plan, sec) => Math.round(plan.reduce((sum, p) =>
    p.phase === 'fast' ? sum + Math.max(0, Math.min(p.len, sec - p.start)) : sum, 0));

  /* عدّاد خطوات من مقياس التسارع (م/ث² مع الجاذبية).
     لا يبدأ العد إلا بعد 4 خطوات منتظمة، فلا تُحسب الهزة العابرة */
  function createStepDetector() {
    let gravity = null, smooth = 0, armed = true, last = null, lastT = null, steps = 0, streak = 0;
    return {
      feed(t, x, y, z) {
        const mag = Math.hypot(x, y, z);
        const dt = lastT === null ? 0.02 : Math.max(0.005, Math.min(0.2, (t - lastT) / 1000));
        lastT = t;
        if (gravity === null) gravity = mag;
        gravity += (mag - gravity) * Math.min(1, dt / 0.8);
        smooth += (mag - gravity - smooth) * Math.min(1, dt / 0.07);
        if (smooth < 0) armed = true;
        if (!armed || smooth < 1.0) return steps;
        armed = false;
        const gap = last === null ? Infinity : t - last;
        if (gap < 270) { armed = true; return steps; }
        last = t;
        if (gap > 1500) { streak = 1; return steps; }
        streak++;
        if (streak === 4) steps += 4; else if (streak > 4) steps++;
        return steps;
      },
      get steps() { return steps; }
    };
  }

  function haversine(a, b) {
    const rad = d => d * Math.PI / 180;
    const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
      Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
    return 2 * 6371000 * Math.asin(Math.sqrt(h));
  }

  /* مسافة GPS: يهمل القراءات الضعيفة والارتعاش والقفزات، ولا يصل فوق الانقطاع */
  function createDistanceMeter() {
    let anchor = null, lastT = null, meters = 0, seconds = 0;
    return {
      add(p) {
        if (!(p.acc <= 30)) return meters;
        if (!anchor || p.t - lastT > 20000) { anchor = p; lastT = p.t; return meters; }
        seconds += (p.t - lastT) / 1000; lastT = p.t;
        const d = haversine(anchor, p), dt = (p.t - anchor.t) / 1000;
        if (d < Math.max(5, p.acc * 0.6)) return meters;
        if (dt > 0 && d / dt <= 3.5) meters += d;
        anchor = p;
        return meters;
      },
      gap() { anchor = null; },
      get meters() { return meters; },
      get seconds() { return seconds; }
    };
  }

  /* طول الخطوة التقديري ≈ 0.415 × الطول */
  const estimateDistance = (steps, heightCm) => steps * (heightCm >= 100 ? heightCm * 0.415 / 100 : 0.7);

  /* الجهد البدني (MET) للمشي حسب السرعة، من جداول Compendium of Physical Activities */
  const MET = [[3.2, 2.8], [4, 3], [4.8, 3.5], [5.6, 4.3], [6.4, 5], [7.2, 7]];
  function metFromSpeed(kmh) {
    if (kmh <= MET[0][0]) return MET[0][1];
    for (let i = 1; i < MET.length; i++) {
      const [s1, m1] = MET[i - 1], [s2, m2] = MET[i];
      if (kmh <= s2) return m1 + (m2 - m1) * (kmh - s1) / (s2 - s1);
    }
    return MET[MET.length - 1][1];
  }

  /* MET × الوزن × الساعات، مع تصحيح الأيض الأساسي (Mifflin-St Jeor) إن عُرفت البيانات */
  function calories({ slowSec, fastSec, kg, metSlow, metFast, sex, age, height }) {
    const metHours = (metSlow * slowSec + metFast * fastSec) / 3600;
    if (sex && age && height) {
      const rest = 10 * kg + 6.25 * height - 5 * age + (sex === 'm' ? 5 : -161);
      return Math.round(metHours * rest / 24);
    }
    return Math.round(metHours * kg);
  }

  return { buildPlan, cycleAt, fastSeconds, createStepDetector, haversine, createDistanceMeter, estimateDistance, metFromSpeed, calories };
})());
