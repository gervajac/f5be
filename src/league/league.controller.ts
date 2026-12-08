import { Controller, Get, Post, Body, Param, UseGuards } from '@nestjs/common';
import { LeagueService } from './league.service';
import { AdminGuard } from '../auth/admin.guard';

@Controller('league')
export class LeagueController {
    constructor(private leagueService: LeagueService) {}

    @Get()
    async getLeagues() {
        return this.leagueService.getLeagues();
    }

    @Get(':leagueName/:shortBy')
    async getOneLeague(@Param('leagueName') leagueName: string, @Param('shortBy') shortBy: string) {
        return this.leagueService.getOneLeague(leagueName, shortBy);
    }

    @Post()
    @UseGuards(AdminGuard)
    async postLeague(@Body() league: any) {
        return this.leagueService.postLeague(league);
    }
}
