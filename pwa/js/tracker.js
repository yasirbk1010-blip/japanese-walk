/* يقرأ حساس الحركة و GPS أثناء المشي. المتصفح يوقفهما حين تنطفئ الشاشة، فنسجل مدة القياس الفعلية */
const Tracker = (() => {
  let base = { steps:0, meters:0, msec:0, gsec:0, hasSteps:false, hasGps:false };
  let det = null, dist = null, watch = null, active = false;
  let lastSample = 0, motionMs = 0, denied = { motion:false, gps:false };

  function onMotion(e) {
    const a = e.accelerationIncludingGravity;
    if (!active || !a || a.x === null) return;
    const t = performance.now();
    if (lastSample && t - lastSample < 1000) motionMs += t - lastSample;
    lastSample = t;
    base.hasSteps = true;
    det.feed(t, a.x, a.y, a.z);
  }
  function listen() {
    window.addEventListener('devicemotion', onMotion);
  }
  function startGps() {
    if (!navigator.geolocation) return;
    watch = navigator.geolocation.watchPosition(p => {
      if (!active) return;
      base.hasGps = true; denied.gps = false;
      dist.add({ lat:p.coords.latitude, lon:p.coords.longitude, acc:p.coords.accuracy, t:p.timestamp });
    }, err => { if (err.code === 1) denied.gps = true; }, { enableHighAccuracy:true, maximumAge:1000 });
  }
  function fold() {
    if (!det) return;
    base.steps += det.steps; base.meters += dist.meters; base.msec += motionMs / 1000; base.gsec += dist.seconds;
    det = dist = null; motionMs = 0;
  }
  return {
    /* يُستدعى من ضغطة زر: الآيفون يطلب إذن الحركة عندها فقط */
    start() {
      fold();
      det = WalkCore.createStepDetector(); dist = WalkCore.createDistanceMeter();
      active = true; lastSample = 0;
      const M = window.DeviceMotionEvent;
      if (M && typeof M.requestPermission === 'function') {
        M.requestPermission().then(r => { denied.motion = r !== 'granted'; if (r === 'granted') listen(); }).catch(() => { denied.motion = true; });
      } else if (M) listen();
      startGps();
    },
    pause() {
      active = false;
      window.removeEventListener('devicemotion', onMotion);
      if (watch !== null) navigator.geolocation.clearWatch(watch);
      watch = null;
      fold();
    },
    reset() { this.pause(); base = { steps:0, meters:0, msec:0, gsec:0, hasSteps:false, hasGps:false }; },
    restore(saved) { this.reset(); if (saved) Object.assign(base, saved); },
    state() {
      return {
        steps: base.steps + (det ? det.steps : 0), meters: base.meters + (dist ? dist.meters : 0),
        msec: base.msec + motionMs / 1000, gsec: base.gsec + (dist ? dist.seconds : 0),
        hasSteps: base.hasSteps, hasGps: base.hasGps
      };
    },
    denied: () => denied
  };
})();
