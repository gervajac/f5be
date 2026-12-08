import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { AdminGuard } from '../auth/admin.guard';
import { V2Service } from './v2.service';

// API nueva: lecturas públicas, escrituras solo admin. La API vieja (/league, /matches, /players) sigue igual.
@Controller('v2')
export class V2Controller {
  constructor(private service: V2Service) {}

  @Get('leagues')
  listLeagues() {
    return this.service.listLeagues();
  }

  @Get('leagues/:id')
  getLeague(@Param('id') id: string) {
    return this.service.getLeague(id);
  }

  @Patch('leagues/:id')
  @UseGuards(AdminGuard)
  updateLeague(@Param('id') id: string, @Body() body: any) {
    return this.service.updateLeague(id, body);
  }

  @Post('leagues/:id/players')
  @UseGuards(AdminGuard)
  addPlayer(@Param('id') id: string, @Body() body: any) {
    return this.service.addPlayer(id, body);
  }

  @Delete('leagues/:id/players/:playerId')
  @UseGuards(AdminGuard)
  removePlayer(@Param('id') id: string, @Param('playerId') playerId: string) {
    return this.service.removePlayer(id, playerId);
  }

  @Get('players')
  listPlayers() {
    return this.service.listPlayers();
  }

  @Get('players/:id/career')
  getCareer(@Param('id') id: string) {
    return this.service.getCareer(id);
  }

  @Post('players/link')
  @UseGuards(AdminGuard)
  linkPlayers(@Body() body: any) {
    return this.service.linkPlayers(body);
  }

  @Delete('players/:id/link')
  @UseGuards(AdminGuard)
  unlinkPlayer(@Param('id') id: string) {
    return this.service.unlinkPlayer(id);
  }

  @Patch('players/:id')
  @UseGuards(AdminGuard)
  updatePlayer(@Param('id') id: string, @Body() body: any) {
    return this.service.updatePlayer(id, body);
  }

  @Post('matches')
  @UseGuards(AdminGuard)
  createMatch(@Body() body: any) {
    return this.service.createMatch(body);
  }

  @Patch('matches/:id')
  @UseGuards(AdminGuard)
  updateMatch(@Param('id') id: string, @Body() body: any) {
    return this.service.updateMatch(id, body);
  }

  @Delete('matches/:id')
  @UseGuards(AdminGuard)
  deleteMatch(@Param('id') id: string) {
    return this.service.deleteMatch(id);
  }
}
