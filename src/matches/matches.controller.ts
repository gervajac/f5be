import { Controller, Post, Body, Patch, UseGuards } from '@nestjs/common';
import { MatchesService } from './matches.service';
import { AdminGuard } from '../auth/admin.guard';

@Controller('matches')
@UseGuards(AdminGuard)
export class MatchesController {

    constructor(private matchesService: MatchesService) {}

    @Post()
    async addMatch(@Body() requestBody: any) {
        return this.matchesService.addMatch(requestBody);
    }

    @Patch()
    async updateMatch(@Body() requestBody: any) {
        return this.matchesService.updateMatch(requestBody);
    }
}
