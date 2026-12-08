import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const observedGone = pid => {
  try { process.kill(pid,0); return false; }
  catch (error) { return error.code==='ESRCH'; }
};

export function nativeSeatRegistry({
  file=join(homedir(),'.local','state','agent-studio','native-seats','registry.sqlite'),
  gone=observedGone, now=Date.now, queueSilenceMs=90_000,
}={}) {
  if (!Number.isSafeInteger(queueSilenceMs) || queueSilenceMs<1) throw Error('Expected a positive seat queue silence limit');
  const folder=dirname(file);
  mkdirSync(folder,{recursive:true,mode:0o700});
  const policy=join(folder,'policy.json');
  const transactions = action => {
    const db=new DatabaseSync(file);
    try {
      db.exec('PRAGMA busy_timeout=5000; BEGIN IMMEDIATE');
      db.exec(`CREATE TABLE IF NOT EXISTS reservations (
        token TEXT PRIMARY KEY, owner INTEGER NOT NULL, groups TEXT NOT NULL, settled INTEGER NOT NULL, spawning INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS seat_queue (
        position INTEGER PRIMARY KEY, ticket TEXT UNIQUE NOT NULL, seen INTEGER NOT NULL
      )`);
      const result=action(db);
      db.exec('COMMIT');
      return result;
    } finally { db.close(); }
  };
  return {
    acquire(ticket) {
      if (ticket!==undefined && (typeof ticket!=='string' || !ticket)) throw Error('Expected a nonempty seat queue ticket');
      return transactions(db=>{
        const limit=existsSync(policy) ? JSON.parse(readFileSync(policy,'utf8')).seats : 1;
        if (!Number.isSafeInteger(limit) || limit<1) throw Error('Expected a positive host native-seat limit');
        const remove=db.prepare('DELETE FROM reservations WHERE token=?');
        const rows=db.prepare('SELECT * FROM reservations').all();
        let count=rows.length;
        for (const row of rows) {
          const groups=JSON.parse(row.groups);


          if ((row.settled || (!row.spawning && gone(row.owner))) && groups.every(pid=>gone(-pid))) {
            remove.run(row.token);
            count--;
          }
        }
        const observed=now();
        db.prepare('DELETE FROM seat_queue WHERE seen<?').run(observed-queueSilenceMs);
        if (ticket!==undefined)
          db.prepare('INSERT INTO seat_queue (ticket,seen) VALUES (?,?) ON CONFLICT(ticket) DO UPDATE SET seen=excluded.seen')
            .run(ticket,observed);
        const next=db.prepare('SELECT ticket FROM seat_queue ORDER BY position LIMIT 1').get();
        if (count>=limit || (next && next.ticket!==ticket)) return null;
        if (ticket!==undefined) db.prepare('DELETE FROM seat_queue WHERE ticket=?').run(ticket);
        const token=randomUUID();
        db.prepare("INSERT INTO reservations VALUES (?, ?, '[]', 0, 0)").run(token,process.pid);
        let recordingFailed=false;
        return {
          beforeSpawn() {
            transactions(db=>{
              const change=db.prepare('UPDATE reservations SET spawning=1 WHERE token=? AND settled=0').run(token);
              if (change.changes!==1) throw Error('Expected a reserved native seat before spawn');
            });
          },
          track(pid) {
            try {
              if (!Number.isSafeInteger(pid) || pid<=1) throw Error('Expected a native process group');
              transactions(db=>{
                const row=db.prepare('SELECT groups, settled FROM reservations WHERE token=?').get(token);
                if (!row || row.settled) throw Error('Native seat is not reserved for spawn');
                db.prepare('UPDATE reservations SET groups=?, spawning=0 WHERE token=?')
                  .run(JSON.stringify([...new Set([...JSON.parse(row.groups),pid])]),token);
              });
            } catch (error) {
              recordingFailed=true;


              throw error;
            }
          },
          settle() {
            if (recordingFailed) return;
            transactions(db=>{
              const row=db.prepare('SELECT groups FROM reservations WHERE token=?').get(token);
              if (!row) return;
              if (JSON.parse(row.groups).every(pid=>gone(-pid)))
                db.prepare('DELETE FROM reservations WHERE token=?').run(token);
              else db.prepare('UPDATE reservations SET settled=1, spawning=0 WHERE token=?').run(token);
            });
          },
        };
      });
    },
  };
}
