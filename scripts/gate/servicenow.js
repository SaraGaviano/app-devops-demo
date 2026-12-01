'use strict';
// Lettore ServiceNow (Table API, sola lettura) con retry limitati. Le credenziali
// arrivano solo da variabili d'ambiente (GitHub Secrets) e non compaiono mai in log o errori.
const { SnUnavailableError } = require('./evaluate');

function createReader({ instanceUrl, user, password, fetchImpl = globalThis.fetch, retries = 3, backoffMs = 1000, timeoutMs = 15000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  if (!instanceUrl || !user || !password) {
    throw new SnUnavailableError('configurazione di accesso a ServiceNow incompleta (URL, utente o password mancanti)');
  }
  const base = String(instanceUrl).replace(/\/+$/, '');
  if (!/^https:\/\//i.test(base)) throw new SnUnavailableError('l\'URL dell\'istanza deve essere https');
  const auth = `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;

  async function get(table, query, fields, extra = {}) {
    const params = new URLSearchParams({ sysparm_query: query, sysparm_fields: fields.join(','), sysparm_limit: '100', ...extra });
    const url = `${base}/api/now/table/${table}?${params}`;
    let last = 'errore sconosciuto';
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      try {
        const res = await fetchImpl(url, { headers: { Authorization: auth, Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
        if (res.status === 401 || res.status === 403) {
          throw new SnUnavailableError(`accesso negato a ${table} (HTTP ${res.status}): verificare ruolo/ACL dell'utente di gate`);
        }
        if (res.status === 429 || res.status >= 500) { last = `HTTP ${res.status}`; }
        else if (!res.ok) throw new SnUnavailableError(`risposta inattesa da ${table} (HTTP ${res.status})`);
        else {
          const body = await res.json();
          if (!body || !Array.isArray(body.result)) throw new SnUnavailableError(`risposta non valida da ${table}`);
          return body.result;
        }
      } catch (e) {
        if (e instanceof SnUnavailableError) throw e;
        last = e.name === 'TimeoutError' ? 'timeout' : 'errore di rete';
      }
      if (attempt < retries) await sleep(backoffMs * 2 ** attempt);
    }
    throw new SnUnavailableError(`${table} non raggiungibile dopo ${retries + 1} tentativi (${last})`);
  }

  return {
    async findChangesByNumber(number) {
      if (!/^CHG\d{7,}$/.test(number)) throw new Error('numero CHG non valido');
      return get('change_request', `number=${number}`, ['sys_id', 'number', 'state', 'approval', 'type', 'start_date', 'end_date']);
    },
    async findChangeTasks(changeSysId) {
      if (!/^[0-9a-f]{32}$/.test(changeSysId)) throw new Error('sys_id non valido');
      return get('change_task', `change_request=${changeSysId}`, ['sys_id', 'number', 'change_task_type', 'state', 'close_code']);
    },
    // label -> value, dalle choice dell'istanza (nessun valore numerico hardcodato)
    async getChoices(table, element) {
      const rows = await get('sys_choice', `name=${table}^element=${element}^inactive=false^language=en`, ['value', 'label']);
      return Object.fromEntries(rows.map((r) => [r.label, r.value]));
    },
  };
}

module.exports = { createReader };
