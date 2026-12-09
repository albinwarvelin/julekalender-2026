import { createSharedEditor, POLL_INTERVAL, USERS } from "./shared-model.js";
import { readDraft } from "./model.js";

export async function editorRequest(body) {
  let response;
  try {
    response = await fetch(new URL("./api.php", import.meta.url), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store", signal: AbortSignal.timeout(10000) });
  } catch { throw new Error("Fikk ikke kontakt med samarbeidsserveren innen ti sekunder."); }
  let result;
  try { result = await response.json(); } catch { throw new Error("Samarbeidsserveren svarte ikke med JSON. Lokalt: bruk npm run dev:shared. På NTNU må PHP-API-et være lastet opp."); }
  if (!response.ok || !result.ok) {
    const error = new Error(result.error || `Serveren svarte med HTTP ${response.status}.`); error.status = response.status; throw error;
  }
  return result;
}

export function createCollaboration({ request = editorRequest, onState, onStatus, onPeers, onConflict = onStatus, canReceive = () => true,
  schedule = setTimeout, cancel = clearTimeout, session = crypto.randomUUID() }) {
  let user, editor, busy = false, stopped = true, offline = false, timer, saveTimer, peerTimer, deferred;
  let selected = null;
  const body = (action, extra = {}) => ({ action, user, session, nodeId: selected, ...extra });
  const status = text => { if (!stopped) onStatus(text); };
  function apply(result, sent = [], force = false) {
    if (stopped) return;
    if (editor && !canReceive()) { deferred = { result, sent, force }; return; }
    cancel(peerTimer);
    onPeers(result.peers ?? [], result.activity);
    // Clear stale markers even while polling is paused for typing or dragging.
    peerTimer = schedule(() => { peerTimer = null; onPeers([]); }, 25000);
    if (!Object.hasOwn(result, "project") && !Object.hasOwn(result, "changes")) return;
    if (!editor || force) {
      if (!result.project) throw new Error("Fellesprosjektet er ikke opprettet ennå.");
      readDraft(JSON.stringify(result.project));
      editor = createSharedEditor(result, user);
    }
    else {
      const conflicts = editor.receive(result, sent);
      if (conflicts.length) onConflict("En berørt blokk er endret av noen andre. Nyeste versjon av blokken er lastet inn; andre endringer beholdes.");
    }
    onState(editor);
  }
  function resume() {
    if (stopped || busy || !canReceive() || !deferred) return false;
    const pending = deferred; deferred = null;
    try {
      apply(pending.result, pending.sent, pending.force);
      if (pending.sent.length) status(editor.hasChanges() ? "Ulagrede endringer · Lagrer automatisk …" : "Alle endringer er lagret i fellesprosjektet");
    } catch (error) { failure(error); }
    return true;
  }
  function later() {
    cancel(timer);
    if (!stopped) timer = schedule(() => { timer = null; return poll(); }, POLL_INTERVAL);
  }
  async function latest() {
    const result = await request(body("poll", { revision: -1 }));
    apply(result, [], true); offline = false;
    status("Tilkoblet igjen · Nyeste versjon er lastet inn");
  }
  function failure(error) {
    if (stopped) return;
    offline = true;
    cancel(peerTimer); onPeers([]);
    status(`Frakoblet · ${error.message} Nyeste versjon lastes når forbindelsen er tilbake.`);
  }
  async function poll() {
    if (stopped || busy || !canReceive()) { later(); return; }
    busy = true;
    try {
      if (deferred) { const pending = deferred; deferred = null; apply(pending.result, pending.sent, pending.force); }
      if (offline) await latest();
      else {
        const result = await request(body("poll", { revision: editor.revision(), delta: true }));
        apply(result);
      }
    } catch (error) { failure(error); }
    finally { busy = false; later(); }
  }
  async function flush() {
    cancel(saveTimer); saveTimer = null;
    if (stopped || !editor) return;
    if (busy || !canReceive()) { saveTimer = schedule(() => flush(), 200); return; }
    busy = true;
    try {
      if (offline) { await latest(); return; }
      if (deferred) { const pending = deferred; deferred = null; apply(pending.result, pending.sent, pending.force); }
      const changes = editor.changes();
      if (!changes.length) { status("Alle endringer er lagret i fellesprosjektet"); return; }
      status("Lagrer i fellesprosjektet …");
      const result = await request(body("save", { changes, revision: editor.revision(), delta: true }));
      apply(result, changes);
      if (!deferred) status(editor.hasChanges() ? "Lagrer nye endringer …" : "Alle endringer er lagret i fellesprosjektet");
    } catch (error) {
      if (error.status === 409) {
        try { apply(await request(body("poll", { revision: editor.revision(), delta: true }))); onConflict(error.message); }
        catch (reloadError) { failure(reloadError); }
      } else failure(error);
    } finally {
      busy = false;
      if (!offline && editor?.hasChanges() && !stopped) saveTimer = schedule(() => flush(), 750);
    }
  }
  return {
    async join(name, initialProject) {
      if (!Object.hasOwn(USERS, name)) throw new Error("Velg et av de fire navnene.");
      user = name; stopped = false;
      try {
        let result = await request(body("poll", { revision: -1 }));
        if (!result.project) {
          if (!initialProject) { stopped = true; return { needsProject: true }; }
          readDraft(JSON.stringify(initialProject));
          try { result = await request(body("initialize", { project: initialProject })); }
          catch (error) { if (error.status !== 409) throw error; result = await request(body("poll", { revision: -1 })); }
        }
        apply(result, [], true); offline = false; status(`Tilkoblet som ${user} · Oppdaterer hvert 4. sekund`); later(); return { editor };
      } catch (error) { stopped = true; throw error; }
    },
    selected(id) { selected = id; },
    changed() { cancel(saveTimer); status("Ulagrede endringer · Lagrer automatisk …"); saveTimer = schedule(() => flush(), 750); },
    flush, poll, resume,
    async replace(project) {
      await flush();
      if (busy || offline || editor.hasChanges()) throw new Error("Vent til pågående endringer er lagret før du erstatter fellesprosjektet.");
      readDraft(JSON.stringify(project)); busy = true;
      try {
        const result = await request(body("replace", { revision: editor.revision(), project }));
        apply(result, [], true); status("Fellesprosjektet er erstattet og lagret");
      } catch (error) {
        if (error.status === 409) { apply(await request(body("poll", { revision: -1 }))); throw error; }
        failure(error); throw error;
      } finally { busy = false; }
    },
    stop() { stopped = true; deferred = null; cancel(timer); cancel(saveTimer); cancel(peerTimer); onPeers([]); void request(body("leave")).catch(() => {}); },
    pending: () => Boolean(editor?.hasChanges() || busy || deferred?.sent.length),
  };
}
