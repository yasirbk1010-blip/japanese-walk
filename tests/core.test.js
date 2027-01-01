const test = require('node:test');
const assert = require('node:assert');
const C = require('../pwa/js/core.js');

test('الخطة الافتراضية: 30 دقيقة = 10 مراحل و5 دورات', () => {
  const { plan, total } = C.buildPlan({ slow:3, fast:3, total:30, ease:0 });
  assert.equal(total, 1800);
  assert.equal(plan.length, 10);
  assert.deepEqual(plan.slice(0, 3).map(p => p.phase), ['slow', 'fast', 'slow']);
  assert.deepEqual(C.cycleAt(plan, 0), { current:1, total:5 });
  assert.deepEqual(C.cycleAt(plan, 9), { current:5, total:5 });
});

test('الإحماء والتهدئة لا يغيّران ترتيب Slow/Fast ولا عدد الدورات', () => {
  const { plan, total } = C.buildPlan({ slow:3, fast:3, total:30, ease:5 });
  assert.equal(total, 2400);
  assert.deepEqual([plan[0].phase, plan[1].phase, plan.at(-1).phase], ['warm', 'slow', 'cool']);
  assert.equal(C.cycleAt(plan, 0).current, 0);
  assert.equal(C.cycleAt(plan, plan.length - 1).total, 5);
});

test('المرحلة الأخيرة تُقص عند نهاية المدة', () => {
  const { plan } = C.buildPlan({ slow:3, fast:3, total:10, ease:0 });
  assert.deepEqual(plan.map(p => p.len), [180, 180, 180, 60]);
});

test('ثواني Fast حتى لحظة التوقف', () => {
  const { plan } = C.buildPlan({ slow:3, fast:3, total:30, ease:0 });
  assert.equal(C.fastSeconds(plan, 100), 0);
  assert.equal(C.fastSeconds(plan, 240), 60);
  assert.equal(C.fastSeconds(plan, 1800), 900);
});

function signal(detector, seconds, hz, amp) {
  for (let t = 0; t < seconds * 1000; t += 20) detector.feed(t, 0, 0, 9.81 + amp * Math.sin(2 * Math.PI * hz * t / 1000));
  return detector.steps;
}

test('عدّاد الخطوات: 60 ثانية بإيقاع خطوتين في الثانية ≈ 120', () => {
  const n = signal(C.createStepDetector(), 60, 2, 3);
  assert.ok(n >= 116 && n <= 121, String(n));
});

test('الجوال الساكن أو الاهتزاز الضعيف لا يولّد خطوات', () => {
  assert.equal(signal(C.createStepDetector(), 60, 2, 0), 0);
  assert.equal(signal(C.createStepDetector(), 60, 8, 0.4), 0);
});

test('هزتان متفرقتان لا تُحسبان', () => {
  const d = C.createStepDetector();
  for (let t = 0; t < 10000; t += 20) d.feed(t, 0, 0, (t > 1000 && t < 1200) || (t > 6000 && t < 6200) ? 14 : 9.81);
  assert.equal(d.steps, 0);
});

const point = (meters, t, acc = 5) => ({ lat:24 + meters / 111195, lon:46, t, acc });

test('مسافة GPS لمشي منتظم 1.5 م/ث', () => {
  const m = C.createDistanceMeter();
  for (let s = 0; s <= 600; s++) m.add(point(1.5 * s, s * 1000));
  assert.ok(Math.abs(m.meters - 900) < 10, String(m.meters));
});

test('GPS: الارتعاش والدقة الضعيفة والقفزة والانقطاع لا تزيد المسافة', () => {
  const m = C.createDistanceMeter();
  for (let s = 0; s < 60; s++) m.add(point(s % 2 ? 2 : 0, s * 1000));
  m.add(point(500, 61000, 100));
  m.add(point(500, 62000));
  m.add(point(900, 200000));
  assert.equal(m.meters, 0);
});

test('السعرات: 70 كغ، 15 دقيقة لكل سرعة', () => {
  assert.equal(C.calories({ slowSec:900, fastSec:900, kg:70, metSlow:3, metFast:4.3 }), 128);
  assert.equal(C.calories({ slowSec:0, fastSec:0, kg:70, metSlow:3, metFast:4.3 }), 0);
  const withRest = C.calories({ slowSec:900, fastSec:900, kg:70, metSlow:3, metFast:4.3, sex:'f', age:60, height:160 });
  assert.ok(withRest > 80 && withRest < 128, String(withRest));
});

test('MET من السرعة يطابق الجدول ويُحد طرفاه', () => {
  assert.equal(C.metFromSpeed(1), 2.8);
  assert.equal(C.metFromSpeed(4), 3);
  assert.ok(Math.abs(C.metFromSpeed(5.2) - 3.9) < 1e-9);
  assert.equal(C.metFromSpeed(12), 7);
});

test('تقدير المسافة من الخطوات', () => {
  assert.equal(Math.round(C.estimateDistance(1000, 170)), 706);
  assert.equal(C.estimateDistance(1000, null), 700);
});
