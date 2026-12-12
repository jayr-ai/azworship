// Runs the Supabase schema in PGlite with stubbed auth and checks row-level security.
// Usage: npm run test:db
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
const db = new PGlite();
const q = (s, p) => db.query(s, p);
await db.exec(`
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create role authenticated; create role anon;
grant usage on schema public to authenticated;
`);
await db.exec(readFileSync(process.argv[2] ?? new URL("../migrations/001_init.sql", import.meta.url), 'utf8'));
await db.exec(`grant all on all tables in schema public to authenticated; grant usage on schema auth to authenticated; grant execute on all functions in schema auth to authenticated;`);
const U = { dir: '11111111-1111-1111-1111-111111111111', mem: '22222222-2222-2222-2222-222222222222', out: '33333333-3333-3333-3333-333333333333' };
for (const id of Object.values(U)) await q('insert into auth.users values ($1)', [id]);
async function as(user, anonFlag, fn) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${user}', false); select set_config('request.jwt.claims', '{"is_anonymous": ${anonFlag}}', false);`);
  try { return await fn(); } finally { await db.exec('reset role;'); }
}
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
// anonymous cannot create team
let err = null; try { await as(U.mem, true, () => q("select create_team('X','Y')")); } catch (e) { err = e.message; }
ok(/email/.test(err ?? ''), 'anonymous user cannot create a team: ' + err);
const team = (await as(U.dir, false, () => q("select create_team('Worship','JV') as id"))).rows[0].id;
const code = (await q('select invite_code from teams where id=$1', [team])).rows[0].invite_code;
ok(/^[A-Z2-9]{6}$/.test(code), 'invite code ' + code);
await as(U.mem, true, () => q('select join_team($1, $2)', [code.toLowerCase(), 'Mika']));
ok((await q('select role from members where user_id=$1', [U.mem])).rows[0].role === 'member', 'member joined via code (case-insensitive)');
const song = 'aaaaaaaa-0000-0000-0000-000000000001', set1 = 'bbbbbbbb-0000-0000-0000-000000000001', item = 'cccccccc-0000-0000-0000-000000000001';
await as(U.dir, false, async () => {
  await q(`insert into songs (id, team_id, title, key, tags, folder_ids) values ($1,$2,'Song','D','{praise}','{}') on conflict (id) do update set title = excluded.title`, [song, team]);
  await q(`insert into setlists (id, team_id, name, service_date) values ($1,$2,'Sunday','2026-12-13')`, [set1, team]);
  await q(`insert into setlist_items (id, team_id, setlist_id, song_id, position) values ($1,$2,$3,$4,0)`, [item, team, set1, song]);
  await q(`insert into song_versions (id, team_id, song_id, content) values (gen_random_uuid(),$1,$2,'x')`, [team, song]);
});
const s = (await q('select updated_by, updated_at from songs')).rows[0];
ok(s.updated_by === U.dir, 'trigger sets updated_by');
ok((await as(U.mem, true, () => q('select * from songs'))).rows.length === 1, 'member can read songs');
err = null; try { await as(U.mem, true, () => q(`update songs set title='hacked'`)); } catch (e) { err = e.message; }
ok((await q('select title from songs')).rows[0].title === 'Song', 'member cannot edit songs');
err = null; try { await as(U.mem, true, () => q(`insert into songs (id, team_id, title) values (gen_random_uuid(), $1, 'x')`, [team])); } catch (e) { err = e.message; }
ok(!!err, 'member cannot insert songs: ' + err);
ok((await as(U.mem, true, () => q('select * from setlists'))).rows.length === 0, 'member cannot see draft setlist');
ok((await as(U.mem, true, () => q('select * from setlist_items'))).rows.length === 0, 'member cannot see draft setlist items');
const before = (await q('select updated_at from setlist_items')).rows[0].updated_at;
await as(U.dir, false, () => q('update setlists set published = true'));
const after = (await q('select updated_at from setlist_items')).rows[0].updated_at;
ok(after > before, 'publishing bumps item updated_at');
ok((await as(U.mem, true, () => q('select * from setlist_items'))).rows.length === 1, 'member sees published items');
ok((await as(U.out, false, () => q('select * from songs'))).rows.length === 0, 'outsider sees nothing');
ok((await as(U.out, false, () => q('select * from teams'))).rows.length === 0, 'outsider cannot read teams/invite codes');
await as(U.mem, true, () => q(`update members set role='director' where user_id=$1`, [U.mem]));
ok((await q('select role from members where user_id=$1', [U.mem])).rows[0].role === 'member', 'member cannot promote self');
await as(U.dir, false, () => q(`update members set role='editor' where user_id=$1`, [U.mem]));
ok((await q('select role from members where user_id=$1', [U.mem])).rows[0].role === 'editor', 'director can promote member');
await as(U.mem, true, () => q(`update songs set title='Edited'`));
ok((await q('select title from songs')).rows[0].title === 'Edited', 'editor can edit songs');
const newCode = (await as(U.dir, false, () => q('select rotate_invite_code() as c'))).rows[0].c;
ok(newCode !== code, 'rotate invite code');
err = null; try { await as(U.mem, true, () => q('select rotate_invite_code()')); } catch (e) { err = e.message; }
ok(!!err, 'editor cannot rotate code');

