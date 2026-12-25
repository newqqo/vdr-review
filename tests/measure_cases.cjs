// Cases for the ruler (measure.js), run by test_vdr_measure.py.
const m = require('../scripts/vdr_review/src/measure.js');
const round = (v, n = 1) => +v.toFixed(n);
/** Measuring on a picture of the page, 400 by 300 pixels; `said` is the length in the field, the reading and the line about the scale. */
function screen() {
  const el = () => ({ value: '', textContent: '', classList: { toggle() {} }, setAttribute() {}, toggleAttribute() {}, querySelectorAll: () => [], addEventListener() {}, focus() {}, blur() {}, ownerDocument: {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 300 }), naturalWidth: 400, naturalHeight: 300 });
  const nodes = {}, $ = id => nodes[id] ||= el(), ruler = m.onScreen({ $, tr: key => key, shown: () => ({ key: 'D1', time: 'now' }) });
  const said = () => [nodes.radarLength.value, nodes.radarReading.textContent];
  return { nodes, said, at: (x, y) => ruler.click({ clientX: x, clientY: y }), type: text => { nodes.radarLength.value = text; nodes.radarLength.onchange(); return said(); }, scale: () => nodes.radarScaleFrom.textContent };
}

const cases = {
  between() {
    const at = (a, b) => { const r = m.between(a, b); return [round(r.metres), round(r.bearing)]; };
    return { northMinute: at([20, 135], [20 + 1 / 60, 135]), eastMinute: at([20, 135], [20, 135 + 1 / 60]), south: at([-20, 10], [-20 - 1 / 60, 10]),
      northWest: at([0, 0], [0.01, -0.01]), acrossDateLine: at([60, 179.99], [60, -179.99]), none: at([5, 5], [5, 5]) };
  },
  picture() {
    return [[0, -10], [10, 0], [0, 10], [-10, 0], [3, -4]].map(p => { const r = m.onPicture([50, 50], [50 + p[0], 50 + p[1]]); return [round(r.pixels), round(r.angle)]; });
  },
  words() {
    return { short: m.lengthText(356), long: m.lengthText(2778), far: m.lengthText(23456), full: m.degrees(359.97), low: m.degrees(4.26),
      typed: ['3', ' 0,5 ', '0.25', '', '0', '-1', 'abc', '1e9'].map(m.typedMiles) };
  },
  // A double click leaves a line without a length: a length typed for it sets no scale.
  doubled() {
    const { nodes, at, said, type } = screen();
    nodes.radarMeasure.onclick(); at(50, 50); at(50, 50); const none = type('3');
    at(50, 50); at(250, 50);
    return { none, before: said(), set: type('3') };
  },
  /** What it asks for: a known distance as long as there is no scale, then how long that line is, and any distance once there is a scale. */
  asks() {
    const { nodes, at, said, type, scale } = screen(), press = () => { nodes.radarMeasure.onclick(); return said()[1]; }, first = press();
    at(50, 50); at(250, 50); const length = scale(); type('3'); press();
    return { first, length, then: press() };
  },
  clicks() {
    const seen = [], line = m.twoClicks(l => seen.push(l && [l.from, l.to, l.done]));
    line.move([9, 9]);                       // nothing before the first point
    line.click([0, 0]); line.move([1, 1]); line.click([2, 2]);
    line.move([5, 5]);                       // a finished line stays
    line.click([7, 7]);                      // the next click starts another
    line.clear();
    return seen;
  },
};
console.log(JSON.stringify(cases[process.argv[2]]()));
