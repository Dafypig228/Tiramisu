/**
 * features/drills/items-more.js — the drill skills taken from the NUET maths specification
 * (M1 units, M2 number, M3 ratio and proportion, M4 algebra, M5 geometry, M6 statistics and
 * probability). Same shape as items.js: each skill is small levels, each level a name, a short
 * method (`how`) and a generator of { q, a, key, w }.
 *
 * Every answer is something the pen reader can read: digits, a minus, a point, √ and a fraction
 * bar. So π, x and "× 10ⁿ" are never part of an answer: those questions ask for the number in
 * front of π, a coefficient, or the power of ten.
 * Pure: no DOM, no storage.
 */
const gcd = (a, b) => { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a; };
const R = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const pick = (xs) => xs[Math.floor(Math.random() * xs.length)];
const fr = (n, d) => { const g = gcd(n, d) || 1; n /= g; d /= g; if (d < 0) { n = -n; d = -d; } return d === 1 ? String(n) : n + '/' + d; };
const num = (x) => String(+(+x).toFixed(6));
const pw = (b, e) => b + '^{' + e + '}';
const sgn = (n) => (n < 0 ? '− ' + -n : '+ ' + n);
const neg = (n) => (n < 0 ? '(' + n + ')' : String(n));
/** √n in simplest form: "a√b", "√b" or a whole number. */
function root(n) { let a = 1, b = n; for (let k = Math.floor(Math.sqrt(n)); k > 1; k--) if (b % (k * k) === 0) { a = k; b = n / (k * k); break; } return b === 1 ? String(a) : (a === 1 ? '' : a) + '√' + b; }
const coefX = (k) => (k === 1 ? '' : k === -1 ? '−' : String(k).replace('-', '−')) + 'x';

/* ---------- Arithmetic (M2) ---------- */
const ARITH = [
  { name: 'Squares to 25', how: 'Split the square into tens and the rest: 17² = 17 × 10 + 17 × 7 = 170 + 119 = 289. Squares 11² to 25² are worth knowing by heart.',
    make() {
      const n = R(11, 25), t = n < 20 ? 10 : 20, r = n - t;
      return { q: 'Work out ' + n + '².', a: String(n * n), key: n + '²', w: [n + ' × ' + t + ' = ' + n * t, n + ' × ' + r + ' = ' + n * r, n * t + ' + ' + n * r + ' = ' + n * n] };
    } },
  { name: 'Multiply by splitting', how: 'Split one number into tens and units and multiply each part: 15 × 24 = 15 × 20 + 15 × 4 = 300 + 60 = 360.',
    make() {
      const a = R(12, 49); let b = R(13, 49); if (b % 10 === 0) b++; const t = Math.floor(b / 10) * 10, u = b - t;
      return { q: 'Work out ' + a + ' × ' + b + '.', a: String(a * b), key: a + 'x' + b, w: [a + ' × ' + t + ' = ' + a * t, a + ' × ' + u + ' = ' + a * u, a * t + ' + ' + a * u + ' = ' + a * b] };
    } },
  { name: 'Decimals', how: 'Multiplying: ignore the points, multiply, then put back as many decimal places as the two numbers had together. Dividing: move both points until you divide by a whole number.',
    make() {
      if (Math.random() < .5) {
        const a = R(2, 9), b = R(2, 9), da = R(1, 2), db = R(1, 2), x = a / 10 ** da, y = b / 10 ** db;
        return { q: 'Work out ' + num(x) + ' × ' + num(y) + '.', a: num(x * y), key: num(x) + 'x' + num(y), w: [a + ' × ' + b + ' = ' + a * b, 'decimal places: ' + da + ' + ' + db + ' = ' + (da + db), '= ' + num(x * y)] };
      }
      const d = R(2, 9), q = R(2, 9) * pick([10, 100]), sh = pick([1, 2]), dv = d / 10 ** sh, n = q * d / 10 ** (sh + (q >= 100 ? 1 : 0));
      const ans = n / dv;
      return { q: 'Work out ' + num(n) + ' ÷ ' + num(dv) + '.', a: num(ans), key: num(n) + '/' + num(dv), w: ['move both points ' + sh + ' place' + (sh > 1 ? 's' : ''), num(n * 10 ** sh) + ' ÷ ' + d, '= ' + num(ans)] };
    } },
  { name: 'Negatives and order', how: 'Brackets, then powers, then × and ÷, then + and −. Two minuses multiplied make a plus; an odd power keeps the minus: (−2)³ = −8.',
    make() {
      if (Math.random() < .5) {
        const a = R(2, 6), b = R(2, 9), c = R(b + 1, b + 6), d = b - c, ans = -a * d * d;
        return { q: 'Work out −' + a + ' × (' + b + ' − ' + c + ')².', a: String(ans), key: 'neg' + a + b + c, w: [b + ' − ' + c + ' = ' + d, '(' + d + ')² = ' + d * d, '−' + a + ' × ' + d * d + ' = ' + ans] };
      }
      const b = pick([2, 3]), e = 3, k = R(1, 9), ans = (-b) ** e - k;
      return { q: 'Work out (−' + b + ')³ − ' + k + '.', a: String(ans), key: 'cube' + b + k, w: ['(−' + b + ')³ = ' + (-b) ** e, (-b) ** e + ' − ' + k + ' = ' + ans] };
    } },
];

