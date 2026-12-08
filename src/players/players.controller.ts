import { Controller, Get, Post, Body, Req, UseGuards } from '@nestjs/common';
import { PlayersService } from './players.service';
import { Request } from 'express';
import { AdminGuard } from '../auth/admin.guard';

@Controller('players')
export class PlayersController {
    constructor(private playersService: PlayersService) {}

    @Get()
    async getPlayers() {
        return this.playersService.getPlayers();
    }

    @Post()
    @UseGuards(AdminGuard)
    async postPlayer(@Body() player: any) {
        return this.playersService.postPlayer(player);
    }

    @Post("/login")
    async loginUser(@Body() loginData: any, @Req() request: Request) {
        return this.playersService.loginUser(loginData, request.ip || 'unknown');
    }
}
