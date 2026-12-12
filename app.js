import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut }
  from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, collection, doc, onSnapshot, setDoc, updateDoc, deleteDoc, writeBatch }
  from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig } from "./config.js";

const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const say = (text, bad) => { $('msg').textContent = text; $('msg').style.color = bad ? 'var(--bad)' : 'var(--ok)'; };
const norm = s => s.trim().toUpperCase();

let user = null, admin = false, owner = false, members = [], requests = [], accounts = [], admins = [], mine = null, editing = null;
let subs = [], roleSubs = [];
const cards = new Map();

function tab(name) {
  if ((name === 'adm' && !admin) || (name === 'own' && !owner)) name = 'list';
  for (const t of ['list', 'req', 'adm', 'own']) {
    $('s-' + t).hidden = t !== name;
    $('t-' + t).setAttribute('aria-selected', t === name);
  }
  say('');
}
for (const t of ['list', 'req', 'adm', 'own']) $('t-' + t).onclick = () => tab(t);
tab('list');

if (firebaseConfig.apiKey === 'PUNE_AICI') {
  $('members').textContent = 'Site-ul nu este configurat încă: completează fișierul config.js.';
  throw new Error('config lipsă');
}

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const list = s => s.docs.map(d => ({ ...d.data(), id: d.id }));
const fail = () => say('Nu s-au putut încărca datele.', true);
const taken = (cs, except) => members.some(m => m.id !== except && norm(m.callsign || '') === norm(cs));

async function run(fn, ok) {
  try { await fn(); say(ok); return true; }
  catch (e) { say('Nu s-a putut salva. Verifică dacă ai drepturi și mai încearcă.', true); return false; }
}

function memberRow(m) {
  const row = el('div', 'item'), who = el('div', 'who');
  who.append(el('div', null, m.name), el('div', 'mut', m.rank));
  row.append(el('div', 'cs', m.callsign), who);
  return row;
}
function confirmButton(label, question, action) {
  const b = el('button', 'danger', label);
  b.onclick = () => { if (b.textContent !== question) b.textContent = question; else action(); };
  return b;
}
function renderMembers() {
  const q = $('search').value.trim().toLowerCase();
  const sorted = [...members].sort((a, b) => String(a.callsign).localeCompare(String(b.callsign), 'ro', { numeric: true }));
  const shown = sorted.filter(m => [m.name, m.callsign, m.rank].join(' ').toLowerCase().includes(q));
  $('members').replaceChildren(...shown.map(memberRow));
  if (!shown.length) $('members').append(el('p', 'mut', members.length ? 'Niciun rezultat.' : 'Încă nu are nimeni call sign.'));
  $('manage').replaceChildren(...(admin ? sorted : []).map(m => {
    const row = memberRow(m), edit = el('button', null, 'Modifică');
    edit.onclick = () => {
      editing = m.id; $('e-name').value = m.name; $('e-cs').value = m.callsign; $('e-rank').value = m.rank;
      $('ed-title').textContent = 'Modifică membrul'; $('e-cs').focus();
    };
    row.append(edit, confirmButton('Șterge', 'Sigur ștergi?', () => run(() => deleteDoc(doc(db, 'members', m.id)), 'Membru șters.')));
    return row;
  }));
}
$('search').oninput = renderMembers;

function card(id) {
  const box = el('div', 'box'), title = el('p'), note = el('p', 'mut'), row = el('div', 'row');
  const field = text => { const label = el('label', null, text), input = el('input'); label.append(input); row.append(label); return input; };
  const cs = field('Call sign');
  cs.maxLength = 16;
  const rankLabel = el('label', null, 'Grad'), rank = $('e-rank').cloneNode(true);
  rank.removeAttribute('id'); rank.value = ''; rankLabel.append(rank); row.append(rankLabel);
  cs.oninput = () => cs.dataset.dirty = '1';
  const ok = el('button', 'main', 'Aprobă'), no = el('button', 'danger', 'Respinge');
  ok.onclick = async () => {
    const request = requests.find(r => r.id === id), sign = norm(cs.value);
    if (!sign || !rank.value.trim()) return say('Completează call sign-ul și gradul.', true);
    if (taken(sign, id)) return say('Call sign-ul ' + sign + ' este deja luat.', true);
    ok.disabled = true;
    await run(() => {
      const batch = writeBatch(db);
      batch.set(doc(db, 'members', id), { name: request.name, callsign: sign, rank: rank.value.trim() });
      batch.update(doc(db, 'requests', id), { status: 'approved', callsign: sign });
      return batch.commit();
    }, 'Aprobat: ' + sign);
    ok.disabled = false;
  };
  no.onclick = () => run(() => updateDoc(doc(db, 'requests', id), { status: 'rejected' }), 'Cerere respinsă.');
  row.append(ok, no); box.append(title, note, row);
  return { box, title, note, cs };
}
function renderRequests() {
  const pending = admin ? requests.filter(r => r.status === 'pending') : [];
  for (const [id, c] of cards) if (!pending.some(r => r.id === id)) { c.box.remove(); cards.delete(id); }
  for (const r of pending) {
    let c = cards.get(r.id);
    if (!c) { c = card(r.id); cards.set(r.id, c); $('reqs').append(c.box); }
    c.title.textContent = r.name + ' cere ' + r.callsign;
    c.note.textContent = r.note || '';
    if (!c.cs.dataset.dirty) c.cs.value = r.callsign;
  }
  $('noreq').hidden = pending.length > 0;
  $('count').textContent = pending.length ? '(' + pending.length + ')' : '';
}

