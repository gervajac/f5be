import { Module } from '@nestjs/common';
import { PlayersModule } from './players/players.module';
import { MatchesModule } from './matches/matches.module';
import { LeagueModule } from './league/league.module';
import { MongooseModule } from '@nestjs/mongoose';
import { getMongoUri } from './config';

@Module({
  imports: [
    MongooseModule.forRootAsync({
      useFactory: () => ({ uri: getMongoUri() }),
    }),
    PlayersModule,
    MatchesModule,
    LeagueModule,
  ],
  controllers: [],
  providers: [],
})
export class AppModule {}
