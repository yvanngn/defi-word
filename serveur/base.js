// Le Défi : accès à PostgreSQL (table defi_docs, voir schema.sql).
import pg from 'pg';
import { readFileSync } from 'node:fs';

const COLONNES = `path, data, to_char(maj at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as maj`;

export function creerBase(url, log = console.log) {
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  pool.on('error', e => log('PostgreSQL : ' + e.message));   // connexion au repos coupée : le pool en rouvrira une
  return {
    migrer: () => pool.query(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8')),
    depuis: async date => (await pool.query(`select ${COLONNES} from defi_docs d where d.maj >= $1 order by d.maj`, [date])).rows,
    lire: async path => (await pool.query(`select ${COLONNES} from defi_docs where path = $1`, [path])).rows[0] || null,
    ecrire: async (path, data) => (await pool.query(
      `insert into defi_docs (path, data) values ($1, $2) on conflict (path) do update set data = excluded.data returning ${COLONNES}`,
      [path, JSON.stringify(data)])).rows[0],
    // Écoute des écritures (LISTEN) sur une connexion dédiée, rouverte en cas de coupure
    ecouter({ ecrit, pret, coupe }) {
      let client = null, fini = false, retard = null;
      const ouvrir = async () => {
        const c = client = new pg.Client({ connectionString: url });
        let perdu = false;
        const perte = e => {
          if (perdu || fini) return; perdu = true;
          log('Écoute PostgreSQL coupée' + (e ? ' : ' + e.message : ''));
          coupe(); c.end().catch(() => {}); retard = setTimeout(ouvrir, 2000);
        };
        c.on('error', perte); c.on('end', () => perte());
        c.on('notification', n => ecrit(n.payload));
        try { await c.connect(); await c.query('listen defi_docs'); if (!perdu) pret(); } catch (e) { perte(e); }
      };
      ouvrir();
      return { fermer: async () => { fini = true; clearTimeout(retard); await client?.end().catch(() => {}); } };
    },
    fermer: () => pool.end(),
  };
}
