import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('F5 API v2 (e2e)', () => {
  let app: INestApplication;
  let mongo: MongoMemoryServer | undefined;
  let token: string;
  let leagueId: string;
  let legacyMatchId: string;
  const playerIds: Record<string, string> = {};

  const ADMIN = { fullname: 'AdminTest', password: 'clave-de-prueba-123' };
  const team1 = ['A', 'B', 'C', 'D', 'E'];
  const team2 = ['F', 'G', 'H', 'I', 'J'];

  beforeAll(async () => {
    if (process.env.E2E_MONGODB_URI) {
      process.env.MONGODB_URI = process.env.E2E_MONGODB_URI + '_v2'; // base propia: los specs corren en paralelo
    } else {
      mongo = await MongoMemoryServer.create();
      process.env.MONGODB_URI = mongo.getUri('f5testv2');
    }
    process.env.JWT_SECRET = 'x'.repeat(48);
    process.env.ADMIN_USER = ADMIN.fullname;
    process.env.ADMIN_PASSWORD = ADMIN.password;
    const { AppModule } = await import('../src/app.module');
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    await app.init();

    token = (await http().post('/players/login').send(ADMIN).expect(201)).body.token;
    // Datos cargados con la API vieja: tienen que leerse igual desde la nueva.
    const league = await http().post('/league').set(auth())
      .send({ name: 'FutbolLunes', days: 'lunes', stadium: 'Cancha', hour: '20:00' }).expect(201);
    leagueId = league.body.league._id;
    for (const fullname of [...team1, ...team2]) {
      const res = await http().post('/players').set(auth()).send({ fullname, leagueId }).expect(201);
      playerIds[fullname] = res.body.player._id;
    }
    const created = await http().post('/matches').set(auth()).send({ date: '2024-06-10', leagueId, team1, team2 }).expect(201);
    legacyMatchId = created.body.matchId;
    await http().patch('/matches').set(auth()).send({ id: legacyMatchId, winner: team2, losser: team1, tie: false }).expect(200);
  });

  afterAll(async () => {
    await app?.close();
    await mongo?.stop();
  });

  const http = () => request(app.getHttpServer());
  const auth = () => ({ Authorization: `Bearer ${token}` });
  const getLeague = async () => (await http().get(`/v2/leagues/${leagueId}`).expect(200)).body;

  it('las escrituras v2 sin token se rechazan', async () => {
    await http().post('/v2/matches').send({}).expect(401);
    await http().patch(`/v2/matches/${legacyMatchId}`).send({}).expect(401);
    await http().delete(`/v2/matches/${legacyMatchId}`).expect(401);
    await http().post(`/v2/leagues/${leagueId}/players`).send({ fullname: 'x' }).expect(401);
    await http().patch(`/v2/players/${playerIds.A}`).send({ fullname: 'x' }).expect(401);
    await http().patch(`/v2/leagues/${leagueId}`).send({ stadium: 'x' }).expect(401);
    await http().delete(`/v2/leagues/${leagueId}/players/${playerIds.A}`).expect(401);
  });

  it('lista ligas y lee los partidos históricos en formato nuevo', async () => {
    const leagues = (await http().get('/v2/leagues').expect(200)).body;
    expect(leagues.length).toBeGreaterThanOrEqual(1);
    expect(leagues[0]).toMatchObject({ name: 'FutbolLunes', matchCount: 1, playerCount: 10 });

    const data = await getLeague();
    expect(data.players).toHaveLength(10);
    expect(data.matches).toHaveLength(1);
    expect(data.matches[0]).toMatchObject({ _id: legacyMatchId, team1, team2, result: 'team2', team1Goals: null });
    expect(JSON.stringify(data)).not.toContain('password');
    await http().get('/v2/leagues/no-es-un-id').expect(400);
    await http().get('/v2/leagues/000000000000000000000000').expect(404);
  });

  it('crea un partido con resultado en un solo paso y los goles definen el ganador', async () => {
    const res = await http().post('/v2/matches').set(auth())
      .send({ leagueId, date: '2024-06-17', team1, team2, result: 'team2', team1Goals: 7, team2Goals: 4 }).expect(201);
    expect(res.body).toMatchObject({ result: 'team1', team1Goals: 7, team2Goals: 4 });

    // La API vieja ve el mismo partido con sus estadísticas.
    const legacy = (await http().get('/league/FutbolLunes/matcheswinning').expect(200)).body;
    const a = legacy.players.find((p: any) => p.fullname === 'A');
    expect(a).toMatchObject({ winnerCount: 1, loserCount: 1, matchesPlayed: 2 });
  });

  it('valida equipos: repetidos, desconocidos y goles incompletos', async () => {
    const base = { leagueId, date: '2024-06-24' };
    await http().post('/v2/matches').set(auth()).send({ ...base, team1, team2: ['A', 'G', 'H', 'I', 'J'] }).expect(400);
    await http().post('/v2/matches').set(auth()).send({ ...base, team1, team2: ['Nadie', 'G', 'H', 'I', 'J'] }).expect(400);
    await http().post('/v2/matches').set(auth()).send({ ...base, team1, team2, team1Goals: 3 }).expect(400);
    await http().post('/v2/matches').set(auth()).send({ ...base, team1, team2, result: 'gano-yo' }).expect(400);
    await http().post('/v2/matches').set(auth()).send({ ...base, team1, team2, team1Goals: -1, team2Goals: 2 }).expect(400);
    expect((await getLeague()).matches).toHaveLength(2);
  });

  it('partido pendiente: se crea sin resultado, se edita y se corrige', async () => {
    const created = (await http().post('/v2/matches').set(auth())
      .send({ leagueId, date: '2024-07-01', team1, team2 }).expect(201)).body;
    expect(created.result).toBeNull();

    // cambio de equipos + empate
    const swapped = (await http().patch(`/v2/matches/${created._id}`).set(auth())
      .send({ team1: ['F', 'B', 'C', 'D', 'E'], team2: ['A', 'G', 'H', 'I', 'J'], result: 'tie' }).expect(200)).body;
    expect(swapped).toMatchObject({ result: 'tie', team1: ['F', 'B', 'C', 'D', 'E'] });

    // corregir el resultado (la API vieja no dejaba)
    const fixed = (await http().patch(`/v2/matches/${created._id}`).set(auth())
      .send({ result: 'team2', date: '2024-07-02' }).expect(200)).body;
    expect(fixed.result).toBe('team2');
    expect(fixed.date).toContain('2024-07-02');

    // goles y después cambio de resultado a mano: los goles viejos se descartan
    await http().patch(`/v2/matches/${created._id}`).set(auth()).send({ team1Goals: 5, team2Goals: 5 }).expect(200);
    const manual = (await http().patch(`/v2/matches/${created._id}`).set(auth()).send({ result: 'team1' }).expect(200)).body;
    expect(manual).toMatchObject({ result: 'team1', team1Goals: null, team2Goals: null });

    // volver a pendiente
    const pending = (await http().patch(`/v2/matches/${created._id}`).set(auth()).send({ result: null }).expect(200)).body;
    expect(pending.result).toBeNull();

    const data = await getLeague();
    expect(data.matches.map((m: any) => m.date.slice(0, 10))).toEqual(['2024-06-10', '2024-06-17', '2024-07-02']);

    await http().delete(`/v2/matches/${created._id}`).set(auth()).expect(200);
    await http().delete(`/v2/matches/${created._id}`).set(auth()).expect(404);
    expect((await getLeague()).matches).toHaveLength(2);
  });

  it('alta rápida de jugador y baja solo si no jugó', async () => {
    const nuevo = (await http().post(`/v2/leagues/${leagueId}/players`).set(auth()).send({ fullname: '  Nuevo   Jugador ' }).expect(201)).body;
    expect(nuevo.fullname).toBe('Nuevo Jugador');
    await http().post(`/v2/leagues/${leagueId}/players`).set(auth()).send({ fullname: 'Nuevo Jugador' }).expect(409);
    expect((await getLeague()).players).toHaveLength(11);

    await http().delete(`/v2/leagues/${leagueId}/players/${playerIds.A}`).set(auth()).expect(409);
    await http().delete(`/v2/leagues/${leagueId}/players/${nuevo._id}`).set(auth()).expect(200);
    expect((await getLeague()).players).toHaveLength(10);

    // un jugador que ya existe se suma a la liga en vez de duplicarse
    const again = (await http().post(`/v2/leagues/${leagueId}/players`).set(auth()).send({ fullname: 'Nuevo Jugador' }).expect(201)).body;
    expect(again._id).toBe(nuevo._id);
  });

  it('renombrar un jugador conserva su historial', async () => {
    await http().patch(`/v2/players/${playerIds.A}`).set(auth()).send({ fullname: 'B' }).expect(409);
    const renamed = (await http().patch(`/v2/players/${playerIds.A}`).set(auth()).send({ fullname: 'Alfa' }).expect(200)).body;
    expect(renamed.fullname).toBe('Alfa');

    const data = await getLeague();
    for (const match of data.matches) {
      expect(match.team1).toContain('Alfa');
      expect(match.team1).not.toContain('A');
    }
    expect(data.matches.map((m: any) => m.result)).toEqual(['team2', 'team1']);

    const legacy = (await http().get('/league/FutbolLunes/matcheswinning').expect(200)).body;
    const alfa = legacy.players.find((p: any) => p.fullname === 'Alfa');
    expect(alfa).toMatchObject({ winnerCount: 1, loserCount: 1, matchesPlayed: 2 });

    const noPhoto = (await http().patch(`/v2/players/${playerIds.A}`).set(auth()).send({ image: '' }).expect(200)).body;
    expect(noPhoto.image).toBeNull();
    await http().patch(`/v2/players/${playerIds.A}`).set(auth()).send({ image: 'javascript:alert(1)' }).expect(400);
  });

  it('vincula a la misma persona entre ligas y suma su trayectoria', async () => {
    const other = (await http().post('/league').set(auth())
      .send({ name: 'FutbolMiercoles', days: 'miercoles', stadium: 'Cancha', hour: '21:00' }).expect(201)).body.league._id;
    const ids: Record<string, string> = {};
    for (const fullname of ['Alfa Dos', 'K', 'L', 'M']) {
      ids[fullname] = (await http().post(`/v2/leagues/${other}/players`).set(auth()).send({ fullname }).expect(201)).body._id;
    }
    await http().post('/v2/matches').set(auth())
      .send({ leagueId: other, date: '2025-03-05', team1: ['Alfa Dos', 'K'], team2: ['L', 'M'], result: 'team1' }).expect(201);

    await http().post('/v2/players/link').send({ ids: [playerIds.A, ids['Alfa Dos']] }).expect(401);
    await http().post('/v2/players/link').set(auth()).send({ ids: [playerIds.A] }).expect(400);
    await http().post('/v2/players/link').set(auth()).send({ ids: [playerIds.A, playerIds.A] }).expect(400);
    await http().post('/v2/players/link').set(auth()).send({ ids: [playerIds.A, ids['Alfa Dos']] }).expect(201);

    // sin vincular: solo su liga
    const solo = (await http().get(`/v2/players/${playerIds.B}/career`).expect(200)).body;
    expect(solo.entries).toHaveLength(1);

    // vinculado: se ve desde cualquiera de los dos, con el nombre de cada liga
    for (const id of [playerIds.A, ids['Alfa Dos']]) {
      const career = (await http().get(`/v2/players/${id}/career`).expect(200)).body;
      expect(career.entries.map((e: any) => [e.league.name, e.player.fullname, e.matches.length])).toEqual([
        ['FutbolLunes', 'Alfa', 2],
        ['FutbolMiercoles', 'Alfa Dos', 1],
      ]);
    }
    const data = await getLeague();
    expect(data.players.find((p: any) => p._id === playerIds.A).person).toBeTruthy();
    expect(data.players.find((p: any) => p._id === playerIds.B).person).toBeNull();

    const all = (await http().get('/v2/players').expect(200)).body;
    expect(all.find((p: any) => p.fullname === 'Alfa Dos').leagues.map((l: any) => l.name)).toEqual(['FutbolMiercoles']);
    expect(JSON.stringify(all)).not.toContain('password');

    // sumar un tercero une los grupos; separar a uno deja a los otros dos vinculados
    await http().post('/v2/players/link').set(auth()).send({ ids: [ids.K, ids['Alfa Dos']] }).expect(201);
    expect((await http().get(`/v2/players/${ids.K}/career`).expect(200)).body.entries).toHaveLength(3);
    await http().delete(`/v2/players/${ids.K}/link`).expect(401);
    await http().delete(`/v2/players/${ids.K}/link`).set(auth()).expect(200);
    expect((await http().get(`/v2/players/${playerIds.A}/career`).expect(200)).body.entries).toHaveLength(2);
    await http().delete(`/v2/players/${playerIds.A}/link`).set(auth()).expect(200);
    expect((await http().get(`/v2/players/${ids['Alfa Dos']}/career`).expect(200)).body.entries).toHaveLength(1);
    const after = (await http().get('/v2/players').expect(200)).body;
    expect(after.every((p: any) => p.person === null)).toBe(true);
  });

  it('edita los datos de la liga', async () => {
    const res = (await http().patch(`/v2/leagues/${leagueId}`).set(auth()).send({ stadium: 'Parada Este', hour: '21:00' }).expect(200)).body;
    expect(res).toMatchObject({ name: 'FutbolLunes', stadium: 'Parada Este', hour: '21:00' });
  });
});
