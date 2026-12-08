import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { League, LeagueSchema } from '../league/schemas/league.schema';
import { Matches, MatchesSchema } from '../matches/schemas/matches.schema';
import { Players, PlayersSchema } from '../players/schemas/players.schema';
import { V2Controller } from './v2.controller';
import { V2Service } from './v2.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: League.name, schema: LeagueSchema },
      { name: Matches.name, schema: MatchesSchema },
      { name: Players.name, schema: PlayersSchema },
    ]),
  ],
  controllers: [V2Controller],
  providers: [V2Service],
})
export class V2Module {}
