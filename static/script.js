'use strict';

const API_URL = '/predict';
const $ = (id) => document.getElementById(id);

const form = $('creditForm');
const submitBtn = $('submitBtn');
const formMsg = $('formMsg');
const resultWrap = $('resultWrap');
const skeleton = $('skeleton');
const result = $('result');

/* Field rules. Keys match the Pydantic model exactly. */
const NUMBER_FIELDS = {
  person_age:                 { label: 'Age', min: 18, max: 100, integer: true },
  person_income:              { label: 'Annual income', min: 1 },
  person_emp_length:          { label: 'Employment length', min: 0, max: 80 },
  loan_amnt:                  { label: 'Loan amount', min: 1 },
  loan_int_rate:              { label: 'Interest rate', min: 0, max: 100 },
  loan_percent_income:        { label: 'Loan share of income', min: 0, max: 5 },
  cb_person_cred_hist_length: { label: 'Credit history length', min: 0, max: 80, integer: true },
};
const SELECT_FIELDS = [
  'person_home_ownership', 'loan_intent', 'loan_grade', 'cb_person_default_on_file',
];

/* ---------- Validation ---------- */
function setError(name, message) {
  const field = form.elements[name].closest('.field');
  field.classList.toggle('invalid', Boolean(message));
  field.querySelector('.error').textContent = message || '';
}

function validateField(name) {
  const el = form.elements[name];
  const rule = NUMBER_FIELDS[name];
  const raw = el.value.trim();

  if (!raw) { setError(name, SELECT_FIELDS.includes(name) ? 'Please choose an option.' : 'This field is required.'); return false; }
  if (rule) {
    const n = Number(raw);
    if (!Number.isFinite(n)) { setError(name, 'Enter a valid number.'); return false; }
    if (rule.integer && !Number.isInteger(n)) { setError(name, 'Use a whole number.'); return false; }
    if (n < rule.min) { setError(name, `${rule.label} must be at least ${rule.min}.`); return false; }
    if (rule.max !== undefined && n > rule.max) { setError(name, `${rule.label} must be ${rule.max} or less.`); return false; }
  }
  setError(name, '');
  return true;
}

function validateForm() {
  const names = [...Object.keys(NUMBER_FIELDS), ...SELECT_FIELDS];
  const results = names.map(validateField); // validate all so every error shows
  const firstBad = names.find((n, i) => !results[i]);
  if (firstBad) form.elements[firstBad].focus();
  return !firstBad;
}

/* Build the exact JSON the backend expects */
function buildPayload() {
  const payload = {};
  Object.keys(NUMBER_FIELDS).forEach((k) => { payload[k] = Number(form.elements[k].value); });
  SELECT_FIELDS.forEach((k) => { payload[k] = form.elements[k].value; });
  return payload;
}

/* ---------- API ---------- */
function describeApiError(status, body) {
  if (status === 422 && Array.isArray(body?.detail)) {
    const first = body.detail[0];
    return `The server rejected "${first.loc?.slice(-1)[0]}": ${first.msg}.`;
  }
  return `The server returned an error (${status}). Please try again in a moment.`;
}