/* ---------- Standard form (M2) ---------- */
const SF = [
  { name: 'Find the power', how: 'a × 10ⁿ with 1 ≤ a < 10. Count how many places the point moves to get a between 1 and 10: to the left, n is positive; to the right, n is negative.',
    make() {
      const m = pick([1.2, 3.4, 4.5, 5.2, 6.07, 7.5, 8.1, 2.36]), n = pick([-6, -5, -4, -3, -2, 3, 4, 5, 6]), x = m * 10 ** n;
      const xs = n < 0 ? x.toFixed(-n + String(m).split('.')[1]?.length || 0) : String(Math.round(x));
      return { q: xs + ' = ' + m + ' × ' + pw(10, 'n') + '. What is n?', a: String(n), key: xs, w: ['the point moves ' + Math.abs(n) + ' places to the ' + (n > 0 ? 'left' : 'right'), 'n = ' + n] };
    } },
  { name: 'Back to a number', how: '× 10ⁿ moves the point n places right; × 10⁻ⁿ moves it n places left.',
    make() {
      const m = pick([4.5, 7, 2.3, 6.1, 3.08]), n = pick([-4, -3, -2, 2, 3, 4]), x = num(m * 10 ** n);
      return { q: 'Write ' + m + ' × ' + pw(10, n) + ' as an ordinary number.', a: x, key: m + 'e' + n, w: ['move the point ' + Math.abs(n) + ' places ' + (n > 0 ? 'right' : 'left'), '= ' + x] };
    } },
  { name: 'Multiply', how: 'Multiply the front numbers, add the powers. If the front number is 10 or more, move one power across: 20 × 10⁵ = 2 × 10⁶.',
    make() {
      const a = R(2, 9), b = R(2, 9), m = R(2, 8), n = R(2, 9), p = a * b, carry = p >= 10 ? 1 : 0, k = m + n + carry;
      return { q: '(' + a + ' × ' + pw(10, m) + ') × (' + b + ' × ' + pw(10, n) + ') = c × ' + pw(10, 'k') + ' in standard form. What is k?', a: String(k), key: a + 'e' + m + '*' + b + 'e' + n, w: [a + ' × ' + b + ' = ' + p + ',  ' + m + ' + ' + n + ' = ' + (m + n), ...(carry ? [p + ' × ' + pw(10, m + n) + ' = ' + num(p / 10) + ' × ' + pw(10, k)] : []), 'k = ' + k] };
    } },
  { name: 'Divide', how: 'Divide the front numbers, take the powers away. If the front number is under 1, move one power across: 0.4 × 10³ = 4 × 10².',
    make() {
      const b = pick([2, 4, 5]), a = pick([2, 3, 4, 6, 8, 9].filter((x) => (x / b) * 10 % 1 === 0)), m = R(6, 12), n = R(2, 5), q = a / b, under = q < 1 ? 1 : 0, k = m - n - under;
      return { q: '(' + a + ' × ' + pw(10, m) + ') ÷ (' + b + ' × ' + pw(10, n) + ') = c × ' + pw(10, 'k') + ' in standard form. What is k?', a: String(k), key: a + 'e' + m + '/' + b + 'e' + n, w: [a + ' ÷ ' + b + ' = ' + num(q) + ',  ' + m + ' − ' + n + ' = ' + (m - n), ...(under ? [num(q) + ' × ' + pw(10, m - n) + ' = ' + num(q * 10) + ' × ' + pw(10, k)] : []), 'k = ' + k] };
    } },
];

/* ---------- Units (M1) ---------- */
const UNITS = [
  { name: 'Length and mass', how: '1 km = 1000 m, 1 m = 100 cm, 1 cm = 10 mm, 1 kg = 1000 g. Big unit to small: multiply. Small to big: divide.',
    make() {
      const t = pick([['km', 'm', 1000], ['m', 'cm', 100], ['cm', 'mm', 10], ['kg', 'g', 1000]]), up = Math.random() < .5;
      if (up) { const v = pick([0.25, 1.5, 3.5, 0.07, 2.4, 12]), ans = v * t[2]; return { q: 'Write ' + v + ' ' + t[0] + ' in ' + t[1] + '.', a: num(ans), key: v + t[0], w: ['1 ' + t[0] + ' = ' + t[2] + ' ' + t[1], v + ' × ' + t[2] + ' = ' + num(ans)] }; }
      const v = pick([45, 250, 3600, 75, 1200, 8]), ans = v / t[2];
      return { q: 'Write ' + v + ' ' + t[1] + ' in ' + t[0] + '.', a: num(ans), key: v + t[1], w: ['1 ' + t[0] + ' = ' + t[2] + ' ' + t[1], v + ' ÷ ' + t[2] + ' = ' + num(ans)] };
    } },
  { name: 'Area units', how: 'Square the length factor: 1 m = 100 cm, so 1 m² = 100² = 10 000 cm². 1 cm² = 100 mm². 1 km² = 1 000 000 m².',
    make() {
      const t = pick([['m²', 'cm²', 10000, 'm', 100], ['cm²', 'mm²', 100, 'cm', 10]]);
      if (Math.random() < .5) { const v = pick([3, 0.5, 2.5, 0.04, 7]), ans = v * t[2]; return { q: 'Write ' + v + ' ' + t[0] + ' in ' + t[1] + '.', a: num(ans), key: v + t[0], w: ['1 ' + t[3] + ' = ' + t[4] + ', so 1 ' + t[0] + ' = ' + t[4] + '² = ' + t[2] + ' ' + t[1], v + ' × ' + t[2] + ' = ' + num(ans)] }; }
      const v = pick([45000, 2500, 300, 120000, 80]), ans = v / t[2];
      return { q: 'Write ' + v + ' ' + t[1] + ' in ' + t[0] + '.', a: num(ans), key: v + t[1], w: ['1 ' + t[0] + ' = ' + t[2] + ' ' + t[1], v + ' ÷ ' + t[2] + ' = ' + num(ans)] };
    } },
  { name: 'Volume and capacity', how: '1 litre = 1000 cm³, 1 cm³ = 1 ml, 1 m³ = 1000 litres = 1 000 000 cm³ (cube the length factor: 100³).',
    make() {
      const t = pick([['litres', 'cm³', 1000], ['m³', 'litres', 1000], ['m³', 'cm³', 1000000], ['cm³', 'mm³', 1000]]);
      if (Math.random() < .6) { const v = pick([2.5, 0.3, 4, 0.75, 1.2]), ans = v * t[2]; return { q: 'Write ' + v + ' ' + t[0] + ' in ' + t[1] + '.', a: num(ans), key: v + t[0], w: ['1 ' + t[0].replace(/s$/, '') + ' = ' + t[2] + ' ' + t[1], v + ' × ' + t[2] + ' = ' + num(ans)] }; }
      const v = pick([500, 2500, 7000, 250]) * (t[2] === 1000000 ? 1000 : 1), ans = v / t[2];
      return { q: 'Write ' + v + ' ' + t[1] + ' in ' + t[0] + '.', a: num(ans), key: v + t[1], w: ['1 ' + t[0].replace(/s$/, '') + ' = ' + t[2] + ' ' + t[1], v + ' ÷ ' + t[2] + ' = ' + num(ans)] };
    } },
  { name: 'Speed units', how: '1 km/h = 1000 m in 3600 s, so km/h → m/s is ÷ 3.6, and m/s → km/h is × 3.6. 36 km/h = 10 m/s.',
    make() {
      const ms = pick([5, 10, 15, 20, 25, 30, 2.5, 12.5]), kh = ms * 3.6;
      if (Math.random() < .5) return { q: 'Write ' + num(kh) + ' km/h in m/s.', a: num(ms), key: kh + 'kmh', w: ['km/h → m/s: ÷ 3.6', num(kh) + ' ÷ 3.6 = ' + num(ms)] };
      return { q: 'Write ' + num(ms) + ' m/s in km/h.', a: num(kh), key: ms + 'ms', w: ['m/s → km/h: × 3.6', num(ms) + ' × 3.6 = ' + num(kh)] };
    } },
];

