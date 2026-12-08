import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { League } from '../league/schemas/league.schema';
import { Matches } from '../matches/schemas/matches.schema';
import { Players } from '../players/schemas/players.schema';
import { optionalImageUrl, requireDate, requireObjectId, requireString, requireStringArray } from '../validation';

export type MatchResult = 'team1' | 'team2' | 'tie' | null;

const MAX_TEAM = 11;
const MAX_GOALS = 99;

// El resultado se guarda en el formato histórico (winner / losser / tie con nombres),
// así los partidos viejos y los nuevos conviven sin migrar nada.
function resultToLegacy(result: MatchResult, team1: string[], team2: string[]) {
  if (result === 'team1') return { winner: team1, losser: team2, tie: [] };
  if (result === 'team2') return { winner: team2, losser: team1, tie: [] };
  if (result === 'tie') return { winner: team2, losser: team1, tie: [...team2, ...team1] };
  return { winner: [], losser: [], tie: [] };
}

function legacyToResult(match: any): MatchResult {
  if (match.tie?.length) return 'tie';
  if (!match.winner?.length) return null;
  const team1 = new Set<string>(match.team1);
  return match.winner.every((name: string) => team1.has(name)) ? 'team1' : 'team2';
}

function parseResult(value: unknown): MatchResult {
  if (value === null || value === undefined || value === '') return null;
  if (value === 'team1' || value === 'team2' || value === 'tie') return value;
  throw new BadRequestException('Campo inválido: result');
}

function parseGoals(value: unknown, field: string): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > MAX_GOALS) {
    throw new BadRequestException(`Campo inválido: ${field}`);
  }
  return value;
}

function toMatchDto(match: any) {
  return {
    _id: String(match._id),
    date: match.date,
    team1: match.team1 || [],
    team2: match.team2 || [],
    result: legacyToResult(match),
    team1Goals: match.team1Goals ?? null,
    team2Goals: match.team2Goals ?? null,
  };
}

function toPlayerDto(player: any) {
  return { _id: String(player._id), fullname: player.fullname, image: player.image || null, person: player.person || null };
}

@Injectable()
export class V2Service {
  constructor(
    @InjectModel(League.name) private leagueModel: Model<League>,
    @InjectModel(Matches.name) private matchesModel: Model<Matches>,
    @InjectModel(Players.name) private playersModel: Model<Players>,
  ) {}

  async listLeagues() {
    const leagues = await this.leagueModel.find().sort({ createdAt: 1 }).lean().exec();
    return leagues.map((league: any) => ({
      _id: String(league._id),
      name: league.name,
      days: league.days,
      stadium: league.stadium,
      hour: league.hour,
      matchCount: league.matches?.length || 0,
      playerCount: league.players?.length || 0,
    }));
  }

  // Todo lo que el front necesita de una liga en un solo pedido: las estadísticas se calculan en el cliente.
  async getLeague(id: string) {
    const league: any = await this.findLeague(id).lean().exec();
    if (!league) throw new NotFoundException('Liga no encontrada');

    const [players, matches] = await Promise.all([
      this.playersModel.find({ _id: { $in: league.players || [] } }).select('fullname image person').lean().exec(),
      this.matchesModel.find({ _id: { $in: league.matches || [] } }).lean().exec(),
    ]);
    // Orden cronológico; a igual fecha, por orden de carga.
    matches.sort((a: any, b: any) =>
      new Date(a.date).getTime() - new Date(b.date).getTime()
      || new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime());
    players.sort((a: any, b: any) => a.fullname.localeCompare(b.fullname, 'es'));

    return {
      league: { _id: String(league._id), name: league.name, days: league.days, stadium: league.stadium, hour: league.hour },
      players: players.map(toPlayerDto),
      matches: matches.map(toMatchDto),
    };
  }