async function requestPrediction(payload) {
  let response;
  try {
    response = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new Error('Could not reach the server. Check your connection and try again.');
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(describeApiError(response.status, body));
  if (typeof body?.default_probability !== 'number' || typeof body?.threshold !== 'number') {
    throw new Error('The server sent an unexpected response.');
  }
  return body;
}

/* ---------- UI state ---------- */
function setLoading(on) {
  submitBtn.disabled = on;
  submitBtn.classList.toggle('loading', on);
  submitBtn.querySelector('.label').textContent = on ? 'Analysing…' : 'Check risk';
}

function showError(message) {
  formMsg.textContent = message;
  formMsg.hidden = false;
}

const pct = (v) => `${(v * 100).toFixed(1)}%`;

/* Place the threshold tick on the semicircle (centre 160,170 radius 130) */
function placeThresholdTick(threshold) {
  const angle = Math.PI * (1 - Math.min(Math.max(threshold, 0), 1));
  const point = (r) => [160 + r * Math.cos(angle), 170 - r * Math.sin(angle)];
  const [x1, y1] = point(106), [x2, y2] = point(152);
  const tick = $('thresholdTick');
  tick.setAttribute('x1', x1); tick.setAttribute('y1', y1);
  tick.setAttribute('x2', x2); tick.setAttribute('y2', y2);
}

function animateNumber(el, target) {
  const start = performance.now(), duration = 1300;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  (function frame(now) {
    const t = reduce ? 1 : Math.min((now - start) / duration, 1);
    el.textContent = pct(target * (1 - Math.pow(1 - t, 3)));
    if (t < 1) requestAnimationFrame(frame);
  })(start);
}

function renderResult(data) {
  const high = data.Result === 'High Risk';
  const prob = data.default_probability;

  const badge = $('riskBadge');
  badge.textContent = data.Result;
  badge.className = `badge ${high ? 'high' : 'low'}`;
  $('probStat').textContent = pct(prob);
  $('thresholdStat').textContent = pct(data.threshold);
  $('explanation').textContent = high
    ? `The model estimates a ${pct(prob)} chance of default, which is at or above its ${pct(data.threshold)} threshold, so this application is flagged as High Risk.`
    : `The model estimates a ${pct(prob)} chance of default, which is below its ${pct(data.threshold)} threshold, so this application is classed as Low Risk.`;

  placeThresholdTick(data.threshold);
  const arc = $('gaugeArc');
  arc.style.transition = 'none'; arc.setAttribute('stroke-dashoffset', 100);
  result.hidden = false;
  arc.getBoundingClientRect(); // restart the transition
  arc.style.transition = '';
  requestAnimationFrame(() => arc.setAttribute('stroke-dashoffset', 100 - prob * 100));
  animateNumber($('probValue'), prob);
}

/* ---------- Events ---------- */
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  formMsg.hidden = true;
  if (!validateForm()) return;

  setLoading(true);
  resultWrap.hidden = false; result.hidden = true; skeleton.hidden = false;
  resultWrap.scrollIntoView({ behavior: 'smooth', block: 'start' });

  try {
    const data = await requestPrediction(buildPayload());
    skeleton.hidden = true;
    renderResult(data);
  } catch (err) {
    resultWrap.hidden = true; skeleton.hidden = true;
    showError(err.message);
  } finally {
    setLoading(false);
  }
});

form.addEventListener('focusout', (e) => { if (e.target.name in form.elements && e.target.value !== '') validateField(e.target.name); });
form.addEventListener('input', (e) => { if (e.target.closest('.field')?.classList.contains('invalid')) validateField(e.target.name); });

$('resetBtn').addEventListener('click', () => {
  form.reset();
  [...Object.keys(NUMBER_FIELDS), ...SELECT_FIELDS].forEach((n) => setError(n, ''));
  formMsg.hidden = true; resultWrap.hidden = true;
});

/* Theme */
const root = document.documentElement;
try { const saved = localStorage.getItem('theme'); if (saved) root.dataset.theme = saved; } catch {}
$('themeToggle').addEventListener('click', () => {
  root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem('theme', root.dataset.theme); } catch {}
});

/* Mobile menu */
const menuBtn = $('menuBtn'), navLinks = $('navLinks');
menuBtn.addEventListener('click', () => {
  const open = navLinks.classList.toggle('open');
  menuBtn.setAttribute('aria-expanded', open);
});
navLinks.addEventListener('click', (e) => { if (e.target.tagName === 'A') { navLinks.classList.remove('open'); menuBtn.setAttribute('aria-expanded', false); } });

/* Scroll reveal + active nav link */
const revealer = new IntersectionObserver((entries) => entries.forEach((e) => {
  if (e.isIntersecting) { e.target.classList.add('in'); revealer.unobserve(e.target); }
}), { threshold: 0.12 });
document.querySelectorAll('.reveal').forEach((el) => revealer.observe(el));

const links = [...navLinks.querySelectorAll('a')];
const spy = new IntersectionObserver((entries) => entries.forEach((e) => {
  if (e.isIntersecting) links.forEach((a) => a.classList.toggle('active', a.getAttribute('href') === `#${e.target.id}`));
}), { rootMargin: '-45% 0px -50% 0px' });
['home', 'prediction', 'about'].forEach((id) => spy.observe($(id)));