// ---------- 002: roster + push ----------
await db.exec(readFileSync(new URL('../migrations/002_roster_push.sql', import.meta.url), 'utf8'));
await db.exec(`grant all on all tables in schema public to authenticated;`);
const M2 = '44444444-4444-4444-4444-444444444444', M3 = '55555555-5555-5555-5555-555555555555';
await q('insert into auth.users values ($1), ($2)', [M2, M3]);
await as(M2, true, () => q('select join_team($1, $2)', [newCode, 'Ana']));
await as(M3, true, () => q('select join_team($1, $2)', [newCode, 'Ben']));
const mid = async (u) => (await q('select id from members where user_id=$1', [u])).rows[0].id;
const [m2, m3] = [await mid(M2), await mid(M3)];
const draft = 'bbbbbbbb-0000-0000-0000-000000000002';
await as(U.dir, false, async () => {
  await q(`insert into setlists (id, team_id, name, service_date) values ($1,$2,'Draft','2026-12-20')`, [draft, team]);
  await q(`insert into setlist_roster (team_id, setlist_id, member_id, position) values ($1,$2,$3,'Keys'), ($1,$2,$4,'Bass'), ($1,$5,$3,'Keys')`, [team, set1, m2, m3, draft]);
});
const r2 = (await as(M2, true, () => q('select * from setlist_roster order by position'))).rows;
ok(r2.length === 3, 'member sees published roster plus own row on a draft: ' + r2.length);
const r3 = (await as(M3, true, () => q('select * from setlist_roster'))).rows;
ok(r3.length === 2 && r3.every((r) => r.setlist_id === set1), 'member does not see others on a draft setlist');
ok((await as(U.out, false, () => q('select * from setlist_roster'))).rows.length === 0, 'outsider sees no roster');
const ana = r2.find((r) => r.member_id === m2 && r.setlist_id === set1).id;
const ben = r2.find((r) => r.member_id === m3).id;
await as(M2, true, () => q(`select respond_roster($1, 'declined', ' away ')`, [ana]));
const row = (await q('select status, note, responded_at from setlist_roster where id=$1', [ana])).rows[0];
ok(row.status === 'declined' && row.note === 'away' && row.responded_at, 'member answers own request');
err = null; try { await as(M2, true, () => q(`select respond_roster($1, 'confirmed')`, [ben])); } catch (e) { err = e.message; }
ok(/Not your/.test(err ?? ''), 'member cannot answer for someone else: ' + err);
await as(M2, true, () => q(`update setlist_roster set status='confirmed', position='Lead' where id=$1`, [ben]));
ok((await q('select status from setlist_roster where id=$1', [ben])).rows[0].status === 'invited', 'member cannot edit roster rows directly');
err = null; try { await as(M2, true, () => q(`insert into setlist_roster (team_id, setlist_id, member_id) values ($1,$2,$3)`, [team, draft, m3])); } catch (e) { err = e.message; }
ok(!!err, 'member cannot add to roster');
await as(M2, true, () => q(`select set_my_profile('Ana', 'Keys')`));
ok((await q('select instrument from members where id=$1', [m2])).rows[0].instrument === 'Keys', 'member sets own instrument');
await as(M2, true, () => q(`insert into push_subscriptions (team_id, member_id, endpoint, subscription) values ($1,$2,'https://push/a','{}')`, [team, m2]));
ok((await q('select user_id from push_subscriptions')).rows[0].user_id === M2, 'push subscription defaults to own user');
ok((await as(M3, true, () => q('select * from push_subscriptions'))).rows.length === 0, 'others cannot read your push subscription');
err = null; try { await as(M3, true, () => q(`insert into push_subscriptions (team_id, member_id, endpoint, subscription) values ($1,$2,'https://push/b','{}')`, [team, m2])); } catch (e) { err = e.message; }
ok(!!err, 'cannot subscribe as someone else');
await db.exec(readFileSync(new URL('../migrations/002_roster_push.sql', import.meta.url), 'utf8'));
ok(true, '002 runs twice without error');

// ---------- 003: harmonies ----------
await db.exec(readFileSync(new URL('../migrations/003_harmonies.sql', import.meta.url), 'utf8'));
await db.exec(`grant all on all tables in schema public to authenticated;`);
const harm = 'dddddddd-0000-0000-0000-000000000001';
await as(U.dir, false, () => q(`insert into harmonies (id, team_id, song_id, key, parts) values ($1,$2,$3,'D','[{"id":"m","role":"melody","name":"Melody","notes":[{"t":0,"d":1,"m":62}]}]')`, [harm, team, song]));
ok((await q('select updated_by from harmonies')).rows[0].updated_by === U.dir, 'harmony trigger sets updated_by');
ok((await as(M2, true, () => q('select * from harmonies'))).rows.length === 1, 'member can read harmony parts (to practise)');
await as(M2, true, () => q(`update harmonies set key='E'`));
ok((await q('select key from harmonies')).rows[0].key === 'D', 'member cannot change harmony parts');
err = null; try { await as(M2, true, () => q(`insert into harmonies (id, team_id, song_id) values (gen_random_uuid(), $1, $2)`, [team, song])); } catch (e) { err = e.message; }
ok(!!err, 'member cannot add harmony parts');
await as(U.mem, true, () => q(`update harmonies set style='satb'`));
ok((await q('select style from harmonies')).rows[0].style === 'satb', 'editor can change harmony parts');
ok((await as(U.out, false, () => q('select * from harmonies'))).rows.length === 0, 'outsider cannot read harmony parts');
await as(U.dir, false, () => q('delete from songs where id=$1', [song]));
ok((await q('select count(*)::int as n from harmonies')).rows[0].n === 0, 'deleting a song removes its harmony parts');
await db.exec(readFileSync(new URL('../migrations/003_harmonies.sql', import.meta.url), 'utf8'));
ok(true, '003 runs twice without error');