  async updateLeague(id: string, body: any) {
    const league = await this.findLeague(id).exec();
    if (!league) throw new NotFoundException('Liga no encontrada');
    if (body?.name !== undefined) {
      const name = requireString(body.name, 'name');
      if (name !== league.name && await this.leagueModel.exists({ name })) {
        throw new ConflictException('Ya existe una liga con ese nombre');
      }
      league.name = name;
    }
    if (body?.days !== undefined) league.days = requireString(body.days, 'days', 20);
    if (body?.stadium !== undefined) league.stadium = requireString(body.stadium, 'stadium');
    if (body?.hour !== undefined) league.hour = requireString(body.hour, 'hour', 10);
    await league.save();
    return { _id: league.id, name: league.name, days: league.days, stadium: league.stadium, hour: league.hour };
  }

  async createMatch(body: any) {
    const leagueId = requireObjectId(body?.leagueId, 'leagueId');
    const league = await this.leagueModel.findById(leagueId).exec();
    if (!league) throw new NotFoundException('Liga no encontrada');

    const date = requireDate(body?.date, 'date');
    const { team1, team2 } = await this.parseTeams(league, body?.team1, body?.team2);
    const score = this.parseScore(body, null);

    const saved = await new this.matchesModel({
      date,
      leagues: [leagueId],
      team1,
      team2,
      ...resultToLegacy(score.result, team1, team2),
      ...(score.team1Goals !== null ? { team1Goals: score.team1Goals, team2Goals: score.team2Goals } : {}),
    }).save();
    await this.leagueModel.updateOne({ _id: leagueId }, { $push: { matches: saved._id } }).exec();
    return toMatchDto(saved.toObject());
  }

  async updateMatch(id: string, body: any) {
    const matchId = requireObjectId(id, 'id');
    const match = await this.matchesModel.findById(matchId).exec();
    if (!match) throw new NotFoundException('Partido no encontrado');
    const league = await this.leagueModel.findOne({ matches: match._id }).exec();
    if (!league) throw new NotFoundException('Liga del partido no encontrada');

    if (body?.date !== undefined) match.date = requireDate(body.date, 'date');

    let teams = { team1: match.team1, team2: match.team2 };
    if (body?.team1 !== undefined || body?.team2 !== undefined) {
      teams = await this.parseTeams(league, body?.team1 ?? match.team1, body?.team2 ?? match.team2);
      match.team1 = teams.team1;
      match.team2 = teams.team2;
    }

    const score = this.parseScore(body, match);
    Object.assign(match, resultToLegacy(score.result, teams.team1, teams.team2));
    match.team1Goals = score.team1Goals ?? undefined;
    match.team2Goals = score.team2Goals ?? undefined;

    await match.save();
    return toMatchDto(match.toObject());
  }

  async deleteMatch(id: string) {
    const matchId = requireObjectId(id, 'id');
    const match = await this.matchesModel.findByIdAndDelete(matchId).exec();
    if (!match) throw new NotFoundException('Partido no encontrado');
    await this.leagueModel.updateMany({ matches: match._id }, { $pull: { matches: match._id } }).exec();
    return { deleted: true };
  }

  // Alta rápida: si el jugador ya existe (p. ej. juega en otra liga) se lo suma a esta.
  async addPlayer(leagueId: string, body: any) {
    const league = await this.findLeague(leagueId).exec();
    if (!league) throw new NotFoundException('Liga no encontrada');
    const fullname = requireString(body?.fullname, 'fullname').replace(/\s+/g, ' ');
    const image = optionalImageUrl(body?.image);

    let player = await this.playersModel.findOne({ fullname }).exec();
    if (player && league.players.some((p: any) => String(p) === player.id)) {
      throw new ConflictException('Ese jugador ya está en la liga');
    }
    if (!player) {
      player = await new this.playersModel({ fullname, ...(image ? { image } : {}) }).save();
    }
    await this.leagueModel.updateOne({ _id: league._id }, { $addToSet: { players: player._id } }).exec();
    return toPlayerDto(player);
  }