/* ---------- Ratio and proportion (M3) ---------- */
const RATIO = [
  { name: 'Share in a ratio', how: 'Add the parts, divide the total by that to get one part, then multiply. 60 in 2 : 3: 5 parts, one part 12, shares 24 and 36.',
    make() {
      const a = R(1, 5), b = R(a + 1, 9), part = R(2, 12), tot = (a + b) * part, big = Math.random() < .5;
      return { q: 'Share ' + tot + ' in the ratio ' + a + ' : ' + b + '. What is the ' + (big ? 'bigger' : 'smaller') + ' share?', a: String((big ? b : a) * part), key: tot + ':' + a + b + big, w: [a + ' + ' + b + ' = ' + (a + b) + ' parts', tot + ' ÷ ' + (a + b) + ' = ' + part, (big ? b : a) + ' × ' + part + ' = ' + (big ? b : a) * part] };
    } },
  { name: 'Part of the whole', how: 'In the ratio a : b, the first part is a/(a + b) of the whole. Boys : girls = 3 : 5 means 3 of every 8 are boys.',
    make() {
      let a, b; do { a = R(1, 7); b = R(1, 9); } while (a === b || gcd(a, b) > 1);
      return { q: 'Boys : girls = ' + a + ' : ' + b + '. What fraction of the class are boys?', a: fr(a, a + b), key: 'frac' + a + b, w: [a + ' + ' + b + ' = ' + (a + b) + ' parts', 'boys: ' + a + '/' + (a + b) + (gcd(a, a + b) > 1 ? ' = ' + fr(a, a + b) : '')] };
    } },
  { name: 'Direct and inverse', how: 'Direct: find one, then multiply (3 pens cost 4.50, one costs 1.50). Inverse: more workers, fewer days, so the product stays the same: 5 × 12 = 60 = 6 × 10.',
    make() {
      if (Math.random() < .5) {
        const n = R(2, 6), each = pick([1.5, 2, 2.5, 0.8, 1.2]), m = R(n + 1, 12);
        return { q: n + ' pens cost ' + num(n * each) + '. How much do ' + m + ' pens cost?', a: num(m * each), key: 'pens' + n + m + each, w: ['one pen: ' + num(n * each) + ' ÷ ' + n + ' = ' + num(each), m + ' × ' + num(each) + ' = ' + num(m * each)] };
      }
      const total = pick([12, 24, 36, 60, 72]), ds = [2, 3, 4, 6, 8, 12].filter((d) => total % d === 0), w1 = pick(ds), w2 = pick(ds.filter((d) => d !== w1));
      return { q: w1 + ' workers take ' + total / w1 + ' days to do a job. How many days do ' + w2 + ' workers take?', a: String(total / w2), key: 'work' + total + w1 + w2, w: [w1 + ' × ' + total / w1 + ' = ' + total + ' worker-days', total + ' ÷ ' + w2 + ' = ' + total / w2] };
    } },
  { name: 'Scale factors', how: 'Lengths × k means areas × k² and volumes × k³. Going back: areas in ratio 4 : 9 means lengths in ratio 2 : 3.',
    make() {
      const k = R(2, 4), t = pick(['area', 'volume', 'back']);
      if (t === 'area') { const s = R(2, 9); return { q: 'Two similar shapes, lengths in the ratio 1 : ' + k + '. The small one has area ' + s + ' cm². What is the area of the big one, in cm²?', a: String(s * k * k), key: 'area' + k + s, w: ['areas × ' + k + '² = ' + k * k, s + ' × ' + k * k + ' = ' + s * k * k] }; }
      if (t === 'volume') { const s = R(2, 7); return { q: 'Two similar solids, lengths in the ratio 1 : ' + k + '. The small one has volume ' + s + ' cm³. What is the volume of the big one, in cm³?', a: String(s * k ** 3), key: 'vol' + k + s, w: ['volumes × ' + k + '³ = ' + k ** 3, s + ' × ' + k ** 3 + ' = ' + s * k ** 3] }; }
      const a = R(1, 3), b = R(a + 1, 5);
      return { q: 'The areas of two similar shapes are in the ratio ' + a * a + ' : ' + b * b + '. Their lengths are in the ratio ' + a + ' : k. What is k?', a: String(b), key: 'back' + a + b, w: ['lengths: the square roots', '√' + a * a + ' : √' + b * b + ' = ' + a + ' : ' + b] };
    } },
];

