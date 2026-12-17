import { Module } from "@nestjs/common";
import { CricketController } from "./cricket.controller";
import { CricketService } from "./cricket.service";
import { ProvidersModule } from "../providers/providers.module";

@Module({
  imports: [ProvidersModule],
  controllers: [CricketController],
  providers: [CricketService],
  exports: [CricketService],
})
export class CricketModule {}