  // Renombrar propaga el nombre a los partidos (que guardan nombres, no ids) para no perder historial.
  async updatePlayer(id: string, body: any) {
    const playerId = requireObjectId(id, 'id');
    const player = await this.playersModel.findById(playerId).exec();
    if (!player) throw new NotFoundException('Jugador no encontrado');

    if (body?.image !== undefined) {
      // '' = sin foto (el front muestra las iniciales)
      player.image = body.image === null || body.image === '' ? '' : optionalImageUrl(body.image);
    }

    if (body?.fullname !== undefined) {
      const fullname = requireString(body.fullname, 'fullname').replace(/\s+/g, ' ');
      const previous = player.fullname;
      if (fullname !== previous) {
        if (await this.playersModel.exists({ fullname, _id: { $ne: player._id } })) {
          throw new ConflictException('Ya existe un jugador con ese nombre');
        }
        const leagues = await this.leagueModel.find({ players: player._id }).select('matches').lean().exec();
        const matchIds = leagues.flatMap((l: any) => l.matches || []);
        for (const field of ['team1', 'team2', 'winner', 'losser', 'tie']) {
          await this.matchesModel.updateMany(
            { _id: { $in: matchIds }, [field]: previous },
            { $set: { [`${field}.$[el]`]: fullname } },
            { arrayFilters: [{ el: previous }] },
          ).exec();
        }
        player.fullname = fullname;
      }
    }
    await player.save();
    return toPlayerDto(player);
  }

  // Solo se puede sacar de la liga a alguien que no jugó ningún partido en ella (corrige altas por error).
  async removePlayer(leagueId: string, playerId: string) {
    const league = await this.findLeague(leagueId).exec();
    if (!league) throw new NotFoundException('Liga no encontrada');
    const player = await this.playersModel.findById(requireObjectId(playerId, 'playerId')).exec();
    if (!player) throw new NotFoundException('Jugador no encontrado');

    const played = await this.matchesModel.exists({
      _id: { $in: league.matches },
      $or: [{ team1: player.fullname }, { team2: player.fullname }],
    });
    if (played) throw new ConflictException('El jugador tiene partidos en esta liga');

    await this.leagueModel.updateOne({ _id: league._id }, { $pull: { players: player._id } }).exec();
    return { removed: true };
  }

  // Todos los jugadores con las ligas donde figuran: sirve para vincular a la misma persona entre ligas.
  async listPlayers() {
    const [players, leagues] = await Promise.all([
      this.playersModel.find().select('fullname image person').lean().exec(),
      this.leagueModel.find().select('name players').lean().exec(),
    ]);
    const leaguesOf = new Map<string, { _id: string; name: string }[]>();
    for (const league of leagues as any[]) {
      for (const playerId of league.players || []) {
        const key = String(playerId);
        if (!leaguesOf.has(key)) leaguesOf.set(key, []);
        leaguesOf.get(key).push({ _id: String(league._id), name: league.name });
      }
    }
    return players
      .filter((p: any) => leaguesOf.has(String(p._id)))
      .map((p: any) => ({ ...toPlayerDto(p), leagues: leaguesOf.get(String(p._id)) }))
      .sort((a, b) => a.fullname.localeCompare(b.fullname, 'es'));
  }

  // Marca a varios jugadores como la misma persona. Si alguno ya estaba en un grupo, los grupos se unen.
  async linkPlayers(body: any) {
    const raw = body?.ids;
    if (!Array.isArray(raw) || raw.length < 2 || raw.length > 10) {
      throw new BadRequestException('Campo inválido: ids');
    }
    const ids = [...new Set(raw.map((id) => requireObjectId(id, 'ids')))];
    if (ids.length < 2) throw new BadRequestException('Elegí dos jugadores distintos');
    const players = await this.playersModel.find({ _id: { $in: ids } }).select('person').lean().exec();
    if (players.length !== ids.length) throw new NotFoundException('Jugador no encontrado');

    const groups = [...new Set(players.map((p: any) => p.person).filter(Boolean))];
    const person = groups[0] || String(players[0]._id);
    await this.playersModel.updateMany(
      { $or: [{ _id: { $in: ids } }, ...(groups.length ? [{ person: { $in: groups } }] : [])] },
      { $set: { person } },
    ).exec();
    return { person };
  }

