import { Injectable, NotFoundException, ConflictException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Matches } from './schemas/matches.schema';
import { League } from 'src/league/schemas/league.schema';
import { requireDate, requireObjectId, requireStringArray } from '../validation';

@Injectable()
export class MatchesService {

    constructor(
        @InjectModel(Matches.name) private matchesModel: Model<Matches>,
        @InjectModel(League.name) private leagueModel: Model<League>
    ) {}

    async addMatch(body: any): Promise<{ message: string, matchId: string }> {
        const date = requireDate(body?.date, 'date');
        const leagueId = requireObjectId(body?.leagueId, 'leagueId');
        const team1 = requireStringArray(body?.team1, 'team1');
        const team2 = requireStringArray(body?.team2, 'team2');

        const league = await this.leagueModel.findById(leagueId).exec();
        if (!league) {
            throw new NotFoundException('Liga no encontrada');
        }

        const savedMatch = await new this.matchesModel({ date, leagues: [leagueId], team1, team2 }).save();
        league.matches.push(savedMatch.id);
        await league.save();

        return { message: 'Partido agregado exitosamente', matchId: savedMatch.id };
    }

    async updateMatch(body: any): Promise<Matches> {
        const id = requireObjectId(body?.id, 'id');
        const winner = requireStringArray(body?.winner, 'winner');
        const losser = requireStringArray(body?.losser, 'losser');
        const tie = body?.tie === true;

        const match = await this.matchesModel.findById(id);
        if (!match) {
            throw new NotFoundException(`Partido con ID ${id} no encontrado.`);
        }

        if (match.winner.length >= 1 || match.losser.length >= 1 || match.tie.length >= 1) {
            throw new ConflictException(`El partido con ID ${id} ya tiene definido el ganador, perdedor o empate.`);
        }

        match.winner = winner;
        match.losser = losser;

        if (tie) {
            match.tie = [...winner, ...losser];
        }

        return await match.save();
    }
}
