const endpoint = new URL("../api/game.php", import.meta.url);

export function createLeaderboardService({ request = fetch } = {}) {
  let session = null, available = null, failure = "", generation = 0;
  async function post(action, values = {}) {
    let response, data;
    try {
      response = await request(endpoint, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...values }), signal: globalThis.AbortSignal?.timeout?.(8000) });
      data = await response.json();
    } catch { throw new Error("Topplisten er utilgjengelig. Kontroller nettforbindelsen og at PHP-API-et er lagt på serveren."); }
    if (!response.ok || !data.ok) throw new Error(data.error || "Topplisten kunne ikke oppdateres.");
    return data;
  }
  function credentials(round) {
    if (!round) throw new Error(failure || "Denne runden startet uten forbindelse til topplisten og kan ikke rangeres.");
    return { runId: round.runId, token: round.token };
  }
  return {
    get session() { return session; }, get available() { return available; }, get error() { return failure; },
    async begin() {
      const current = ++generation;
      try {
        const data = await post("start");
        if (current !== generation) return data.enabled ? data : null;
        if (!data.enabled) { available = false; session = null; failure = "Topplisten er deaktivert på serveren."; return null; }
        session = data; available = true; failure = ""; return data;
      } catch (error) { if (current === generation) { available = false; session = null; failure = error.message; } return null; }
    },
    finish(state, round = session) { return post("finish", { ...credentials(round), history: state.history }); },
    surname(value, round = session) { return post("surname", { ...credentials(round), surname: value }); },
    list(full = false) { return post("list", { limit: full ? null : 3 }); },
    route(id) { return post("route", { id, confirmSpoilers: true }); },
  };
}