  async unlinkPlayer(id: string) {
    const player = await this.playersModel.findById(requireObjectId(id, 'id')).exec();
    if (!player) throw new NotFoundException('Jugador no encontrado');
    if (!player.person) return { unlinked: false };
    const person = player.person;
    await this.playersModel.updateOne({ _id: player._id }, { $unset: { person: 1 } }).exec();
    // Un grupo de uno solo no es un grupo.
    const rest = await this.playersModel.find({ person }).select('_id').lean().exec();
    if (rest.length === 1) {
      await this.playersModel.updateOne({ _id: rest[0]._id }, { $unset: { person: 1 } }).exec();
    }
    return { unlinked: true };
  }

  // Trayectoria de una persona: sus partidos en cada liga, con el nombre que usa en cada una.
  async getCareer(id: string) {
    const player: any = await this.playersModel.findById(requireObjectId(id, 'id')).select('fullname image person').lean().exec();
    if (!player) throw new NotFoundException('Jugador no encontrado');
    const members: any[] = player.person
      ? await this.playersModel.find({ person: player.person }).select('fullname image person').lean().exec()
      : [player];
    const leagues: any[] = await this.leagueModel.find({ players: { $in: members.map((m) => m._id) } }).sort({ createdAt: 1 }).lean().exec();

    const entries = [];
    for (const league of leagues) {
      const inLeague = new Set((league.players || []).map(String));
      for (const member of members.filter((m) => inLeague.has(String(m._id)))) {
        const matches = await this.matchesModel
          .find({ _id: { $in: league.matches || [] }, $or: [{ team1: member.fullname }, { team2: member.fullname }] })
          .lean()
          .exec();
        matches.sort((a: any, b: any) =>
          new Date(a.date).getTime() - new Date(b.date).getTime()
          || new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime());
        entries.push({
          league: { _id: String(league._id), name: league.name },
          player: toPlayerDto(member),
          matches: matches.map(toMatchDto),
        });
      }
    }
    return { entries };
  }

  private findLeague(id: string) {
    return this.leagueModel.findById(requireObjectId(id, 'leagueId'));
  }

  private async parseTeams(league: League, rawTeam1: unknown, rawTeam2: unknown) {
    const team1 = requireStringArray(rawTeam1, 'team1', MAX_TEAM);
    const team2 = requireStringArray(rawTeam2, 'team2', MAX_TEAM);
    const all = [...team1, ...team2];
    if (new Set(all).size !== all.length) {
      throw new BadRequestException('Hay un jugador repetido en los equipos');
    }
    const known = await this.playersModel.find({ _id: { $in: league.players }, fullname: { $in: all } }).select('fullname').lean().exec();
    const knownNames = new Set(known.map((p: any) => p.fullname));
    const unknown = all.filter((name) => !knownNames.has(name));
    if (unknown.length > 0) {
      throw new BadRequestException(`Jugadores que no están en la liga: ${unknown.join(', ')}`);
    }
    return { team1, team2 };
  }

  // Si vienen los goles, mandan ellos; si no, vale el resultado elegido a mano.
  private parseScore(body: any, current: any | null) {
    const has = (key: string) => body && Object.prototype.hasOwnProperty.call(body, key);
    let team1Goals = has('team1Goals') ? parseGoals(body.team1Goals, 'team1Goals') : current?.team1Goals ?? null;
    let team2Goals = has('team2Goals') ? parseGoals(body.team2Goals, 'team2Goals') : current?.team2Goals ?? null;
    let result: MatchResult = has('result') ? parseResult(body.result) : current ? legacyToResult(current) : null;

    if ((team1Goals === null) !== (team2Goals === null)) {
      throw new BadRequestException('Cargá los goles de los dos equipos o de ninguno');
    }
    const goalsTouched = has('team1Goals') || has('team2Goals');
    if (team1Goals !== null) {
      const fromGoals: MatchResult = team1Goals > team2Goals ? 'team1' : team1Goals < team2Goals ? 'team2' : 'tie';
      if (goalsTouched || !has('result')) {
        result = fromGoals;
      } else if (result !== fromGoals) {
        // Cambiaron el resultado sin tocar los goles viejos: los goles dejan de valer.
        team1Goals = null;
        team2Goals = null;
      }
    }
    return { result, team1Goals, team2Goals };
  }
}