/* ---------- Linear equations (M4) ---------- */
const EQ = [
  { name: 'Two steps', how: 'Undo in reverse order: first the + or −, then the × or ÷. 3x − 7 = 11: add 7 (3x = 18), divide by 3 (x = 6).',
    make() { const a = R(2, 9), x = R(-6, 12), b = R(1, 15) * pick([-1, 1]), c = a * x + b; return { q: a + 'x ' + sgn(b) + ' = ' + c + '. What is x?', a: String(x), key: a + 'x' + b + '=' + c, w: [a + 'x = ' + c + ' ' + sgn(-b) + ' = ' + (c - b), 'x = ' + (c - b) + ' ÷ ' + a + ' = ' + x] }; } },
  { name: 'x on both sides', how: 'Move the smaller x-term across so the x-terms are on one side, the numbers on the other. 5x + 3 = 2x + 18: 3x = 15, x = 5.',
    make() { const p = R(3, 9), q = R(1, p - 1), x = R(-5, 9), b = R(-9, 9), d = (p - q) * x + b; return { q: p + 'x ' + sgn(b) + ' = ' + coefX(q) + ' ' + sgn(d) + '. What is x?', a: String(x), key: p + 'x' + b + q + 'x' + d, w: [(p - q) + 'x = ' + d + ' ' + sgn(-b) + ' = ' + (d - b), 'x = ' + (d - b) + ' ÷ ' + (p - q) + ' = ' + x] }; } },
  { name: 'With fractions', how: 'Get the fraction alone, then multiply by its bottom. (2x + 1)/3 = 5: 2x + 1 = 15, x = 7.',
    make() {
      if (Math.random() < .5) { const d = R(2, 6), x = d * R(-3, 6), b = R(1, 9), c = x / d + b; return { q: 'x/' + d + ' + ' + b + ' = ' + c + '. What is x?', a: String(x), key: 'x/' + d + b + c, w: ['x/' + d + ' = ' + c + ' − ' + b + ' = ' + (c - b), 'x = ' + (c - b) + ' × ' + d + ' = ' + x] }; }
      const a = R(2, 5), d = R(2, 5), x = R(1, 9), b = R(1, 9), top = a * x + b; let c = top / d;
      if (top % d) return this.make();
      return { q: '(' + a + 'x + ' + b + ')/' + d + ' = ' + c + '. What is x?', a: String(x), key: a + 'x+' + b + '/' + d, w: [a + 'x + ' + b + ' = ' + c + ' × ' + d + ' = ' + top, a + 'x = ' + (top - b), 'x = ' + x] };
    } },
  { name: 'Formulas', how: 'Put the numbers in, then solve for the letter that is left, the same way as an equation.',
    make() {
      const t = pick(['v', 'A', 'P']);
      if (t === 'v') { const u = R(0, 10), a = R(2, 6), tt = R(2, 8), v = u + a * tt; return { q: 'v = u + at. u = ' + u + ', a = ' + a + ', v = ' + v + '. What is t?', a: String(tt), key: 'v' + u + a + v, w: [v + ' = ' + u + ' + ' + a + 't', a + 't = ' + (v - u), 't = ' + tt] }; }
      if (t === 'A') { const b = R(2, 12), h = R(2, 12), A = b * h / 2; if (A % 1) return this.make(); return { q: 'A = ½bh. A = ' + A + ', b = ' + b + '. What is h?', a: String(h), key: 'A' + A + b, w: [A + ' = ½ × ' + b + ' × h', A + ' = ' + b / 2 + 'h', 'h = ' + h] }; }
      const l = R(3, 15), w = R(2, l), P = 2 * (l + w); return { q: 'P = 2(l + w). P = ' + P + ', l = ' + l + '. What is w?', a: String(w), key: 'P' + P + l, w: [P + ' = 2(' + l + ' + w)', l + ' + w = ' + P / 2, 'w = ' + w] };
    } },
];

/* ---------- Expanding brackets (M4) ---------- */
const EXP = [
  { name: 'One bracket', how: 'Multiply everything inside by what is outside, signs included: −3(2x − 5) = −6x + 15.',
    make() { const k = R(2, 9) * pick([-1, 1]), a = R(1, 6), b = R(1, 9) * pick([-1, 1]), want = Math.random() < .5 ? 'b' : 'a'; return { q: k + '(' + coefX(a) + ' ' + sgn(b) + ') = ax + b. What is ' + want + '?', a: String(want === 'a' ? k * a : k * b), key: k + '(' + a + ',' + b + ')' + want, w: [neg(k) + ' × ' + coefX(a) + ' = ' + coefX(k * a), neg(k) + ' × ' + neg(b) + ' = ' + k * b, want + ' = ' + (want === 'a' ? k * a : k * b)] }; } },
  { name: 'Two brackets', how: '(x + p)(x + q) = x² + (p + q)x + pq. The middle number is the sum, the last is the product.',
    make() { let p, q; do { p = R(-9, 9); q = R(-9, 9); } while (!p || !q); const want = Math.random() < .5 ? 'b' : 'c'; return { q: '(x ' + sgn(p) + ')(x ' + sgn(q) + ') = x² + bx + c. What is ' + want + '?', a: String(want === 'b' ? p + q : p * q), key: 'xx' + p + q + want, w: want === 'b' ? ['b = the two numbers added', p + ' + ' + neg(q) + ' = ' + (p + q)] : ['c = the two numbers multiplied', p + ' × ' + neg(q) + ' = ' + p * q] }; } },
  { name: 'With coefficients', how: 'Multiply each term by each term (four products): (2x + 3)(x − 4) = 2x² − 8x + 3x − 12 = 2x² − 5x − 12. The x-terms come from the outer pair and the inner pair.',
    make() { const a = R(2, 5), b = R(-9, 9) || 1, c = R(1, 4), d = R(-9, 9) || 2, mid = a * d + b * c; return { q: '(' + coefX(a) + ' ' + sgn(b) + ')(' + coefX(c) + ' ' + sgn(d) + '). What is the coefficient of x?', a: String(mid), key: 'co' + [a, b, c, d].join(','), w: ['outer: ' + coefX(a) + ' × ' + neg(d) + ' = ' + coefX(a * d), 'inner: ' + neg(b) + ' × ' + coefX(c) + ' = ' + coefX(b * c), a * d + ' + ' + neg(b * c) + ' = ' + mid] }; } },
  { name: 'Squares', how: '(a + b)² = a² + 2ab + b², never just a² + b². (3x − 2)² = 9x² − 12x + 4: the middle is 2 × 3x × (−2).',
    make() { const a = R(1, 5), b = R(-9, 9) || 3; return { q: '(' + coefX(a) + ' ' + sgn(b) + ')² = ' + a * a + 'x² + kx + ' + b * b + '. What is k?', a: String(2 * a * b), key: 'sq' + a + b, w: ['middle term = 2 × ' + coefX(a) + ' × ' + neg(b), 'k = ' + 2 * a * b] }; } },
];

