/**
 * Pruebas reales por HTTP API sobre el servidor Express de Arpilar Planner (entorno aislado en /tmp).
 * Verifica control de concurrencia optimista (409 Conflict + currentRowVersion) en todas las rutas editables,
 * restauración de papelera con vínculos (mesas + invitados, titular + acompañante), y respaldo de 34 tablas.
 *
 * Uso: npx tsx scripts/test-api-persistence.ts
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function waitForServer(baseUrl: string, timeoutMs = 25_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${baseUrl}/api/auth/me`);
      if (res.status === 200 || res.status === 401) {
        return;
      }
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`El servidor API de prueba no respondió dentro de ${timeoutMs}ms`);
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arpilar-api-test-'));
const port = await getFreePort();
const baseUrl = `http://127.0.0.1:${port}`;
const bootstrapSecret = `boot_${crypto.randomBytes(12).toString('hex')}`;

const child = spawn(
  './node_modules/.bin/tsx',
  ['server.ts'],
  {
    cwd: process.cwd(),
    env: {
      ...process.env,
      ARPILAR_DATA_DIR: tempDir,
      PORT: String(port),
      ARPILAR_TEST_PORT: String(port),
      APP_ENV: 'development',
      DATABASE_BACKEND: 'sqlite',
      STORAGE_BACKEND: 'local',
      NODE_ENV: 'development',
      SESSION_SECRET: 'api_test_session_secret_32_characters_min_value!',
      INVITE_SIGNING_SECRET: 'api_test_invite_secret_32_characters_min_value!',
      ADMIN_BOOTSTRAP_SECRET: bootstrapSecret,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  }
);

let serverLogs = '';
child.stdout.on('data', (chunk) => {
  serverLogs += chunk.toString();
});
child.stderr.on('data', (chunk) => {
  serverLogs += chunk.toString();
});

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS · ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL · ${name}`);
    console.error(err);
  }
}

async function apiJson(token: string | null, method: string, urlPath: string, body?: unknown) {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json: Record<string, any> | null = null;
  try {
    json = text ? (JSON.parse(text) as Record<string, any>) : null;
  } catch {
    json = { raw: text };
  }
  return { status: res.status, data: json };
}

try {
  await waitForServer(baseUrl);

  let token = '';
  let eventId = '';
  let eventCode = '';
  let eventRowVersion = 1;

  await test('API 1. Bootstrap admin y creación de evento devuelve rowVersion inicial', async () => {
    const boot = await apiJson(null, 'POST', '/api/auth/bootstrap-admin', {
      username: 'admin.api',
      password: 'ClaveApiTest#2026',
      displayName: 'Admin API',
      bootstrapSecret,
    });
    assert.equal(boot.status, 200, JSON.stringify(boot.data));
    token = boot.data?.sessionToken;
    assert.ok(token);

    const ev = await apiJson(token, 'POST', '/api/events', {
      name: 'Boda API Concurrente',
      partner1Name: 'Clara',
      partner2Name: 'Lucas',
      eventType: 'casamiento',
      startAt: '2028-05-20T19:00',
      expectedGuests: 120,
    });
    assert.equal(ev.status, 201, JSON.stringify(ev.data));
    eventId = ev.data?.event?.id;
    eventCode = ev.data?.event?.code;
    eventRowVersion = Number(ev.data?.event?.rowVersion || 1);
    assert.ok(eventId);
    assert.ok(eventCode);
    assert.equal(eventRowVersion, 1);
  });

  await test('API 2. Ediciones simultáneas PATCH /api/events/:id con misma rowVersion -> 1 éxito (200) y 1 conflicto (409)', async () => {
    const [r1, r2] = await Promise.all([
      apiJson(token, 'PATCH', `/api/events/${eventId}`, {
        name: 'Boda Editada Cliente A',
        rowVersion: eventRowVersion,
      }),
      apiJson(token, 'PATCH', `/api/events/${eventId}`, {
        expectedGuests: 220,
        rowVersion: eventRowVersion,
      }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    assert.deepEqual(statuses, [200, 409], JSON.stringify({ r1, r2 }));
    const winner = r1.status === 200 ? r1 : r2;
    const loser = r1.status === 409 ? r1 : r2;
    assert.equal(Number(loser.data?.currentRowVersion), Number(winner.data?.event?.rowVersion));
    eventRowVersion = Number(winner.data?.event?.rowVersion);

    // PATCH /api/events/:id/organization con versión vieja -> 409
    const orgStale = await apiJson(token, 'PATCH', `/api/events/${eventId}/organization`, {
      coupleBio: 'Historia vieja',
      rowVersion: 1,
    });
    assert.equal(orgStale.status, 409, JSON.stringify(orgStale.data));
    assert.equal(Number(orgStale.data?.currentRowVersion), eventRowVersion);

    const orgOk = await apiJson(token, 'PATCH', `/api/events/${eventId}/organization`, {
      coupleBio: 'Historia actualizada',
      rowVersion: eventRowVersion,
    });
    assert.equal(orgOk.status, 200, JSON.stringify(orgOk.data));
    eventRowVersion = Number(orgOk.data?.event?.rowVersion);
  });

  await test('API 3. Concurrencia en Notas, Fases, Tareas y Calendario devuelve 409 con currentRowVersion', async () => {
    // Notas
    const noteC = await apiJson(token, 'POST', `/api/events/${eventId}/notes`, {
      section: 'planner',
      content: 'Nota inicial',
    });
    assert.equal(noteC.status, 201);
    const [n1, n2] = await Promise.all([
      apiJson(token, 'PATCH', `/api/events/${eventId}/notes/${noteC.data!.id}`, {
        content: 'Nota A',
        rowVersion: 1,
      }),
      apiJson(token, 'PATCH', `/api/events/${eventId}/notes/${noteC.data!.id}`, {
        content: 'Nota B',
        rowVersion: 1,
      }),
    ]);
    assert.deepEqual([n1.status, n2.status].sort(), [200, 409]);

    // Fases
    const phaseC = await apiJson(token, 'POST', `/api/events/${eventId}/phases`, {
      shortTitle: 'Fase API',
      title: 'Fase API Completa',
    });
    assert.equal(phaseC.status, 201);
    const phOk = await apiJson(token, 'PATCH', `/api/events/${eventId}/phases/${phaseC.data!.id}`, {
      shortTitle: 'Fase API v2',
      rowVersion: 1,
    });
    assert.equal(phOk.status, 200);
    const phStale = await apiJson(token, 'PATCH', `/api/events/${eventId}/phases/${phaseC.data!.id}`, {
      shortTitle: 'Fase Vieja',
      rowVersion: 1,
    });
    assert.equal(phStale.status, 409);
    assert.equal(Number(phStale.data?.currentRowVersion), 2);

    // Tareas
    const taskC = await apiJson(token, 'POST', `/api/events/${eventId}/tasks`, {
      title: 'Tarea API',
      assignee: 'planner',
    });
    assert.equal(taskC.status, 201);
    const [t1, t2] = await Promise.all([
      apiJson(token, 'PATCH', `/api/events/${eventId}/tasks/${taskC.data!.id}`, {
        title: 'Tarea A',
        rowVersion: 1,
      }),
      apiJson(token, 'PATCH', `/api/events/${eventId}/tasks/${taskC.data!.id}`, {
        title: 'Tarea B',
        rowVersion: 1,
      }),
    ]);
    assert.deepEqual([t1.status, t2.status].sort(), [200, 409]);

    // Calendario
    const calC = await apiJson(token, 'POST', `/api/events/${eventId}/calendar`, {
      entryType: 'reunion',
      title: 'Cita API',
      startAt: '2028-02-01T15:00',
    });
    assert.equal(calC.status, 201);
    const [c1, c2] = await Promise.all([
      apiJson(token, 'PATCH', `/api/events/${eventId}/calendar/${calC.data!.id}`, {
        title: 'Cita A',
        rowVersion: 1,
      }),
      apiJson(token, 'PATCH', `/api/events/${eventId}/calendar/${calC.data!.id}`, {
        title: 'Cita B',
        rowVersion: 1,
      }),
    ]);
    assert.deepEqual([c1.status, c2.status].sort(), [200, 409]);
  });

  await test('API 4. Concurrencia en Cronograma, Layout, Proveedores, Producción, Visitas, Agenda personal y Seguimiento', async () => {
    // Cronograma
    const scC = await apiJson(token, 'POST', `/api/events/${eventId}/schedule`, {
      startTime: '19:00',
      title: 'Recepción',
    });
    assert.equal(scC.status, 201);
    const sc1 = await apiJson(token, 'PATCH', `/api/events/${eventId}/schedule/${scC.data!.id}`, {
      title: 'Recepción v2',
      rowVersion: 1,
    });
    assert.equal(sc1.status, 200);
    const scStale = await apiJson(token, 'PATCH', `/api/events/${eventId}/schedule/${scC.data!.id}`, {
      title: 'Recepción vieja',
      rowVersion: 1,
    });
    assert.equal(scStale.status, 409);

    // Layout note
    const lnC = await apiJson(token, 'POST', `/api/events/${eventId}/layout/notes`, {
      title: 'Plano A',
      content: 'Mesas al sur',
    });
    assert.equal(lnC.status, 201);
    const ln1 = await apiJson(token, 'PATCH', `/api/events/${eventId}/layout/notes/${lnC.data!.id}`, {
      content: 'Mesas al norte',
      rowVersion: 1,
    });
    assert.equal(ln1.status, 200);
    const lnStale = await apiJson(token, 'PATCH', `/api/events/${eventId}/layout/notes/${lnC.data!.id}`, {
      content: 'Mesas viejas',
      rowVersion: 1,
    });
    assert.equal(lnStale.status, 409);

    // Proveedor
    const evC = await apiJson(token, 'POST', `/api/events/${eventId}/vendors`, {
      name: 'Proveedor API',
      category: 'DJs',
      status: 'seleccionado',
    });
    assert.equal(evC.status, 201);
    const ev1 = await apiJson(token, 'PATCH', `/api/events/${eventId}/vendors/${evC.data!.id}`, {
      status: 'confirmado',
      rowVersion: 1,
    });
    assert.equal(ev1.status, 200);
    const evStale = await apiJson(token, 'PATCH', `/api/events/${eventId}/vendors/${evC.data!.id}`, {
      status: 'contratado',
      rowVersion: 1,
    });
    assert.equal(evStale.status, 409);

    // Hoja de producción (rowVersion 0 -> 1, luego 0/1 viejo -> 409)
    const p1 = await apiJson(token, 'PUT', `/api/events/${eventId}/production`, {
      generalComments: 'Producción inicial',
      rowVersion: 0,
    });
    assert.equal(p1.status, 200);
    assert.equal(Number(p1.data?.rowVersion), 1);
    const pStale = await apiJson(token, 'PUT', `/api/events/${eventId}/production`, {
      generalComments: 'Producción pisada',
      rowVersion: 0,
    });
    assert.equal(pStale.status, 409);
    assert.equal(Number(pStale.data?.currentRowVersion), 1);

    // Visitas
    const visC = await apiJson(token, 'POST', '/api/visits', {
      visitDate: '2028-01-15',
      visitTime: '11:00',
      clientNames: 'Sofía y Mateo',
    });
    assert.equal(visC.status, 201);
    const vis1 = await apiJson(token, 'PATCH', `/api/visits/${visC.data!.id}`, {
      comments: 'Visita confirmada',
      rowVersion: 1,
    });
    assert.equal(vis1.status, 200);
    const visStale = await apiJson(token, 'PATCH', `/api/visits/${visC.data!.id}`, {
      comments: 'Visita vieja',
      rowVersion: 1,
    });
    assert.equal(visStale.status, 409);

    // Tarea personal de Mi Calendario
    const ptC = await apiJson(token, 'POST', '/api/my-calendar/tasks', {
      dueDate: '2028-01-16',
      title: 'Llamar salón',
    });
    assert.equal(ptC.status, 201);
    const pt1 = await apiJson(token, 'PATCH', `/api/my-calendar/tasks/${ptC.data!.id}`, {
      completed: true,
      rowVersion: 1,
    });
    assert.equal(pt1.status, 200);
    const ptStale = await apiJson(token, 'PATCH', `/api/my-calendar/tasks/${ptC.data!.id}`, {
      completed: false,
      rowVersion: 1,
    });
    assert.equal(ptStale.status, 409);

    // Seguimiento comercial (executive deals)
    const dlC = await apiJson(token, 'POST', '/api/executive-deals', {
      clientNames: 'Camila y Nicolás',
    });
    assert.equal(dlC.status, 201);
    const dl1 = await apiJson(token, 'PATCH', `/api/executive-deals/${dlC.data!.id}`, {
      currentStage: 'propuesta',
      rowVersion: 1,
    });
    assert.equal(dl1.status, 200);
    const dlStale = await apiJson(token, 'PATCH', `/api/executive-deals/${dlC.data!.id}`, {
      currentStage: 'visita_salon',
      rowVersion: 1,
    });
    assert.equal(dlStale.status, 409);
  });

  await test('API 5. Papelera y vínculos: restaurar mesa con 2 invitados y titular con acompañante + respaldo 34 tablas', async () => {
    const tbl = await apiJson(token, 'POST', `/api/events/${eventId}/tables`, {
      name: 'Mesa VIP',
      sizeType: 'medium',
      capacity: 10,
    });
    assert.equal(tbl.status, 201);
    const tableId = tbl.data!.id;

    const g1 = await apiJson(token, 'POST', `/api/events/${eventId}/guests`, {
      lastName: 'Fernández',
      firstName: 'Ana',
      rsvpStatus: 'pending',
      allowedCompanions: 1,
    });
    assert.equal(g1.status, 201);

    const guestsBeforeRsvp = await apiJson(token, 'GET', `/api/events/${eventId}/guests`);
    const g1Row = (guestsBeforeRsvp.data || []).find((g: any) => g.id === g1.data!.id);
    assert.ok(g1Row?.inviteToken);

    // Confirmar RSVP con 1 acompañante real
    const rsvp = await apiJson(null, 'POST', `/api/public/rsvp/${eventCode}`, {
      inviteToken: g1Row.inviteToken,
      attending: true,
      primary: { lastName: 'Fernández', firstName: 'Ana', email: 'ana@ejemplo.local', diet: 'none' },
      companions: [
        {
          lastName: 'Fernández',
          firstName: 'Bruno',
          email: 'bruno@ejemplo.local',
          diet: 'none',
          relation: 'Pareja',
        },
      ],
    });
    assert.equal(rsvp.status, 201, JSON.stringify(rsvp.data));

    const guestsAfterRsvp = await apiJson(token, 'GET', `/api/events/${eventId}/guests`);
    const g1Refreshed = (guestsAfterRsvp.data || []).find((g: any) => g.id === g1.data!.id);
    const g2Row = (guestsAfterRsvp.data || []).find((g: any) => g.primaryGuestId === g1.data!.id);
    assert.ok(g1Refreshed);
    assert.ok(g2Row);

    // Concurrencia en invitado
    const gUpd1 = await apiJson(token, 'PATCH', `/api/events/${eventId}/guests/${g1.data!.id}`, {
      familyGroup: 'Familia',
      rowVersion: Number(g1Refreshed.rowVersion),
    });
    assert.equal(gUpd1.status, 200);
    const gStale = await apiJson(token, 'PATCH', `/api/events/${eventId}/guests/${g1.data!.id}`, {
      familyGroup: 'Amigos',
      rowVersion: Number(g1Refreshed.rowVersion),
    });
    assert.equal(gStale.status, 409);

    // Asignación con rowVersion vieja -> 409; asignación actual con acompañante -> 200
    const assignStale = await apiJson(token, 'POST', `/api/events/${eventId}/tables/assign`, {
      guestId: g1.data!.id,
      tableId,
      includeCompanions: true,
      rowVersion: Number(g1Refreshed.rowVersion),
    });
    assert.equal(assignStale.status, 409);

    const assign = await apiJson(token, 'POST', `/api/events/${eventId}/tables/assign`, {
      guestId: g1.data!.id,
      tableId,
      includeCompanions: true,
      rowVersion: Number(gUpd1.data?.rowVersion),
    });
    assert.equal(assign.status, 200);

    // Eliminar Mesa VIP y verificar que luego al restaurar conserva ambos invitados
    const delTable = await apiJson(token, 'DELETE', `/api/events/${eventId}/tables/${tableId}`);
    assert.equal(delTable.status, 200);
    const trash1 = await apiJson(token, 'GET', '/api/admin/trash?table=tables_seating');
    const tableTrash = (trash1.data?.items || []).find((x: any) => x.record_id === tableId);
    assert.ok(tableTrash);
    const restTable = await apiJson(token, 'POST', `/api/admin/trash/${tableTrash.id}/restore`);
    assert.equal(restTable.status, 200);
    assert.equal(Number(restTable.data?.restoredLinksCount), 2);

    const guestsAfterTableRestore = await apiJson(token, 'GET', `/api/events/${eventId}/guests`);
    const seatedCount = (guestsAfterTableRestore.data || []).filter((g: any) => g.tableId === tableId).length;
    assert.equal(seatedCount, 2);

    // Eliminar invitado titular (con acompañante) y verificar que al restaurar recupere el vínculo
    const delPrimary = await apiJson(token, 'DELETE', `/api/events/${eventId}/guests/${g1.data!.id}`);
    assert.equal(delPrimary.status, 200);
    const trash2 = await apiJson(token, 'GET', '/api/admin/trash?table=guests');
    const primaryTrash = (trash2.data?.items || []).find((x: any) => x.record_id === g1.data!.id);
    assert.ok(primaryTrash);
    const restPrimary = await apiJson(token, 'POST', `/api/admin/trash/${primaryTrash.id}/restore`);
    assert.equal(restPrimary.status, 200);
    assert.equal(Number(restPrimary.data?.restoredLinksCount), 1);

    const guestsAfterGuestRestore = await apiJson(token, 'GET', `/api/events/${eventId}/guests`);
    const companionRow = (guestsAfterGuestRestore.data || []).find((g: any) => g.id === g2Row.id);
    assert.equal(companionRow?.isCompanion, true);
    assert.equal(companionRow?.primaryGuestId, g1.data!.id);

    // Descargar respaldo administrativo y verificar 34 tablas + SHA-256
    const bkpRes = await fetch(`${baseUrl}/api/admin/backup`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(bkpRes.status, 200);
    const payload = (await bkpRes.json()) as { checksum: string; tables: Record<string, unknown[]>; manifest?: any };
    assert.equal(Object.keys(payload.tables).length, 34);
    assert.equal(
      payload.checksum,
      crypto.createHash('sha256').update(JSON.stringify(payload.tables)).digest('hex')
    );
    assert.equal(payload.manifest?.integrityChecks?.referentialChecks?.ok, true);

    // Respaldo alterado vía HTTP debe rechazarse con 400
    const badBackup = structuredClone(payload);
    badBackup.checksum = '0'.repeat(64);
    const restoreBad = await apiJson(token, 'POST', '/api/admin/restore-backup', badBackup);
    assert.equal(restoreBad.status, 400);
  });

  await test('API 6. Archivos: guarda metadata SHA-256/backend/size y bloquea descarga (409) ante bytes alterados', async () => {
    const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<<>>\n%%EOF\n');
    const fd = new FormData();
    fd.append('file', new Blob([pdfBytes], { type: 'application/pdf' }), 'propuesta-v1.pdf');

    const uploadRes = await fetch(`${baseUrl}/api/events/${eventId}/proposals`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: fd,
    });
    const uploaded = (await uploadRes.json()) as Record<string, any>;
    assert.equal(uploadRes.status, 201, JSON.stringify(uploaded));
    assert.equal(uploaded.storageBackend, 'local');
    assert.equal(uploaded.sizeBytes, pdfBytes.length);
    assert.equal(
      uploaded.sha256Checksum,
      crypto.createHash('sha256').update(pdfBytes).digest('hex')
    );

    // Descarga legítima devuelve 200 con los mismos bytes
    const dlOk = await fetch(`${baseUrl}/api/files/${uploaded.id}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(dlOk.status, 200);
    const dlBytes = Buffer.from(await dlOk.arrayBuffer());
    assert.deepEqual(dlBytes, pdfBytes);

    // Subir una invitación (PNG mínimo) y probar descarga pública
    const pngBytes = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
      'hex'
    );
    const fdInv = new FormData();
    fdInv.append('file', new Blob([pngBytes], { type: 'image/png' }), 'invitacion.png');
    fdInv.append('segment', 'a_comer');
    const invUp = await fetch(`${baseUrl}/api/events/${eventId}/invitation`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: fdInv,
    });
    const invData = (await invUp.json()) as Record<string, any>;
    assert.equal(invUp.status, 201, JSON.stringify(invData));
    assert.equal(
      invData.sha256Checksum,
      crypto.createHash('sha256').update(pngBytes).digest('hex')
    );

    // Corromper ambos archivos físicos en disco -> ambos endpoints deben devolver 409 STORAGE_INTEGRITY_ERROR
    const proposalFile = path.join(tempDir, 'uploads', `${uploaded.id}.pdf`);
    const inviteFile = path.join(tempDir, 'uploads', `${invData.fileId}.png`);
    fs.writeFileSync(proposalFile, Buffer.from('%PDF-1.4\nBYTES_CORRUPTOS'));
    fs.writeFileSync(inviteFile, Buffer.from('PNG_CORRUPTO'));

    const dlCorrupt = await fetch(`${baseUrl}/api/files/${uploaded.id}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const dlCorruptJson = (await dlCorrupt.json()) as Record<string, any>;
    assert.equal(dlCorrupt.status, 409, JSON.stringify(dlCorruptJson));
    assert.equal(dlCorruptJson.code, 'STORAGE_INTEGRITY_ERROR');

    const invCorrupt = await fetch(`${baseUrl}/api/public/invitation/${eventCode}/file?segment=a_comer`);
    const invCorruptJson = (await invCorrupt.json()) as Record<string, any>;
    assert.equal(invCorrupt.status, 409, JSON.stringify(invCorruptJson));
    assert.equal(invCorruptJson.code, 'STORAGE_INTEGRITY_ERROR');
  });

  await test('API 7. Concurrencia en invitación/catering y verificación real en /api/admin/persistence-readiness', async () => {
    const ready = await apiJson(token, 'GET', '/api/admin/persistence-readiness');
    assert.equal(ready.status, 200, JSON.stringify(ready.data));
    assert.equal(ready.data?.ok, true);
    assert.equal(ready.data?.databaseCheck?.ok, true);
    assert.equal(ready.data?.storageCheck?.ok, true);

    const evGet = await apiJson(token, 'GET', `/api/events/${eventId}`);
    assert.equal(evGet.status, 200);
    const curVer = Number(evGet.data?.event?.rowVersion ?? evGet.data?.rowVersion ?? 1);

    const invSetOk = await apiJson(token, 'PATCH', `/api/events/${eventId}/invitation/settings`, {
      invitationTimeAComer: '20:30',
      rowVersion: curVer,
    });
    assert.equal(invSetOk.status, 200, JSON.stringify(invSetOk.data));
    const nextVer = Number(invSetOk.data?.rowVersion);
    assert.equal(nextVer, curVer + 1);

    const invSetStale = await apiJson(token, 'PATCH', `/api/events/${eventId}/invitation/settings`, {
      invitationTimeAComer: '21:00',
      rowVersion: curVer,
    });
    assert.equal(invSetStale.status, 409);

    const invMsgOk = await apiJson(token, 'PATCH', `/api/events/${eventId}/invitation/message`, {
      message: 'Mensaje actualizado con versión vigente',
      rowVersion: nextVer,
    });
    assert.equal(invMsgOk.status, 200);

    const invMsgStale = await apiJson(token, 'PATCH', `/api/events/${eventId}/invitation/message`, {
      message: 'Mensaje con versión vieja',
      rowVersion: nextVer,
    });
    assert.equal(invMsgStale.status, 409);

    // Concurrencia consecutiva de menú catering (como rapid clicks con rowVersion actualizada)
    const evVendor = await apiJson(token, 'POST', `/api/events/${eventId}/vendors`, {
      name: 'Catering Concurrencia',
      category: 'catering',
      status: 'confirmado',
      plannerConfirmed: true,
    });
    assert.equal(evVendor.status, 201, JSON.stringify(evVendor.data));
    const evVendorId = evVendor.data?.id;

    const sub0 = await apiJson(token, 'GET', `/api/events/${eventId}/catering-subfolders`);
    assert.equal(sub0.status, 200);
    const subfolder = (sub0.data || []).find((s: any) => s.eventVendorId === evVendorId);
    assert.ok(subfolder);
    const v0 = Number(subfolder.rowVersion ?? 0);

    const sub1 = await apiJson(token, 'PUT', `/api/events/${eventId}/catering-subfolders/${evVendorId}`, {
      selectedItems: ['item_1'],
      rowVersion: v0,
    });
    assert.equal(sub1.status, 200);
    const v1 = Number(sub1.data?.rowVersion);
    assert.equal(v1, v0 + 1);

    const sub2 = await apiJson(token, 'PUT', `/api/events/${eventId}/catering-subfolders/${evVendorId}`, {
      selectedItems: ['item_1', 'item_2'],
      rowVersion: v1,
    });
    assert.equal(sub2.status, 200);

    const subStale = await apiJson(token, 'PUT', `/api/events/${eventId}/catering-subfolders/${evVendorId}`, {
      selectedItems: ['item_stale'],
      rowVersion: v0,
    });
    assert.equal(subStale.status, 409);
  });
} finally {
  child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 400));
  if (!child.killed) child.kill('SIGKILL');
  fs.rmSync(tempDir, { recursive: true, force: true });
}

if (failed > 0) {
  console.error(`\nSERVER LOGS:\n${serverLogs}`);
}
console.log(`\nRESULTADO API: ${passed} pruebas aprobadas · ${failed} fallidas`);
if (failed > 0) process.exit(1);
