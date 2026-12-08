import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('F5 API (e2e)', () => {
  let app: INestApplication;
  let mongo: MongoMemoryServer | undefined;
  let token: string;
  let leagueId: string;
  let matchId: string;

  const ADMIN = { fullname: 'AdminTest', password: 'clave-de-prueba-123' };
  const team1 = ['A', 'B', 'C', 'D', 'E'];
  const team2 = ['F', 'G', 'H', 'I', 'J'];

  beforeAll(async () => {
    // E2E_MONGODB_URI permite usar un Mongo ya levantado (p. ej. docker); si no, se usa uno en memoria.
    if (process.env.E2E_MONGODB_URI) {
      process.env.MONGODB_URI = process.env.E2E_MONGODB_URI;
    } else {
      mongo = await MongoMemoryServer.create();
      process.env.MONGODB_URI = mongo.getUri('f5test');
    }
    process.env.JWT_SECRET = 'x'.repeat(48);
    process.env.ADMIN_USER = ADMIN.fullname;
    process.env.ADMIN_PASSWORD = ADMIN.password;
    // dato heredado: jugador admin con contraseña en texto plano (como en la base vieja)
    const mongoose = await import('mongoose');
    const conn = await mongoose.createConnection(process.env.MONGODB_URI).asPromise();
    await conn.collection('players').insertOne({ fullname: 'ViejoAdmin', password: 'plana-123', admin: true, leagues: [] });
    // ADMIN_USER ya existe con otra clave y sin ser admin: al arrancar se recupera el acceso
    await conn.collection('players').insertOne({ fullname: ADMIN.fullname, password: 'clave-olvidada', admin: false, leagues: [] });
    await conn.close();
    const { AppModule } = await import('../src/app.module');
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    await mongo?.stop();
  });

  const http = () => request(app.getHttpServer());
  const auth = () => ({ Authorization: `Bearer ${token}` });

  it('liga inexistente responde vacío (no 500)', async () => {
    const res = await http().get('/league/FutbolMiercoles/empty').expect(200);
    expect(res.body.league).toBeNull();
    expect(res.body.allLeagues).toEqual([]);
  });

  it('las escrituras sin token se rechazan', async () => {
    await http().post('/league').send({ name: 'x', days: 'lunes', stadium: 's', hour: '20:00' }).expect(401);
    await http().post('/players').send({ fullname: 'x' }).expect(401);
    await http().post('/matches').send({}).expect(401);
    await http().patch('/matches').send({}).expect(401);
  });

  it('un token firmado con otra clave se rechaza', async () => {
    const jwt = await import('jsonwebtoken');
    const forged = jwt.sign({ admin: true }, '9zp9zp12345');
    await http().post('/players').set('Authorization', `Bearer ${forged}`).send({ fullname: 'x' }).expect(401);
  });

  it('login: rechaza inyección de operadores y contraseña incorrecta', async () => {
    await http().post('/players/login').send({ fullname: ADMIN.fullname, password: { $ne: null } }).expect(400);
    await http().post('/players/login').send({ fullname: { $ne: null }, password: { $ne: null } }).expect(400);
    await http().post('/players/login').send({ fullname: ADMIN.fullname, password: 'mala' }).expect(401);
  });

  it('login correcto devuelve token admin', async () => {
    const res = await http().post('/players/login').send(ADMIN).expect(201);
    token = res.body.token;
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64').toString());
    expect(payload.admin).toBe(true);
    expect(payload.exp - payload.iat).toBe(60 * 24 * 60 * 60);
    await http().post('/players/login').send({ ...ADMIN, password: 'clave-olvidada' }).expect(401);
  });

  it('contraseñas viejas en texto plano se migran a hash y siguen sirviendo', async () => {
    const mongoose = await import('mongoose');
    const conn = await mongoose.createConnection(process.env.MONGODB_URI).asPromise();
    const doc = await conn.collection('players').findOne({ fullname: 'ViejoAdmin' });
    await conn.close();
    expect(doc.password.startsWith('scrypt$')).toBe(true);
    await http().post('/players/login').send({ fullname: 'ViejoAdmin', password: 'plana-123' }).expect(201);
  });

  it('admin crea liga y jugadores; no se puede autoasignar admin', async () => {
    const league = await http().post('/league').set(auth())
      .send({ name: 'FutbolMiercoles', days: 'miercoles', stadium: 'Cancha', hour: '21:00' }).expect(201);
    leagueId = league.body.league._id;

    for (const fullname of [...team1, ...team2]) {
      const res = await http().post('/players').set(auth())
        .send({ fullname, leagueId, admin: true, password: 'secreta-123' }).expect(201);
      expect(res.body.player.admin).toBe(false);
      expect(res.body.player.password).toBeUndefined();
    }
    await http().post('/players').set(auth()).send({ fullname: 'A', leagueId }).expect(400);
  });

  it('un jugador no admin no puede escribir', async () => {
    const res = await http().post('/players/login').send({ fullname: 'A', password: 'secreta-123' }).expect(201);
    await http().post('/players').set('Authorization', `Bearer ${res.body.token}`).send({ fullname: 'Z' }).expect(403);
  });

  it('ninguna respuesta expone contraseñas', async () => {
    const players = await http().get('/players').expect(200);
    const leagues = await http().get('/league').expect(200);
    const one = await http().get('/league/FutbolMiercoles/empty').expect(200);
    const dump = JSON.stringify([players.body, leagues.body, one.body]);
    expect(dump).not.toContain('password');
    expect(dump).not.toContain('scrypt$');
    expect(players.body.count).toBe(12);
  });

  it('partido: se crea, queda como próximo, y se carga el resultado una sola vez', async () => {
    await http().post('/matches').set(auth()).send({ date: 'no-fecha', leagueId, team1, team2 }).expect(400);
    const created = await http().post('/matches').set(auth())
      .send({ date: '2026-12-09', leagueId, team1, team2 }).expect(201);
    matchId = created.body.matchId;

    let res = await http().get('/league/FutbolMiercoles/empty').expect(200);
    expect(res.body.lastMatch._id).toBe(matchId);

    await http().patch('/matches').set(auth()).send({ id: matchId, winner: team1, losser: team2, tie: false }).expect(200);
    await http().patch('/matches').set(auth()).send({ id: matchId, winner: team2, losser: team1, tie: false }).expect(409);

    res = await http().get('/league/FutbolMiercoles/matcheswinning').expect(200);
    expect(res.body.lastMatch).toBeNull();
    expect(res.body.players).toHaveLength(10);
    const a = res.body.players.find((p: any) => p.fullname === 'A');
    const f = res.body.players.find((p: any) => p.fullname === 'F');
    expect(a).toMatchObject({ winnerCount: 1, loserCount: 0, tieCount: 0, matchesPlayed: 1, winningStreak: 1 });
    expect(f).toMatchObject({ winnerCount: 0, loserCount: 1, matchesPlayed: 1, losingStreak: 1 });
    expect(res.body.fireplayers).toHaveLength(5);
    expect(res.body.recentMatches).toHaveLength(1);
  });

  it('empate cuenta como empatado para los 10', async () => {
    const created = await http().post('/matches').set(auth())
      .send({ date: '2026-12-16', leagueId, team1, team2 }).expect(201);
    await http().patch('/matches').set(auth())
      .send({ id: created.body.matchId, winner: team2, losser: team1, tie: true }).expect(200);
    const res = await http().get('/league/FutbolMiercoles/matchestied').expect(200);
    for (const p of res.body.players) {
      expect(p.tieCount).toBe(1);
      expect(p.matchesPlayed).toBe(2);
    }
  });

  it('bloquea el login tras muchos intentos fallidos', async () => {
    let last = 0;
    for (let i = 0; i < 12; i++) {
      last = (await http().post('/players/login').send({ fullname: ADMIN.fullname, password: 'mala' })).status;
    }
    expect(last).toBe(429);
  });
});