/* ---------- Simultaneous equations (M4) ---------- */
const SIM = [
  { name: 'Add or subtract', how: 'When one letter has the same number in front, add or subtract the equations to remove it. x + y = 10 and x − y = 4: add them, 2x = 14, x = 7.',
    make() { const x = R(-3, 12), y = R(-3, 9); return { q: 'x + y = ' + (x + y) + ' and x − y = ' + (x - y) + '. What is x?', a: String(x), key: 'pm' + x + y, w: ['add: 2x = ' + (x + y) + ' + ' + neg(x - y) + ' = ' + 2 * x, 'x = ' + x] }; } },
  { name: 'Subtract to remove', how: 'Same y in both: subtract one equation from the other. 2x + y = 11 and x + y = 7: x = 4.',
    make() { const a = R(2, 5), b = R(1, a - 1), c = R(1, 4), x = R(-2, 9), y = R(-2, 9); return { q: a + 'x + ' + (c === 1 ? '' : c) + 'y = ' + (a * x + c * y) + ' and ' + (b === 1 ? '' : b) + 'x + ' + (c === 1 ? '' : c) + 'y = ' + (b * x + c * y) + '. What is x?', a: String(x), key: 'sub' + a + b + c + x + y, w: a - b === 1 ? ['subtract one from the other', 'x = ' + x] : ['subtract: ' + (a - b) + 'x = ' + ((a - b) * x), 'x = ' + x] }; } },
  { name: 'Multiply first', how: 'Multiply one or both equations so one letter has the same number in front, then subtract. 3x + 2y = 16, 2x + 3y = 14: ×2 and ×3 make 6x in both.',
    make() {
      let a, b, c, d; do { a = R(1, 5); b = R(1, 5); c = R(1, 5); d = R(1, 5); } while (a * d - b * c === 0 || (a === c && b === d));
      const x = R(-2, 8), y = R(-2, 8), e = a * x + b * y, f = c * x + d * y;
      const t = (k, v) => (k === 1 ? '' : k) + v;
      return { q: t(a, 'x') + ' + ' + t(b, 'y') + ' = ' + e + ' and ' + t(c, 'x') + ' + ' + t(d, 'y') + ' = ' + f + '. What is x?', a: String(x), key: 'm' + a + b + c + d + x + y, w: ['× ' + d + ' and × ' + b + ': ' + a * d + 'x + ' + b * d + 'y = ' + e * d + ', ' + c * b + 'x + ' + b * d + 'y = ' + f * b, 'subtract: ' + (a * d - c * b) + 'x = ' + (e * d - f * b), 'x = ' + x] };
    } },
  { name: 'One is a product', how: 'Put the linear one into the other. y = x + 1 and xy = 12: x(x + 1) = 12, x² + x − 12 = 0, (x + 4)(x − 3) = 0.',
    make() { const x = R(2, 9), k = R(1, 5), y = x + k; return { q: 'y = x + ' + k + ' and xy = ' + x * y + ', with x > 0. What is x?', a: String(x), key: 'xy' + k + x, w: ['x(x + ' + k + ') = ' + x * y, 'x² + ' + coefX(k) + ' − ' + x * y + ' = 0', '(x − ' + x + ')(x + ' + y + ') = 0, so x = ' + x] }; } },
];

/* ---------- Sequences (M4) ---------- */
const SEQ = [
  { name: 'Term n', how: 'Arithmetic: the nth term is a + (n − 1)d, with a the first term and d the step. 5, 8, 11, …: 20th term = 5 + 19 × 3 = 62.',
    make() { const a = R(-5, 12), d = R(-4, 7) || 2, n = R(10, 40), t = a + (n - 1) * d; return { q: [0, 1, 2, 3].map((i) => a + i * d).join(', ') + ', … What is term number ' + n + '?', a: String(t), key: 'nth' + a + d + n, w: ['a = ' + a + ', d = ' + d, a + ' + ' + (n - 1) + ' × ' + neg(d) + ' = ' + t] }; } },
  { name: 'The formula', how: 'For an arithmetic sequence, the nth term is dn + (a − d): the step times n, plus the term before the first.',
    make() { const a = R(-5, 12), d = R(-4, 7) || 3, want = Math.random() < .5 ? 'b' : 'a'; return { q: [0, 1, 2, 3].map((i) => a + i * d).join(', ') + ', … The nth term is an + b. What is ' + want + '?', a: String(want === 'a' ? d : a - d), key: 'form' + a + d + want, w: want === 'a' ? ['step: ' + (a + d) + ' − ' + neg(a) + ' = ' + d, 'a = the step = ' + d] : ['step = ' + d, 'b = first term − step = ' + a + ' − ' + neg(d) + ' = ' + (a - d)] }; } },
  { name: 'Sum', how: 'Sum of n terms = n × (first + last) / 2. 3, 7, 11, … first 10 terms: last = 39, sum = 10 × 42 / 2 = 210.',
    make() { const a = R(1, 9), d = R(1, 6), n = pick([5, 6, 8, 10, 12, 20]), l = a + (n - 1) * d, s = n * (a + l) / 2; return { q: 'What is the sum of the first ' + n + ' terms of ' + [0, 1, 2].map((i) => a + i * d).join(', ') + ', …?', a: String(s), key: 'sum' + a + d + n, w: ['last term = ' + a + ' + ' + (n - 1) + ' × ' + d + ' = ' + l, n + ' × (' + a + ' + ' + l + ') ÷ 2 = ' + s] }; } },
  { name: 'Geometric', how: 'Each term is the one before times r. The nth term is a × rⁿ⁻¹: 3, 6, 12, … 8th term = 3 × 2⁷ = 384.',
    make() { const a = R(1, 5), r = pick([2, 3, -2]), n = R(5, r === 3 ? 6 : 8), t = a * r ** (n - 1); return { q: [0, 1, 2].map((i) => a * r ** i).join(', ') + ', … What is term number ' + n + '?', a: String(t), key: 'geo' + a + r + n, w: ['r = ' + r, a + ' × ' + pw(neg(r), n - 1) + ' = ' + a + ' × ' + r ** (n - 1), '= ' + t] }; } },
];