function renderAccounts() {
  $('accounts').replaceChildren(...(owner ? accounts : []).map(a => {
    const row = el('div', 'item'), who = el('div', 'who');
    const role = admins.find(x => x.id === a.id);
    who.append(el('div', null, a.name), el('div', 'mut', a.email + (role ? (role.owner ? ' · proprietar' : ' · admin') : '')));
    row.append(who);
    if (!role) {
      const give = el('button', 'main', 'Fă admin');
      give.onclick = () => run(() => setDoc(doc(db, 'admins', a.id), { name: a.name }), a.name + ' este acum admin.');
      row.append(give);
    } else if (!role.owner) {
      row.append(confirmButton('Scoate accesul', 'Sigur?', () => run(() => deleteDoc(doc(db, 'admins', a.id)), 'Acces scos.')));
    }
    return row;
  }));
}

function resetEdit() { editing = null; $('edit').reset(); $('ed-title').textContent = 'Dă un call sign și un grad'; }
$('cancel').onclick = resetEdit;
$('edit').onsubmit = async e => {
  e.preventDefault();
  const data = { name: $('e-name').value.trim(), callsign: norm($('e-cs').value), rank: $('e-rank').value.trim() };
  if (!data.name || !data.callsign || !data.rank) return say('Completează toate câmpurile.', true);
  if (taken(data.callsign, editing)) return say('Call sign-ul ' + data.callsign + ' este deja luat.', true);
  const ref = editing ? doc(db, 'members', editing) : doc(collection(db, 'members'));
  if (await run(() => setDoc(ref, data), 'Salvat: ' + data.callsign)) resetEdit();
};

$('auth').onsubmit = async e => {
  e.preventDefault();
  const signup = e.submitter && e.submitter.name === 'signup';
  const name = $('a-name').value.trim(), email = $('a-email').value.trim(), pass = $('a-pass').value;
  if (signup && !name) return say('Scrie numele pentru contul nou.', true);
  try {
    if (signup) {
      const result = await createUserWithEmailAndPassword(auth, email, pass);
      await setDoc(doc(db, 'users', result.user.uid), { name, email: result.user.email });
      $('f-name').value = name;
    } else await signInWithEmailAndPassword(auth, email, pass);
    $('auth').reset(); say('Ești conectat.');
  } catch (err) {
    say(err.code === 'auth/email-already-in-use' ? 'Există deja un cont cu acest email.' : 'Nu a mers. Verifică emailul și parola.', true);
  }
};
$('logout').onclick = () => signOut(auth);

$('form').onsubmit = async e => {
  e.preventDefault();
  const data = { name: $('f-name').value.trim(), callsign: norm($('f-cs').value), note: $('f-note').value.trim(), status: 'pending' };
  if (!data.name || !data.callsign) return say('Completează numele și call sign-ul.', true);
  if (taken(data.callsign, user.uid)) return say('Call sign-ul ' + data.callsign + ' este deja luat.', true);
  await run(() => setDoc(doc(db, 'requests', user.uid), data), 'Cerere trimisă.');
};

onSnapshot(collection(db, 'members'), s => { members = list(s); renderMembers(); }, fail);

function applyRole(role) {
  roleSubs.forEach(stop => stop()); roleSubs = [];
  admin = !!role; owner = !!(role && role.owner);
  requests = []; accounts = []; admins = [];
  $('t-adm').hidden = !admin; $('t-own').hidden = !owner;
  if ((!admin && !$('s-adm').hidden) || (!owner && !$('s-own').hidden)) tab('list');
  renderMembers(); renderRequests(); renderAccounts();
  if (admin) roleSubs.push(onSnapshot(collection(db, 'requests'), s => { requests = list(s); renderRequests(); }, fail));
  if (owner) {
    roleSubs.push(onSnapshot(collection(db, 'users'), s => { accounts = list(s); renderAccounts(); }, fail));
    roleSubs.push(onSnapshot(collection(db, 'admins'), s => { admins = list(s); renderAccounts(); }, fail));
  }
}

onAuthStateChanged(auth, current => {
  subs.forEach(stop => stop()); subs = [];
  user = current; mine = null;
  applyRole(null);
  $('auth').hidden = !!user; $('form').hidden = !user; $('logout').hidden = !user; $('status').hidden = true;
  $('form').reset();
  $('me').textContent = user ? user.email + ' · ID: ' + user.uid : 'Neconectat';
  if (!user) return;
  subs.push(onSnapshot(doc(db, 'admins', user.uid), s => applyRole(s.exists() ? s.data() : null), fail));
  subs.push(onSnapshot(doc(db, 'users', user.uid), s => { if (s.exists() && !$('f-name').value) $('f-name').value = s.data().name; }, fail));
  subs.push(onSnapshot(doc(db, 'requests', user.uid), s => {
    mine = s.exists() ? s.data() : null;
    $('status').hidden = !mine;
    if (mine) $('status').textContent = {
      pending: 'Cererea ta pentru ' + mine.callsign + ' așteaptă aprobarea.',
      approved: 'Cererea ta a fost aprobată: ' + mine.callsign + '.',
      rejected: 'Cererea ta a fost respinsă. Poți trimite alta.'
    }[mine.status] || '';
  }, fail));
});
