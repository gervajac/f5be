import { Injectable, BadRequestException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { League } from './schemas/league.schema';
import { requireString } from '../validation';

@Injectable()
export class LeagueService {
    constructor(
        @InjectModel(League.name) private leagueModel: Model<League>,
    ) {}

    async getLeagues() {
        const leagues = await this.leagueModel.find().populate('players').exec();
        return {
            message: 'Ligas encontradas exitosamente',
            count: leagues.length,
            leagues: leagues
        };
    }

    async getOneLeague(leagueName: string, shortBy: string) {
        const league = await this.leagueModel
            .findOne({ name: leagueName })
            .populate({ path: 'players', model: 'Players' })
            .populate({ path: 'matches', model: 'Matches' })
            .exec();
        const allLeagues = await this.leagueModel.find().exec();

        // Liga inexistente o sin partidos: respuesta vacía para que el front pueda mostrar el estado inicial.
        if (!league || league.matches.length === 0) {
            return {
                message: league ? 'Liga sin partidos' : 'Liga no encontrada',
                league: league,
                players: league ? league.players : [],
                allLeagues: allLeagues,
                lastMatch: null,
                recentMatches: null,
                fireplayers: [],
                losingplayers: [],
                perfectAttendence: []
            };
        }

        const lastMatch = league.matches[league.matches.length - 1];
        const played = lastMatch.winner.length >= 1 || lastMatch.tie.length >= 1 ? true : false;

        const recentMatches = league.matches.slice(Math.max(league.matches.length - 10, 0));

        const playersWithStats = league.players
            .map(player => {
                const winnerCount = league.matches.filter(match => match.tie.length === 0 && match.winner.includes(player.fullname)).length;
                const loserCount = league.matches.filter(match => match.tie.length === 0 && match.losser.includes(player.fullname)).length;
                const tieCount = league.matches.filter(match => match.tie.length >= 1 && (match.winner.includes(player.fullname) || match.losser.includes(player.fullname))).length;
                const matchesPlayed = winnerCount + loserCount + tieCount;

                // Calculate the winning streak
                let winningStreak = 0;
                for (let i = league.matches.length - 1; i >= 0; i--) {
                    const match = league.matches[i];
                    if (match.winner.includes(player.fullname) && !match.tie.includes(player.fullname)) {
                        winningStreak++;
                    } else if (match.tie.includes(player.fullname) || match.losser.includes(player.fullname)) {
                        break;
                    } else if (!match.winner.includes(player.fullname) && !match.losser.includes(player.fullname) && !match.tie.includes(player.fullname)) {
                        continue; // Player did not participate in this match
                    } else {
                        break;
                    }
                }

                // Calculate the losing streak
                let losingStreak = 0;
                for (let i = league.matches.length - 1; i >= 0; i--) {
                    const match = league.matches[i];
                    if (match.losser.includes(player.fullname) && !match.tie.includes(player.fullname)) {
                        losingStreak++;
                    } else if (match.tie.includes(player.fullname) || match.winner.includes(player.fullname)) {
                        break;
                    } else if (!match.winner.includes(player.fullname) && !match.losser.includes(player.fullname) && !match.tie.includes(player.fullname)) {
                        continue; // Player did not participate in this match
                    } else {
                        break;
                    }
                }

                // Calculate perfect attendance streak until the last match in which the player did not participate
                let recentMatchesPlayed = 0;
                for (let i = league.matches.length - 1; i >= 0; i--) {
                    const match = league.matches[i];
                    if (match.winner.includes(player.fullname) || match.losser.includes(player.fullname) || match.tie.includes(player.fullname)) {
                        recentMatchesPlayed++;
                    } else {
                        break; // Stop counting when the player did not participate
                    }
                }

                return {
                    ...player.toObject(),
                    winnerCount,
                    loserCount,
                    tieCount,
                    matchesPlayed,
                    winningStreak,
                    losingStreak,
                    recentMatchesPlayed,
                };
            })
            .filter(player => player.matchesPlayed > 0); // Filter out players with no matches played

        let playersFiltered = [];
        if (shortBy === "empty") {
            const playersWinners = playersWithStats.sort((a, b) => b.winnerCount - a.winnerCount);
            playersFiltered = playersWinners;
        }
        if (shortBy === "matchesplayed") {
            const playersPlayed = playersWithStats.sort((a, b) => b.matchesPlayed - a.matchesPlayed);
            playersFiltered = playersPlayed;
        }
        if (shortBy === "matcheswinning") {
            const playersWinners = playersWithStats.sort((a, b) => b.winnerCount - a.winnerCount);
            playersFiltered = playersWinners;
        }
        if (shortBy === "matchestied") {
            const playersTied = playersWithStats.sort((a, b) => b.tieCount - a.tieCount);
            playersFiltered = playersTied;
        }
        if (shortBy === "matcheslosing") {
            const playersTied = playersWithStats.sort((a, b) => b.loserCount - a.loserCount);
            playersFiltered = playersTied;
        }

        const firePlayers = playersWithStats
            .filter(player => player.winningStreak > 0)
            .map(player => ({
                fullname: player.fullname,
                winningStreak: player.winningStreak
            }));

        const losingPlayers = playersWithStats
            .filter(player => player.losingStreak > 0)
            .map(player => ({
                fullname: player.fullname,
                losingStreak: player.losingStreak
            }));

        const perfectAttendence = playersWithStats
            .filter(player => player.recentMatchesPlayed > 0)
            .map(player => ({
                fullname: player.fullname,
                recentMatchesPlayed: player.recentMatchesPlayed
            }));

        return {
            message: 'Ligas encontradas exitosamente 3',
            league: league,
            players: playersFiltered,
            allLeagues: allLeagues,
            lastMatch: played ? null : lastMatch,
            recentMatches: recentMatches,
            fireplayers: firePlayers,
            losingplayers: losingPlayers,
            perfectAttendence: perfectAttendence
        };
    }

    async postLeague(body: any) {
        const league = {
            name: requireString(body?.name, 'name'),
            days: requireString(body?.days, 'days', 20),
            stadium: requireString(body?.stadium, 'stadium'),
            hour: requireString(body?.hour, 'hour', 10),
        };
        const duplicateLeague = await this.leagueModel.findOne({ name: league.name }).exec();
        if (duplicateLeague) {
            throw new BadRequestException('Liga existente');
        }
        const savedLeague = await new this.leagueModel(league).save();
        return {
            message: 'Liga creada exitosamente',
            league: savedLeague
        };
    }
}