/* ---------- Angles (M5) ---------- */
const ANG = [
  { name: 'Regular polygons', how: 'Exterior angles add up to 360°, so each is 360 ÷ n. Interior = 180 − exterior. Hexagon: exterior 60°, interior 120°.',
    make() {
      const n = pick([5, 6, 8, 9, 10, 12, 15, 18, 20]), ext = 360 / n, names = { 5: 'pentagon', 6: 'hexagon', 8: 'octagon', 9: 'nonagon', 10: 'decagon', 12: 'dodecagon' };
      if (Math.random() < .5 && names[n]) return { q: 'What is one interior angle of a regular ' + names[n] + ', in degrees?', a: String(180 - ext), key: 'int' + n, w: ['exterior = 360 ÷ ' + n + ' = ' + ext, 'interior = 180 − ' + ext + ' = ' + (180 - ext)] };
      return { q: 'Each exterior angle of a regular polygon is ' + ext + '°. How many sides does it have?', a: String(n), key: 'ext' + n, w: ['sides = 360 ÷ ' + ext, '= ' + n] };
    } },
  { name: 'Angle sums', how: 'Angles in a triangle: 180°. Interior angles of an n-sided polygon: (n − 2) × 180°. On a straight line: 180°. Round a point: 360°.',
    make() {
      const t = pick(['poly', 'line', 'iso']);
      if (t === 'poly') { const n = R(5, 12); return { q: 'What is the sum of the interior angles of a polygon with ' + n + ' sides, in degrees?', a: String((n - 2) * 180), key: 'sum' + n, w: ['(' + n + ' − 2) × 180', '= ' + (n - 2) * 180] }; }
      if (t === 'line') { const k = pick([[1, 2, 3], [2, 3, 4], [1, 3, 5], [1, 4, 7]]), s = k[0] + k[1] + k[2]; if (180 % s) return this.make(); return { q: 'Three angles on a straight line are ' + k.map((c) => (c === 1 ? '' : c) + 'x').join(', ') + '. What is x, in degrees?', a: String(180 / s), key: 'line' + k.join(''), w: [s + 'x = 180', 'x = ' + 180 / s] }; }
      const apex = pick([20, 30, 40, 50, 70, 80, 100, 120]); return { q: 'An isosceles triangle has a top angle of ' + apex + '°. What is each of the two equal angles, in degrees?', a: String((180 - apex) / 2), key: 'iso' + apex, w: ['180 − ' + apex + ' = ' + (180 - apex), '÷ 2 = ' + (180 - apex) / 2] };
    } },
  { name: 'Parallel lines', how: 'Alternate (Z) angles are equal, corresponding (F) angles are equal, co-interior (C) angles add to 180°.',
    make() { const a = R(25, 155), t = pick(['alternate', 'corresponding', 'co-interior']); const ans = t === 'co-interior' ? 180 - a : a; return { q: 'Two parallel lines are cut by a third line. One angle is ' + a + '°. What is its ' + t + ' angle, in degrees?', a: String(ans), key: t + a, w: [t === 'co-interior' ? 'co-interior angles add to 180' : t + ' angles are equal', 'answer = ' + ans] }; } },
  { name: 'Circle theorems', how: 'Angle at the centre = 2 × angle at the circumference. Angle in a semicircle = 90°. Opposite angles of a cyclic quadrilateral add to 180°. Tangent ⟂ radius.',
    make() {
      const t = pick(['centre', 'cyclic', 'semi']);
      if (t === 'centre') { const c = 2 * R(20, 80); return { q: 'The angle at the centre of a circle is ' + c + '°. What is the angle at the circumference standing on the same arc, in degrees?', a: String(c / 2), key: 'cen' + c, w: ['circumference = centre ÷ 2', c + ' ÷ 2 = ' + c / 2] }; }
      if (t === 'cyclic') { const a = R(55, 125); return { q: 'In a cyclic quadrilateral one angle is ' + a + '°. What is the opposite angle, in degrees?', a: String(180 - a), key: 'cyc' + a, w: ['opposite angles add to 180', '180 − ' + a + ' = ' + (180 - a)] }; }
      const a = R(20, 70); return { q: 'AB is a diameter and C is on the circle. Angle CAB = ' + a + '°. What is angle CBA, in degrees?', a: String(90 - a), key: 'semi' + a, w: ['angle ACB = 90 (semicircle)', '180 − 90 − ' + a + ' = ' + (90 - a)] };
    } },
];

/* ---------- Pythagoras (M5) ---------- */
const TRIPLES = [[3, 4, 5], [5, 12, 13], [8, 15, 17], [7, 24, 25], [6, 8, 10], [9, 12, 15], [20, 21, 29], [9, 40, 41], [12, 16, 20]];
const PYTH = [
  { name: 'Hypotenuse', how: 'c² = a² + b², c is the longest side. Know the common triples: 3-4-5, 5-12-13, 8-15-17, 7-24-25 (and their multiples).',
    make() { const [a, b, c] = pick(TRIPLES); return { q: 'A right-angled triangle has shorter sides ' + a + ' and ' + b + '. How long is the hypotenuse?', a: String(c), key: 'h' + a + b, w: [a * a + ' + ' + b * b + ' = ' + c * c, '√' + c * c + ' = ' + c] }; } },
  { name: 'A shorter side', how: 'Shorter side² = hypotenuse² − other side². Take away, then the square root.',
    make() { const [a, b, c] = pick(TRIPLES); return { q: 'A right-angled triangle has hypotenuse ' + c + ' and one side ' + b + '. How long is the other side?', a: String(a), key: 's' + b + c, w: [c * c + ' − ' + b * b + ' = ' + a * a, '√' + a * a + ' = ' + a] }; } },
  { name: 'Exact answers', how: 'When it is not a triple, leave a surd and simplify it: sides 4 and 4 give √32 = 4√2.',
    make() {
      let a, b, s; do { a = R(1, 9); b = R(a, 9); s = a * a + b * b; } while (Number.isInteger(Math.sqrt(s)));
      const ans = root(s);
      return { q: 'A right-angled triangle has shorter sides ' + a + ' and ' + b + '. How long is the hypotenuse? Exact value, simplest form.', a: ans, key: 'e' + a + b, w: [a * a + ' + ' + b * b + ' = ' + s, '√' + s + (ans === '√' + s ? '' : ' = ' + ans)] };
    } },
  { name: 'Distance and 3D', how: 'Between two points: √((x₂ − x₁)² + (y₂ − y₁)²). The space diagonal of a box is √(a² + b² + c²).',
    make() {
      if (Math.random() < .6) { const [a, b, c] = pick(TRIPLES.slice(0, 6)), x = R(-3, 5), y = R(-3, 5), sx = pick([-1, 1]), sy = pick([-1, 1]); return { q: 'What is the distance between (' + x + ', ' + y + ') and (' + (x + sx * a) + ', ' + (y + sy * b) + ')?', a: String(c), key: 'd' + a + b + x + y, w: ['across ' + a + ', up/down ' + b, '√(' + a * a + ' + ' + b * b + ') = ' + c] }; }
      const [a, b, c, d] = pick([[1, 2, 2, 3], [2, 3, 6, 7], [1, 4, 8, 9], [2, 6, 9, 11], [3, 4, 12, 13]]);
      return { q: 'A box is ' + a + ' by ' + b + ' by ' + c + '. How long is the diagonal from one corner to the opposite corner?', a: String(d), key: 'box' + a + b + c, w: [a * a + ' + ' + b * b + ' + ' + c * c + ' = ' + d * d, '√' + d * d + ' = ' + d] };
    } },
];

/* ---------- Area and volume (M5) ---------- */
const AREA = [
  { name: 'Circles', how: 'Area = πr², circumference = 2πr = πd. Leave π in: r = 6 gives area 36π. Watch for a diameter given instead of a radius.',
    make() {
      const t = pick(['area', 'circ', 'aread']), r = R(2, 12);
      if (t === 'area') return { q: 'A circle has radius ' + r + '. Its area is kπ. What is k?', a: String(r * r), key: 'ca' + r, w: ['area = π × ' + r + '²', 'k = ' + r * r] };
      if (t === 'aread') return { q: 'A circle has diameter ' + 2 * r + '. Its area is kπ. What is k?', a: String(r * r), key: 'cad' + r, w: ['radius = ' + r, 'area = π × ' + r + '², k = ' + r * r] };
      return { q: 'A circle has radius ' + r + '. Its circumference is kπ. What is k?', a: String(2 * r), key: 'cc' + r, w: ['circumference = 2π × ' + r, 'k = ' + 2 * r] };
    } },
  { name: 'Sectors and arcs', how: 'A sector is (angle/360) of the circle: area = (θ/360) × πr², arc = (θ/360) × 2πr. 60° is 1/6, 90° is 1/4, 120° is 1/3.',
    make() {
      const [th, part] = pick([[60, 6], [90, 4], [120, 3], [45, 8], [30, 12], [180, 2]]), r = pick([2, 3, 4, 6, 8, 9, 12].filter((x) => (x * x) % part === 0 || (2 * x) % part === 0));
      if (Math.random() < .5 && (r * r) % part === 0) return { q: 'A sector has radius ' + r + ' and angle ' + th + '°. Its area is kπ. What is k?', a: String(r * r / part), key: 'sa' + r + th, w: [th + '/360 = 1/' + part, r * r + 'π ÷ ' + part + ', so k = ' + r * r / part] };
      if ((2 * r) % part) return this.make();
      return { q: 'A sector has radius ' + r + ' and angle ' + th + '°. Its arc length is kπ. What is k?', a: String(2 * r / part), key: 'sl' + r + th, w: [th + '/360 = 1/' + part, 2 * r + 'π ÷ ' + part + ', so k = ' + 2 * r / part] };
    } },
  { name: 'Solids', how: 'Cylinder πr²h. Cone ⅓πr²h. Sphere ⁴⁄₃πr³. Leave π in and give the number in front.',
    make() {
      const t = pick(['cyl', 'cone', 'sph']);
      if (t === 'cyl') { const r = R(2, 6), h = R(2, 10); return { q: 'A cylinder has radius ' + r + ' and height ' + h + '. Its volume is kπ. What is k?', a: String(r * r * h), key: 'cy' + r + h, w: ['π × ' + r + '² × ' + h, 'k = ' + r * r + ' × ' + h + ' = ' + r * r * h] }; }
      if (t === 'cone') { const r = R(2, 6), h = 3 * R(1, 4); return { q: 'A cone has radius ' + r + ' and height ' + h + '. Its volume is kπ. What is k?', a: String(r * r * h / 3), key: 'co' + r + h, w: ['⅓ × π × ' + r + '² × ' + h, 'k = ' + r * r + ' × ' + h + ' ÷ 3 = ' + r * r * h / 3] }; }
      const r = pick([3, 6]); return { q: 'A sphere has radius ' + r + '. Its volume is kπ. What is k?', a: String(4 * r ** 3 / 3), key: 'sp' + r, w: ['⁴⁄₃ × π × ' + r + '³', 'k = 4 × ' + r ** 3 + ' ÷ 3 = ' + 4 * r ** 3 / 3] };
    } },
  { name: 'Flat shapes', how: 'Triangle ½ × base × height. Trapezium ½ × (a + b) × h. Parallelogram base × height (the height is straight up, not the slanted side).',
    make() {
      if (Math.random() < .5) { const a = R(2, 9), b = R(a + 1, 14), h = 2 * R(1, 6); return { q: 'A trapezium has parallel sides ' + a + ' cm and ' + b + ' cm, and height ' + h + ' cm. What is its area, in cm²?', a: String((a + b) * h / 2), key: 'tr' + a + b + h, w: ['½ × (' + a + ' + ' + b + ') × ' + h, '= ' + (a + b) * h / 2] }; }
      const b = R(3, 14), h = 2 * R(2, 7); return { q: 'A triangle has base ' + b + ' cm and height ' + h + ' cm. What is its area, in cm²?', a: String(b * h / 2), key: 'tri' + b + h, w: ['½ × ' + b + ' × ' + h, '= ' + b * h / 2] };
    } },
];

/* ---------- Probability and averages (M6) ---------- */
const PROB = [
  { name: 'One event', how: 'P = favourable ÷ total. A bag of 3 red and 5 blue: P(red) = 3/8. P(not A) = 1 − P(A).',
    make() {
      const r = R(1, 9), b = R(1, 9), g = R(0, 5), tot = r + b + g, not = Math.random() < .3;
      return { q: 'A bag has ' + r + ' red' + (g ? ', ' + b + ' blue and ' + g + ' green' : ' and ' + b + ' blue') + ' balls. One is taken at random. What is the probability it is ' + (not ? 'not red' : 'red') + '?', a: fr(not ? tot - r : r, tot), key: 'bag' + r + b + g + not, w: ['total = ' + tot, (not ? tot - r : r) + '/' + tot + (gcd(not ? tot - r : r, tot) > 1 ? ' = ' + fr(not ? tot - r : r, tot) : '')] };
    } },
  { name: 'Two dice', how: 'Two dice give 36 equally likely pairs. Count the pairs: a sum of 7 comes from 6 pairs, so 6/36 = 1/6.',
    make() {
      const t = pick(['sum', 'sum', 'double', 'both']);
      if (t === 'sum') { const s = R(2, 12), n = 6 - Math.abs(7 - s); return { q: 'Two fair dice are thrown. What is the probability the total is ' + s + '?', a: fr(n, 36), key: 'sum' + s, w: ['pairs with total ' + s + ': ' + n, n + '/36' + (gcd(n, 36) > 1 ? ' = ' + fr(n, 36) : '')] }; }
      if (t === 'double') return { q: 'Two fair dice are thrown. What is the probability of a double?', a: '1/6', key: 'double', w: ['doubles: 6 of 36', '6/36 = 1/6'] };
      const k = R(2, 5); return { q: 'Two fair dice are thrown. What is the probability both show more than ' + k + '?', a: fr((6 - k) ** 2, 36), key: 'both' + k, w: ['one die: ' + (6 - k) + '/6', '(' + (6 - k) + '/6)² = ' + fr((6 - k) ** 2, 36)] };
    } },
  { name: 'Without replacement', how: 'Multiply along the branches, and the second fraction has one fewer on top and bottom: 3 red of 8, both red = 3/8 × 2/7 = 3/28.',
    make() { const r = R(2, 6), b = R(2, 7), n = r + b; return { q: 'A bag has ' + r + ' red and ' + b + ' blue balls. Two are taken without replacement. What is the probability both are red?', a: fr(r * (r - 1), n * (n - 1)), key: 'wo' + r + b, w: [r + '/' + n + ' × ' + (r - 1) + '/' + (n - 1), '= ' + r * (r - 1) + '/' + n * (n - 1) + (gcd(r * (r - 1), n * (n - 1)) > 1 ? ' = ' + fr(r * (r - 1), n * (n - 1)) : '')] }; } },
  { name: 'Averages', how: 'Mean = total ÷ how many. Median = the middle one in order. If the mean of n numbers is m, they add up to n × m: use that to find a missing one.',
    make() {
      const t = pick(['mean', 'median', 'missing']);
      if (t === 'mean') { let xs; do { xs = Array.from({ length: 5 }, () => R(1, 20)); } while (xs.reduce((a, b) => a + b) % 5); const s = xs.reduce((a, b) => a + b); return { q: 'What is the mean of ' + xs.join(', ') + '?', a: String(s / 5), key: 'mean' + xs.join(), w: ['total = ' + s, s + ' ÷ 5 = ' + s / 5] }; }
      if (t === 'median') { const xs = Array.from({ length: pick([5, 7]) }, () => R(1, 30)), s = xs.slice().sort((a, b) => a - b); return { q: 'What is the median of ' + xs.join(', ') + '?', a: String(s[(s.length - 1) / 2]), key: 'med' + xs.join(), w: ['in order: ' + s.join(', '), 'middle: ' + s[(s.length - 1) / 2]] }; }
      const n = R(4, 6), m = R(5, 12), xs = Array.from({ length: n - 1 }, () => R(1, 2 * m)), miss = n * m - xs.reduce((a, b) => a + b);
      if (miss < 1) return this.make();
      return { q: 'The mean of ' + n + ' numbers is ' + m + '. ' + (n - 1) + ' of them are ' + xs.join(', ') + '. What is the last one?', a: String(miss), key: 'miss' + n + m + xs.join(), w: ['total = ' + n + ' × ' + m + ' = ' + n * m, n * m + ' − ' + xs.reduce((a, b) => a + b) + ' = ' + miss] };
    } },
];

export const MORE = {
  Arithmetic: { target: 7, levels: ARITH },
  'Standard form': { target: 8, levels: SF },
  Units: { target: 8, levels: UNITS },
  Ratio: { target: 9, levels: RATIO },
  Equations: { target: 8, levels: EQ },
  Expanding: { target: 8, levels: EXP },
  Simultaneous: { target: 12, levels: SIM },
  Sequences: { target: 9, levels: SEQ },
  Angles: { target: 8, levels: ANG },
  Pythagoras: { target: 8, levels: PYTH },
  'Area and volume': { target: 9, levels: AREA },
  Probability: { target: 9, levels: PROB },
};
